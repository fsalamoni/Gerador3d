/**
 * AvatarCanvas — renders the avatar and is driven by face-tracking frames.
 *
 * Supports three model sources:
 *  - VRM  (.vrm)  → full expression + head-pose retargeting (perfect-sync style)
 *  - GLB  (.glb)  → head pose + ARKit morphs (native or procedurally generated)
 *  - none         → a procedural head that reacts to jaw/blink/pose (demo)
 *
 * Parent calls `applyFrame()` (via ref) on every tracking result; the render
 * loop smooths and applies the latest frame.
 *
 * Interactive mode (`interactive`) adds orbit controls + click-to-pick, used by
 * the facial-rig flow: the user marks eyes/mouth/jaw on the model and we
 * synthesize ARKit blendshapes on the fly ({@link applyRecipe}), so
 * even creatures and template-less generated meshes get working expressions.
 */
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm'
import type { FaceFrame } from '../lib/face-tracking'
import { applyFaceToProcedural, applyFaceToVrm, applyFaceToGlbMorphs, headLerp, renderLerp } from '../lib/avatar-mapping'
import { computeFaceFrame, faceYaw, isSnout, lipsFromCorners, restBoxes, type FaceLandmarks } from '../lib/face-frame'
import {
  applyEyeShine,
  applyRecipe,
  backgroundCss,
  DEFAULT_LIVE,
  type AvatarLive,
  loadRecipe,
  saveWhole,
  DEFAULT_VIEW,
  VIEW_REACH,
  modelMeshes,
  standardMaterials,
  tintRecipe,
  type AvatarLook,
  type AvatarRecipe,
  type AvatarView,
} from '../lib/avatar-recipe'
import { IS_LOCAL } from '../lib/runtime'
import { estimateFaceLandmarks } from '../lib/face-landmark-estimate'
import { detectFaceLandmarks } from '../lib/face-landmark-detect'
import { undoDefaultMetal } from '../lib/gltf-metal'
import { bakeSkinnedMeshes } from '../lib/bake-skinned'
import { addMissingNormals } from '../lib/smooth-normals'
import { install, sourceGeometry, uncut } from '../lib/face-rig'
import { applyRecipeOffthread } from '../lib/rig-offthread'
import { readTexels } from '../lib/muzzle-rig'
import { headAcross, wearWhole, wholeFace, wholeOf } from '../lib/whole-head'
import { thinFur } from '../lib/fur'
import { bendNeck, neckAtRest, turnAtNeck, type NeckBend } from '../lib/neck-bend'
import type { Bounds3 } from '../lib/copilot-client'
import { convertModelLocal } from '../lib/local-api'
import { exportGlb, exportVrm, exportObj, exportUsdz, EXPORTED_MESH_NAME, type VrmMeta } from '../lib/avatar-export'

/** A surface point picked by clicking the model, in world + mesh-local space. */
export interface PickHit {
  world: [number, number, number]
  local: [number, number, number]
}

export interface AvatarCanvasHandle {
  applyFrame: (frame: FaceFrame) => void
  /** Arm one-shot pick mode; resolves on the next click on the model. */
  pickPoint: () => Promise<PickHit | null>
  cancelPick: () => void
  addMarker: (world: [number, number, number], color?: number) => void
  clearMarkers: () => void
  /** Redraw all markers from mesh-local positions (used to edit landmarks). */
  setMarkers: (points: { local: [number, number, number]; color?: number }[]) => void
  /** Finds the face on the model (same detector as the webcam). `detected: false`
   * = it saw no face and the points are only a guess from proportions. */
  guessLandmarks: () => Promise<{ landmarks: FaceLandmarks; detected: boolean; iris?: string; sclera?: string; beak?: boolean; presetId?: string; look?: AvatarLook } | null>
  /** Meio dos lábios de cima e de baixo, na superfície do modelo, a partir dos dois olhos e
   * dos dois cantos da boca já marcados. Poupa dois cliques em criaturas, onde o detector
   * de rosto não funciona. O rig depois acha a linha exata entre os lábios. */
  lipsFromCorners: (m: Pick<FaceLandmarks, 'eyeLeft' | 'eyeRight' | 'mouthLeft' | 'mouthRight'>) =>
    Pick<FaceLandmarks, 'upperLip' | 'lowerLip'> | null
  /** Build the whole recipe (morphs + mouth/eyes/hair + colours) on the face
   * mesh. Same path the /obs view uses on load. Throws if no mesh. */
  buildFaceRig: (recipe: AvatarRecipe) => Promise<string[]>
  /** Em que cabeça estão os pontos marcados agora (vai na receita, junto deles). */
  headWhole: () => FaceLandmarks['whole']
  /** Apply only the recipe's colours (cheap, for live editing). */
  tintFaceRig: (recipe: AvatarRecipe) => void
  /** Enquadramento (aproximar e deslocar), na hora; quem chama guarda na receita. */
  setView: (view: AvatarView) => void
  /** Ajustes ao vivo (alcance da piscada e da boca, brilho do olho, fundo). */
  setLive: (live: AvatarLive) => void
  /** Index of the current face mesh, to store in the recipe. */
  getFaceMeshIndex: () => number | undefined
  /** Whether a riggable mesh (with vertices) is loaded. */
  hasRiggableMesh: () => boolean
  /** Whether the loaded mesh already exposes ARKit-named morphs. */
  hasArkitMorphs: () => boolean
  /** Preview a single morph (0..1) with the camera off. */
  previewMorph: (name: string, value: number) => void
  clearPreview: () => void
  /** Bake the rigged avatar to a downloadable file (.glb keeps the whole model;
   * .vrm wraps the face mesh with a humanoid skeleton + VRM blendshapes). */
  exportAvatar: (format: 'glb' | 'vrm' | 'obj' | 'usdz' | 'fbx', meta?: VrmMeta) => Promise<ArrayBuffer>
  /** Current face-material values (to seed the material editor), or null. */
  getMaterialInfo: () => { color: string; metalness: number; roughness: number } | null
  /** Geometry-local bounds of the face mesh (for the copilot 2D→3D mapping). */
  getMeshBounds: () => Bounds3 | null
  /** Snap front-plane landmarks onto the real surface (raycast; keeps the input
   * point if the ray misses). Used to ground copilot/2D suggestions. */
  snapLandmarksToSurface: (lm: FaceLandmarks) => FaceLandmarks
}

interface Props {
  modelUrl?: string
  /** "vrm" | "glb"; inferred from the URL extension when omitted. */
  modelKind?: 'vrm' | 'glb'
  transparent?: boolean
  /** Enable orbit controls + click-to-pick (facial-rig flow). */
  interactive?: boolean
  /** Recipe to apply on load; omitted = the one saved for this model. */
  recipe?: AvatarRecipe | null
  /** Com isto, o personagem fica escondido até estar montado, com os shaders compilados fora do laço
   * de desenho, e então aparece de uma vez, com a cabeça inteira no quadro. `false`: não abriu.
   * Usado pela mesa, onde ninguém ajusta a câmera e o quadro de cada jogador muda de formato. */
  onReady?: (ok: boolean) => void
  /** O personagem ganhou a cabeça inteira ao abrir (um lado veio liso) e a receita dele mudou. Sem isto, vale só nesta tela. */
  onWhole?: () => void
  className?: string
}

const ARKIT_HINT = ['jawOpen', 'mouthSmileLeft', 'eyeBlinkLeft', 'mouthFunnel']

function findLargestMesh(root: THREE.Object3D): THREE.Mesh | null {
  let best: THREE.Mesh | null = null
  let bestN = 0
  root.traverse((o) => {
    const m = o as THREE.Mesh
    const pos = m.isMesh ? (m.geometry as THREE.BufferGeometry)?.getAttribute('position') : null
    if (pos && pos.count > bestN) {
      bestN = pos.count
      best = m
    }
  })
  return best
}

/** Dispose every geometry, material and texture under `root` (free GPU memory). */
function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh
    ;(m.geometry as THREE.BufferGeometry | undefined)?.dispose?.()
    const mat = m.material as THREE.Material | THREE.Material[] | undefined
    if (!mat) return
    for (const mm of Array.isArray(mat) ? mat : [mat]) {
      for (const k in mm) {
        const v = (mm as unknown as Record<string, unknown>)[k]
        if (v && (v as THREE.Texture).isTexture) (v as THREE.Texture).dispose()
      }
      mm.dispose?.()
    }
  })
}

function meshHasArkitMorphs(root: THREE.Object3D): boolean {
  let has = false
  root.traverse((o) => {
    const dict = (o as THREE.Mesh).morphTargetDictionary
    if (dict && ARKIT_HINT.some((k) => k in dict)) has = true
  })
  return has
}

const AvatarCanvas = forwardRef<AvatarCanvasHandle, Props>(function AvatarCanvas(
  { modelUrl, modelKind, transparent = false, interactive = false, recipe, onReady, onWhole, className = '' },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [restarts, setRestarts] = useState(0)
  const frameRef = useRef<FaceFrame | null>(null)
  const recipeRef = useRef(recipe)
  recipeRef.current = recipe
  const onReadyRef = useRef(onReady)
  const viewRef = useRef(DEFAULT_VIEW)
  const [building, setBuilding] = useState(false)
  const liveRef = useRef<AvatarLive>(DEFAULT_LIVE)
  const relookRef = useRef<(() => void) | null>(null)
  const refitRef = useRef<(() => void) | null>(null)
  /** Depois de montar o rosto: ombros parados e quadro no lugar. */
  const settleRef = useRef<((mesh: THREE.Mesh, lm: FaceLandmarks) => void) | null>(null)
  onReadyRef.current = onReady
  const onWholeRef = useRef(onWhole)
  onWholeRef.current = onWhole

  // Shared three state (assigned in the effect, read by the handle methods).
  const sceneRef = useRef<THREE.Scene | null>(null)
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null)
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null)
  const rootRef = useRef<THREE.Object3D | null>(null) // vrm.scene or glbRoot
  const faceMeshRef = useRef<THREE.Mesh | null>(null)
  const neckRef = useRef<NeckBend | null>(null)
  const baseTurnRef = useRef(new THREE.Quaternion()) // giro que põe o rosto de frente (modelo que olha de lado)
  const facesBackRef = useRef(false) // modelo de origem é VRM 0.x (olha para −Z)
  const markersRef = useRef<THREE.Group | null>(null)
  const raycasterRef = useRef(new THREE.Raycaster())
  const pickResolveRef = useRef<((hit: PickHit | null) => void) | null>(null)
  const previewRef = useRef<{ name: string; value: number } | null>(null)

  useImperativeHandle(ref, () => ({
    applyFrame: (frame: FaceFrame) => {
      frameRef.current = frame
    },
    pickPoint: () =>
      new Promise<PickHit | null>((resolve) => {
        pickResolveRef.current?.(null) // cancel any pending pick
        pickResolveRef.current = resolve
      }),
    cancelPick: () => {
      pickResolveRef.current?.(null)
      pickResolveRef.current = null
    },
    addMarker: (world, color = 0x34d399) => {
      const group = markersRef.current
      if (!group) return
      group.add(makeMarker(world, color, markerRadius(rootRef.current)))
    },
    clearMarkers: () => {
      const group = markersRef.current
      if (!group) return
      for (const c of [...group.children]) { disposeObject3D(c); group.remove(c) }
    },
    setMarkers: (points) => {
      const group = markersRef.current
      const mesh = faceMeshRef.current
      if (!group) return
      for (const c of [...group.children]) { disposeObject3D(c); group.remove(c) }
      if (!mesh) return
      mesh.updateWorldMatrix(true, false)
      const r = markerRadius(rootRef.current)
      const v = new THREE.Vector3()
      for (const p of points) {
        v.set(p.local[0], p.local[1], p.local[2])
        mesh.localToWorld(v)
        const marker = makeMarker([v.x, v.y, v.z], p.color ?? 0x34d399, r)
        marker.userData.local = new THREE.Vector3(...p.local)
        group.add(marker)
      }
    },
    lipsFromCorners: (m) => {
      const mesh = faceMeshRef.current
      mesh?.updateWorldMatrix(true, false)
      return mesh ? lipsFromCorners(uncut(mesh), sourceGeometry(mesh), m) : null
    },
    guessLandmarks: async () => {
      const mesh = faceMeshRef.current
      const root = rootRef.current
      if (!mesh || !root) return null
      // O modelo de frente para a câmera, sem o giro que a cabeça tenha agora.
      root.updateWorldMatrix(true, true)
      const upright = (m: THREE.Mesh) => new THREE.Matrix4().makeRotationY(facesBackRef.current ? Math.PI : 0)
        .multiply(root.matrixWorld.clone().invert()).multiply(m.matrixWorld)
      const seen: { iris?: string; sclera?: string; beak?: boolean } = {}
      // Espécie, óculos e dentes, para nascer pronto. Ave já vem do detector. Falhou, fica Humano, como antes.
      const traits = async (m: THREE.Mesh, face: FaceLandmarks) => (IS_LOCAL && !seen.beak ? import('../lib/creature-face').then(async (c) => {
        const known = await c.creatureTraits(sourceGeometry(m), m.material, upright(m), face)
        // Raposa que o detector de gente aceitou: a boca de gente mal abria no focinho. É bicho, valem os pontos de bicho.
        const creature = known.presetId && face.points ? await c.creatureFace(sourceGeometry(m), m.material, upright(m)) : null
        return { ...known, ...(creature && { landmarks: creature }) }
      }).catch(() => ({})) : {})
      const face = async (m: THREE.Mesh, found: FaceLandmarks, others?: boolean) => {
        const got = { landmarks: found, detected: true, ...seen, ...await traits(m, found) }
        const kept = wholeOf(m)
        if (kept) return { ...got, landmarks: { ...got.landmarks, whole: kept } }
        // Um lado da cabeça sem pintura: ela fica inteira na tela, e o rosto é procurado de novo, agora de frente e com os dois lados.
        // Quem a desfez e manda achar o rosto outra vez a tem de volta.
        const geo = sourceGeometry(m)
        const made = !Array.isArray(m.material) && wholeFace(geo, got.landmarks, readTexels(m.material as THREE.MeshStandardMaterial, 1024))
        if (!made) return got
        const whole = wearWhole(m, geo, made.whole)
        install(m, whole, whole) // o rosto montado na outra cabeça sai
        const again = await detectFaceLandmarks(m, whole, upright(m), seen, others)
        if (!again) return { ...got, landmarks: made }
        const next = { landmarks: again, detected: true, ...seen, ...await traits(m, again) }
        return { ...next, landmarks: { ...next.landmarks, whole: made.whole } }
      }
      // Personagem em várias peças: o rosto pode não estar na maior (que costuma ser a roupa).
      // Primeiro cada peça como o arquivo a traz, da maior para a menor; só depois as outras posições.
      const count = (m: THREE.Mesh) => sourceGeometry(m).getAttribute('position')?.count ?? 0
      const pieces = [mesh, ...modelMeshes(root).filter((m) => m !== mesh).sort((a, b) => count(b) - count(a)).slice(0, 7)]
      for (const piece of pieces.length > 1 ? pieces : []) {
        const found = await detectFaceLandmarks(piece, sourceGeometry(piece), upright(piece), seen, false)
        if (!found) continue
        faceMeshRef.current = piece
        return face(piece, found, false)
      }
      const found = await detectFaceLandmarks(mesh, sourceGeometry(mesh), upright(mesh), seen)
      if (found) return face(mesh, found)
      const guess = (landmarks: FaceLandmarks) => ({ landmarks, detected: false })
      // Geometry-based estimate: snaps to the real surface + mirrors L/R, so it
      // works on stylized/drawn humanoids too. Falls back to a bbox guess.
      const estimated = estimateFaceLandmarks(uncut(mesh))
      if (estimated) return guess(estimated)
      const geo = sourceGeometry(mesh)
      geo.computeBoundingBox()
      const bb = geo.boundingBox
      if (!bb) return null
      const size = new THREE.Vector3()
      bb.getSize(size)
      const w = size.x || 1
      const hh = size.y || 1
      const cx = (bb.min.x + bb.max.x) / 2
      const zf = bb.max.z // assume +Z é a frente do rosto (o usuário ajusta se não for)
      const Y = (f: number) => bb.min.y + hh * f
      return guess({
        eyeLeft: [cx - w * 0.18, Y(0.66), zf],
        eyeRight: [cx + w * 0.18, Y(0.66), zf],
        mouthLeft: [cx - w * 0.11, Y(0.4), zf],
        mouthRight: [cx + w * 0.11, Y(0.4), zf],
        upperLip: [cx, Y(0.44), zf],
        lowerLip: [cx, Y(0.36), zf],
        browLeft: [cx - w * 0.18, Y(0.74), zf],
        browRight: [cx + w * 0.18, Y(0.74), zf],
        jaw: [cx, Y(0.22), zf],
      })
    },
    buildFaceRig: async (r) => {
      const mesh = faceMeshRef.current
      if (!mesh) throw new Error('Nenhuma malha de rosto carregada.')
      // Fora da tela principal, como no /obs: montar um personagem pesado travava o Estúdio por segundos.
      await applyRecipeOffthread(mesh, r)
      const names = Object.keys(mesh.morphTargetDictionary ?? {})
      relookRef.current?.() // os globos são novos: o brilho escolhido volta
      const root = rootRef.current
      if (root) {
        if (neckRef.current) neckAtRest(root, neckRef.current)
        turnToCamera(root, mesh, r.landmarks, baseTurnRef.current)
        if (r.landmarks) settleRef.current?.(mesh, r.landmarks)
      }
      return names
    },
    headWhole: () => (faceMeshRef.current ? wholeOf(faceMeshRef.current) : undefined),
    tintFaceRig: (r) => {
      if (faceMeshRef.current) tintRecipe(faceMeshRef.current, r)
    },
    setView: (v) => {
      viewRef.current = v
      refitRef.current?.()
    },
    setLive: (l) => {
      liveRef.current = l
      relookRef.current?.()
    },
    getFaceMeshIndex: () => {
      const root = rootRef.current
      const i = root && faceMeshRef.current ? modelMeshes(root).indexOf(faceMeshRef.current) : -1
      return i >= 0 ? i : undefined
    },
    hasRiggableMesh: () => Boolean(faceMeshRef.current),
    hasArkitMorphs: () => (rootRef.current ? meshHasArkitMorphs(rootRef.current) : false),
    previewMorph: (name, value) => {
      previewRef.current = { name, value }
      // Drive the morph wherever it exists across the face subtree (the face
      // mesh itself + any generated mouth/eye anatomy children).
      faceMeshRef.current?.traverse((o) => {
        const m = o as THREE.Mesh
        if (m.morphTargetDictionary && name in m.morphTargetDictionary && m.morphTargetInfluences) {
          m.morphTargetInfluences[m.morphTargetDictionary[name]] = value
        }
      })
    },
    clearPreview: () => {
      previewRef.current = null
      faceMeshRef.current?.traverse((o) => {
        const inf = (o as THREE.Mesh).morphTargetInfluences
        if (inf) inf.fill(0)
      })
    },
    exportAvatar: (format, meta) => {
      if (format === 'vrm') {
        const mesh = faceMeshRef.current
        if (!mesh) return Promise.reject(new Error('Sem malha de rosto para exportar.'))
        // Neutralize any preview weights so the rest pose is exported.
        if (mesh.morphTargetInfluences) mesh.morphTargetInfluences.fill(0)
        return exportVrm(mesh, meta ?? {}, facesBackRef.current)
      }
      const root = rootRef.current
      if (!root) return Promise.reject(new Error('Sem modelo para exportar.'))
      // Export at rest pose for static formats.
      faceMeshRef.current?.traverse((o) => {
        const inf = (o as THREE.Mesh).morphTargetInfluences
        if (inf) inf.fill(0)
      })
      if (format === 'obj') return Promise.resolve(exportObj(root))
      if (format === 'usdz') return exportUsdz(root)
      if (format === 'fbx') {
        // FBX/OBJ via the embedded Blender (desktop only): GLB → Blender → FBX.
        return exportGlb(root).then((glb) => convertModelLocal(glb, 'fbx'))
      }
      return exportGlb(root)
    },
    getMaterialInfo: () => {
      const mat = faceMeshRef.current && standardMaterials(faceMeshRef.current)[0]
      if (!mat) return null
      return {
        color: '#' + mat.color.getHexString(THREE.SRGBColorSpace),
        metalness: mat.metalness,
        roughness: mat.roughness,
      }
    },
    getMeshBounds: () => {
      const mesh = faceMeshRef.current
      const geo = mesh?.geometry as THREE.BufferGeometry | undefined
      if (!geo) return null
      if (!geo.boundingBox) geo.computeBoundingBox()
      const bb = geo.boundingBox
      if (!bb) return null
      return {
        min: { x: bb.min.x, y: bb.min.y, z: bb.min.z },
        max: { x: bb.max.x, y: bb.max.y, z: bb.max.z },
      }
    },
    snapLandmarksToSurface: (lm) => {
      const mesh = faceMeshRef.current
      const geo = mesh?.geometry as THREE.BufferGeometry | undefined
      if (!mesh || !geo) return lm
      mesh.updateWorldMatrix(true, false)
      if (!geo.boundingBox) geo.computeBoundingBox()
      const bb = geo.boundingBox
      if (!bb) return lm
      const depth = bb.max.z - bb.min.z
      const rc = raycasterRef.current
      const quat = mesh.getWorldQuaternion(new THREE.Quaternion())
      // Cast from in front of the face plane (+z) straight back (−z, local).
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(quat).normalize()
      const whole = uncut(mesh)
      const snap = (p: [number, number, number]): [number, number, number] => {
        const origin = mesh.localToWorld(new THREE.Vector3(p[0], p[1], bb.max.z + depth * 0.5 + 1e-3))
        rc.set(origin, dir)
        const hits = rc.intersectObject(whole, false)
        if (!hits.length) return p
        const l = mesh.worldToLocal(hits[0].point.clone())
        return [l.x, l.y, l.z]
      }
      const out: FaceLandmarks = {
        eyeLeft: snap(lm.eyeLeft), eyeRight: snap(lm.eyeRight),
        mouthLeft: snap(lm.mouthLeft), mouthRight: snap(lm.mouthRight),
        upperLip: snap(lm.upperLip), lowerLip: snap(lm.lowerLip),
      }
      if (lm.browLeft) out.browLeft = snap(lm.browLeft)
      if (lm.browRight) out.browRight = snap(lm.browRight)
      if (lm.jaw) out.jaw = snap(lm.jaw)
      return out
    },
  }))

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const width = container.clientWidth
    const height = container.clientHeight

    const scene = new THREE.Scene()
    sceneRef.current = scene
    if (!transparent) scene.background = new THREE.Color(0x0b1020)

    const camera = new THREE.PerspectiveCamera(30, width / height, 0.1, 100)
    cameraRef.current = camera

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(width, height)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    if (transparent) renderer.setClearColor(0x000000, 0)
    container.appendChild(renderer.domElement)
    rendererRef.current = renderer

    // Luz de estúdio: um ambiente refletido (sala neutra do three.js, calculado uma vez aqui, nada
    // por quadro) dá reflexo a olhos, dentes e pele; a luz principal vem de cima e de lado para
    // modelar o rosto, e uma contraluz fraca destaca o contorno. O tom "neutro" (Khronos PBR
    // Neutral) segura os estouros de branco sem lavar as cores do personagem.
    renderer.toneMapping = THREE.NeutralToneMapping
    const pmrem = new THREE.PMREMGenerator(renderer)
    const room = new RoomEnvironment()
    scene.environment = pmrem.fromScene(room, 0.04).texture
    scene.environmentIntensity = 0.3
    room.dispose()
    pmrem.dispose()
    const hemi = new THREE.HemisphereLight(0xffffff, 0x444455, 0.15)
    scene.add(hemi)
    /** As luzes giram com a câmera: girar o personagem não muda de que lado ele é iluminado. */
    const lamps = new THREE.Group()
    scene.add(lamps)
    const key = new THREE.DirectionalLight(0xfff4e8, 1.35)
    key.position.set(1.2, 1.6, 2)
    lamps.add(key)
    const rim = new THREE.DirectionalLight(0xdfe8ff, 0.4)
    rim.position.set(-1.5, 1, -2)
    lamps.add(rim)

    const markers = new THREE.Group()
    scene.add(markers)
    markersRef.current = markers

    let controls: OrbitControls | null = null

    // Refs to the active model state
    let vrm: VRM | null = null
    let glbRoot: THREE.Object3D | null = null
    let proceduralHead: THREE.Group | null = null
    let jaw: THREE.Object3D | null = null
    let eyeL: THREE.Object3D | null = null
    let eyeR: THREE.Object3D | null = null
    let disposed = false
    facesBackRef.current = false
    baseTurnRef.current.identity()

    const kind: 'vrm' | 'glb' | 'none' = !modelUrl
      ? 'none'
      : (modelKind ?? (modelUrl.toLowerCase().endsWith('.vrm') ? 'vrm' : 'glb'))

    function setHeadCam(y: number, dist: number, turn = 0) {
      // Girar o personagem = dar a volta nele com a câmera e as luzes: a pose da cabeça e o pescoço seguem intocados.
      const a = THREE.MathUtils.degToRad(-turn)
      lamps.rotation.y = scene.environmentRotation.y = a
      camera.position.set(Math.sin(a) * dist, y, Math.cos(a) * dist)
      camera.lookAt(0, y, 0)
      if (controls) {
        controls.target.set(0, y, 0)
        controls.update()
      }
    }

    /** Quanto o quadro precisa mostrar; a distância depende do formato da tela e do enquadramento escolhido. */
    let fit: { y: number; halfH: number; halfW: number } | null = null
    viewRef.current = DEFAULT_VIEW
    liveRef.current = DEFAULT_LIVE
    const plain = scene.background
    /** Fundo e brilho do olho escolhidos: fora do laço, só quando mudam ou o rosto é montado. */
    function applyLook() {
      const css = backgroundCss(liveRef.current.bg)
      container!.style.background = css
      scene.background = css ? null : plain
      if (rootRef.current) applyEyeShine(rootRef.current, liveRef.current)
    }
    relookRef.current = applyLook
    applyLook()
    function applyFit() {
      if (!fit) return
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
      const v = interactive ? DEFAULT_VIEW : viewRef.current // ao marcar pontos, o rosto fica sempre no meio
      const half = Math.max(fit.halfH, fit.halfW / camera.aspect) / v.zoom // meia altura do que aparece
      setHeadCam(fit.y, half / tan, v.turn)
      if (neckRef.current) neckRef.current.body = THREE.MathUtils.degToRad(v.body ?? 0)
      // Desloca a imagem, não a câmera: com a câmera andando, o personagem no canto era visto de lado e de cima, como se estivesse torto.
      const [w, h] = [container!.clientWidth || 1, container!.clientHeight || 1]
      // ponytail: limite fixo; o centro do rosto nunca passa de 0,6 de meia tela. Trocar por um que dependa do zoom se alguém precisar do canto.
      const [x, y] = [THREE.MathUtils.clamp(v.x, -VIEW_REACH, VIEW_REACH), THREE.MathUtils.clamp(v.y, -VIEW_REACH, VIEW_REACH)]
      if (x || y) camera.setViewOffset(w, h, (-x * w) / 2, (y * h) / 2, w, h)
      else camera.clearViewOffset()
    }
    refitRef.current = applyFit
    neckRef.current = null
    /** Base do quadro antes de haver rosto: o quadro nunca corta acima dela. */
    let floor = Infinity
    function settle(mesh: THREE.Mesh, lm: FaceLandmarks) {
      const root = rootRef.current
      if (!root) return
      const bottom = shoulderLine(root, mesh, lm)
      // No VRM quem vira é o osso da cabeça: os ombros já ficam parados.
      if (!vrm) {
        const at = (p: FaceLandmarks['eyeLeft']) => mesh.localToWorld(new THREE.Vector3(...p))
        const spot = { eyes: at(lm.eyeLeft).lerp(at(lm.eyeRight), 0.5), mouth: [lm.mouthLeft, lm.mouthRight, lm.upperLip, lm.lowerLip].map(at) }
        neckRef.current = bendNeck(scene, root, baseTurnRef.current, modelMeshes(root), spot, neckRef.current)
      }
      const next = headFit(root, Math.min(bottom, floor), Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
      // Remontar por um ajuste miúdo não tira a câmera de onde a pessoa a pôs.
      if (fit && Math.abs(next.y - fit.y) + Math.abs(next.halfH - fit.halfH) < 0.03 * fit.halfH) return
      fit = next
      applyFit()
    }
    settleRef.current = settle

    function enableControls(focusY: number) {
      if (!interactive || controls) return
      controls = new OrbitControls(camera, renderer.domElement)
      controls.enableDamping = true
      controls.dampingFactor = 0.08
      controls.target.set(0, focusY, 0)
      controls.update()
    }

    /** After a model loads: pick the face mesh and apply any saved rig. */
    function onModelReady(root: THREE.Object3D) {
      rootRef.current = root
      faceMeshRef.current = findLargestMesh(root)
      const given = recipeRef.current
      let face: [THREE.Mesh, FaceLandmarks] | null = null
      // Escondido até o rosto estar montado: o arquivo cru pode vir de lado e ficava assim na tela (e no OBS) por até 20 s.
      root.visible = false
      setBuilding(true)
      void (given ? Promise.resolve(given) : loadRecipe(modelUrl ?? '')).then(async (saved) => {
        if (!saved) return
        if (saved.view) viewRef.current = saved.view
        if (saved.live) liveRef.current = saved.live
        const mesh = modelMeshes(root)[saved.meshIndex ?? -1] ?? faceMeshRef.current
        if (!mesh) return
        try {
          const whole = await applyRecipeOffthread(mesh, saved, true)
          if (disposed) return
          if (whole) {
            saved = given || !onWholeRef.current ? { ...saved, landmarks: whole } : saveWhole(modelUrl ?? '', saved, whole)
            onWholeRef.current?.()
          }
          faceMeshRef.current = mesh
          turnToCamera(root, mesh, saved.landmarks, baseTurnRef.current)
          if (saved.landmarks) face = [mesh, saved.landmarks]
        } catch (e) {
          // O avatar ainda acompanha a cabeça; só as expressões ficam de fora.
          console.error('Não foi possível reconstruir o rosto salvo.', e)
        }
      }).catch((e) => console.error(e)).then(async () => {
        if (disposed) return
        setBuilding(false)
        applyLook()
        const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
        const head = vrm?.humanoid?.getRawBoneNode('head')
        const ours = !head || Boolean(root.getObjectByName(EXPORTED_MESH_NAME))
        floor = ours ? camera.position.y - camera.position.z * tan : head.getWorldPosition(new THREE.Vector3()).y - 0.2
        if (face && ours) settle(...face)
        else { fit = headFit(root, floor, tan); applyFit() }
        if (!onReadyRef.current) { root.visible = true; return }
        await renderer.compileAsync(scene, camera).catch(() => {})
        if (disposed) return
        root.visible = true
        renderer.render(scene, camera) // já desenhado quando quem espera o puser na tela
        onReadyRef.current?.(true)
      })
    }

    if (kind === 'none') {
      const built = buildProceduralHead()
      proceduralHead = built.head
      jaw = built.jaw
      eyeL = built.eyeL
      eyeR = built.eyeR
      scene.add(proceduralHead)
      setHeadCam(1.5, 1.7)
      enableControls(1.5)
    } else if (kind === 'vrm') {
      const loader = new GLTFLoader()
      loader.register((parser) => new VRMLoaderPlugin(parser))
      loader.load(
        modelUrl as string,
        (gltf) => {
          if (disposed) return
          undoDefaultMetal(gltf)
          vrm = gltf.userData.vrm as VRM
          facesBackRef.current = vrm.meta?.metaVersion === '0'
          VRMUtils.rotateVRM0(vrm) // só o 0.x olha para −Z; o 1.0 já encara a câmera
          // Um .vrm exportado daqui tem o tamanho do modelo original, não o de um
          // corpo de ~1,6 m: enquadra igual ao GLB de onde ele saiu.
          const ours = Boolean(vrm.scene.getObjectByName(EXPORTED_MESH_NAME))
          if (ours) frameObject(vrm.scene)
          scene.add(vrm.scene)
          setHeadCam(ours ? 1.4 : 1.35, ours ? 2.0 : 1.1)
          enableControls(ours ? 1.4 : 1.35)
          onModelReady(vrm.scene)
        },
        undefined,
        () => fallbackToProcedural(),
      )
    } else {
      const loader = new GLTFLoader()
      loader.load(
        modelUrl as string,
        (gltf) => {
          if (disposed) return
          undoDefaultMetal(gltf)
          glbRoot = gltf.scene
          bakeSkinnedMeshes(glbRoot)
          addMissingNormals(glbRoot)
          glbRoot.traverse((o) => {
            const mesh = o as THREE.Mesh
            if (mesh.isMesh) {
              const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
              mats.forEach((m) => { if (m) (m as THREE.Material).side = THREE.DoubleSide })
            }
          })
          frameObject(glbRoot)
          scene.add(glbRoot)
          setHeadCam(1.4, 2.0)
          enableControls(1.4)
          onModelReady(glbRoot)
        },
        undefined,
        () => fallbackToProcedural(),
      )
    }

    function fallbackToProcedural() {
      if (disposed) return
      const built = buildProceduralHead()
      proceduralHead = built.head
      jaw = built.jaw
      eyeL = built.eyeL
      eyeR = built.eyeR
      scene.add(proceduralHead)
      setHeadCam(1.5, 1.7)
      onReadyRef.current?.(false)
    }

    // ── Click-to-pick (rig flow) ────────────────────────────────────────────
    // We pick on pointer-UP only when there was no drag, so orbiting the model
    // (a drag) never drops a stray marker.
    let downX = 0
    let downY = 0
    function onPointerDown(ev: PointerEvent) {
      downX = ev.clientX
      downY = ev.clientY
    }
    function onPointerUp(ev: PointerEvent) {
      const resolve = pickResolveRef.current
      const root = rootRef.current
      if (!resolve || !root) return
      if (Math.hypot(ev.clientX - downX, ev.clientY - downY) > 6) return // was a drag
      const rect = renderer.domElement.getBoundingClientRect()
      const ndc = new THREE.Vector2(
        ((ev.clientX - rect.left) / rect.width) * 2 - 1,
        -((ev.clientY - rect.top) / rect.height) * 2 + 1,
      )
      raycasterRef.current.setFromCamera(ndc, camera)
      // Só malhas do modelo: remarcar o olho não pode eleger o globo que criamos. E a malha original, sem os
      // cortes e parada: pelo buraco do olho ou pela boca o clique atravessava a cabeça e marcava a nuca.
      const [first] = modelMeshes(root)
        .flatMap((m) => raycasterRef.current.intersectObject(uncut(m), false).slice(0, 1).map((h) => ({ m, h })))
        .sort((a, b) => a.h.distance - b.h.distance)
      if (!first) return
      // Prefer the clicked mesh as the face mesh (handles multi-mesh models).
      const { m: hitMesh, h: hit } = first
      if ((hitMesh.geometry as THREE.BufferGeometry)?.getAttribute('position')) {
        faceMeshRef.current = hitMesh
      }
      // Clique em cima de uma marca fica no lugar dela: no canto da boca de um focinho, a escama da frente tapa o canto e o ponto
      // pulava para ela, sem a pessoa querer mudar nada (draconato vermelho). Só num pulo curto: marca perdida na nuca se conserta.
      const size = hitMesh.localToWorld(new THREE.Vector3(1, 0, 0)).distanceTo(hitMesh.localToWorld(new THREE.Vector3())) * (sourceGeometry(hitMesh).boundingSphere ?? new THREE.Sphere(undefined, 1)).radius
      const marked = markersRef.current?.children.find((m) => {
        if (!m.userData.local) return false
        const at = m.getWorldPosition(new THREE.Vector3())
        const jump = at.distanceTo(hit.point)
        at.project(camera)
        return jump > 0.02 * size && jump < 0.12 * size && Math.hypot((at.x - ndc.x) * rect.width, (at.y - ndc.y) * rect.height) < 8 // 4 px: a tela vai de −1 a 1
      })
      if (marked) marked.getWorldPosition(hit.point)
      const localV = hitMesh.worldToLocal(hit.point.clone())
      pickResolveRef.current = null
      resolve({
        world: [hit.point.x, hit.point.y, hit.point.z],
        local: [localV.x, localV.y, localV.z],
      })
    }
    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    renderer.domElement.addEventListener('pointerup', onPointerUp)
    // Stop the render loop if the GPU context is lost (avoids console spam /
    // wasted work rendering to a dead context).
    const onContextLost = (e: Event) => {
      e.preventDefault()
      cancelAnimationFrame(raf)
    }
    renderer.domElement.addEventListener('webglcontextlost', onContextLost)
    // A placa de vídeo voltou (driver reiniciado): monta tudo de novo. Sem isto o personagem sumia da
    // transmissão até alguém recarregar a fonte do OBS.
    const onContextRestored = () => setRestarts((n) => n + 1)
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored)

    const clock = new THREE.Clock()
    // Reusable temporaries for per-frame head-pose retargeting (no allocation).
    const _poseM = new THREE.Matrix4()
    const _poseQ = new THREE.Quaternion()
    const _poseP = new THREE.Vector3()
    const _poseS = new THREE.Vector3()
    const _poseE = new THREE.Euler()
    const _tmpE = new THREE.Euler()
    const _headTgt = new THREE.Quaternion()
    let raf = 0
    // Tempo de quadro médio dos últimos segundos. Contar quadros lentos seguidos não serve: com 20 ms de trabalho a tela alterna 16 e 33 ms.
    let pace = 1 / 60
    function animate() {
      raf = requestAnimationFrame(animate)
      const delta = clock.getDelta()
      // Placa fraca com vários felinos: o pelo cede antes de a transmissão engasgar. Aba parada (delta enorme) não conta.
      if (delta < 0.25 && glbRoot?.visible) pace += (Math.min(delta, 0.05) - pace) * Math.min(delta, 0.05) / 4
      if (pace > 0.022) { pace = 1 / 60; thinFur(scene) }
      const frame = frameRef.current
      controls?.update()

      if (vrm) {
        // applyFaceToVrm owns BOTH expressions AND head/neck pose (single owner —
        // don't rotate the head bones here too, or the two fight and jitter).
        // Mesmo passo de antes a 60 quadros (0,5), agora igual em qualquer taxa.
        if (frame) applyFaceToVrm(vrm, frame, 1 - Math.exp(-delta / 0.024))
        vrm.update(delta)
        // Also drive raw ARKit morphs directly (works when VRM expression binds
        // are missing, e.g. procedurally-rigged meshes). No-op without them.
        if (frame) applyFaceToGlbMorphs(vrm.scene, frame, renderLerp(delta), liveRef.current)
      } else if (glbRoot && frame) {
        if (frame.matrix && frame.matrix.length >= 16) {
          _poseM.fromArray(frame.matrix)
          _poseM.decompose(_poseP, _poseQ, _poseS)
          _poseE.setFromQuaternion(_poseQ, 'YXZ')
          _headTgt.setFromEuler(_tmpE.set(_poseE.x * 0.55, -_poseE.y * 0.55, -_poseE.z * 0.55, 'YXZ'))
          glbRoot.quaternion.slerp(_headTgt.multiply(baseTurnRef.current), headLerp(delta))
          if (neckRef.current) turnAtNeck(glbRoot, neckRef.current)
        }
        applyFaceToGlbMorphs(glbRoot, frame, renderLerp(delta), liveRef.current)
      } else if (proceduralHead) {
        if (frame) applyFaceToProcedural(proceduralHead, jaw, eyeL, eyeR, frame, 0.4)
      }

      // As marcas seguem o rosto: postas antes de o modelo ser virado para a frente, ficavam soltas no ar.
      const marked = markersRef.current?.children
      if (marked?.length && faceMeshRef.current) {
        faceMeshRef.current.updateWorldMatrix(true, false)
        for (const m of marked) if (m.userData.local) faceMeshRef.current.localToWorld(m.position.copy(m.userData.local))
      }

      renderer.render(scene, camera)
    }
    animate()

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth
      const h = container.clientHeight
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      if (!controls) applyFit() // com os controles de girar, quem manda na câmera é a pessoa
      renderer.setSize(w, h)
      renderer.render(scene, camera) // mudar o tamanho apaga o desenho: sem isto, um quadro vazio
    })
    resizeObserver.observe(container)

    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      resizeObserver.disconnect()
      refitRef.current = null
      settleRef.current = null
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('pointerup', onPointerUp)
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost)
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored)
      controls?.dispose()
      // Free GPU resources of the loaded model(s) — without this, every model
      // switch / rig-mode toggle (this effect's deps) leaks geometries, materials
      // and textures until the GPU context is lost.
      if (vrm) {
        try { VRMUtils.deepDispose(vrm.scene) } catch { /* ignore */ }
      }
      disposeObject3D(scene)
      renderer.dispose()
      // O navegador limita os contextos WebGL e, no limite, derruba o mais antigo, que pode ser o de
      // outro personagem no ar. Sem isto o contexto só é devolvido quando o coletor de lixo passa.
      renderer.forceContextLoss()
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement)
      }
      sceneRef.current = null
      rootRef.current = null
      faceMeshRef.current = null
      markersRef.current = null
      pickResolveRef.current = null
    }
  }, [modelUrl, modelKind, transparent, interactive, restarts])

  return (
    <div ref={containerRef} className={`relative h-full w-full ${className}`}>
      {building && !transparent && <p className="pointer-events-none absolute inset-x-0 top-1/2 text-center text-sm text-slate-400">Montando o personagem…</p>}
    </div>
  )
})

export default AvatarCanvas

// ── Procedural head (demo fallback) ───────────────────────────────────────────

function markerRadius(root: THREE.Object3D | null): number {
  if (!root) return 0.02
  const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3())
  return Math.max(0.005, Math.max(size.x, size.y, size.z) * 0.01)
}

function makeMarker(world: [number, number, number], color: number, r: number): THREE.Mesh {
  const s = new THREE.Mesh(
    new THREE.SphereGeometry(r, 16, 16),
    new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }),
  )
  s.renderOrder = 999
  s.position.set(world[0], world[1], world[2])
  return s
}

function buildProceduralHead(): {
  head: THREE.Group
  jaw: THREE.Mesh
  eyeL: THREE.Mesh
  eyeR: THREE.Mesh
} {
  const head = new THREE.Group()
  head.position.y = 1.5

  const skin = new THREE.MeshStandardMaterial({ color: 0x6366f1, roughness: 0.5 })
  const dark = new THREE.MeshStandardMaterial({ color: 0x0b1020 })

  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 32), skin)
  head.add(skull)

  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.22, 0.45), skin)
  jaw.position.set(0, -0.18, 0.12)
  head.add(jaw)

  const eyeGeo = new THREE.SphereGeometry(0.09, 16, 16)
  const eyeL = new THREE.Mesh(eyeGeo, dark)
  eyeL.position.set(-0.18, 0.08, 0.42)
  head.add(eyeL)
  const eyeR = new THREE.Mesh(eyeGeo, dark)
  eyeR.position.set(0.18, 0.08, 0.42)
  head.add(eyeR)

  return { head, jaw, eyeL, eyeR }
}

const ACROSS = new THREE.Vector3(1, 0, 0)

/**
 * Modelo cujo rosto olha para o lado (medido: o kobold do dono aparecia de perfil e cortado em
 * `/obs`, onde não dá para girar): vira a raiz para o rosto encarar a câmera e guarda o giro em
 * `base`, que o laço compõe com a pose da cabeça. Pouco virado (menos de 25°), vale a forma da cabeça, e não os pontos; abaixo de
 * 3° não muda.
 */
function turnToCamera(root: THREE.Object3D, mesh: THREE.Mesh, lm: FaceLandmarks | null | undefined, base: THREE.Quaternion): void {
  base.identity()
  if (!lm) return
  root.quaternion.identity()
  root.updateWorldMatrix(true, true)
  // Corpo inteiro: o rosto fica miúdo e, no Studio, fora do quadro. Aproxima até a distância entre
  // os olhos ficar como a de um busto e põe os olhos na altura da câmera.
  const eyeAt = () => mesh.localToWorld(new THREE.Vector3(...lm.eyeLeft).add(new THREE.Vector3(...lm.eyeRight)).multiplyScalar(0.5))
  const apart = mesh.localToWorld(new THREE.Vector3(...lm.eyeLeft)).distanceTo(mesh.localToWorld(new THREE.Vector3(...lm.eyeRight)))
  if (apart > 1e-6 && apart < 0.12) {
    root.scale.multiplyScalar(0.14 / apart)
    root.updateWorldMatrix(true, true)
    // A pose da cabeça gira a raiz: com a origem nos pés a cabeça sairia do quadro a cada inclinação.
    // A origem passa para o pescoço (as peças recuam o mesmo tanto, nada muda de lugar).
    const neck = root.worldToLocal(eyeAt().add(new THREE.Vector3(0, -0.3, 0)))
    for (const child of root.children) child.position.sub(neck)
    root.position.set(0, 1.15, 0)
    root.updateWorldMatrix(true, true)
  }
  const frame = computeFaceFrame(lm)
  const fwd = frame.fwd.clone()
  // Sentido: os lábios ficam do lado da frente do meio da malha.
  restBoxes(root)
  const lips = new THREE.Vector3(...lm.upperLip).sub(mesh.geometry.boundingBox!.getCenter(new THREE.Vector3()))
  if (lips.dot(fwd) < 0) fwd.negate()
  // Focinho comprido: a linha dos olhos até a ponta do lábio dá a frente com mais precisão.
  const eyes = new THREE.Vector3(...lm.eyeLeft).add(new THREE.Vector3(...lm.eyeRight)).multiplyScalar(0.5)
  const snout = new THREE.Vector3(...lm.upperLip).sub(eyes)
  const long = isSnout(snout, fwd, new THREE.Vector3(...lm.eyeLeft).distanceTo(new THREE.Vector3(...lm.eyeRight)))
  if (long) fwd.copy(snout)
  fwd.transformDirection(mesh.matrixWorld)
  const dir = (a: FaceLandmarks['eyeLeft'], b: FaceLandmarks['eyeLeft']) => new THREE.Vector3(...b).sub(new THREE.Vector3(...a)).transformDirection(mesh.matrixWorld)
  // Arquivo deitado ou de cabeça para baixo (visto num busto gerado por IA, com a cabeça para +X):
  // primeiro põe o rosto de pé, pela linha da boca e pelos olhos acima dela.
  const up = frame.up.clone().transformDirection(mesh.matrixWorld)
  const side = frame.right.clone().transformDirection(mesh.matrixWorld)
  const stand = new THREE.Quaternion()
  if (Math.abs(side.y) > 0.42 || up.y < 0) {
    const ahead = frame.fwd.clone().transformDirection(mesh.matrixWorld)
    if (ahead.dot(fwd) < 0) ahead.negate()
    const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(up, ahead).normalize(), up, ahead)
    stand.setFromRotationMatrix(basis).invert()
    fwd.applyQuaternion(stand)
  }
  const lying = stand.w < 0.999
  const turned = (d: THREE.Vector3) => d.applyQuaternion(stand)
  const chin = long ? [turned(new THREE.Vector3(...lm.lowerLip).sub(eyes).transformDirection(mesh.matrixWorld))] : []
  const yaw = faceYaw([fwd, ...chin], [turned(dir(lm.eyeLeft, lm.eyeRight)), turned(dir(lm.mouthLeft, lm.mouthRight))])
  if (!Number.isFinite(yaw)) return
  if (!lying && Math.abs(yaw) < 0.44) {
    const across = headAcross(sourceGeometry(mesh), lm)
    if (!across) return
    const n = new THREE.Vector3(...across).transformDirection(mesh.matrixWorld)
    const tilt = n.angleTo(ACROSS)
    // Longe demais do que os pontos dizem: a forma enganou (capuz, cabelo de um lado só), fica como está.
    if (tilt < 0.052 || Math.abs(Math.atan2(-n.z, n.x) - yaw) > 0.3) return
    const at = mesh.localToWorld(eyes.clone())
    base.setFromUnitVectors(n, ACROSS)
    root.quaternion.copy(base)
    root.updateWorldMatrix(true, true)
    root.position.add(at.sub(mesh.localToWorld(eyes.clone())))
    root.updateWorldMatrix(true, true)
    return
  }
  base.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -yaw).multiply(stand)
  root.quaternion.copy(base)
  root.updateWorldMatrix(true, true)
  const c = new THREE.Box3().setFromObject(root).getCenter(new THREE.Vector3())
  root.position.x -= c.x
  root.position.z -= c.z
  // Os olhos na altura da câmera e a ponta do rosto longe dela (o focinho vinha para perto e
  // o alto da cabeça saía do quadro).
  root.updateWorldMatrix(true, true)
  const tip = new THREE.Box3().setFromObject(root).max.z
  root.position.y += 1.45 - mesh.localToWorld(eyes).y
  root.position.z -= Math.max(0, tip - 0.3)
}

/** Altura dos ombros, pela distância dos olhos à boca. Num busto curto para antes do fim, para o corte de baixo não aparecer. */
function shoulderLine(root: THREE.Object3D, mesh: THREE.Mesh, lm: FaceLandmarks): number {
  root.updateWorldMatrix(true, true)
  const y = (a: FaceLandmarks['eyeLeft'], b: FaceLandmarks['eyeLeft']) => mesh.localToWorld(new THREE.Vector3(...a).add(new THREE.Vector3(...b)).multiplyScalar(0.5)).y
  const [eyes, mouth] = [y(lm.eyeLeft, lm.eyeRight), y(lm.mouthLeft, lm.mouthRight)]
  const face = Math.max(0, eyes - mouth)
  return Math.max(new THREE.Box3().setFromObject(root).min.y + 0.1 * face, mouth - 1.6 * face)
}

/**
 * O quadro que mostra a cabeça inteira: de `bottom` até o alto do modelo (orelhas, chifres, cabelo) e
 * de lado a lado na metade de cima, com folga para a cabeça girar. Mede os vértices uma vez, ao carregar.
 */
function headFit(root: THREE.Object3D, bottom: number, tan: number): { y: number; halfH: number; halfW: number } {
  root.updateWorldMatrix(true, true)
  const v = new THREE.Vector3()
  const each = (fn: (p: THREE.Vector3) => void) => {
    for (const m of modelMeshes(root)) {
      if (!m.visible) continue
      const pos = m.geometry.getAttribute('position')
      for (let i = 0; i < pos.count; i++) fn(m.localToWorld(m.getVertexPosition(i, v)))
    }
  }
  let top = -Infinity
  each((p) => { if (p.y > top) top = p.y })
  // De perto, a aba do boné e o chifre para a frente aparecem mais altos do que são.
  const [mid, far] = [(top + bottom) / 2, (top - bottom) / 2 / tan]
  each((p) => { if (p.y > mid && p.z > 0 && p.z < far / 2) top = Math.max(top, mid + ((p.y - mid) * far) / (far - p.z)) })
  // Teto: asas ou uma arma erguida não podem deixar o rosto minúsculo.
  const height = Number.isFinite(top) ? Math.min(1.8, Math.max(0.5, (top - bottom) * 1.06)) : 1.07
  const y = bottom + height / 2
  let wide = 0
  each((p) => { if (p.y > y && p.y < bottom + height) wide = Math.max(wide, Math.abs(p.x)) })
  return { y, halfH: height / 2, halfW: Math.min(height * 0.6, wide * 1.12) }
}

function frameObject(object: THREE.Object3D): void {
  const box = new THREE.Box3().setFromObject(object)
  const size = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  const maxDim = Math.max(size.x, size.y, size.z) || 1
  // Um arquivo pode pedir outro enquadramento (extras da cena): o rosto humano modelo é um busto.
  const hint = object.userData as { fit?: unknown; lift?: unknown }
  const scale = (typeof hint.fit === 'number' ? hint.fit : 1.6) / maxDim
  object.scale.setScalar(scale)
  object.position.sub(center.multiplyScalar(scale))
  object.position.y += 1.4 + (typeof hint.lift === 'number' ? hint.lift : 0)
}
