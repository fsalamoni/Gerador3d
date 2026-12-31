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
import { healLips, loadLandmarks, rigKey, type FaceLandmarks } from './face-frame'
import { buildFaceRig, EYE_ANATOMY_NAME, MOUTH_INTERIOR_NAME } from './face-rig'
import type { FaceTemplate } from './face-template'
import { buildHair, HAIR_NAME } from './hair-anatomy'
import { FUR_NAME } from './fur'
import { presetById } from './creature-presets'
import { IS_LOCAL } from './runtime'
import { localGetRecipe, localPutRecipe } from './local-api'
import { parseWhole } from './whole-head'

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
  /** Tipo que o app reconheceu sozinho ao montar; só para a frase "Reconhecido como". */
  seenAs?: string
  /** Qual malha do modelo é o rosto (ordem de {@link modelMeshes}). */
  meshIndex?: number
  material?: MaterialPatch
  hairColor?: string
  irisColor?: string
  /** `irisColor` foi lida pelo detector, ninguém escolheu: não tinge a íris que já vem pintada. */
  irisSeen?: boolean
  /** Cor do globo quando o olho pintado do personagem não é branco (vista na textura). */
  scleraColor?: string
  /** Formato do rosto: pesos dos morphs "id0", "id1"… (só o rosto humano modelo os tem). */
  shape?: number[]
  /** Enquadramento escolhido no Studio; o /obs e a mesa mostram o mesmo. */
  view?: AvatarView
  /** Ajustes de uso ao vivo (alcance da piscada e da boca, brilho do olho, fundo); o /obs mostra igual. */
  live?: AvatarLive
  /** Dentes, língua e íris escolhidos pelo usuário; mudar exige remontar o rig. */
  look?: AvatarLook
  /** Date.now() da edição: decide entre a cópia local e a do motor. */
  savedAt: number
}

/**
 * `zoom` 1 = cabeça inteira com folga; `x`/`y` deslocam o personagem em meias-telas (direita e cima positivos).
 * `turn` gira o personagem inteiro em graus, para acertar à mão quem veio um tanto de lado; `body`, só do pescoço para baixo.
 */
export interface AvatarView { zoom: number; x: number; y: number; turn?: number; body?: number }
/** Até onde o "Girar" vai, em graus para cada lado. */
export const VIEW_TURN = 90
/** Até onde o corpo gira sem a cabeça: além disso o pescoço torce. */
export const VIEW_BODY = 60
export const DEFAULT_VIEW: AvatarView = { zoom: 1, x: 0, y: 0 }
/** Até onde o enquadramento desloca o personagem, em meias-telas: além disso o rosto saía do quadro. */
export const VIEW_REACH = 0.6

/**
 * `blink` e `jaw` multiplicam o quanto a pálpebra fecha e a boca abre (1 = como a câmera lê).
 * `expr` multiplica as demais expressões (sorriso, bochecha, sobrancelha).
 * `shine` é o reflexo do olho (0 = fosco, 1 = de fábrica, 2 = forte) e `shineColor` o tinge.
 * `tongue` põe a língua para fora quando a boca abre bem (0 = nunca, 1 = inteira): a câmera não lê a língua.
 * `bg` é o fundo: id de {@link BACKGROUNDS} ou uma imagem em data URL; ausente = transparente no OBS.
 */
export interface AvatarLive { blink: number; jaw: number; expr: number; shine: number; shineColor?: string; bg?: string; tongue?: number }

/** O {@link FaceLook} do rig com a cor em texto, para caber na receita. */
export interface AvatarLook {
  teeth?: { size?: 'short' | 'medium' | 'long'; kind?: 'normal' | 'vampire' | 'serrated' | 'orc' | 'flat' | 'none'; color?: string; shade?: number }
  tongue?: boolean
  iris?: boolean
  /** Óculos fundidos na pele: a armação fica firme nas expressões. */
  glasses?: boolean
  /** Pelo em camadas. Ausente = o da espécie; false desliga, para placa de vídeo fraca. */
  fur?: boolean
}
// A câmera lê baixo a boca bem aberta: de saída o personagem abre um quarto a mais.
export const DEFAULT_LIVE: AvatarLive = { blink: 1, jaw: 1.25, expr: 1, shine: 1 }

/** Cenário desenhado por `scripts/fundos.py` (em `public/fundos`), com a cor antiga por baixo enquanto carrega. */
const scene = (id: string, fallback: string) => `center / cover no-repeat url("/fundos/${id}.webp"), ${fallback}`

/** Fundos prontos: cores em CSS e cenários servidos pelo próprio app, iguais no Studio e no OBS. */
export const BACKGROUNDS: Record<string, { label: string; css: string }> = {
  noite: { label: 'Noite', css: 'radial-gradient(ellipse at 50% 35%, #27324f 0%, #0b1020 70%)' },
  taverna: { label: 'Taverna', css: scene('taverna', 'radial-gradient(ellipse at 50% 30%, #6b3f1d 0%, #2a160a 60%, #120904 100%)') },
  floresta: { label: 'Floresta', css: scene('floresta', 'linear-gradient(180deg, #0f2a1c 0%, #1e4a2c 55%, #0a1a10 100%)') },
  masmorra: { label: 'Masmorra', css: scene('masmorra', 'radial-gradient(ellipse at 50% 20%, #3a3f47 0%, #17191d 65%, #08090a 100%)') },
  montanhas: { label: 'Montanhas', css: scene('montanhas', 'linear-gradient(180deg, #344e82 0%, #9696b4 45%, #161c32 100%)') },
  espaco: { label: 'Espaço', css: scene('espaco', 'radial-gradient(ellipse at 50% 40%, #3a1a5c 0%, #060712 75%)') },
  biblioteca: { label: 'Biblioteca', css: scene('biblioteca', 'radial-gradient(ellipse at 50% 25%, #5a3418 0%, #180e09 75%)') },
  ceu: { label: 'Céu', css: 'linear-gradient(180deg, #2b5c9e 0%, #8fbbe6 60%, #dfeaf5 100%)' },
  fogo: { label: 'Fogo', css: 'radial-gradient(ellipse at 50% 100%, #ffb347 0%, #c2410c 35%, #3b0a04 75%, #120302 100%)' },
  verde: { label: 'Verde (chroma)', css: '#00b140' },
}
const IMAGE_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/

/** O `background` em CSS do fundo escolhido, ou '' quando não há. */
export function backgroundCss(bg: string | undefined): string {
  if (!bg) return ''
  return BACKGROUNDS[bg]?.css ?? (IMAGE_URL.test(bg) ? `center / cover no-repeat url("${bg}")` : '')
}

/**
 * Reflexo do olho (só os globos que nós fabricamos). Barato: mexe em materiais, nada por quadro.
 * Com cor, o reflexo é o da própria superfície (o verniz por cima é sempre branco).
 */
export function applyEyeShine(root: THREE.Object3D, live: AvatarLive): void {
  root.traverse((o) => {
    if (o.name !== EYE_ANATOMY_NAME) return
    o.traverse((p) => {
      const all = (p as THREE.Mesh).material
      for (const m of (Array.isArray(all) ? all : all ? [all] : []) as THREE.MeshPhysicalMaterial[]) {
        if (!m.isMeshPhysicalMaterial) continue
        const rough = (m.userData.rough0 ??= m.roughness) as number
        const k = Math.min(1, live.shine)
        m.clearcoat = live.shineColor ? 0 : k
        m.roughness = live.shineColor ? 0.12 + 0.6 * (1 - k) : rough + 0.55 * (1 - k)
        // O verniz já está no máximo em 1: dali em diante quem brilha mais é a superfície. Sem cor, a superfície
        // quase não reflete por baixo do verniz: com 1, o olho escuro ganhava uma névoa cinza.
        m.specularIntensity = (live.shineColor ? k : 0.15) + 2.5 * Math.max(0, live.shine - 1)
        m.specularColor.set(live.shineColor ?? '#ffffff')
      }
    })
  })
}

export const DEFAULT_RECIPE: AvatarRecipe = {
  gain: 1, mouth: true, eyes: true, hair: false, presetId: 'human', savedAt: 0,
}

const ANATOMY = [MOUTH_INTERIOR_NAME, EYE_ANATOMY_NAME, HAIR_NAME]

// ── Aplicar ao modelo ─────────────────────────────────────────────────────────

/** Malhas do próprio modelo, em ordem estável (sem a anatomia que nós criamos). */
export function modelMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = []
  const visit = (o: THREE.Object3D) => {
    if (ANATOMY.includes(o.name) || o.name === FUR_NAME) return
    const m = o as THREE.Mesh
    if (m.isMesh && (m.geometry as THREE.BufferGeometry)?.getAttribute('position')) out.push(m)
    o.children.forEach(visit)
  }
  visit(root)
  return out
}

/** Reconstrói expressões + anatomia + cores em `mesh`. Devolve os morphs criados. */
export function applyRecipe(mesh: THREE.Mesh, r: AvatarRecipe, template: FaceTemplate): string[] {
  let names: string[] = []
  if (r.landmarks) {
    const preset = presetById(r.presetId)
    names = buildFaceRig(mesh, r.landmarks, template, {
      gain: r.gain, mouth: r.mouth, eyes: r.eyes, mouthOptions: preset?.mouth, eyeOptions: preset?.eye, look: r.look,
    })
    const old = mesh.getObjectByName(HAIR_NAME)
    old?.traverse((o) => (o as THREE.Mesh).geometry?.dispose())
    old?.removeFromParent()
    const hair = r.hair && buildHair(mesh, r.landmarks, preset?.hair)
    if (hair) mesh.add(hair)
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
  // Modelo que já traz as peças prontas (rosto humano modelo): íris e cabelo são materiais
  // "rm_iris" e "rm_cabelo" ao lado da pele, e o formato do rosto são morphs "idN" em todas as peças.
  ;(mesh.parent ?? mesh).traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    for (const mat of standardMaterials(m)) {
      if (mat.name === 'rm_iris' && r.irisColor !== undefined) mat.color.set(r.irisColor)
      // "rm_pele" é o resto da pele (cabeça e pescoço), que não leva a textura do rosto.
      if ((mat.name === 'rm_pele' || mat.name === 'pele') && r.material?.color !== undefined) mat.color.set(r.material.color)
      if (mat.name === 'rm_sobrancelha' && r.hairColor !== undefined) mat.color.set(r.hairColor)
      if (mat.name !== 'rm_cabelo') continue
      m.visible = r.hair
      if (r.hairColor !== undefined) mat.color.set(r.hairColor)
    }
    r.shape?.forEach((w, i) => {
      const k = m.morphTargetDictionary?.[`id${i}`]
      if (k !== undefined && m.morphTargetInfluences) m.morphTargetInfluences[k] = w
    })
  })
  for (const part of mesh.children.filter((c) => ANATOMY.includes(c.name))) {
    part.traverse((o) => {
      const painted = o.parent?.children.some((c) => c.name === o.name.replace(/_iris$/, '_painted'))
      const color = o.name.endsWith('_iris') ? (r.irisSeen && painted ? undefined : r.irisColor)
        : o.name.endsWith('_eyeball') ? r.scleraColor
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
    if (Array.isArray(lm.points) && lm.points.length === 68 && lm.points.every(isPoint)) {
      landmarks.points = lm.points as FaceLandmarks['points']
    }
    landmarks = healLips(landmarks)
    const whole = parseWhole(lm.whole)
    if (whole !== undefined) landmarks.whole = whole
  }
  const mat = (o.material ?? {}) as Record<string, unknown>
  return {
    landmarks,
    gain: num(o.gain, 0, 5) ?? DEFAULT_RECIPE.gain,
    mouth: o.mouth !== false,
    eyes: o.eyes !== false,
    hair: o.hair === true,
    presetId: typeof o.presetId === 'string' ? o.presetId : DEFAULT_RECIPE.presetId,
    seenAs: typeof o.seenAs === 'string' ? o.seenAs : undefined,
    meshIndex: num(o.meshIndex, 0, 1e6),
    material: { color: hex(mat.color), metalness: num(mat.metalness, 0, 1), roughness: num(mat.roughness, 0, 1) },
    hairColor: hex(o.hairColor),
    irisColor: hex(o.irisColor),
    irisSeen: o.irisSeen === true || undefined,
    scleraColor: hex(o.scleraColor),
    shape: Array.isArray(o.shape) ? o.shape.slice(0, 32).map((w) => num(w, -3, 3) ?? 0) : undefined,
    view: parseView(o.view),
    live: parseLive(o.live),
    look: parseLook(o.look),
    savedAt: num(o.savedAt, 0, Number.MAX_SAFE_INTEGER) ?? 0,
  }
}

function parseView(raw: unknown): AvatarView | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const v = raw as Record<string, unknown>
  return { zoom: num(v.zoom, 0.3, 3) ?? 1, x: num(v.x, -1.5, 1.5) ?? 0, y: num(v.y, -1.5, 1.5) ?? 0, turn: num(v.turn, -VIEW_TURN, VIEW_TURN) ?? 0, body: num(v.body, -VIEW_BODY, VIEW_BODY) ?? 0 }
}

function parseLive(raw: unknown): AvatarLive | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const v = raw as Record<string, unknown>
  const bg = typeof v.bg === 'string' && v.bg.length < 900_000 && (v.bg in BACKGROUNDS || IMAGE_URL.test(v.bg)) ? v.bg : undefined
  return { blink: num(v.blink, 0.5, 2) ?? 1, jaw: num(v.jaw, 0.5, 2) ?? DEFAULT_LIVE.jaw, expr: num(v.expr, 0.5, 2.5) ?? 1, shine: num(v.shine, 0, 2) ?? 1, shineColor: hex(v.shineColor), bg, tongue: num(v.tongue, 0, 1) }
}

const pick = <T extends string>(v: unknown, all: readonly T[]): T | undefined => all.find((x) => x === v)

function parseLook(raw: unknown): AvatarLook | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const v = raw as Record<string, unknown>
  const t = (v.teeth && typeof v.teeth === 'object' ? v.teeth : {}) as Record<string, unknown>
  return {
    teeth: { size: pick(t.size, ['short', 'medium', 'long'] as const), kind: pick(t.kind, ['normal', 'vampire', 'serrated', 'orc', 'flat', 'none'] as const), color: hex(t.color), shade: num(t.shade, 0, 1) },
    tongue: v.tongue === false ? false : undefined,
    iris: v.iris === false ? false : undefined,
    glasses: v.glasses === true ? true : undefined,
    fur: typeof v.fur === 'boolean' ? v.fur : undefined,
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
export function saveRecipe(url: string, recipe: AvatarRecipe, onError?: (e: unknown) => void, undoable = true): void {
  if (!url) return
  // Os painéis de cor e de rosto guardam a cópia que abriram: o enquadramento mais novo vai junto.
  recipe = { ...recipe, ...kept.get(rigKey(url)) }
  const before = undoable ? stepBefore(url, recipe) : null
  put(STORE_PREFIX + rigKey(url), JSON.stringify(recipe)) // cheio mesmo assim: o motor local ainda guarda
  seen.set(rigKey(url), recipe)
  if (before) writeHistory(url, [...readHistory(url), before])
  const job = localJobId(url)
  if (!job) return
  clearTimeout(pending.get(job))
  pending.set(job, setTimeout(() => {
    pending.delete(job)
    localPutRecipe(job, recipe).catch((e) => onError?.(e))
  }, 250))
}

const kept = new Map<string, Pick<AvatarRecipe, 'view' | 'live'>>()

/** Guarda o enquadramento (e os ajustes ao vivo) na receita do modelo; sem receita, cria uma a partir de `fresh`. */
export async function saveView(url: string, view: AvatarView, fresh = DEFAULT_RECIPE, live?: AvatarLive): Promise<void> {
  if (!url) return
  kept.set(rigKey(url), { ...kept.get(rigKey(url)), view, ...(live && { live }) })
  saveRecipe(url, { ...((await loadRecipe(url)) ?? fresh), savedAt: Date.now() })
}

/** O personagem ganhou a cabeça inteira ao abrir: grava, e um "Desfazer" devolve a do arquivo, que então fica. */
export function saveWhole(url: string, before: AvatarRecipe, landmarks: FaceLandmarks): AvatarRecipe {
  const next = { ...before, landmarks, savedAt: Date.now() }
  if (before.landmarks) saveRecipe(url, { ...before, landmarks: { ...before.landmarks, whole: false } }, undefined, false)
  saveRecipe(url, next)
  return next
}

// ── Desfazer ──────────────────────────────────────────────────────────────────

// ponytail: como as versões, fica no armazenamento do app; o OBS não precisa dela, só da receita que volta.
const HISTORY_PREFIX = 'gr3d.history.v1:'
const HISTORY_MAX = 20
/** Gravações seguidas (arrastar um controle, a montagem e a cor dela) contam como um passo só. */
export const UNDO_GAP_MS = 1500
const lastSave = new Map<string, number>()
/** O que está valendo, mesmo quando não coube no navegador: é daqui que sai o passo anterior. */
const seen = new Map<string, AvatarRecipe>()
function latest(url: string): AvatarRecipe | null {
  const [here, saved] = [seen.get(rigKey(url)), readLocal(url)] // outra aba pode ter gravado depois
  return here && !(saved && saved.savedAt > here.savedAt) ? here : saved
}
// As duas passam pelo mesmo leitor: o que vem do armazenamento já passou, e sem isso campos vazios fariam diferença.
const plain = (r: AvatarRecipe) => JSON.stringify({ ...(parseRecipe(r) ?? r), savedAt: 0 })
const same = (a: AvatarRecipe, b: AvatarRecipe) => plain(a) === plain(b)

function readHistory(url: string): AvatarRecipe[] {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_PREFIX + rigKey(url)) ?? '[]') as unknown
    return Array.isArray(raw) ? raw.flatMap((r) => parseRecipe(r) ?? []) : []
  } catch {
    return []
  }
}

/** Grava no navegador; sem espaço, larga históricos (o maior primeiro): eles valem menos que a receita e as versões. */
function put(key: string, value: string): boolean {
  for (;;) {
    try {
      localStorage.setItem(key, value)
      return true
    } catch {
      const size = (k: string) => localStorage.getItem(k)?.length ?? 0
      const old = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '')
        .filter((k) => k.startsWith(HISTORY_PREFIX) && k !== key).sort((a, b) => size(b) - size(a))[0]
      if (!old) return false
      localStorage.removeItem(old)
    }
  }
}

function writeHistory(url: string, all: AvatarRecipe[]): void {
  const key = HISTORY_PREFIX + rigKey(url)
  // Sem espaço (imagem de fundo grande em vários passos): larga os mais velhos até caber; o último tira o lugar dos outros.
  for (let from = Math.max(0, all.length - HISTORY_MAX); from < all.length - 1; from++) {
    try {
      return localStorage.setItem(key, JSON.stringify(all.slice(from)))
    } catch { /* tenta com menos */ }
  }
  if (!put(key, JSON.stringify(all.slice(-1)))) localStorage.removeItem(key)
}

/** O estado que `next` vai substituir, ou null quando não muda nada ou é a mesma mudança seguindo (arrasto). */
function stepBefore(url: string, next: AvatarRecipe, now = Date.now()): AvatarRecipe | null {
  const key = rigKey(url)
  const prev = latest(url) ?? DEFAULT_RECIPE
  if (same(prev, next)) return null // não conta: senão uma mudança logo depois passava por continuação desta
  redo.delete(key) // mudança nova: o que tinha sido desfeito não volta mais
  const fresh = grouped.has(key) ? !grouped.get(key) : now - (lastSave.get(key) ?? 0) > UNDO_GAP_MS
  if (grouped.has(key)) grouped.set(key, true)
  lastSave.set(key, now)
  return fresh ? prev : null
}

/** Painel aberto (montar o rosto): tudo o que for gravado até fechar vira um passo só. Devolve o "fechar". */
const grouped = new Map<string, boolean>()
export function undoGroup(url: string): () => void {
  const key = rigKey(url)
  grouped.set(key, false)
  return () => { grouped.delete(key); lastSave.delete(key) }
}

// ponytail: o "refazer" fica em memória e some ao fechar o app; guardar como o histórico se fizer falta.
const redo = new Map<string, AvatarRecipe[]>()

/** Os passos que voltam a algo diferente do que está valendo: mexer e cancelar no painel deixa um que não muda nada. */
function undoSteps(url: string): AvatarRecipe[] {
  const all = readHistory(url)
  const now = latest(url) ?? DEFAULT_RECIPE
  while (all.length && same(all[all.length - 1], now)) all.pop()
  return all
}

/** Quantos passos dá para desfazer neste personagem. */
export function undoCount(url: string): number {
  return url ? undoSteps(url).length : 0
}

/** Quantos passos desfeitos dá para refazer. */
export function redoCount(url: string): number {
  return url ? redo.get(rigKey(url))?.length ?? 0 : 0
}

/** Faz `recipe` valer sem criar passo. */
function jump(url: string, recipe: AvatarRecipe): AvatarRecipe {
  recipe = { ...recipe, savedAt: Date.now() }
  kept.set(rigKey(url), { view: recipe.view, live: recipe.live })
  lastSave.delete(rigKey(url))
  saveRecipe(url, recipe, undefined, false)
  return recipe
}

/** Volta um passo: a receita anterior passa a valer (e chega ao OBS). Quem chama recarrega o personagem. */
export function undoRecipe(url: string): AvatarRecipe | null {
  const all = undoSteps(url)
  const now = latest(url) ?? DEFAULT_RECIPE
  const prev = all.pop()
  writeHistory(url, all)
  if (!prev) return null
  redo.set(rigKey(url), [...(redo.get(rigKey(url)) ?? []), now])
  return jump(url, prev)
}

/** Refaz o último passo desfeito. Quem chama recarrega o personagem. */
export function redoRecipe(url: string): AvatarRecipe | null {
  const next = redo.get(rigKey(url))?.pop()
  if (!next) return null
  writeHistory(url, [...readHistory(url), latest(url) ?? DEFAULT_RECIPE])
  return jump(url, next)
}

/** Desfaz ou refaz (`run`). Quando só o enquadramento mudou, devolve o que vale agora em `view`: basta aplicar, sem recarregar o personagem. */
export function stepRecipe(url: string, run: typeof undoRecipe): { view?: AvatarView } | null {
  const before = latest(url) ?? DEFAULT_RECIPE
  const after = run(url)
  if (!after) return null
  return same({ ...before, view: undefined }, { ...after, view: undefined }) ? { view: after.view ?? DEFAULT_VIEW } : {}
}

// ── Versões com nome ──────────────────────────────────────────────────────────

// ponytail: ficam no armazenamento do app (localStorage), não no motor; passar ao motor se precisarem ir a outro PC.
const VERSIONS_PREFIX = 'gr3d.versions.v1:'
export interface NamedRecipe { name: string; recipe: AvatarRecipe }

/** Versões guardadas deste modelo, na ordem em que foram salvas. */
export function listVersions(url: string): NamedRecipe[] {
  try {
    const raw = JSON.parse(localStorage.getItem(VERSIONS_PREFIX + rigKey(url)) ?? '[]') as unknown
    if (!Array.isArray(raw)) return []
    return raw.flatMap((v: { name?: unknown; recipe?: unknown }) => {
      const recipe = parseRecipe(v?.recipe)
      return recipe && typeof v.name === 'string' && v.name ? [{ name: v.name.slice(0, 60), recipe }] : []
    })
  } catch {
    return []
  }
}

function writeVersions(url: string, all: NamedRecipe[]): boolean {
  return put(VERSIONS_PREFIX + rigKey(url), JSON.stringify(all)) // false: cheio (imagem de fundo grande em várias versões)
}

/** Guarda a configuração atual com um nome (mesmo nome = substitui). `false`: nada a guardar ou sem espaço. */
export async function keepVersion(url: string, name: string): Promise<boolean> {
  const recipe = await loadRecipe(url)
  name = name.trim().slice(0, 60)
  if (!recipe || !name) return false
  return writeVersions(url, [...listVersions(url).filter((v) => v.name !== name), { name, recipe: { ...recipe, ...kept.get(rigKey(url)) } }])
}

/** Põe de volta uma versão apagada ou substituída (mesmo nome = substitui). */
export function putVersion(url: string, v: NamedRecipe): boolean {
  return writeVersions(url, [...listVersions(url).filter((o) => o.name !== v.name), v])
}

export function dropVersion(url: string, name: string): void {
  writeVersions(url, listVersions(url).filter((v) => v.name !== name))
}

/** Volta a uma versão: ela passa a ser a receita do modelo (e chega ao OBS). Quem chama recarrega o personagem. */
export function restoreVersion(url: string, name: string): AvatarRecipe | null {
  const found = listVersions(url).find((v) => v.name === name)?.recipe
  if (!found) return null
  const recipe = { ...found, savedAt: Date.now() }
  kept.set(rigKey(url), { view: recipe.view, live: recipe.live })
  saveRecipe(url, recipe)
  return recipe
}

/** A receita mais recente entre o navegador e o motor local; null = modelo cru. */
export async function loadRecipe(url: string): Promise<AvatarRecipe | null> {
  if (!url) return null
  const mine = latest(url)
  const job = localJobId(url)
  // Criatura pronta ("/models/lobo.glb"): a receita de fábrica vem ao lado, em "lobo.rig.json".
  // Do que o dono salvou nela só vale a cor: os pontos do rosto são do arquivo, e uma cópia antiga
  // deles montaria a boca no lugar errado depois de uma atualização do modelo.
  if (!job && url.startsWith('/models/')) {
    const factory = await fetch(url.replace(/\.glb$/, '.rig.json')).then((r) => r.json()).then(parseRecipe).catch(() => null)
    return factory ? { ...factory, material: mine?.material ?? factory.material, view: mine?.view ?? factory.view, live: mine?.live ?? factory.live, savedAt: mine?.savedAt ?? 0 } : mine
  }
  if (!job) return mine
  const stored = await localGetRecipe(job).then(parseRecipe).catch(() => null)
  if (!stored) return mine
  if (mine && mine.savedAt > stored.savedAt) return mine
  // É desta cópia que o "Desfazer" tira o estado anterior à próxima mudança.
  if ((seen.get(rigKey(url))?.savedAt ?? 0) < stored.savedAt) seen.set(rigKey(url), stored)
  return stored
}

/** Link do /obs. Só a versão web embute a receita; no desktop o endereço é fixo. */
export function obsPath(model: { url: string; kind: 'vrm' | 'glb' } | null): string {
  if (!model) return '/obs'
  const query = new URLSearchParams({ model: model.url, kind: model.kind })
  let recipe = localJobId(model.url) ? null : readLocal(model.url)
  // Imagem de fundo não cabe num link: na versão web o OBS fica sem ela (os fundos prontos vão).
  if (recipe?.live?.bg && !(recipe.live.bg in BACKGROUNDS)) recipe = { ...recipe, live: { ...recipe.live, bg: undefined } }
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
