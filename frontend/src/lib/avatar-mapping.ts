/**
 * Maps MediaPipe ARKit-style blendshapes + head pose onto a VRM avatar.
 *
 * VRM 1.0 expressions are a smaller, semantic set (aa / blink / happy / …), so
 * we translate the 52 ARKit coefficients into the closest VRM expressions and
 * apply the head pose to the humanoid head/neck bones.
 */
import * as THREE from 'three'
import type { VRM } from '@pixiv/three-vrm'
import type { FaceFrame } from './face-tracking'

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function avg(a = 0, b = 0): number {
  return (a + b) / 2
}

/**
 * Apply a tracking frame to a VRM. `lerp` controls smoothing (0..1, higher is
 * snappier). Mutates the VRM expression weights and head/neck rotation.
 */
export function applyFaceToVrm(vrm: VRM, frame: FaceFrame, lerp = 0.5): void {
  const em = vrm.expressionManager
  const bs = frame.blendshapes

  if (em) {
    const set = (name: string, value: number) => {
      const current = em.getValue(name) ?? 0
      em.setValue(name, current + (clamp01(value) - current) * lerp)
    }

    // Mouth
    set('aa', bs['jawOpen'] ?? 0)
    set('oh', bs['mouthFunnel'] ?? 0)
    set('ou', bs['mouthPucker'] ?? 0)
    set('ih', avg(bs['mouthStretchLeft'], bs['mouthStretchRight']))

    // Eyes (blink)
    set('blinkLeft', lidShut(bs['eyeBlinkLeft'] ?? 0))
    set('blinkRight', lidShut(bs['eyeBlinkRight'] ?? 0))

    // Emotions (approximate)
    set('happy', avg(bs['mouthSmileLeft'], bs['mouthSmileRight']))
    set('angry', avg(bs['browDownLeft'], bs['browDownRight']))
    set('surprised', bs['browInnerUp'] ?? 0)

    // Gaze
    set('lookUp', avg(bs['eyeLookUpLeft'], bs['eyeLookUpRight']))
    set('lookDown', avg(bs['eyeLookDownLeft'], bs['eyeLookDownRight']))
    set('lookLeft', avg(bs['eyeLookOutLeft'], bs['eyeLookInRight']))
    set('lookRight', avg(bs['eyeLookInLeft'], bs['eyeLookOutRight']))

    em.update()
  }

  applyHeadPose(vrm, frame.matrix, lerp)
}

const _matrix = new THREE.Matrix4()
const _pos = new THREE.Vector3()
const _quat = new THREE.Quaternion()
const _scale = new THREE.Vector3()
const _euler = new THREE.Euler()
const _targetEuler = new THREE.Euler()
const _target = new THREE.Quaternion()
const _identity = new THREE.Quaternion()
const _headTmp = new THREE.Quaternion()
const _neckTmp = new THREE.Quaternion()

/** Apply the facial transformation matrix to the head & neck bones.
 * This is the SINGLE owner of VRM head pose — do not also rotate the head/neck
 * elsewhere (the canvas only rotates the whole root for non-VRM GLBs). */
export function applyHeadPose(vrm: VRM, matrix: number[] | null, lerp: number): void {
  if (!matrix || matrix.length < 16) return
  const head = vrm.humanoid?.getNormalizedBoneNode('head')
  const neck = vrm.humanoid?.getNormalizedBoneNode('neck')

  _matrix.fromArray(matrix)
  _matrix.decompose(_pos, _quat, _scale)
  _euler.setFromQuaternion(_quat, 'YXZ')

  // Webcam image is mirrored → flip yaw and roll. Dampen the magnitudes so the
  // avatar's head movement reads naturally. No per-frame allocation.
  // VRM 0.x olha para −Z no próprio espaço: ali pitch e roll têm o sinal oposto.
  const s = vrm.meta?.metaVersion === '0' ? -0.6 : 0.6
  _target.setFromEuler(_targetEuler.set(_euler.x * s, -_euler.y * 0.6, -_euler.z * s, 'YXZ'))

  if (head) head.quaternion.slerp(_headTmp.slerpQuaternions(_identity, _target, 0.7), lerp)
  if (neck) neck.quaternion.slerp(_neckTmp.slerpQuaternions(_identity, _target, 0.3), lerp)
}

const LID_FROM_GAZE: Record<string, string> = { eyeBlinkLeft: 'eyeLookDownLeft', eyeBlinkRight: 'eyeLookDownRight' }
/** Fração da abertura do olho que `eyeLookDown` a 100% já fecha, e `eyeBlink` a 100%, na cabeça de referência (`tests/olhar.ts`). */
const GAZE_SHUTS = 0.54
const BLINK_SHUTS = 0.95

/**
 * A câmera lê em `eyeBlink` o quanto a pálpebra desceu, e ela desce também quando se olha para baixo
 * (cabeça erguida, olhos na tela). A forma `eyeLookDown` do personagem já desce a pálpebra: somada à
 * piscada inteira, fechava o olho sozinha. A piscada fica só com o que o olhar não fechou.
 */
export function blinkBesidesGaze(blink: number, lookDown: number): number {
  // Com o olho fechado a câmera também lê "olhando para baixo" (0,84 na foto do dono de olhos fechados):
  // acima da leitura de olho fechado o desconto some, senão sobrava uma fresta.
  const sure = clamp01((blink - LID_SHUT) / 0.13)
  return Math.max(0, lidShut(blink) - GAZE_SHUTS * clamp01(lookDown) * (1 - sure)) / BLINK_SHUTS
}

/**
 * O quanto o olho fechou (0 a 1), a partir do `eyeBlink` da câmera. O MediaPipe não chega a 1 com o olho
 * fechado: medido no rosto modelo, lê 0,15 aberto e 0,64 a 0,73 fechado (0,78 depois da calibragem), e
 * só 0,54 com a cabeça 25° erguida. Sem isto o personagem nunca fechava o olho todo.
 */
export function lidShut(blink: number): number {
  return clamp01((blink - LID_OPEN) / (LID_SHUT - LID_OPEN))
}
const LID_OPEN = 0.1
// A menor leitura de olho fechado de frente, nos dois olhos, foi 0,63 (era 0,66 e sobrava 5% aberto).
const LID_SHUT = 0.62

/**
 * Passo do morph por quadro desenhado, pelo tempo que passou: a 30 ou a 144 quadros por segundo o
 * personagem chega ao alvo no mesmo tempo. (Antes era 0,5 fixo por quadro, e o filtro da leitura
 * deixava passar só 24% de uma fala a 5 por segundo; medido em `tests/resposta.ts`.)
 */
export const renderLerp = (delta: number): number => 1 - Math.exp(-delta / 0.012)
/** Passo da cabeça por quadro desenhado. Era 0,4 fixo: a 30 quadros a cabeça chegava na metade da velocidade de 60. Vale 0,4 a 60. */
export const headLerp = (delta: number): number => 1 - Math.exp(-delta / 0.0326)

/** Alcance escolhido pelo usuário: multiplica o quanto a pálpebra fecha e a boca abre. */
export interface Reach { blink: number; jaw: number; expr?: number; tongue?: number }
const PLAIN: Reach = { blink: 1, jaw: 1 }
/** Olhar e pálpebra não entram na força das expressões: o olhar ampliado entorta o olho. */
const EYES = /^eye/
// Medido nos personagens do dono: os lábios não rasgam nem em 2, mas em 1,6 o queixo já entra na gola.
export const JAW_MAX = 1.3
/** Da piscada quase inteira para a inteira: a 0,9 ainda sobra 7% do olho à mostra (medido), a 1 nada. */
const shutTight = (x: number): number => (x < 0.8 ? x : Math.min(1, 0.8 + (x - 0.8) * 2))

/**
 * Drive a GLB's ARKit-named morph targets directly from the tracking frame.
 *
 * Generated/rigged GLBs carry morph targets named exactly like the ARKit
 * blendshapes MediaPipe outputs (jawOpen, eyeBlinkLeft, mouthSmileLeft, …), so
 * we can map them 1:1 without VRM. No-op for meshes without morph targets.
 */
export function applyFaceToGlbMorphs(
  root: THREE.Object3D,
  frame: FaceFrame,
  lerp = 0.5,
  reach: Reach = PLAIN,
): boolean {
  const bs = frame.blendshapes
  let drove = false
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    const dict = (mesh as THREE.Mesh).morphTargetDictionary
    const inf = (mesh as THREE.Mesh).morphTargetInfluences
    if (!dict || !inf) return
    for (const name in dict) {
      // Só dirige morphs cujo nome é um blendshape que estamos rastreando
      // (jawOpen, mouthSmileLeft, eyeBlinkLeft, ...). Morphs de outros nomes —
      // ex.: VRMs "semânticos" com 'Fcl_MTH_A' ou morphs de roupa/cabelo — NÃO
      // são tocados; do contrário os zeraríamos, brigando com o expressionManager.
      // A câmera não lê a língua: ela sai com a boca bem aberta, o quanto o usuário escolheu.
      if (name === 'tongueOut' && reach.tongue !== undefined) {
        const open = clamp01(((bs.jawOpen ?? 0) * reach.jaw - 0.45) / 0.3)
        inf[dict[name]] += (reach.tongue * open * open * (3 - 2 * open) - inf[dict[name]]) * lerp
        continue
      }
      if (!(name in bs)) continue
      const idx = dict[name]
      // mouthClose junta os lábios COM a mandíbula aberta: acima dela, um lábio atravessa o outro.
      const down = LID_FROM_GAZE[name]
      const target = name === 'jawOpen' ? Math.min(Math.max(1, Math.min(reach.jaw, JAW_MAX)), clamp01(bs[name]) * reach.jaw)
        : clamp01(
          name === 'mouthClose' ? Math.min(bs[name], bs.jawOpen ?? 0)
            : down ? shutTight(blinkBesidesGaze(bs[name], down in dict ? bs[down] ?? 0 : 0) * reach.blink)
              // Olho arregalado reabre 2 a 3% de um olho fechado: some enquanto pisca.
              : name === 'eyeWideLeft' ? bs[name] * (1 - lidShut(bs.eyeBlinkLeft ?? 0))
              : name === 'eyeWideRight' ? bs[name] * (1 - lidShut(bs.eyeBlinkRight ?? 0))
              : EYES.test(name) ? bs[name] : bs[name] * (reach.expr ?? 1),
        )
      const cur = inf[idx] ?? 0
      inf[idx] = cur + (target - cur) * lerp
      if (target > 0) drove = true
    }
  })
  return drove
}

/** Whether a GLB scene has any morph targets (so we can drive expressions). */
export function glbHasMorphTargets(root: THREE.Object3D): boolean {
  let has = false
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (mesh.morphTargetDictionary && Object.keys(mesh.morphTargetDictionary).length > 0) {
      has = true
    }
  })
  return has
}

/**
 * Apply a tracking frame to a procedural head group (the demo fallback used
 * when no VRM is loaded). Drives jaw, eye blinks and head rotation directly.
 */
export function applyFaceToProcedural(
  head: THREE.Group,
  jaw: THREE.Object3D | null,
  eyeL: THREE.Object3D | null,
  eyeR: THREE.Object3D | null,
  frame: FaceFrame,
  lerp = 0.4,
): void {
  const bs = frame.blendshapes

  if (jaw) {
    const open = clamp01(bs['jawOpen'] ?? 0)
    jaw.scale.y += (0.4 + open * 1.4 - jaw.scale.y) * lerp
    jaw.position.y += (-0.18 - open * 0.18 - jaw.position.y) * lerp
  }
  if (eyeL) {
    const blink = 1 - lidShut(bs['eyeBlinkLeft'] ?? 0)
    eyeL.scale.y += (blink - eyeL.scale.y) * lerp
  }
  if (eyeR) {
    const blink = 1 - lidShut(bs['eyeBlinkRight'] ?? 0)
    eyeR.scale.y += (blink - eyeR.scale.y) * lerp
  }

  if (frame.matrix && frame.matrix.length >= 16) {
    _matrix.fromArray(frame.matrix)
    _matrix.decompose(_pos, _quat, _scale)
    _euler.setFromQuaternion(_quat, 'YXZ')
    _target.setFromEuler(_targetEuler.set(_euler.x * 0.6, -_euler.y * 0.6, -_euler.z * 0.6, 'YXZ'))
    head.quaternion.slerp(_target, lerp)
  }
}
