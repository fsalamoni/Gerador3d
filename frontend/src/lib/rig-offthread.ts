/**
 * Monta a receita (boca, olhos, expressões, cabelo) fora da linha principal, com a MESMA função do
 * Estúdio (`applyRecipe`), para a tela da mesa não parar enquanto alguém entra.
 *
 * Um Worker não recebe objetos do three.js: aqui eles viram dados simples na ida e voltam a ser
 * malhas do outro lado. Usado só pela mesa; o Estúdio e o `/obs` montam na linha principal.
 */
import * as THREE from 'three'
import { applyRecipe, tintRecipe, type AvatarRecipe } from './avatar-recipe'
import { install, nameMorphs, sourceGeometry } from './face-rig'
import { loadFaceTemplate } from './face-template'
import { HAIR_NAME } from './hair-anatomy'
import { presetById } from './creature-presets'
import { growFur } from './fur'
import { finishHide } from './hide'
import { grainOf, type Grain } from './twin-skin'
import { filmOf, type Film } from './eye-film'
import { readTexels } from './muzzle-rig'
import { wearWhole, wholeFace } from './whole-head'
import type { FaceLandmarks } from './face-frame'

type Attr = { array: THREE.TypedArray; size: number; normalized: boolean; name: string }
interface Geo {
  attributes: Record<string, Attr>
  morphs: Record<string, Attr[]>
  relative: boolean
  index: Attr | null
  groups: THREE.BufferGeometry['groups']
  /** Esfera que envolve a malha com os movimentos: calculada no Worker, senão o primeiro desenho para até 47 ms nela. */
  sphere?: number[]
  /** Grão emprestado do outro lado do rosto (`twinSkin`). */
  grain?: Grain
  /** Membrana do olho do réptil. */
  film?: Film
}
interface Mat { json: unknown; color?: number[] }
interface Node {
  name: string; userData: Record<string, unknown>; matrix: number[]; order: number; visible: boolean
  geometry?: Geo
  /** Posição em `mats`; −1 = o material da própria pele. */
  material?: number
  children: Node[]
}
export interface RigJob {
  id: number
  geometry: Geo
  skin: { color?: number[]; flipY: boolean; image: ImageBitmap | null }
  recipe: AvatarRecipe
  /** Ver antes se falta pintura num lado da cabeça; faltando, a resposta são só os pontos na cabeça inteira. */
  look?: boolean
}
export type RigReply = { id: number; whole: FaceLandmarks } | { id: number; geometry: Geo; children: Node[]; mats: Mat[] } | { id: number; error: string }

const packAttr = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Attr => {
  const plain = (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute
    ? (a as THREE.InterleavedBufferAttribute).clone() as unknown as THREE.BufferAttribute : a as THREE.BufferAttribute
  return { array: plain.array as THREE.TypedArray, size: plain.itemSize, normalized: plain.normalized, name: a.name }
}
const openAttr = (a: Attr): THREE.BufferAttribute => {
  const out = new THREE.BufferAttribute(a.array, a.size, a.normalized)
  out.name = a.name
  return out
}

function packGeo(g: THREE.BufferGeometry): Geo {
  const morphs = g.morphAttributes as Record<string, THREE.BufferAttribute[]>
  return {
    attributes: Object.fromEntries(Object.entries(g.attributes).map(([k, a]) => [k, packAttr(a)])),
    morphs: Object.fromEntries(Object.entries(morphs).map(([k, list]) => [k, list.map(packAttr)])),
    relative: g.morphTargetsRelative,
    index: g.index && packAttr(g.index),
    groups: g.groups,
  }
}
function openGeo(p: Geo): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  for (const [k, a] of Object.entries(p.attributes)) g.setAttribute(k, openAttr(a))
  for (const [k, list] of Object.entries(p.morphs)) (g.morphAttributes as Record<string, THREE.BufferAttribute[]>)[k] = list.map(openAttr)
  g.morphTargetsRelative = p.relative
  if (p.index) g.setIndex(openAttr(p.index))
  g.groups = p.groups
  if (p.grain) grainOf.set(g, p.grain)
  if (p.film) filmOf.set(g, p.film)
  if (p.sphere) g.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(p.sphere), p.sphere[3])
  return g
}

// ── Dentro do Worker ──────────────────────────────────────────────────────────

function packBuilt(g: THREE.BufferGeometry): Geo {
  g.computeBoundingSphere()
  const { center, radius } = g.boundingSphere!
  return { ...packGeo(g), sphere: [...center.toArray(), radius], grain: grainOf.get(g), film: filmOf.get(g) }
}

export async function runRigJob(job: RigJob): Promise<{ reply: RigReply; buffers: ArrayBuffer[] }> {
  try {
    const template = await loadFaceTemplate()
    const skin = new THREE.MeshStandardMaterial()
    if (job.skin.color) skin.color.fromArray(job.skin.color)
    if (job.skin.image) {
      skin.map = new THREE.Texture(job.skin.image)
      skin.map.flipY = job.skin.flipY
    }
    const mesh = new THREE.Mesh(openGeo(job.geometry), skin)
    const whole = job.look && job.recipe.landmarks && wholeFace(mesh.geometry, job.recipe.landmarks, readTexels(skin, 1024))
    if (whole) return { reply: { id: job.id, whole }, buffers: [] }
    applyRecipe(mesh, job.recipe, template)

    const seen: THREE.Material[] = []
    const mats: Mat[] = []
    const pack = (o: THREE.Object3D): Node => {
      o.updateMatrix()
      const m = o as THREE.Mesh
      const node: Node = {
        name: o.name, userData: o.userData, matrix: o.matrix.toArray(), order: o.renderOrder, visible: o.visible,
        children: o.children.map(pack),
      }
      if (!m.isMesh) return node
      const mat = m.material as THREE.MeshStandardMaterial
      let at = mat === skin ? -1 : seen.indexOf(mat)
      if (at < 0 && mat !== skin) {
        at = seen.push(mat) - 1
        // toJSON arredonda a cor para 8 bits: vai à parte, inteira.
        mats.push({ json: mat.toJSON(), color: mat.color?.toArray() })
      }
      return { ...node, geometry: packBuilt(m.geometry), material: at }
    }
    const reply = { id: job.id, geometry: packBuilt(mesh.geometry), children: mesh.children.map(pack), mats }
    return { reply, buffers: buffersOf(reply) }
  } catch (e) {
    return { reply: { id: job.id, error: e instanceof Error ? e.message : String(e) }, buffers: [] }
  }
}

/** O que pode ser entregue sem copiar. Pedaço de um bloco maior é copiado: o bloco pode ser do molde,
 * que o próximo personagem ainda vai usar. */
function buffersOf(x: unknown, out = new Set<ArrayBuffer>()): ArrayBuffer[] {
  if (ArrayBuffer.isView(x)) {
    if (x.byteLength === x.buffer.byteLength) out.add(x.buffer as ArrayBuffer)
  } else if (x && typeof x === 'object') for (const v of Object.values(x)) buffersOf(v, out)
  return [...out]
}

// ── Na página ─────────────────────────────────────────────────────────────────

let worker: Worker | null = null

let software: boolean | undefined
/**
 * Sem placa de vídeo o navegador desenha no processador, e as camadas do pelo deixavam o rosto 4 vezes mais lento para
 * aparecer (46 s contra 10 s, medido). Aí o pelo da espécie fica de fora; `look.fur: true` na receita ainda o liga.
 * ponytail: decide pelo nome do desenhista; medir o tempo de quadro e desligar seria mais justo com placa fraca de verdade.
 */
export function softwareGl(): boolean {
  if (software !== undefined) return software
  if (typeof document === 'undefined') return (software = false)
  const gl = document.createElement('canvas').getContext('webgl2')
  const info = gl?.getExtension('WEBGL_debug_renderer_info')
  const name = gl ? String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : ''
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  return (software = !gl || /swiftshader|llvmpipe|software|basic render/i.test(name))
}
let next = 0
const waiting = new Map<number, (r: RigReply | null) => void>()

function ask(job: RigJob): Promise<RigReply | null> {
  return new Promise((done) => {
    const broken = () => {
      worker?.terminate()
      worker = null
      for (const f of waiting.values()) f(null)
      waiting.clear()
    }
    waiting.set(job.id, done)
    try {
      if (!worker) {
        worker = new Worker(new URL('./rig-worker.ts', import.meta.url), { type: 'module' })
        worker.onmessage = ({ data }: MessageEvent<RigReply>) => {
          waiting.get(data.id)?.(data)
          waiting.delete(data.id)
        }
        worker.onerror = broken
      }
      worker.postMessage(job, job.skin.image ? [job.skin.image] : [])
    } catch {
      broken()
    }
  })
}

interface Shot { uuid: string; url: { data: number[]; width: number; height: number } }
interface Tex { uuid: string; image: string; colorSpace: string; magFilter: number; minFilter: number; wrap: number[]; generateMipmaps: boolean; flipY: boolean }

/** Os materiais do Worker. Textura feita de números (o couro da pálpebra) é refeita aqui: o `MaterialLoader`
 * sozinho a deixava de fora, e a pálpebra chegava lisa ao Studio e ao OBS. */
export function openMats(list: Mat[]): THREE.MeshStandardMaterial[] {
  return list.map(({ json, color }) => {
    const { images = [], textures = [] } = json as { images?: Shot[]; textures?: Tex[] }
    const made: Record<string, THREE.Texture> = {}
    for (const t of textures) {
      const shot = images.find((i) => i.uuid === t.image)?.url
      if (!shot?.data) continue
      const map = new THREE.DataTexture(new Uint8Array(shot.data), shot.width, shot.height)
      map.colorSpace = t.colorSpace
      map.magFilter = t.magFilter as THREE.MagnificationTextureFilter
      map.minFilter = t.minFilter as THREE.MinificationTextureFilter
      map.wrapS = t.wrap[0] as THREE.Wrapping
      map.wrapT = t.wrap[1] as THREE.Wrapping
      map.generateMipmaps = t.generateMipmaps
      map.flipY = t.flipY
      map.needsUpdate = true
      made[t.uuid] = map
    }
    const m = new THREE.MaterialLoader().setTextures(made).parse(json as never) as THREE.MeshStandardMaterial
    if (color) m.color.fromArray(color)
    return m
  })
}

/**
 * O mesmo resultado de `applyRecipe`. Se o Worker não funcionar, monta aqui mesmo.
 * `look`: ao abrir um personagem. Se um lado da cabeça veio liso, monta com ela inteira e devolve os pontos novos.
 */
export async function applyRecipeOffthread(mesh: THREE.Mesh, r: AvatarRecipe, look = false): Promise<FaceLandmarks | void> {
  // Sempre a malha como veio do arquivo: remontar em cima da já montada cortaria a boca duas vezes.
  const before = sourceGeometry(mesh)
  const source = wearWhole(mesh, before, r.landmarks?.whole)
  if (source !== before) {
    if (mesh.geometry !== before) mesh.geometry.dispose()
    mesh.geometry = source
  }
  nameMorphs(mesh, source)
  look = look && r.landmarks?.whole === undefined && !Array.isArray(mesh.material)
  const reply = r.landmarks ? await askFor(mesh, source, r, look) : null
  const whole = reply ? 'whole' in reply && reply.whole
    : look && wholeFace(source, r.landmarks!, readTexels(mesh.material as THREE.MeshStandardMaterial, 1024))
  if (whole) {
    await applyRecipeOffthread(mesh, { ...r, landmarks: whole })
    return whole
  }
  if (!reply) {
    applyRecipe(mesh, r, await loadFaceTemplate())
    finishHide(mesh, r)
    growFur(mesh, r.landmarks, r.look?.fur ?? (presetById(r.presetId)?.fur && !softwareGl()))
    return
  }
  if ('whole' in reply) return
  if ('error' in reply) throw new Error(reply.error)
  const mats = openMats(reply.mats)
  const open = (n: Node): THREE.Object3D => {
    const o = n.geometry
      ? new THREE.Mesh(openGeo(n.geometry), n.material === -1 ? mesh.material : mats[n.material!])
      : new THREE.Group()
    o.name = n.name
    o.userData = n.userData
    o.renderOrder = n.order
    o.visible = n.visible
    o.applyMatrix4(new THREE.Matrix4().fromArray(n.matrix))
    for (const c of n.children) o.add(open(c))
    return o
  }
  // Pelo mesmo caminho da montagem na página: guarda a malha original e tira a anatomia da montagem anterior.
  install(mesh, source, openGeo(reply.geometry))
  const hair = mesh.getObjectByName(HAIR_NAME)
  hair?.traverse((o) => (o as THREE.Mesh).geometry?.dispose())
  hair?.removeFromParent()
  for (const c of reply.children) mesh.add(open(c))
  tintRecipe(mesh, r)
  finishHide(mesh, r)
  growFur(mesh, r.landmarks, r.look?.fur ?? (presetById(r.presetId)?.fur && !softwareGl()))
}

async function askFor(mesh: THREE.Mesh, source: THREE.BufferGeometry, recipe: AvatarRecipe, look = false): Promise<RigReply | null> {
  const skin = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial
  let image: ImageBitmap | null = null
  try {
    if (skin.map?.image) image = await createImageBitmap(skin.map.image as ImageBitmapSource)
  } catch {
    return null // textura que não dá para copiar: a cor da pele sairia errada
  }
  return ask({
    id: next++, geometry: packGeo(source),
    skin: { color: skin.color?.toArray(), flipY: skin.map?.flipY ?? false, image }, recipe, look,
  })
}
