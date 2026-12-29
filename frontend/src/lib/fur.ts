import * as THREE from 'three'
import { computeFaceFrame, meshCentroid, type FaceLandmarks } from './face-frame'

export const FUR_NAME = 'GR3D_Fur'
const LAYERS = 28

/**
 * Pelo de verdade por cima da pele pintada: a mesma pele repetida em camadas cada vez mais altas, e em cada uma só
 * sobra a seção dos fios. Só desenho: a malha, os pontos e o arquivo do personagem não mudam. Chamar com o rosto montado.
 */
export function growFur(mesh: THREE.Mesh, lm: FaceLandmarks | undefined, on: boolean | undefined): void {
  const old = mesh.getObjectByName(FUR_NAME) as THREE.Mesh | undefined
  old?.geometry.dispose()
  ;(old?.material as THREE.Material | undefined)?.dispose()
  old?.removeFromParent()
  const skin = [mesh.material].flat()[0] as THREE.MeshStandardMaterial
  if (!on || !lm || !skin?.isMeshStandardMaterial) return
  const geometry = mesh.geometry
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals()
  const long = furLength(geometry, lm)
  const coat = furred(geometry, long)
  if (!coat) return

  const { fwd, up } = computeFaceFrame(lm, meshCentroid(geometry.getAttribute('position') as THREE.BufferAttribute))
  const apart = eyesApart(lm)
  const nose = noseOf(lm)
  const uniforms = {
    uFurLayers: { value: LAYERS }, uFurLong: { value: 0.15 * apart }, uFurFine: { value: 68 / apart },
    // De onde o pelo penteia para fora: um pouco acima do nariz e atrás dele, como no gato.
    uFurFrom: { value: nose.addScaledVector(up, 0.35 * apart).addScaledVector(fwd, -0.1 * apart) },
  }
  const material = skin.clone()
  material.color = skin.color // a cor escolhida no Estúdio vale para os dois
  material.side = THREE.FrontSide
  material.roughness = Math.max(skin.roughness, 0.75)
  material.alphaToCoverage = true
  // A beirada do fio mistura com o que está atrás sem furar o fundo transparente da transmissão.
  material.blending = THREE.CustomBlending
  material.blendSrc = THREE.SrcAlphaFactor
  material.blendDst = THREE.OneMinusSrcAlphaFactor
  material.blendSrcAlpha = THREE.OneFactor
  material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', `attribute float furLong;
uniform float uFurLong;
uniform float uFurLayers;
uniform vec3 uFurFrom;
varying float vFurLong;
varying float vFurUp;
varying vec3 vFurRoot;
void main() {`)
      .replace('#include <morphtarget_vertex>', `#include <morphtarget_vertex>
vFurLong = furLong;
vFurUp = float(gl_InstanceID + 1) / uFurLayers;
vFurRoot = position;
vec3 furOut = normalize(normal);
vec3 furAway = normalize(position - uFurFrom);
transformed += (furOut * vFurUp * 0.45 + (furAway - furOut * dot(furAway, furOut)) * vFurUp * vFurUp * 1.3) * uFurLong * furLong;`)
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `uniform float uFurFine;
varying float vFurLong;
varying float vFurUp;
varying vec3 vFurRoot;
vec3 furDice(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
void main() {`)
      .replace('#include <map_fragment>', `#include <map_fragment>
vec3 furAt = vFurRoot * uFurFine;
vec3 furCell = floor(furAt - 0.5);
float furNear = 9.0;
vec3 furOwn = vec3(0.0);
for (int x = 0; x <= 1; x++) for (int y = 0; y <= 1; y++) for (int z = 0; z <= 1; z++) {
  vec3 c = furCell + vec3(x, y, z);
  float d = distance(furAt, c + 0.2 + 0.6 * furDice(c + 100.0));
  if (d < furNear) { furNear = d; furOwn = furDice(c + 7.0); }
}
float furSoft = fwidth(furNear);
if (vFurLong < 0.03 || vFurUp > 0.55 + 0.45 * furOwn.x) discard;
float furEdge = 0.66 * (1.0 - 0.85 * vFurUp);
diffuseColor.a = 1.0 - smoothstep(furEdge - furSoft, furEdge + 0.001, furNear);
if (diffuseColor.a < 0.05) discard;
// Pelo curto não faz sombra na raiz: no focinho ela virava pontinhos.
diffuseColor.rgb *= mix(1.0, (0.68 + 0.62 * vFurUp) * (0.85 + 0.3 * furOwn.y), smoothstep(0.35, 0.9, vFurLong));`)
  }
  material.customProgramCacheKey = () => 'fur' + material.onBeforeCompile // com e sem o pescoço dobrado são desenhos diferentes

  const fur = new THREE.Mesh(coat, material)
  fur.name = FUR_NAME
  fur.frustumCulled = false
  fur.raycast = () => {}
  fur.userData.layers = uniforms.uFurLayers
  // Começa na mesma expressão em que a pele está agora.
  fur.morphTargetInfluences = mesh.morphTargetInfluences?.slice()
  fur.morphTargetDictionary = { ...mesh.morphTargetDictionary }
  mesh.add(fur)
}

/**
 * Quadro lento: o mesmo pelo com metade das camadas e, se ainda não der, sem pelo. Só desce, para não ficar piscando.
 * ponytail: dois degraus fixos (28, 14, nada); com 7 os fios viram degraus de perto.
 */
export function thinFur(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (o.name !== FUR_NAME || !o.visible) return
    const g = (o as THREE.Mesh).geometry as THREE.InstancedBufferGeometry
    if (g.instanceCount > LAYERS / 2) (o.userData.layers as { value: number }).value = g.instanceCount = LAYERS / 2
    else o.visible = false
  })
}

/** O arquivo exportado leva a pele, não as camadas: noutro programa elas virariam cascas maciças. */
export async function shorn<T>(root: THREE.Object3D, work: () => T | Promise<T>): Promise<T> {
  const coats: [THREE.Object3D, THREE.Object3D][] = []
  root.traverse((o) => { if (o.name === FUR_NAME && o.parent) coats.push([o.parent, o]) })
  for (const [, coat] of coats) coat.removeFromParent()
  try { return await work() } finally { for (const [skin, coat] of coats) skin.add(coat) }
}

const v = (p: [number, number, number]) => new THREE.Vector3(...p)
const eyesApart = (lm: FaceLandmarks) => v(lm.eyeLeft).distanceTo(v(lm.eyeRight))
const noseOf = (lm: FaceLandmarks) => v(lm.upperLip).lerp(v(lm.eyeLeft).add(v(lm.eyeRight)).multiplyScalar(0.5), 0.3)

/** Comprimento do pelo em cada vértice, de 0 (olho, lábio, nariz, roupa) a 1. */
export function furLength(geometry: THREE.BufferGeometry, lm: FaceLandmarks): Float32Array {
  const pos = geometry.getAttribute('position')
  const { right, up, fwd } = computeFaceFrame(lm, meshCentroid(geometry.getAttribute('position') as THREE.BufferAttribute))
  const apart = eyesApart(lm)
  const [eyeL, eyeR, upper, lower] = [lm.eyeLeft, lm.eyeRight, lm.upperLip, lm.lowerLip].map(v)
  const nose = noseOf(lm)
  const lips = [lm.mouthLeft, lm.mouthRight].flatMap((c) => [new THREE.Line3(v(c), upper), new THREE.Line3(v(c), lower)])
  const mid = v(lm.mouthLeft).lerp(v(lm.mouthRight), 0.5)
  const ease = (x: number) => THREE.MathUtils.smoothstep(x, 0, 1)
  const [p, d, foot] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  const out = new Float32Array(pos.count)
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i)
    // Abaixo da boca só o queixo tem pelo: ao lado e atrás dele já é gola, lenço ou armadura.
    const drop = d.copy(p).sub(lower).dot(up) / apart
    const chin = ease((0.5 - Math.abs(d.copy(p).sub(mid).dot(right)) / apart) / 0.12) * ease((drop + 0.42) / 0.1) * ease((d.copy(p).sub(lower).dot(fwd) / apart + 0.35) / 0.12)
    const head = Math.max(ease((drop - 0.1) / 0.15), chin) * ease((d.copy(p).sub(eyeL).dot(fwd) / apart + 1.7) / 0.3)
    if (!head) continue
    const eye = Math.min(p.distanceTo(eyeL), p.distanceTo(eyeR)) / apart
    const lip = Math.min(...lips.map((l) => l.closestPointToPoint(p, true, foot).distanceTo(p))) / apart
    d.copy(p).sub(nose)
    const tip = Math.hypot(d.dot(right), 1.2 * d.dot(up)) / apart
    out[i] = head * (d.copy(p).sub(eyeL).dot(up) > 0.12 * apart ? ease((eye - 0.14) / 0.08) : ease((eye - 0.2) / 0.22)) * ease((lip - 0.05) / 0.15) * ease((tip - 0.2) / 0.25) * (0.6 + 0.4 * ease((tip - 0.5) / 0.9)) // curto no focinho, cheio na bochecha
  }
  return out
}

/** Só os triângulos com pelo, com os movimentos do rosto, repetidos uma vez por camada. */
function furred(geometry: THREE.BufferGeometry, long: Float32Array): THREE.InstancedBufferGeometry | null {
  const index = geometry.index
  const count = index ? index.count : long.length
  const at = (i: number) => (index ? index.getX(i) : i)
  const seat = new Map<number, number>()
  const corners: number[] = []
  for (let t = 0; t + 2 < count; t += 3) {
    const tri = [at(t), at(t + 1), at(t + 2)]
    if (Math.max(...tri.map((i) => long[i])) < 0.03) continue
    for (const i of tri) {
      if (!seat.has(i)) seat.set(i, seat.size)
      corners.push(seat.get(i)!)
    }
  }
  if (!corners.length) return null
  const kept = [...seat.keys()]
  const pick = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
    const out = new Float32Array(kept.length * a.itemSize)
    kept.forEach((i, k) => { for (let c = 0; c < a.itemSize; c++) out[k * a.itemSize + c] = a.getComponent(i, c) })
    const made = new THREE.BufferAttribute(out, a.itemSize)
    made.name = a.name
    return made
  }
  const g = new THREE.InstancedBufferGeometry()
  for (const [name, a] of Object.entries(geometry.attributes)) g.setAttribute(name, pick(a))
  for (const [name, list] of Object.entries(geometry.morphAttributes)) (g.morphAttributes as Record<string, THREE.BufferAttribute[]>)[name] = list!.map(pick)
  g.morphTargetsRelative = geometry.morphTargetsRelative
  g.setAttribute('furLong', new THREE.BufferAttribute(Float32Array.from(kept, (i) => long[i]), 1))
  g.setIndex(corners)
  g.instanceCount = LAYERS
  return g
}
