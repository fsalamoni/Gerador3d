/**
 * Receita do avatar — tudo que o Studio acrescenta a um modelo (pontos do rosto,
 * intensidade, boca/olhos/cabelo, espécie, cores), em JSON.
 *
 * O Studio e o /obs reconstroem o avatar pela MESMA função ({@link applyRecipe}),
 * então o que se monta é o que se transmite.
 *
 * Onde fica guardada: no localStorage (leitura imediata no mesmo navegador) e, no
 * app desktop, também no motor local, ao lado do modelo. O OBS é outro navegador e
 * só enxerga a segunda. Na versão web a receita viaja no próprio link do /obs.
 */
import * as THREE from 'three'
import { buildProceduralMorphs, loadLandmarks, rigKey, type FaceLandmarks } from './procedural-face-rig'
import { buildMouthInterior, MOUTH_INTERIOR_NAME } from './mouth-interior'
import { buildEyeAnatomy, EYE_ANATOMY_NAME } from './eye-anatomy'
import { buildHair, HAIR_NAME } from './hair-anatomy'
import { sampleSkinTone } from './skin-sampling'
import { presetById } from './creature-presets'
import { IS_LOCAL } from './runtime'
import { localGetRecipe, localPutRecipe } from './local-api'

export interface MaterialPatch {
  color?: string
  metalness?: number
  roughness?: number
}

export interface AvatarRecipe {
  /** Ausente = só cores foram editadas (modelo que já tem expressões próprias). */
  landmarks?: FaceLandmarks
  gain: number
  mouth: boolean
  eyes: boolean
  hair: boolean
  presetId: string
  /** Qual malha do modelo é o rosto (ordem de {@link modelMeshes}). */
  meshIndex?: number
  material?: MaterialPatch
  hairColor?: string
  irisColor?: string
  /** Date.now() da edição: decide entre a cópia local e a do motor. */
  savedAt: number
}

export const DEFAULT_RECIPE: AvatarRecipe = {
  gain: 1.5, mouth: true, eyes: true, hair: false, presetId: 'human', savedAt: 0,
}

const ANATOMY = [MOUTH_INTERIOR_NAME, EYE_ANATOMY_NAME, HAIR_NAME]

// ── Aplicar ao modelo ─────────────────────────────────────────────────────────

/** Malhas do próprio modelo, em ordem estável (sem a anatomia que nós criamos). */
export function modelMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = []
  const visit = (o: THREE.Object3D) => {
    if (ANATOMY.includes(o.name)) return
    const m = o as THREE.Mesh
    if (m.isMesh && (m.geometry as THREE.BufferGeometry)?.getAttribute('position')) out.push(m)
    o.children.forEach(visit)
  }
  visit(root)
  return out
}

/** Reconstrói expressões + anatomia + cores em `mesh`. Devolve os morphs criados. */
export function applyRecipe(mesh: THREE.Mesh, r: AvatarRecipe): string[] {
  let names: string[] = []
  if (r.landmarks) {
    const lm = r.landmarks
    names = buildProceduralMorphs(mesh, lm, r.gain)
    for (const name of ANATOMY) {
      const old = mesh.getObjectByName(name)
      old?.traverse((o) => (o as THREE.Mesh).geometry?.dispose())
      old?.removeFromParent()
    }
    const preset = presetById(r.presetId)
    const parts = [
      r.mouth && buildMouthInterior(mesh, lm, preset?.mouth),
      r.eyes && buildEyeAnatomy(mesh, lm, preset?.eye),
      r.hair && buildHair(mesh, lm, preset?.hair),
    ]
    for (const p of parts) if (p) mesh.add(p)
  }
  tintRecipe(mesh, r)
  return names
}

/** Só as cores (barato: pode ser chamado enquanto se arrasta o seletor). */
export function tintRecipe(mesh: THREE.Mesh, r: AvatarRecipe): void {
  for (const m of standardMaterials(mesh)) {
    if (r.material?.color !== undefined) m.color.set(r.material.color)
    if (r.material?.metalness !== undefined) m.metalness = r.material.metalness
    if (r.material?.roughness !== undefined) m.roughness = r.material.roughness
  }
  // As pálpebras acompanham a pele do modelo, inclusive depois de editar a cor.
  const skin = r.landmarks && r.eyes ? sampleSkinTone(mesh, r.landmarks).color : undefined
  for (const part of mesh.children.filter((c) => ANATOMY.includes(c.name))) {
    part.traverse((o) => {
      const color = o.name.endsWith('Lid') ? skin
        : o.name.endsWith('_iris') ? r.irisColor
        : o.name.endsWith('_cap') ? r.hairColor
        : undefined
      if (color !== undefined) for (const m of standardMaterials(o as THREE.Mesh)) m.color.set(color)
    })
  }
}

export function standardMaterials(mesh: THREE.Mesh): THREE.MeshStandardMaterial[] {
  const all = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
  return all.filter((m) => (m as THREE.MeshStandardMaterial)?.isMeshStandardMaterial) as THREE.MeshStandardMaterial[]
}

// ── Validar (a receita pode vir de um link) ───────────────────────────────────

const POINTS = ['eyeLeft', 'eyeRight', 'mouthLeft', 'mouthRight', 'upperLip', 'lowerLip'] as const
const OPTIONAL_POINTS = ['browLeft', 'browRight', 'jaw'] as const

const num = (x: unknown, lo: number, hi: number): number | undefined =>
  typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : undefined
const hex = (x: unknown): string | undefined =>
  typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x) ? x : undefined
const isPoint = (p: unknown): boolean =>
  Array.isArray(p) && p.length === 3 && p.every((n) => typeof n === 'number' && Number.isFinite(n))

export function parseRecipe(raw: unknown): AvatarRecipe | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  let landmarks: FaceLandmarks | undefined
  if (o.landmarks !== undefined) {
    const lm = (o.landmarks ?? {}) as Record<string, unknown>
    if (!POINTS.every((k) => isPoint(lm[k]))) return null
    landmarks = Object.fromEntries(
      [...POINTS, ...OPTIONAL_POINTS].filter((k) => isPoint(lm[k])).map((k) => [k, lm[k]]),
    ) as unknown as FaceLandmarks
  }
  const mat = (o.material ?? {}) as Record<string, unknown>
  return {
    landmarks,
    gain: num(o.gain, 0, 5) ?? DEFAULT_RECIPE.gain,
    mouth: o.mouth !== false,
    eyes: o.eyes !== false,
    hair: o.hair === true,
    presetId: typeof o.presetId === 'string' ? o.presetId : DEFAULT_RECIPE.presetId,
    meshIndex: num(o.meshIndex, 0, 1e6),
    material: { color: hex(mat.color), metalness: num(mat.metalness, 0, 1), roughness: num(mat.roughness, 0, 1) },
    hairColor: hex(o.hairColor),
    irisColor: hex(o.irisColor),
    savedAt: num(o.savedAt, 0, Number.MAX_SAFE_INTEGER) ?? 0,
  }
}

// ── Guardar / carregar ────────────────────────────────────────────────────────

const STORE_PREFIX = 'gr3d.recipe.v1:'

/** Id do modelo no motor local, ou null se o modelo não estiver lá. */
function localJobId(url: string): string | null {
  if (!IS_LOCAL || url.startsWith('blob:')) return null
  try {
    return /^\/files\/([^/]+)\//.exec(new URL(url, location.href).pathname)?.[1] ?? null
  } catch {
    return null
  }
}

function readLocal(url: string): AvatarRecipe | null {
  try {
    const own = parseRecipe(JSON.parse(localStorage.getItem(STORE_PREFIX + rigKey(url)) ?? 'null'))
    if (own) return own
  } catch { /* corrompido: segue para o formato antigo */ }
  const lm = loadLandmarks(url) // versões até a 0.5.4 guardavam só os pontos
  return lm ? { ...DEFAULT_RECIPE, landmarks: lm } : null
}

const pending = new Map<string, ReturnType<typeof setTimeout>>()

/** Guarda já no navegador; no motor local, agrupa edições seguidas (arrastar cor). */
export function saveRecipe(url: string, recipe: AvatarRecipe, onError?: (e: unknown) => void): void {
  if (!url) return
  try {
    localStorage.setItem(STORE_PREFIX + rigKey(url), JSON.stringify(recipe))
  } catch { /* cheio: o motor local ainda guarda */ }
  const job = localJobId(url)
  if (!job) return
  clearTimeout(pending.get(job))
  pending.set(job, setTimeout(() => {
    pending.delete(job)
    localPutRecipe(job, recipe).catch((e) => onError?.(e))
  }, 250))
}

/** A receita mais recente entre o navegador e o motor local; null = modelo cru. */
export async function loadRecipe(url: string): Promise<AvatarRecipe | null> {
  if (!url) return null
  const mine = readLocal(url)
  const job = localJobId(url)
  if (!job) return mine
  const stored = await localGetRecipe(job).then(parseRecipe).catch(() => null)
  if (!stored) return mine
  return mine && mine.savedAt > stored.savedAt ? mine : stored
}

/** Link do /obs. Só a versão web embute a receita; no desktop o endereço é fixo. */
export function obsPath(model: { url: string; kind: 'vrm' | 'glb' } | null): string {
  if (!model) return '/obs'
  const query = new URLSearchParams({ model: model.url, kind: model.kind })
  const recipe = localJobId(model.url) ? null : readLocal(model.url)
  return `/obs?${query}${recipe ? `#rig=${encodeURIComponent(JSON.stringify(recipe))}` : ''}`
}

export function recipeFromHash(hash: string): AvatarRecipe | null {
  const raw = /^#rig=(.+)$/.exec(hash)?.[1]
  if (!raw) return null
  try {
    return parseRecipe(JSON.parse(decodeURIComponent(raw)))
  } catch {
    return null
  }
}
