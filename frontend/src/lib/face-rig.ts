/**
 * Rig facial: abre boca e olhos na malha do personagem, coloca dentro a anatomia do
 * rosto de referência e transfere dele as 51 expressões ARKit.
 *
 * Etapas, em um referencial comum (centímetros do rosto de referência, origem no meio
 * da boca, x = direita, y = cima, z = frente):
 *  1. encaixar a referência nos pontos do rosto e na superfície ({@link fitWarp});
 *  2. cortar a malha na linha dos lábios e no contorno das pálpebras;
 *  3. copiar o movimento do ponto correspondente da referência para cada vértice, com
 *     lábio de cima e de baixo separados;
 *  4. montar dentes, gengiva, língua, cavidade e globos oculares, atrás da pele.
 *
 * Os nomes dos morphs são os do MediaPipe, então o rastreio os dirige 1:1.
 */
import { BEARD_VIEW, findBeard } from './beard'
import { closeHoles } from './face-holes'
import { HEAD_ONLY } from './neck-bend'
import { growWhiskers, moveEars, shave, type Eyes } from './cat-face'
import * as THREE from 'three'
import { dist, fitWarp, rbfField, type Warp } from './face-warp'
import type { FaceTemplate, TemplatePart, V3 } from './face-template'
import { EditMesh } from './face-mesh-cut'
import { reduceGeometry } from './mesh-reduce'
import { BLIND_LENGTH, buildMuzzleRig, mouthEnds, muzzleFrame, readTexels, skinColor, TOOTH_SIZE } from './muzzle-rig'
import { dentLift, findMouthGap, seenGap, shutMouth, throatDark, throatFilm, type MouthGap } from './mouth-gap'
import { amberEdge, gapOf, hull, buttonEye, goggleEye, lab, ownIrises, paintedEye, paleSkin, type OwnIris, type PaintedEye } from './painted-eye'
import { computeFaceFrame, faceForward, meshCentroid, type FaceLandmarks } from './face-frame'

export const MOUTH_INTERIOR_NAME = 'GR3D_MouthInterior'
export const EYE_ANATOMY_NAME = 'GR3D_EyeAnatomy'

/** Acima disto, 52 morphs podem travar ou derrubar a aba do navegador. */
export const MAX_RIG_VERTICES = 200_000
/** Malha mais densa que isto é reduzida a este tamanho antes do rig (`reduceGeometry`). */
export const RIG_TARGET_VERTICES = 100_000
/** O que cada expressão faz com os fios da barba comprida: quanto ela abre para os lados, quanto o lado sobe e quanto as mechas se soltam (cm). */
const BEARD_STIR: Record<string, [number, number, number]> = {
  jawOpen: [0.05, 0, 0.3], mouthSmile: [0.05, 0.35, 0.25], mouthFrown: [-0.02, -0.15, 0.12], mouthPucker: [-0.07, 0, 0.2], mouthFunnel: [-0.05, 0, 0.2],
  mouthStretch: [0.04, 0, 0.15], cheekPuff: [0.05, 0.15, 0.15],
}
/**
 * A mecha a que o ponto pertence (de -1 a 1) e para onde o fio corre. Os fios saem da boca em leque: `y` é quanto o ponto está abaixo
 * dela. Mechas de pé em barba de fio inclinado deixavam os lados ondulados quando a boca abria (anão de barba preta).
 */
const beardLock = (x: number, y: number) => {
  const [r, turn] = [Math.hypot(x, y + 3), Math.atan2(x, y + 3)]
  return { lock: 0.65 * Math.sin(19 * turn) + 0.35 * Math.sin(11 * turn + 0.25 * r + 1), along: [x / r, -(y + 3) / r] }
}

/** Meio do primeiro dente depois do canino na referência (cm do meio da boca): dali para trás as coroas têm várias pontas. */
const MOLAR_X = 1.7
/** Acima disto, os morphs vão sem normais (o relevo não muda de sombra, mas cabe na GPU). */
const MAX_NORMAL_VERTICES = 40_000

export interface MouthOptions {
  /** Caninos longos e pontudos (criaturas). */
  fangs?: boolean
  /** Altura dos dentes que não são presa em relação aos de gente (1): os do gato são miúdos. */
  incisors?: number
  /** Bico: as duas metades são rígidas (sem beiço, sem sorriso) e não há dentes. Só no rig de focinho. */
  beak?: boolean
  /** Tamanho dos dentes do focinho (1 = o do réptil pequeno; lobo pede mais). */
  toothScale?: number
  teethColor?: number
  tongueColor?: number
  gumColor?: number
  /** 'sink' = a pele de baixo do queixo desce com a mandíbula, para não aparecer pela boca aberta. */
  throat?: 'sink'
  /** Gato: raspa os bigodes esculpidos, põe fios finos no lugar e as orelhas reagem. */
  cat?: boolean
}

export interface EyeOptions {
  /** Fração do olho que a pálpebra de baixo sobe ao piscar (0,2; no réptil é ela que fecha a maior parte). Só no rig de focinho. */
  lowerLid?: number
  /** Tamanho do olho em relação ao humano (1). */
  size?: number
  irisColor?: number
  /** Raio da íris / raio do globo. Com `keepPainted`, só no olho sem pintura que sirva. */
  irisFrac?: number
  pupilFrac?: number
  pupilShape?: 'round' | 'slit-vertical' | 'slit-horizontal'
  /** Largura da fenda em relação à pupila redonda. */
  pupilNarrow?: number
  /** O olho pintado no modelo vale mais que o da espécie: o de fábrica só entra onde não há pintura que sirva. */
  keepPainted?: boolean
}

/** Escolhas do usuário por cima do que a espécie manda. Campo ausente = o da espécie. */
export interface FaceLook {
  teeth?: {
    size?: 'short' | 'medium' | 'long'
    /** Ausente = o da espécie (criatura pode trazer presas); 'normal' tira as presas dela; 'flat' = retos, de herbívoro (só focinho). */
    kind?: 'normal' | 'vampire' | 'serrated' | 'orc' | 'flat' | 'none'
    color?: THREE.ColorRepresentation
    /** Sombra dos dentes do fundo: 0 = nenhuma, 0,5 = a de fábrica, 1 = forte. */
    shade?: number
  }
  tongue?: boolean
  /** false = globo liso, sem íris nem pupila. Não muda olho esculpido (rig de focinho). */
  iris?: boolean
  /** true = óculos fundidos na pele (só rosto humano): a armação fica firme nas expressões. */
  glasses?: boolean
}

/**
 * Olho de uma cor só (vermelho de monstro) sem o reflexo branco que veio pintado da foto: o globo fabricado já
 * tem o próprio, que se move e se ajusta; o pintado ficava parado e não apagava.
 */
export function withoutGlint(see: (x: number, y: number) => V3 | null, color: V3, reach: number): (x: number, y: number) => V3 | null {
  const strong = (q: V3) => Math.hypot(q[1], q[2])
  const eye = lab(color)
  if (eye[0] > 60 || strong(eye) < 10) return see
  // 1 = reflexo: mais claro que o olho e quase sem a cor dele.
  const glint = (c: V3) => { const q = lab(c); return smooth((q[0] - eye[0] + 6) / 10) * smooth((0.85 - strong(q) / strong(eye)) / 0.25) }
  return (x, y) => {
    const c = see(x, y)
    if (!c) return c
    // A beira do reflexo é meio-tom: conta também quem está encostado nele.
    let k = glint(c)
    for (let i = 0; i < 8 && k < 1; i++) {
      const q = see(x + 0.045 * reach * Math.cos((i * Math.PI) / 4), y + 0.045 * reach * Math.sin((i * Math.PI) / 4))
      if (q) k = Math.max(k, glint(q))
    }
    if (!k) return c
    // A cor de quem está em volta e não é reflexo, para o degradê do olho continuar.
    for (const r of [0.25, 0.45, 0.7]) {
      const around = Array.from({ length: 16 }, (_, i) => see(x + r * reach * Math.cos((i * Math.PI) / 8), y + r * reach * Math.sin((i * Math.PI) / 8)))
        .filter((q): q is V3 => !!q && glint(q) < 0.1 && strong(lab(q)) > 0.6 * strong(eye))
      if (around.length > 3) return c.map((q, i) => q + (around.reduce((s, p) => s + p[i], 0) / around.length - q) * k) as V3
    }
    return c.map((q, i) => q + (color[i] - q) * k) as V3
  }
}

export interface FaceRigOptions {
  /** 1 = movimento humano medido. */
  gain: number
  mouth: boolean
  eyes: boolean
  mouthOptions?: MouthOptions
  eyeOptions?: EyeOptions
  look?: FaceLook
}

/** Fechar o olho é exato: exagerar atravessaria a pálpebra de baixo. */
const EXACT = new Set(['eyeBlinkLeft', 'eyeBlinkRight'])
const LID_EDGE = 0.25
const LIP_EDGE = 0.3
/** Quanto a pálpebra de cima fechada passa à frente da de baixo, em raios do globo. */
const LID_OVER = 0.12
/** Folga entre a pele das pálpebras e o globo, em raios do globo. */
const LID_LIFT = 1.05

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
const smooth = (x: number) => { const t = clamp01(x); return t * t * (3 - 2 * t) }

/** y da polilinha em x (ordenada por x; constante fora das pontas). */
function along(line: V3[], x: number): V3 {
  if (x <= line[0][0]) return line[0]
  for (let i = 1; i < line.length; i++) {
    if (x > line[i][0]) continue
    const [a, b] = [line[i - 1], line[i]]
    const t = (x - a[0]) / (b[0] - a[0] || 1)
    return [x, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
  }
  return line[line.length - 1]
}

/** Distância ao polígono no plano xy, negativa dentro. */
function polygonDistance(poly: V3[], x: number, y: number): number {
  let inside = false
  let best = Infinity
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i]
    const [bx, by] = poly[j]
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
    const t = clamp01(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1))
    best = Math.min(best, Math.hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t))
  }
  return inside ? -best : best
}

/** Aresta de `a` para `b` num número só: `a * EDGE + b`. */
const EDGE = 2 ** 26

/** Mapa da superfície da frente (maior z) em uma grade xy. */
export class DepthMap {
  private readonly z: Float32Array
  private readonly t: Int32Array
  constructor(private readonly p: ArrayLike<number>, private readonly tri: ArrayLike<number>, private readonly x0: number, private readonly y0: number,
    private readonly w: number, private readonly h: number, private readonly step: number) {
    this.z = new Float32Array(w * h).fill(-Infinity)
    this.t = new Int32Array(w * h).fill(-1)
    for (let t = 0; t < tri.length; t += 3) {
      const [a, b, c] = [tri[t] * 3, tri[t + 1] * 3, tri[t + 2] * 3]
      const [ax, ay, bx, by, cx, cy] = [p[a], p[a + 1], p[b], p[b + 1], p[c], p[c + 1]]
      const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
      if (Math.abs(den) < 1e-9) continue
      const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - x0) / step))
      const i1 = Math.min(w - 1, Math.floor((Math.max(ax, bx, cx) - x0) / step))
      const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - y0) / step))
      const j1 = Math.min(h - 1, Math.floor((Math.max(ay, by, cy) - y0) / step))
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const [x, y] = [x0 + i * step, y0 + j * step]
          const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den
          const v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den
          if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue
          const z = u * p[a + 2] + v * p[b + 2] + (1 - u - v) * p[c + 2]
          if (z > this.z[j * w + i]) { this.z[j * w + i] = z; this.t[j * w + i] = t }
        }
      }
    }
  }

  at(x: number, y: number): number {
    const i = Math.round((x - this.x0) / this.step)
    const j = Math.round((y - this.y0) / this.step)
    return i < 0 || j < 0 || i >= this.w || j >= this.h ? -Infinity : this.z[j * this.w + i]
  }

  /** Triângulo da frente em (x, y): os três vértices e o peso de cada um. */
  hit(x: number, y: number): { v: V3; k: V3 } | null {
    const i = Math.round((x - this.x0) / this.step)
    const j = Math.round((y - this.y0) / this.step)
    const t = i < 0 || j < 0 || i >= this.w || j >= this.h ? -1 : this.t[j * this.w + i]
    if (t < 0) return null
    const v: V3 = [this.tri[t], this.tri[t + 1], this.tri[t + 2]]
    const [a, b, c] = v.map((q): V3 => [this.p[q * 3], this.p[q * 3 + 1], 0])
    return { v, k: closestOnTriangle([x, y, 0], a, b, c) }
  }
}

/** Cor (sRGB 0–255) da pintura original do olho em (x, y), no referencial do rosto. */
type Paint = (x: number, y: number) => V3

/** Ponto mais próximo do triângulo, em coordenadas baricêntricas (Ericson, RTCD 5.1.5). */
function closestOnTriangle(p: V3, a: V3, b: V3, c: V3): V3 {
  const sub = (u: V3, v: V3): V3 => [u[0] - v[0], u[1] - v[1], u[2] - v[2]]
  const dot = (u: V3, v: V3) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]
  const [ab, ac, ap] = [sub(b, a), sub(c, a), sub(p, a)]
  const [d1, d2] = [dot(ab, ap), dot(ac, ap)]
  if (d1 <= 0 && d2 <= 0) return [1, 0, 0]
  const bp = sub(p, b)
  const [d3, d4] = [dot(ab, bp), dot(ac, bp)]
  if (d3 >= 0 && d4 <= d3) return [0, 1, 0]
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3 || 1); return [1 - v, v, 0] }
  const cp = sub(p, c)
  const [d5, d6] = [dot(ab, cp), dot(ac, cp)]
  if (d6 >= 0 && d5 <= d6) return [0, 0, 1]
  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6 || 1); return [1 - w, 0, w] }
  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6) || 1); return [0, 1 - w, w] }
  const s = 1 / (va + vb + vc || 1)
  return [va * s, vb * s, vc * s]
}

/** Normais com vértices coincidentes somados (sem emenda nas costuras de UV). */
function weldedNormals(p: ArrayLike<number>, tri: number[], weld: Int32Array, out: Float32Array): void {
  out.fill(0)
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, c] = [tri[t] * 3, tri[t + 1] * 3, tri[t + 2] * 3]
    const [ux, uy, uz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]]
    const [vx, vy, vz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]
    const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    for (let k = 0; k < 3; k++) {
      const w = weld[tri[t + k]] * 3
      out[w] += nx; out[w + 1] += ny; out[w + 2] += nz
    }
  }
  for (let i = 0; i < weld.length; i++) {
    const w = weld[i] * 3
    if (weld[i] === i) {
      const l = Math.hypot(out[w], out[w + 1], out[w + 2]) || 1
      out[w] /= l; out[w + 1] /= l; out[w + 2] /= l
    } else out.copyWithin(i * 3, w, w + 3)
  }
}

interface EyeFit {
  side: 'Left' | 'Right'
  rim: V3[]
  /** Linha onde as pálpebras se encontram ao fechar. */
  closed: V3[]
  center: V3
  radius: number
  /** Quanto o contorno foi alargado e aberto. */
  stretch: [number, number]
  /** Olho pintado num rosto realista: recorte e pálpebra humanos, íris e branco do próprio rosto. */
  own?: { iris?: PaintedEye['iris']; look: [number, number]; paint: Paint }
  /** Olho grande pintado: íris (raio e cor) e cor da pele em volta. A pálpebra é fabricada. */
  drawn?: { iris?: PaintedEye['iris']; skin: V3; human: EyeFit; look: [number, number]; paint: Paint; lid: V3[]; around: V3[]; lash: V3 }
  /** O contorno desceu até o fim de um olho de desenho: a pálpebra de cima vai mais longe, e passa mais à frente da de baixo. */
  grown?: boolean
  /** Ponto mais claro da pintura do olho (Lab). */
  light?: number
}

const originals = new WeakMap<THREE.Mesh, { source: THREE.BufferGeometry; built: THREE.BufferGeometry }>()

/** A malha como veio do arquivo, mesmo depois de riggada. */
export function sourceGeometry(mesh: THREE.Mesh): THREE.BufferGeometry {
  const o = originals.get(mesh)
  return o && o.built === mesh.geometry ? o.source : mesh.geometry
}

/**
 * O modelo sem os cortes do rig e parado, no mesmo lugar: é nele que se mede um clique ou um raio.
 * No rosto montado o raio entra pelo buraco do olho ou pela boca e só bate na nuca.
 */
export function uncut(mesh: THREE.Mesh): THREE.Mesh {
  const source = sourceGeometry(mesh)
  if (source === mesh.geometry) return mesh
  const whole = new THREE.Mesh(source, mesh.material)
  whole.matrixAutoUpdate = false
  whole.matrix.copy(mesh.matrixWorld)
  whole.matrixWorld.copy(mesh.matrixWorld)
  return whole
}

/** Troca a geometria pela riggada e tira a anatomia de uma montagem anterior. */
export function install(mesh: THREE.Mesh, source: THREE.BufferGeometry, built: THREE.BufferGeometry): void {
  const old = originals.get(mesh)
  if (old && old.built === mesh.geometry) old.built.dispose()
  originals.set(mesh, { source, built })
  mesh.geometry = built
  mesh.updateMorphTargets()
  for (const name of [MOUTH_INTERIOR_NAME, EYE_ANATOMY_NAME]) {
    const g = mesh.getObjectByName(name)
    // As pálpebras do focinho usam o material da própria pele: esse não se descarta.
    g?.traverse((x) => { (x as THREE.Mesh).geometry?.dispose(); if ((x as THREE.Mesh).material !== mesh.material) ((x as THREE.Mesh).material as THREE.Material)?.dispose?.() })
    g?.removeFromParent()
  }
}

/**
 * O GLTFLoader guarda os nomes dos morphs só no dicionário da malha. Sem eles nos atributos,
 * os morphs que o modelo já tinha perderiam o nome e os ARKit antigos ficariam em dobro.
 */
export function nameMorphs(mesh: THREE.Mesh, source: THREE.BufferGeometry): void {
  for (const [name, at] of Object.entries(mesh.morphTargetDictionary ?? {})) {
    for (const list of Object.values(source.morphAttributes)) if (list[at] && !list[at].name) list[at].name = name
  }
}

/** Fundura (cm da referência) abaixo da qual a boca aberta do modelo não tem interior: nem língua nem dente cabem. */
const DENT = 1.2

/** Diz se um ponto está do lado de fora da pele mais próxima (até `reach`); `around` são os pontos que vão ser perguntados. */
export function outsideSkin(P: ArrayLike<number>, tri: ArrayLike<number>, mirrored: boolean, around: V3[], reach = 2.5): (p: V3) => boolean {
  const [lo, hi] = [Math.min, Math.max].map((f, s) => [0, 1, 2].map((c) => around.reduce((m, q) => f(m, q[c]), s ? -Infinity : Infinity) + (s ? reach : -reach)))
  const cells = new Map<number, number[]>()
  const cell = (x: number) => Math.floor(x)
  const keyOf = (x: number, y: number, z: number) => ((x + 512) * 1024 + y + 512) * 1024 + z + 512
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b] = [Math.min, Math.max].map((f) => [0, 1, 2].map((c) => f(P[tri[t] * 3 + c], P[tri[t + 1] * 3 + c], P[tri[t + 2] * 3 + c])))
    if (a.some((q, c) => q > hi[c]) || b.some((q, c) => q < lo[c])) continue
    for (let x = cell(a[0]); x <= cell(b[0]); x++) for (let y = cell(a[1]); y <= cell(b[1]); y++) for (let z = cell(a[2]); z <= cell(b[2]); z++) {
      const list = cells.get(keyOf(x, y, z))
      if (list) list.push(t)
      else cells.set(keyOf(x, y, z), [t])
    }
  }
  const [f, p, hit, n] = [new THREE.Triangle(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  const known = new Map<string, boolean>()
  return (q) => {
    const name = q.join()
    if (known.has(name)) return known.get(name)!
    p.set(...q)
    let [best, out] = [reach, false]
    const [cx, cy, cz] = q.map(cell)
    // Em cascas, da célula do ponto para fora: quando a casca já está mais longe que o achado, acabou.
    for (let ring = 0; ring <= Math.ceil(reach) && ring - 1 < best; ring++) for (let x = -ring; x <= ring; x++) for (let y = -ring; y <= ring; y++) {
      const wall = Math.max(Math.abs(x), Math.abs(y)) === ring
      for (let z = -ring; z <= ring; z += wall || !ring ? 1 : 2 * ring) for (const t of cells.get(keyOf(cx + x, cy + y, cz + z)) ?? []) {
        f.a.fromArray(P, tri[t] * 3); f.b.fromArray(P, tri[t + 1] * 3); f.c.fromArray(P, tri[t + 2] * 3)
        f.closestPointToPoint(p, hit)
        const d = hit.distanceTo(p)
        if (d >= best) continue
        best = d
        // De raspão (a beira da pele) não dá para dizer de que lado está.
        out = f.getNormal(n).multiplyScalar(mirrored ? -1 : 1).dot(hit.sub(p)) < -0.3 * d
      }
    }
    known.set(name, out)
    return out
  }
}

/** Constrói o rosto completo. Troca `mesh.geometry` e devolve os nomes dos morphs. */
export function buildFaceRig(mesh: THREE.Mesh, lm: FaceLandmarks, tpl: FaceTemplate, opts: FaceRigOptions): string[] {
  const source = reduceGeometry(sourceGeometry(mesh), RIG_TARGET_VERTICES)
  nameMorphs(mesh, source)
  const srcPos = source.getAttribute('position') as THREE.BufferAttribute | undefined
  if (!srcPos) throw new Error('A malha selecionada não tem vértices (position).')
  if (srcPos.count > MAX_RIG_VERTICES) {
    throw new Error(
      `Malha muito densa para o rig (${srcPos.count.toLocaleString('pt-BR')} vértices, máx. ` +
        `${MAX_RIG_VERTICES.toLocaleString('pt-BR')}). Gere com qualidade menor ` +
        `(Rápido/Equilibrado) ou simplifique o modelo, depois rigge.`,
    )
  }

  // Focinho comprido com olho esculpido: outra boca (mandíbula de dobradiça), outro rig. Sem olho
  // esculpido ele não fabrica o globo: focinho curto segue o caminho da cabeça de referência; o
  // comprido fica com os olhos parados, porque a cabeça de gente rasgava o rosto (visto num dragão e num dino).
  const scaly = opts.eyeOptions?.lowerLid !== undefined
  const muzzleSkin = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
  const ends = scaly && opts.mouth && !opts.mouthOptions?.beak ? mouthEnds(source, lm, readTexels(muzzleSkin as THREE.MeshStandardMaterial, 1024)) : null
  const wide = ends && muzzleFrame({ ...lm, mouthLeft: ends[0], mouthRight: ends[1] }, scaly)
  const muzzle = wide || muzzleFrame(lm, scaly)
  if (wide) wide.calm = Math.min(1, new THREE.Vector3(...lm.mouthLeft).distanceTo(new THREE.Vector3(...lm.mouthRight)) / wide.width)
  const beast = muzzle && buildMuzzleRig(source, muzzle, opts, [lm.eyeLeft, lm.eyeRight], muzzleSkin, MOUTH_INTERIOR_NAME, `${EYE_ANATOMY_NAME}_lids`)
  const blind = !!beast && !beast.eyes && muzzle!.length > BLIND_LENGTH
  if (beast && !beast.eyes && !blind) beast.geometry.dispose()
  // Um globo achado e o outro não: um dos cliques dos olhos está fora (medido: um clique num
  // chifre punha a boca na testa). Melhor avisar do que montar torto.
  if (beast && beast.eyes === 1) {
    beast.geometry.dispose()
    throw new Error('Só achei o globo de um dos olhos. Clique bem no meio de cada olho e monte de novo.')
  }
  if (beast && (beast.eyes || blind)) {
    install(mesh, source, beast.geometry)
    if (beast.lids) {
      const group = new THREE.Group()
      group.name = EYE_ANATOMY_NAME
      group.add(beast.lids)
      mesh.add(group)
    }
    if (beast.mouth) {
      const group = new THREE.Group()
      group.name = MOUTH_INTERIOR_NAME
      group.add(beast.mouth)
      mesh.add(group)
    }
    return beast.names
  }

  // ── Referencial comum ─────────────────────────────────────────────────────
  const T = tpl.positions
  const L68 = tpl.landmarks
  const raw = (i: number): V3 => [T[i * 3], T[i * 3 + 1], T[i * 3 + 2]]
  const mid = (...ps: V3[]): V3 => [0, 1, 2].map((k) => ps.reduce((s, p) => s + p[k], 0) / ps.length) as V3
  // Em focinho a frente vem da superfície: ver `faceForward`.
  if (!lm.forward) lm = { ...lm, forward: faceForward(source, lm) }
  const f = computeFaceFrame(lm, meshCentroid(srcPos))
  // Um NaN num ponto passaria pelas comparações abaixo e contaminaria todos os morphs.
  const finite = (x: unknown): boolean =>
    typeof x === 'number' ? Number.isFinite(x) : !x || typeof x !== 'object' || Object.values(x).every(finite)
  // Olhos no mesmo ponto zeram a unidade de medida e os mapas de profundidade estouram a memória.
  if (!finite(lm) || ![f.right, f.up, f.fwd].every((a) => a.lengthSq() >= 0.25) || !(f.eyeW >= 0.05 * f.mouthW)) {
    throw new Error(
      'Pontos do rosto degenerados (olhos e boca coincidentes/colineares). ' +
        'Remarque com mais separação entre olhos, cantos da boca e lábios.',
    )
  }
  const origin = mid(raw(L68[48]), raw(L68[54]))
  const tp = (i: number): V3 => { const p = raw(i); return [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]] }
  const tplEye = [0, 1].map((e) => mid(...tpl.eyes[e].map(tp)))
  const unit = f.eyeW / dist(tplEye[0], tplEye[1]) // unidade da malha por cm da referência
  const [r, u, w, o] = [f.right, f.up, f.fwd, f.mouthC]
  const toFace = (x: number, y: number, z: number): V3 => {
    const [dx, dy, dz] = [(x - o.x) / unit, (y - o.y) / unit, (z - o.z) / unit]
    return [dx * r.x + dy * r.y + dz * r.z, dx * u.x + dy * u.y + dz * u.z, dx * w.x + dy * w.y + dz * w.z]
  }
  const turn = (x: number, y: number, z: number): V3 => [
    (x * r.x + y * u.x + z * w.x) * unit, (x * r.y + y * u.y + z * w.y) * unit, (x * r.z + y * u.z + z * w.z) * unit,
  ]
  const toMesh = (x: number, y: number, z: number): V3 => {
    const d = turn(x, y, z)
    return [d[0] + o.x, d[1] + o.y, d[2] + o.z]
  }
  const mirrored = new THREE.Vector3().crossVectors(r, u).dot(w) < 0
  const here = (p: V3): V3 => toFace(p[0], p[1], p[2])

  const names = [...tpl.shapes.keys(), 'tongueOut']
  const edit = new EditMesh(source, toFace, new Set(names))
  const P = edit.p
  const catEyes = opts.mouthOptions?.cat ? [here(lm.eyeLeft), here(lm.eyeRight)] as Eyes : null
  if (catEyes) shave(P, edit.tri, catEyes, mirrored)
  // Antes do remendo do rosto: os vértices novos ainda não têm cor para ler.
  const paintOn = opts.mouth || opts.eyes ? painter() : null
  const beard = () => {
    const front = new DepthMap(P, edit.tri, ...BEARD_VIEW)
    return findBeard((x, y) => front.at(x, y), paintOn!(front), (here(lm.eyeLeft)[1] + here(lm.eyeRight)[1]) / 2, here(lm.lowerLip)[1])
  }
  const hair = opts.mouth && paintOn && !catEyes ? beard() : null
  if (catEyes && paintOn) closeHoles(edit, (...box) => new DepthMap(P, edit.tri, ...box), catEyes, mirrored, true, paintOn)
  if (opts.eyes) closeHoles(edit, (...box) => new DepthMap(P, edit.tri, ...box), [here(lm.eyeLeft), here(lm.eyeRight)], mirrored, !!catEyes)

  // ── 1. Encaixe ────────────────────────────────────────────────────────────
  const from: V3[] = []
  const to: V3[] = []
  if (lm.points) {
    // Contorno do rosto fica de fora: é silhueta, a profundidade ali não é confiável.
    for (let i = 7; i < 68; i++) {
      if (i > 9 && i < 17) continue
      from.push(tp(L68[i]))
      to.push(here(lm.points[i]))
    }
  } else {
    const pair = (a: V3, b?: V3) => { if (b) { from.push(a); to.push(here(b)) } }
    pair(tplEye[0], lm.eyeLeft)
    pair(tplEye[1], lm.eyeRight)
    pair(tp(L68[48]), lm.mouthLeft)
    pair(tp(L68[54]), lm.mouthRight)
    pair(mid(tp(L68[51]), tp(L68[62])), lm.upperLip)
    pair(mid(tp(L68[57]), tp(L68[66])), lm.lowerLip)
    pair(tp(L68[19]), lm.browLeft)
    pair(tp(L68[24]), lm.browRight)
    pair(tp(L68[8]), lm.jaw)
  }
  // Boca que o modelo já traz aberta: não se corta nem se põe dente e língua de fábrica no meio.
  let gap = opts.mouth
    ? findMouthGap(P, edit.tri, { left: here(lm.mouthLeft), right: here(lm.mouthRight), upper: here(lm.upperLip), lower: here(lm.lowerLip) }, mirrored)
    : null
  /** Vão raso que foi fechado: os lábios se encontram onde estava a beira de cima. */
  let dent: MouthGap | null = null
  // Vão raso é um sulco ou uma mancha afundada, sem nada dentro: fecha, e a boca segue como a de lábios encostados.
  // Bem mais alto que fundo é o vão entre as pontas do bigode: a pele ali é parede, e fechar abriria um buraco.
  const amid = gap ? (gap.x0 + gap.x1) / 2 : 0
  const deep = gap ? gap.front(amid) - gap.back(amid) : 0
  if (gap && deep < DENT && gap.upper(amid) - gap.lower(amid) < 1.7 * deep) {
    const jaw = gap.jaw(P, edit.tri, edit.count)
    const cell = gap.width / 120
    const front = new DepthMap(P, edit.tri, gap.x0 - 10 * cell, gap.middle(amid, gap.front(amid)) - 100 * cell, 160, 200, cell)
    const g = seenGap(gap, (x, y) => front.at(x, y))
    // O corte passa um fio abaixo da beira de cima: acima dela, a sobra ficaria presa no lábio de baixo.
    const line = (x: number) => g.upper(x) - 0.01 * g.width
    dent = { ...g, lower: line, upper: line }
    for (let v = 0; v < edit.count; v++) if (jaw[v] > 0) P[v * 3 + 1] += jaw[v] * dentLift(g, P[v * 3], P[v * 3 + 1])
    for (const q of to) if (q[1] < gap.middle(q[0], q[2])) q[1] += dentLift(g, q[0], q[1])
    gap = null
  }
  if (lm.points) openShut()
  // Pontos detectados têm ruído de ~1 mm: não passar exatamente por eles.
  const fit: Warp = fitWarp(from, to, lm.points ? 0.03 : 1e-3)
  const S = fit.scale
  /**
   * Escala dos movimentos. A metade de baixo do rosto usa o tamanho da boca do personagem:
   * numa criatura de boca pequena ela abre pouco, em vez de abrir como a de uma pessoa. É uma
   * escala só para a região inteira, porque o queixo gira como peça rígida.
   */
  const span = (i: number, j: number, k: number) => Math.abs(fit.apply(tp(L68[i]))[k] - fit.apply(tp(L68[j]))[k]) / (Math.abs(tp(L68[i])[k] - tp(L68[j])[k]) || 1)
  const within = (x: number, k: number) => Math.min(1.5 * S[k], Math.max(0.2 * S[k], x))
  const M: V3 = [within(span(48, 54, 0), 0), within(span(51, 8, 1), 1), 0]
  M[2] = (M[0] + M[1]) / 2
  /** Boca bem mais larga que a humana (focinho de macaco): os cantos caem na lateral íngreme do rosto. */
  const broad = M[0] > 1.3 * S[0]
  const noseY = tp(L68[33])[1]
  const carry = (i: number, d: ArrayLike<number>, k: number, gain: number, out: Float32Array, at: number, mouth = false) => {
    const t = mouth ? 0 : smooth((T[i * 3 + 1] - origin[1] - noseY) / 2.5)
    for (let c = 0; c < 3; c++) out[at + c] = d[k + c] * (M[c] + (S[c] - M[c]) * t) * gain
  }
  const depth = new DepthMap(P, edit.tri, -11, -10, 221, 251, 0.1)

  // Assenta a referência na superfície: o encaixe pelos pontos erra a profundidade entre eles.
  const skin = tpl.parts.skin
  const skinVerts = [...new Set(skin)]
  const at: V3[] = []
  const off: number[][] = []
  for (const i of skinVerts) {
    const p = fit.apply(tp(i))
    if (p[2] < -7 || Math.abs(p[0]) > 7) continue
    const dz = depth.at(p[0], p[1]) - p[2]
    if (Math.abs(dz) > 2 || at.some((q) => dist(p, q) < 1.1)) continue
    at.push(p)
    off.push([dz])
  }
  const sink = at.length > 8 ? rbfField(at, off, 1.5, 0.05) : () => [0]
  let crease: V3[] = []
  const place = (p: V3): V3 => {
    const q = fit.apply(p)
    const z = q[2] + sink(q)[0]
    if (crease.length) {
      const c = along(crease, q[0])
      const fade = Math.max(0, crease[0][0] - q[0], q[0] - crease[crease.length - 1][0])
      q[1] += c[2] * Math.exp(-(((q[1] - c[1]) / 0.8) ** 2) - (fade / 0.5) ** 2)
    }
    return [q[0], q[1], z]
  }

  // ── 2. Cortes ─────────────────────────────────────────────────────────────
  const placeSeam = () => {
    const s = tpl.seam.map((p) => place([p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]]))
    for (let i = 1; i < s.length; i++) s[i][0] = Math.max(s[i][0], s[i - 1][0] + 1e-3)
    return s
  }
  if (opts.mouth) crease = gap ?? dent ? gapLine((gap ?? dent)!, placeSeam()) : findCrease(placeSeam())
  const seam = placeSeam()
  const [xL, xR] = [seam[0][0], seam[seam.length - 1][0]]
  // Olho âmbar em pele cinza (troll): um ou outro ponto amarelado é luz na pele. Vale quando os dois olhos, juntos, são assim em mais da metade.
  const edges = opts.eyes ? fitEyes().map(toToneEdge) : []
  const amber = edges.reduce((s, e) => s + e.golden, 0) > 25
  const eyes: EyeFit[] = edges.map((e) => e.fit(amber))
  // Presa para fora da boca fechada (meio-orc) passa pela frente do outro lábio: o corte dá a volta nela.
  // Lida antes de a malha ser refinada: os vértices novos não têm cor.
  const tusks: { x: number; from: number; to: number; up: boolean }[] = []
  const notch = opts.mouth && !gap ? tuskNotch() : () => 0

  const onLipBand = (v: number) => {
    const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
    if (x < xL - 0.8 || x > xR + 0.8) return false
    const s = along(seam, x)
    return Math.abs(y - s[1]) < 1.6 && Math.abs(z - s[2]) < 1.3
  }
  const nearEye = (v: number, reach: number) => {
    const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
    return eyes.some((e) => z > e.center[2] - 0.6 && z < e.center[2] + e.radius + 2.5
      && Math.hypot(x - e.center[0], y - e.center[1]) < e.radius * 1.5 + reach
      && (!e.drawn || polygonDistance(e.rim, x, y) < 0.4 + reach))
  }
  // Malhas simples precisam de mais triângulos para lábios e pálpebras dobrarem.
  for (let pass = 0; pass < 7; pass++) {
    const done = edit.split((a, b) => {
      const len = Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2])
      const limit = eyes.length && (nearEye(a, 0.3) || nearEye(b, 0.3)) ? LID_EDGE
        : opts.mouth && (onLipBand(a) || onLipBand(b)) ? LIP_EDGE : Infinity
      return len > limit * 1.4 ? 0.5 : 0
    })
    if (!done || edit.count > MAX_RIG_VERTICES * 1.2) break
  }

  /** O quanto os lábios avançam em x, sem contar o nariz logo acima deles. */
  const lipFront = (x: number) => Math.max(...[-0.4, -0.2, 0, 0.2, 0.4].map((d) => depth.at(x, along(seam, x)[1] + d)))

  /** +1 lábio de cima, −1 de baixo, 0 fora da boca. */
  const lip = new Map<number, number>()
  const lipRim: { v: number; upper: boolean }[] = []
  let jaws = gap?.jaw(P, edit.tri, edit.count)
  if (gap) {
    for (let v = 0; v < edit.count; v++) {
      const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
      if (x > gap.x0 && x < gap.x1 && z > gap.back(x) && Math.abs(y - gap.middle(x, z)) < 0.8 * gap.width) lip.set(v, jaws![v] > 0.5 ? -1 : 1)
    }
  } else if (opts.mouth) {
    // Bordas abertas da malha: arestas usadas por um triângulo só.
    const openEdges = () => {
      const all = new Set<number>()
      for (let t = 0; t < edit.tri.length; t += 3) for (let k = 0; k < 3; k++) all.add(edit.tri[t + k] * EDGE + edit.tri[t + ((k + 1) % 3)])
      return [...all].filter((e) => !all.has((e % EDGE) * EDGE + Math.floor(e / EDGE)))
    }
    const openBefore = new Set(openEdges())
    // Dobras e bolsas que o modelo já tenha atrás dos lábios tapariam a boca nova.
    const buried = (v: number) => {
      const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
      const s = along(seam, x)
      return x > xL && x < xR && Math.abs(y - s[1]) < 1.6 && z > s[2] - 6 && z < depth.at(x, y) - 0.3
    }
    // Na ponta da boca larga não há lábio dobrado: o que parece estar atrás é a lateral do focinho.
    const atCorner = (...vs: number[]) => {
      const x = vs.reduce((sum, v) => sum + P[v * 3], 0) / vs.length
      return broad && Math.min(x - xL, xR - x) < 0.1 * (xR - xL)
    }
    // Sob o nariz a pele some atrás dele para quem olha de frente, mas é rosto, não dobra do lábio:
    // ou está à frente dos lábios, ou quem olha de baixo a vê. O queixo que recua sob o lábio também.
    const TILT = 0.5
    const low = (x: number, y: number, z: number): V3 => [x, y * Math.cos(TILT) + z * Math.sin(TILT), z * Math.cos(TILT) - y * Math.sin(TILT)]
    const lowP = new Float32Array(edit.count * 3)
    for (let v = 0; v < edit.count; v++) lowP.set(low(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]), v * 3)
    const lowMid = low(0, ...(seam[seam.length >> 1].slice(1) as [number, number]))[1]
    const fromBelow = new DepthMap(lowP, edit.tri, -5, lowMid - 5, 101, 101, 0.1)
    const underNose = (a: number, b: number, c: number) => {
      const [x, y, z] = [0, 1, 2].map((k) => (P[a * 3 + k] + P[b * 3 + k] + P[c * 3 + k]) / 3)
      const s = along(seam, x)
      // Bigode por cima do lábio: a parte de baixo dele vai da ponta até o lábio de baixo, e é rosto. Sem ela ficava um
      // rasgo (gnomo). O que está à frente do lábio de baixo não é dobra dele, a não ser o fundo do sulco que foi fechado.
      if (y < s[1] + 0.6 && y > s[1] - 0.1) return !dent && z > Math.min(s[2], ...[0.2, 0.4, 0.6].map((d) => depth.at(x, s[1] - d))) - 0.1
      if (z > lipFront(x) - 0.3) return true
      const q = low(x, y, z)
      return q[2] > fromBelow.at(q[0], q[1]) - 0.25
    }
    edit.removeTriangles((a, b, c) => {
      if (atCorner(a, b, c) || underNose(a, b, c)) return false
      if (buried(a) && buried(b) && buried(c)) return true
      // Lábio que dobra para dentro: fica a parte da frente, sai a que entra na boca.
      const [x, y, z] = [0, 1, 2].map((k) => (P[a * 3 + k] + P[b * 3 + k] + P[c * 3 + k]) / 3)
      return x > xL && x < xR && Math.abs(y - along(seam, x)[1]) < 1.6 && z > along(seam, x)[2] - 6 && z < depth.at(x, y) - 0.35
    })
    const cutAt = (x: number) => along(seam, x)[1] + notch(x)
    const above = (v: number) => {
      const d = P[v * 3 + 1] - cutAt(P[v * 3])
      return Math.abs(d) < 0.015 ? 0 : d
    }
    const inSpan = (x: number) => x > xL && x < xR
    const rim = new Set<number>()
    for (let v = 0; v < edit.count; v++) if (onLipBand(v) && above(v) === 0 && inSpan(P[v * 3])) rim.add(v)
    const first = edit.count
    edit.split((a, b) => {
      if (!onLipBand(a) || !onLipBand(b)) return 0
      const [da, db] = [above(a), above(b)]
      if (da * db >= 0) return 0
      let [lo, hi] = [0, 1]
      const g = (t: number) => {
        const x = P[a * 3] + (P[b * 3] - P[a * 3]) * t
        return P[a * 3 + 1] + (P[b * 3 + 1] - P[a * 3 + 1]) * t - cutAt(x)
      }
      for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if (g(m) * da > 0) lo = m; else hi = m }
      return lo
    })
    for (let v = first; v < edit.count; v++) if (inSpan(P[v * 3])) rim.add(v)
    // O topo do lábio de baixo costuma entrar por trás do de cima. Cortado, viraria uma tira
    // pendurada no lábio errado: sai, porque a boca nova ocupa esse lugar.
    const cell = (xR - xL + 1) / 239
    // Altura pelo que o teste abaixo consulta (0,9 acima e abaixo do corte), não fixa: em boca
    // estreita a célula encolhe e um mapa de 100 linhas acabava logo acima do corte.
    const seamY = seam.map((p) => p[1])
    const front = new DepthMap(P, edit.tri, xL - 0.5, Math.min(...seamY) - 1.2, 240,
      Math.min(2000, Math.ceil((Math.max(...seamY) - Math.min(...seamY) + 2.4) / cell) + 1), cell)
    edit.removeTriangles((a, b, c) => {
      if (atCorner(a, b, c) || underNose(a, b, c)) return false
      const [x, y, z] = [0, 1, 2].map((k) => (P[a * 3 + k] + P[b * 3 + k] + P[c * 3 + k]) / 3)
      if (!(x > xL && x < xR && Math.abs(y - along(seam, x)[1]) < 0.9 && z > along(seam, x)[2] - 2)) return false
      // A parede do vinco é íngreme: dentro de uma célula do mapa ela já fica "atrás" de si
      // mesma. A folga cresce com a inclinação, senão a parede some e a borda vira uma tira solta.
      const [ux, uy, uz, vx, vy, vz] = [0, 1, 2].map((k) => P[b * 3 + k] - P[a * 3 + k]).concat([0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k]))
      const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
      const steep = Math.hypot(nx, ny) / Math.max(Math.abs(nz), 0.05 * Math.hypot(nx, ny, nz), 1e-12)
      return z < front.at(x, y) - 0.05 - 1.5 * cell * steep
    })
    // Ilhas: pedaços acima do corte que, tirando a própria linha do corte, não se ligam ao resto do
    // rosto. São o topo do lábio de baixo que passava por trás do de cima e ficou perto demais da
    // frente para o teste de profundidade pegar. Presos ao lábio de cima, apareciam como tira.
    {
      const root = new Int32Array(edit.count)
      for (let v = 0; v < root.length; v++) root[v] = v
      const find = (i: number) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i }
      // Malha com vértices duplicados (costura de UV, sombreamento chapado) só é contínua pela posição.
      const at = new Map<string, number>()
      for (let v = 0; v < edit.count; v++) {
        if (rim.has(v)) continue
        const k = `${Math.round(P[v * 3] * 1e4)},${Math.round(P[v * 3 + 1] * 1e4)},${Math.round(P[v * 3 + 2] * 1e4)}`
        const o = at.get(k)
        if (o === undefined) at.set(k, v); else root[find(v)] = find(o)
      }
      for (let t = 0; t < edit.tri.length; t += 3) {
        const free = [edit.tri[t], edit.tri[t + 1], edit.tri[t + 2]].filter((v) => !rim.has(v))
        for (let k = 1; k < free.length; k++) root[find(free[k])] = find(free[0])
      }
      const anchored = new Set<number>()
      for (let v = 0; v < edit.count; v++) {
        const d = above(v)
        if (!rim.has(v) && !(inSpan(P[v * 3]) && onLipBand(v) && Math.abs(d) < 0.9)) anchored.add(find(v))
      }
      edit.removeTriangles((a, b, c) => {
        const free = [a, b, c].filter((v) => !rim.has(v))
        return free.length > 0 && !anchored.has(find(free[0]))
      })
    }
    const twin = new Map<number, number>()
    for (const v of rim) twin.set(v, edit.clone(v))
    for (let t = 0; t < edit.tri.length; t += 3) {
      const tri = [edit.tri[t], edit.tri[t + 1], edit.tri[t + 2]]
      if (!tri.some((v) => rim.has(v))) continue
      const [x, y] = [0, 1].map((k) => (P[tri[0] * 3 + k] + P[tri[1] * 3 + k] + P[tri[2] * 3 + k]) / 3)
      // O vértice fora da linha decide o lado; o centro de um triângulo fino engana.
      const loose = tri.find((v) => !rim.has(v))
      if ((loose === undefined ? y - cutAt(x) : above(loose)) < 0) for (let k = 0; k < 3; k++) edit.tri[t + k] = twin.get(tri[k]) ?? tri[k]
    }
    for (let v = 0; v < edit.count; v++) if (onLipBand(v)) lip.set(v, above(v) >= 0 ? 1 : -1)
    for (const [v, t] of twin) {
      lip.set(v, 1)
      lip.set(t, -1)
      lipRim.push({ v, upper: true }, { v: t, upper: false })
    }
    // Bordas que a retirada de pele deixou (dobras, o que ficava atrás do outro lábio).
    const inRim = new Set(lipRim.map((r) => r.v))
    const fresh: [number, number][] = []
    for (const e of openEdges()) {
      if (openBefore.has(e)) continue
      const [a, b] = [Math.floor(e / EDGE), e % EDGE]
      if (inRim.has(a) || inRim.has(b) || !onLipBand(a) || !onLipBand(b) || !inSpan(P[a * 3]) || !inSpan(P[b * 3])) continue
      fresh.push([a, b])
    }
    // A pele sai triângulo a triângulo, então essa borda fica em zigue-zague. Alisa ao longo dela
    // mesma. Por posição, não por índice: malha com vértices duplicados não pode abrir.
    {
      const spot = (v: number) => `${Math.round(P[v * 3] * 1e4)},${Math.round(P[v * 3 + 1] * 1e4)},${Math.round(P[v * 3 + 2] * 1e4)}`
      const next = new Map<string, Set<string>>()
      for (const [a, b] of fresh) {
        const [ka, kb] = [spot(a), spot(b)]
        if (ka === kb) continue
        for (const [x, y] of [[ka, kb], [kb, ka]]) { const l = next.get(x); if (l) l.add(y); else next.set(x, new Set([y])) }
      }
      const members = new Map<string, number[]>()
      for (let v = 0; v < edit.count; v++) {
        const k = spot(v)
        if (!next.has(k)) continue
        const l = members.get(k)
        if (l) l.push(v); else members.set(k, [v])
      }
      const at = new Map<string, V3>()
      for (const [k, l] of members) at.set(k, [P[l[0] * 3], P[l[0] * 3 + 1], P[l[0] * 3 + 2]])
      for (let pass = 0; pass < 8; pass++) {
        const moved = new Map<string, V3>()
        for (const [k, near] of next) {
          if (near.size !== 2) continue
          const [a, b] = [...near].map((x) => at.get(x)!)
          const c = at.get(k)!
          moved.set(k, [0, 1, 2].map((i) => (a[i] + 2 * c[i] + b[i]) / 4) as V3)
        }
        for (const [k, q] of moved) at.set(k, q)
      }
      for (const [k, l] of members) for (const v of l) for (let c = 0; c < 3; c++) P[v * 3 + c] = at.get(k)![c]
    }
    if (dent) shutSlit(dent)
  }

  const lidRim: { v: number; eye: EyeFit }[] = []
  /** Folha de trás de uma casca dupla: fica atrás da pálpebra em vez de assentar no globo junto com ela. */
  const lining = new Set<number>()
  for (const eye of eyes) {
    // Olho grande: só a pele que se liga à parte visível dele. Atrás pode estar o céu da boca.
    const facing = eye.drawn && facingSkin(eye)
    const before = edit.count
    const inBand = (v: number) => {
      if (facing) return v >= before || facing.has(v)
      const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
      return z > eye.center[2] - 1.3 * eye.radius && Math.hypot(x - eye.center[0], y - eye.center[1]) < eye.radius * 2
    }
    const signed = (x: number, y: number) => { const d = polygonDistance(eye.rim, x, y); return Math.abs(d) < 0.015 ? 0 : d }
    const rim = new Set<number>()
    for (let v = 0; v < edit.count; v++) if (inBand(v) && signed(P[v * 3], P[v * 3 + 1]) === 0) rim.add(v)
    const first = edit.count
    edit.split((a, b) => {
      if (!inBand(a) || !inBand(b)) return 0
      const [da, db] = [signed(P[a * 3], P[a * 3 + 1]), signed(P[b * 3], P[b * 3 + 1])]
      if (da * db >= 0) return 0
      let [lo, hi] = [0, 1]
      for (let k = 0; k < 24; k++) {
        const m = (lo + hi) / 2
        const d = polygonDistance(eye.rim, P[a * 3] + (P[b * 3] - P[a * 3]) * m, P[a * 3 + 1] + (P[b * 3 + 1] - P[a * 3 + 1]) * m)
        if (d * da > 0) lo = m; else hi = m
      }
      return lo
    })
    for (let v = first; v < edit.count; v++) rim.add(v)
    const gone = new Set<number>()
    edit.removeTriangles((a, b, c) => {
      const out = inBand(a) && inBand(b) && inBand(c)
        && polygonDistance(eye.rim, (P[a * 3] + P[b * 3] + P[c * 3]) / 3, (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) / 3) < 0
      if (out) for (const v of [a, b, c]) gone.add(v)
      return out
    })
    if (eye.drawn) dropIslands(rim)
    const used = new Set(edit.tri)
    // Um triângulo que só encosta na linha sai inteiro, e a ponta de fora vira borda. Sem contar como borda ela
    // não descia com a pálpebra e abria um dente no olho fechado. Na costura de UV, o vértice gêmeo vai junto.
    if (!eye.drawn) {
      const spot = (v: number) => [0, 1, 2].map((c) => Math.round(P[v * 3 + c] * 1e4)).join()
      const cut = new Set([...rim, ...[...gone].filter((v) => signed(P[v * 3], P[v * 3 + 1]) > 0)].map(spot))
      for (const v of used) if (inBand(v) && cut.has(spot(v))) rim.add(v)
    }
    for (const v of rim) if (used.has(v)) lidRim.push({ v, eye })
    // O globo encosta por trás da borda das pálpebras. Um vinco fundo não pode empurrá-lo
    // para dentro da cabeça: usa o quartil, e a pele que sobrar atrás se assenta sobre ele.
    // Dobra ou camada escondida atrás da pele não diz onde o olho está, nem sai do lugar.
    const inFront = (v: number) => P[v * 3 + 2] > depth.at(P[v * 3], P[v * 3 + 1]) - 0.35
    if (eye.drawn) restGlobe(eye, lidRim.filter((x) => x.eye === eye && inFront(x.v)).map(({ v }): V3 => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]))
    if (!eye.drawn) for (const v of backSheet(eye.radius, inBand)) lining.add(v)
    const R = eye.radius * LID_LIFT
    const fits: number[] = []
    for (const { v, eye: e } of lidRim) {
      if (e !== eye || lining.has(v)) continue
      const d = Math.hypot(P[v * 3] - eye.center[0], P[v * 3 + 1] - eye.center[1])
      if (d < R * 0.98) fits.push(P[v * 3 + 2] - Math.sqrt(R * R - d * d))
    }
    if (fits.length && !eye.drawn) eye.center[2] = fits.sort((x, y) => x - y)[Math.floor(fits.length / 4)]
    for (let v = 0; v < edit.count; v++) {
      const h = Math.hypot(P[v * 3] - eye.center[0], P[v * 3 + 1] - eye.center[1])
      if (h >= R || P[v * 3 + 2] < eye.center[2] - 0.6) continue
      const out = signed(P[v * 3], P[v * 3 + 1])
      if (eye.drawn && (!inFront(v) || inMouth(v))) continue
      if (out < 0) continue // dentro da abertura só restam dobras fundas do modelo: ficam atrás do globo
      // A borda assenta no globo e a pele em volta volta aos poucos à forma do modelo. Olho
      // esculpido fechado tem um vinco ali; cortado, o vinco viraria uma borda em degraus.
      const on = eye.center[2] + Math.sqrt(R * R - h * h)
      // No olho grande a pele só sai da frente do globo: assentá-la inteira achataria nariz e bochecha.
      const rest = (z: number) => on + (Math.max(z, on) - on) * smooth(out / (0.45 * eye.radius))
      P[v * 3 + 2] = eye.drawn ? Math.max(P[v * 3 + 2], on)
        : lining.has(v) ? Math.min(P[v * 3 + 2], rest(P[v * 3 + 2]) - 0.05) : rest(P[v * 3 + 2])
    }
  }

  // ── 3. Movimento de cada vértice ──────────────────────────────────────────
  const fitted = new Map<number, V3>()
  /** Lado da boca de cada vértice da referência: +1 de cima, −1 de baixo. */
  const side = new Map([...tpl.upperLip.map((i): [number, number] => [i, 1]), ...tpl.lowerLip.map((i): [number, number] => [i, -1])])
  // Até onde a pele acompanha cada olho, em raios. Num sapo o olho fica logo acima do canto da boca: sem parar antes da
  // linha dos lábios, o canto descia junto e a boca aberta rasgava num degrau.
  const eyeReach = eyes.map((eye) => {
    const e = eye.drawn?.human ?? eye
    const lips = Math.min(...seam.map((q) => Math.hypot(q[0] - e.center[0], q[1] - e.center[1])))
    return Math.max(0.9, Math.min(2, lips / e.radius))
  })
  for (const i of skinVerts) {
    const p = place(tp(i))
    if (gap && p[0] > gap.x0 && p[0] < gap.x1) {
      // A referência tem os lábios encostados: cada um vai até a beira do vão do modelo.
      const y = along(seam, p[0])[1]
      const s = side.get(i) ?? (p[1] > y ? 1 : -1)
      const go = (s > 0 ? gap.upper(p[0]) : gap.lower(p[0])) - y
      // Alcance maior que o deslocamento, senão a pele passaria por cima de si mesma.
      const near = Math.exp(-(((p[1] - y) / Math.max(0.25 * gap.width, 2 * Math.abs(go))) ** 2))
      if (Math.abs(p[1] - y) < 0.8 * gap.width) side.set(i, s)
      p[1] += go * near
      const dz = depth.at(p[0], p[1]) - p[2]
      if (Math.abs(dz) < 1.5) p[2] += dz * near
    }
    // A pele em volta acompanha o olho que foi aberto ou aumentado.
    // (Olho grande pintado: vale o humano; esticar até lá dobraria a pele por cima da boca.)
    for (const [n, eye] of eyes.entries()) {
      const e = eye.drawn?.human ?? eye
      const k = 1 - smooth((Math.hypot(p[0] - e.center[0], p[1] - e.center[1]) / e.radius - 0.8) / (eyeReach[n] - 0.8))
      p[0] += (p[0] - e.center[0]) * (e.stretch[0] - 1) * k
      p[1] += (p[1] - e.center[1]) * (e.stretch[1] - 1) * k
    }
    fitted.set(i, p)
  }
  const link = linkToTemplate()
  const n0 = edit.count
  if (gap) keepToHead(link.weight)
  keepToChin(link.weight)
  // Barba comprida fica longe demais do rosto de referência para copiar dele: vai com o queixo, menos na ponta, que descansa no peito.
  const chin = here(lm.lowerLip)[1]
  const strands = hair && Float32Array.from({ length: n0 }, (_, v) => hair.at(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]))
  const moves = new Map<string, Float32Array>()
  for (const [name, s] of tpl.shapes) {
    const full = new Float32Array(T.length)
    for (let k = 0; k < s.idx.length; k++) carry(s.idx[k], s.d, k * 3, 1, full, s.idx[k] * 3)
    const g = EXACT.has(name) ? 1 : opts.gain
    const d = new Float32Array(n0 * 3)
    for (let v = 0; v < n0; v++) {
      if (!link.weight[v]) continue
      for (let k = 0; k < 3; k++) {
        const b = link.bary[v * 3 + k] * link.weight[v] * g
        const i = link.vert[v * 3 + k] * 3
        d[v * 3] += full[i] * b
        d[v * 3 + 1] += full[i + 1] * b
        d[v * 3 + 2] += full[i + 2] * b
      }
    }
    // O lado do rosto que a expressão mexe: o canto da boca que mais anda.
    const near = /(Left|Right)$/.test(name) ? Math.sign([54, 48].map((i) => Math.hypot(...full.slice(L68[i] * 3, L68[i] * 3 + 3))).reduce((a, b) => a - b)) : 0
    if (strands && name !== 'tongueOut') for (let v = 0; v < n0; v++) {
      const [x, y] = [Math.abs(P[v * 3]), chin - P[v * 3 + 1]]
      if (!strands[v] || y < 0) continue
      // Do queixo para baixo a referência é pescoço, que não se mexe: ali manda a barba.
      const own = 1 - smooth((y - 2.5) / 2)
      const k = strands[v] * (1 - link.weight[v] * own)
      for (let q = v * 3; q < v * 3 + 3; q++) d[q] *= 1 - strands[v] * (1 - own)
      const c = L68[8] * 3
      const b = k * smooth(y / 2.5) * (1 - 0.5 * smooth((x - 4) / 5)) * (1 - 0.55 * clamp01((y - 4) / 12)) * g
      d[v * 3] += full[c] * b
      d[v * 3 + 1] += full[c + 1] * b
      d[v * 3 + 2] += full[c + 2] * b * (1 - clamp01((y - 3) / 4))
      // Os fios: a expressão abre ou junta a barba, e cada mecha desliza um tanto. Ao longo do fio, para a pintura não esticar.
      const stir = BEARD_STIR[name.replace(/(Left|Right)$/, '')]
      if (!stir) continue
      const [fan, lift, loose] = stir
      const half = near ? smooth((near * P[v * 3] + 2) / 4) : 1
      const w = strands[v] * smooth((y - 1) / 4) * half * g
      const { lock, along: strand } = beardLock(P[v * 3], y)
      d[v * 3] += (P[v * 3] * fan - loose * lock * strand[0]) * w
      d[v * 3 + 1] += (lift * smooth(x / 5) - loose * lock * strand[1]) * w
      d[v * 3 + 2] += 0.5 * loose * (1 + lock) * w
    }
    moves.set(name, d)
  }
  const dark = gap && throatDark(gap, P, edit.count)
  if (gap) {
    followGap(gap)
    // Quanto do abrir da referência cabe no vão do modelo, no meio dos lábios.
    const open = moves.get('jawOpen')!
    const x = (gap.x0 + gap.x1) / 2
    let [best, low] = [Infinity, -1]
    for (const [v, s] of lip) {
      const d = s < 0 ? dist([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]], [x, gap.lower(x), gap.front(x)]) : Infinity
      if (d < best) [best, low] = [d, v]
    }
    const amount = low < 0 ? 0 : (gap.upper(x) - gap.lower(x)) / -open[low * 3 + 1]
    const again = amount > 0 && Number.isFinite(amount) && shutMouth(gap, P, open.map((q) => -q * amount), jaws!, amount)
    if (again) moves.set('jawOpen', again)
  }
  // Quanto a mais o lábio de baixo desce em (x, y) para a boca aberta ficar redonda; o forro atrás dele vai junto.
  const rounder = gap ? null : roundMouth()
  if (rounder) for (let v = 0; v < n0; v++) {
    const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
    if (x > xL && x < xR && z > lipFront(x) - 2 && (lip.get(v) ?? (y < along(seam, x)[1] ? -1 : 1)) < 0) moves.get('jawOpen')![v * 3 + 1] += rounder(x, y)
  }
  sealLips()
  easeTears()
  if (opts.mouth) lineMouth()
  for (const eye of eyes) closeLid(eye)
  if (opts.look?.glasses) holdGlasses()
  if (catEyes) moveEars(P, n0, moves, catEyes)

  const skinTri = edit.tri.slice()

  // Espessura: uma aba para dentro na borda dos lábios e das pálpebras.
  const flaps: { v: number; like: number }[] = []
  const rimOf = new Map<number, V3>()
  for (const { v, upper } of lipRim) rimOf.set(v, [0, upper ? 0.05 : -0.05, -0.45])
  for (const { v, eye } of lidRim) {
    const [dx, dy] = [P[v * 3] - eye.center[0], P[v * 3 + 1] - eye.center[1]]
    const l = Math.hypot(dx, dy) || 1
    // Veda a fresta entre a pálpebra e o globo.
    const [h, R] = [Math.min(l, 0.97 * eye.radius), eye.radius]
    rimOf.set(v, [dx * (h / l - 1), dy * (h / l - 1), Math.min(-0.05, eye.center[2] + Math.sqrt(R * R - h * h) - 0.12 * R - P[v * 3 + 2])])
  }
  const edgeCount = new Map<number, number>()
  for (let t = 0; t < edit.tri.length; t += 3) for (let k = 0; k < 3; k++) edgeCount.set(edit.tri[t + k] * EDGE + edit.tri[t + ((k + 1) % 3)], t)
  const flapOf = new Map<number, number>()
  const flap = (v: number) => {
    let q = flapOf.get(v)
    if (q === undefined) {
      q = edit.clone(v)
      const d = rimOf.get(v)!
      for (let c = 0; c < 3; c++) P[q * 3 + c] += d[c]
      flapOf.set(v, q)
      flaps.push({ v: q, like: v })
    }
    return q
  }
  for (const [key, t] of [...edgeCount]) {
    const [a, b] = [Math.floor(key / EDGE), key % EDGE]
    if (edgeCount.has(b * EDGE + a) || !rimOf.has(a) || !rimOf.has(b)) continue
    const [fa, fb] = [flap(a), flap(b)]
    edit.addTriangle(b, a, fa, edit.group[t / 3])
    edit.addTriangle(b, fa, fb, edit.group[t / 3])
  }

  if (opts.mouth && !gap && opts.mouthOptions?.throat === 'sink') sinkThroat()
  const n = edit.count
  const weld = new Int32Array(n)
  const seen = new Map<string, number>()
  const flapSet = new Set(flaps.map((x) => x.v))
  for (let v = 0; v < n; v++) {
    // Lábios colados em repouso não podem somar normais: são superfícies diferentes.
    const key = `${P[v * 3].toFixed(4)},${P[v * 3 + 1].toFixed(4)},${P[v * 3 + 2].toFixed(4)},${lip.get(v) ?? 0},${flapSet.has(v)}`
    const first = seen.get(key)
    if (first === undefined) seen.set(key, v)
    weld[v] = first ?? v
  }
  const rest = new Float32Array(n * 3)
  weldedNormals(P, edit.tri, weld, rest)
  const flip = mirrored ? -1 : 1
  const rotateAll = (src: Float32Array, dst: Float32Array, k: number) => {
    for (let v = 0; v < n; v++) dst.set(turn(src[v * 3] * k, src[v * 3 + 1] * k, src[v * 3 + 2] * k), v * 3)
  }
  const withNormals = n <= MAX_NORMAL_VERTICES
  const posed = new Float32Array(n * 3)
  const bent = new Float32Array(n * 3)
  const morphs = names.map((name) => {
    const d = new Float32Array(n * 3)
    const src = moves.get(name)
    if (src) d.set(src)
    for (const { v, like } of flaps) d.copyWithin(v * 3, like * 3, like * 3 + 3)
    let normal: Float32Array | undefined
    if (withNormals) {
      for (let i = 0; i < d.length; i++) posed[i] = P[i] + d[i]
      weldedNormals(posed, edit.tri, weld, bent)
      for (let i = 0; i < d.length; i++) bent[i] -= rest[i]
      normal = new Float32Array(n * 3)
      rotateAll(bent, normal, flip / unit)
    }
    const position = new Float32Array(n * 3)
    rotateAll(d, position, 1)
    return { name, position, normal }
  })
  const normals = new Float32Array(n * 3)
  rotateAll(rest, normals, flip / unit)
  const built = edit.toGeometry(toMesh, morphs, normals, n0)
  if (strands) {
    // Para o giro da cabeça e o balanço (`neck-bend`): quanto é barba e quanto o fio pende solto.
    const hang = new Float32Array(n * 2)
    for (let v = 0; v < n0; v++) hang.set([strands[v], strands[v] * clamp01((chin - 2 - P[v * 3 + 1]) / 12) ** 1.5 * (1 + 0.35 * beardLock(P[v * 3], chin - P[v * 3 + 1]).lock)], v * 2)
    for (const { v, like } of flaps) hang.copyWithin(v * 2, like * 2, like * 2 + 2)
    built.setAttribute('beard', new THREE.BufferAttribute(hang, 2))
  }

  install(mesh, source, built)

  // ── 4. Anatomia ───────────────────────────────────────────────────────────
  if (opts.mouth && !gap) mesh.add(buildMouth(opts.mouthOptions ?? {}))
  const film = dark && throatFilm(built, skinTri, dark, `${MOUTH_INTERIOR_NAME}_throat`)
  if (film) {
    const group = new THREE.Group()
    group.name = MOUTH_INTERIOR_NAME
    group.add(film)
    mesh.add(group)
  }
  const mouth = catEyes && mesh.children.find((c) => c.name === MOUTH_INTERIOR_NAME)
  if (mouth) {
    const [a, b] = catEyes
    const apart = Math.hypot(b[0] - a[0], b[1] - a[1])
    const face = new DepthMap(P, edit.tri, -apart, -0.5 * apart, Math.ceil(2 * apart / 0.05), Math.ceil(1.2 * apart / 0.05), 0.05)
    const hairs = growWhiskers((x, y) => face.at(x, y), P.slice(0, n0 * 3), moves, catEyes)
    addPart(mouth as THREE.Group, 'whiskers', hairs.pos, hairs.tri, new THREE.MeshStandardMaterial({ name: HEAD_ONLY, color: 0xf1ece2, roughness: 0.4, metalness: 0, side: THREE.DoubleSide }), hairs.deltas)
  }
  const eyeOptions = opts.eyeOptions ?? {}
  if (eyes.length) mesh.add(buildEyes(eyeOptions.irisColor === undefined || eyeOptions.keepPainted ? { ...eyeOptions, irisColor: seenIris() ?? drawnIris() ?? eyeOptions.irisColor } : eyeOptions))
  return names

  // ── Auxiliares (usam o encaixe acima) ─────────────────────────────────────

  /**
   * Abertura do olho (seis pontos, de canto a canto) em larguras dele; até 0,2 está fechado. Vale a distância no
   * espaço: num rosto montado inclinado, só a altura fazia de um olho semicerrado um olho fechado.
   */
  function lidGape(p: V3[]): number {
    return dist(mid(p[1], p[2]), mid(p[4], p[5])) / (dist(p[0], p[3]) || 1e-3)
  }

  /**
   * Pálpebras ou lábios esculpidos fechados dão pontos de cima e de baixo quase iguais, e o
   * encaixe dobraria a referência ali. Usa os cantos do olho e o meio dos lábios, com a
   * abertura da própria referência.
   */
  function openShut(): void {
    const at = (i: number) => i - (i > 9 ? 14 : 7) // posição do ponto i em from/to
    for (const e of [36, 42]) {
      const [a, b] = [at(e), at(e + 3)]
      const ids = [e + 1, e + 2, e + 4, e + 5].map(at)
      const wide = Math.abs(to[b][0] - to[a][0]) || 1e-3
      if (lidGape(to.slice(a, a + 6)) > 0.2) continue
      const k = wide / (Math.abs(from[b][0] - from[a][0]) || 1)
      const [fm, tm] = [mid(from[a], from[b]), mid(to[a], to[b])]
      const slope = (p: V3[]) => (p[b][1] - p[a][1]) / (p[b][0] - p[a][0] || 1)
      const tilt = slope(to) - slope(from) * k
      for (const i of ids) {
        const d = [0, 1, 2].map((c) => (from[i][c] - fm[c]) * k)
        to[i] = [tm[0] + d[0], tm[1] + d[1] + tilt * d[0], tm[2] + d[2]]
      }
    }
    for (const [i, j] of [[61, 67], [62, 66], [63, 65]].map((p) => p.map(at))) {
      if (to[i][1] - to[j][1] > 0.35) continue
      const [fm, tm] = [mid(from[i], from[j]), mid(to[i], to[j])]
      for (const q of [i, j]) to[q] = [0, 1, 2].map((c) => tm[c] + from[q][c] - fm[c]) as V3
    }
  }

  /** Quanto o corte da boca sobe (ou desce) em cada x para contornar as presas; preenche `tusks`. */
  function tuskNotch(): (x: number) => number {
    const none = () => 0
    if (!paintOn || !(xR > xL)) return none
    const step = 0.05
    const [LOW, HIGH] = [-1.6, 1.6].map((y) => Math.round(y / step))
    const [N, ROWS] = [Math.floor((xR - xL) / step) + 1, HIGH - LOW + 1]
    const ys = seam.map((p) => p[1])
    const y0 = Math.min(...ys) - 1.7
    const map = new DepthMap(P, edit.tri, xL, y0, N, Math.ceil((Math.max(...ys) + 1.7 - y0) / step) + 1, step)
    const see = paintOn(map)
    const spot = (k: number): [number, number] => { const x = xL + (k % N) * step; return [x, along(seam, x)[1] + (Math.floor(k / N) + LOW) * step] }
    const tone = Array.from({ length: N * ROWS }, (_, k) => { const c = see(...spot(k)); return c && lab(c) })
    const light = tone.flatMap((q) => (q ? [q[0]] : [])).sort((a, b) => a - b)
    if (light.length < 100) return none
    const bone = tone.map((q) => !!q && q[0] > 55 && q[0] > light[light.length >> 1] + 15 && Math.hypot(q[1], q[2]) < 35)
    const found: { cols: Map<number, [number, number]>; up: boolean }[] = []
    const seen = new Set<number>()
    for (let s = 0; s < bone.length; s++) {
      if (!bone[s] || seen.has(s)) continue
      const list = [s]
      seen.add(s)
      for (const k of list) for (const o of [k % N ? k - 1 : -1, (k + 1) % N ? k + 1 : -1, k - N, k + N]) if (bone[o] && !seen.has(o)) { seen.add(o); list.push(o) }
      const cols = new Map<number, [number, number]>()
      for (const k of list) { const [i, j] = [k % N, Math.floor(k / N) + LOW]; const c = cols.get(i); cols.set(i, c ? [Math.min(c[0], j), Math.max(c[1], j)] : [j, j]) }
      const [lo, hi] = [Math.min(...[...cols.values()].map((c) => c[0])), Math.max(...[...cols.values()].map((c) => c[1]))]
      if (lo > -2 || hi < 2 || cols.size < 3) continue
      const up = hi > -lo
      // Estreita, com a ponta à vista e saltada da pele dos dois lados: nem brilho, nem bigode branco, nem lábio claro.
      if (cols.size * step > 0.2 * (xR - xL) || (up ? hi : -lo) * step < 0.25 || (up ? hi === HIGH : lo === LOW)) continue
      const [i0, i1] = [Math.min(...cols.keys()), Math.max(...cols.keys())]
      const juts = list.filter((k) => (up ? k >= -LOW * N : k < -LOW * N)).map((k) => { const [x, y] = spot(k); return map.at(x, y) - Math.max(...[i0 - 3, i1 + 3].map((i) => map.at(xL + i * step, y))) }).sort((a, b) => a - b)
      if (juts[juts.length >> 1] > 0.08) found.push({ cols, up })
    }
    // Mais que duas é uma fileira de dentes à mostra.
    if (!found.length || found.length > 2) return none
    for (const { cols, up } of found) {
      const [from, to] = [Math.min(...cols.keys()) - 1, Math.max(...cols.keys()) + 1].map((i) => xL + i * step)
      tusks.push({ x: (from + to) / 2, from, to, up })
    }
    const rise = new Float32Array(N)
    for (const { cols, up } of found) for (const [i, [lo, hi]] of cols) for (const o of [i - 1, i, i + 1]) if (o > 0 && o < N - 1) rise[o] = up ? Math.max(rise[o], (hi + 1) * step) : Math.min(rise[o], (lo - 1) * step)
    return (x) => {
      const f = Math.min(N - 1.001, Math.max(0, (x - xL) / step))
      const i = Math.floor(f)
      return rise[i] + (rise[i + 1] - rise[i]) * (f - i)
    }
  }

  /**
   * O corte tem de cair no vinco entre os lábios que o modelo já tem; 1 mm ao lado e uma
   * tira do outro lábio vem junto. Devolve [x, y da linha, quanto subir] ao longo da boca.
   */
  function findCrease(line: V3[]): V3[] {
    const [a, b] = [line[0][0], line[line.length - 1][0]]
    const step = 0.015
    const y0 = Math.min(...line.map((p) => p[1])) - 1.2
    const y1 = Math.max(...line.map((p) => p[1])) + 1.2
    const fine = new DepthMap(P, edit.tri, a, y0, Math.ceil((b - a) / step) + 1, Math.ceil((y1 - y0) / step) + 1, step)
    const N = 64
    const reach = broad ? 0.4 : 0.8
    const see = paintOn?.(fine)
    const steps = Math.round((2 * reach) / step)
    // Caminho mais fundo de canto a canto, sem saltos (programação dinâmica).
    const cost: number[][] = []
    const prev: number[][] = []
    for (let i = 0; i <= N; i++) {
      const x = a + ((b - a) * i) / N
      const [, y] = along(line, x)
      const zs = Array.from({ length: steps + 1 }, (_, j) => fine.at(x, y - reach + j * step))
      // Onde o queixo recua, o mais fundo seria sempre mais embaixo: vale o vinco, com pele à frente dos dois lados.
      const W = Math.round(0.3 / step)
      const column = Array.from({ length: steps + 1 + 2 * W }, (_, j) => fine.at(x, y - reach + (j - W) * step))
      // Boca desenhada pode não ter vinco nenhum: a linha escura, com pele mais clara dos dois lados, também diz onde é.
      const light = column.map((_, j) => { const c = see?.(x, y - reach + (j - W) * step); return c ? lab(c)[0] : -Infinity })
      const around = (q: number[], j: number) => Math.min(Math.max(...q.slice(j, j + W)), Math.max(...q.slice(j + W + 1, j + 2 * W + 1)))
      const ink = (j: number) => { const d = around(light, j) - light[j + W]; return Number.isFinite(d) ? 0.7 * clamp01(d / 50) : 0 }
      cost.push(zs.map((z, j) => (Number.isFinite(z) ? Math.max(-0.6, Math.min(0, z - around(column, j))) : 0) - ink(j) + 0.8 * (j * step - reach) ** 2))
      prev.push([])
      if (!i) continue
      for (let j = 0; j <= steps; j++) {
        let k = j
        for (let q = Math.max(0, j - 3); q <= Math.min(steps, j + 3); q++) {
          if (cost[i - 1][q] + 2 * step * Math.abs(q - j) < cost[i - 1][k] + 2 * step * Math.abs(k - j)) k = q
        }
        cost[i][j] += cost[i - 1][k] + 2 * step * Math.abs(k - j)
        prev[i][j] = k
      }
    }
    let j = cost[N].indexOf(Math.min(...cost[N]))
    const out: V3[] = []
    for (let i = N; i >= 0; i--) {
      const x = a + ((b - a) * i) / N
      out.unshift([x, along(line, x)[1], j * step - reach])
      if (i) j = prev[i][j]
    }
    // Na ponta o vinco se perde na lateral do focinho: segue reto do último trecho firme até o canto marcado.
    if (broad) for (const [from, corner] of [[Math.round(0.15 * N), here(lm.mouthLeft)], [Math.round(0.85 * N), here(lm.mouthRight)]] as const) {
      const [x, y] = [out[from][0], out[from][1] + out[from][2]]
      for (const p of out) if ((p[0] - x) * (corner[0] - x) > 0) p[2] = y + ((corner[1] - y) * (p[0] - x)) / (corner[0] - x) - p[1]
    }
    return out.map((p, i) => [p[0], p[1], mid(out[Math.max(0, i - 1)], p, out[Math.min(N, i + 1)])[2]])
  }

  /**
   * Cor da íris pintada na textura do personagem, quando o rosto foi detectado de olhos abertos
   * e ninguém escolheu outra: média da textura num anel em volta do centro de cada olho (fora
   * da pupila, dentro da íris), só a metade de baixo, que a pálpebra não cobre.
   */
  function seenIris(): number | undefined {
    const pts = lm.points
    const skinMat = muzzleSkin as THREE.MeshStandardMaterial
    if (!pts || !skinMat?.map) return undefined
    const pos = source.getAttribute('position')
    const ids: number[] = []
    const cheek: number[] = []
    for (const k of [36, 42]) {
      const pt = (i: number) => here(pts[k + i])
      const wide = dist(pt(0), pt(3))
      const c = mid(pt(1), pt(2), pt(4), pt(5))
      if (pt(1)[1] + pt(2)[1] - pt(4)[1] - pt(5)[1] < 0.4 * wide) return undefined // olho fechado
      for (let i = 0; i < pos.count; i++) {
        const q = toFace(pos.getX(i), pos.getY(i), pos.getZ(i))
        const d = Math.hypot(q[0] - c[0], q[1] - c[1])
        if (d > 0.06 * wide && d < 0.13 * wide && q[1] < c[1] && Math.abs(q[2] - c[2]) < 0.3 * wide) ids.push(i)
        else if (d > 0.5 * wide && d < 0.7 * wide && q[1] < c[1] && Math.abs(q[2] - c[2]) < 0.5 * wide) cheek.push(i)
      }
    }
    if (ids.length < 8 || cheek.length < 8) return undefined
    // Sem a cor do material: o tingimento da pele muda essa cor depois da montagem, e a íris
    // sairia diferente entre remontar no Studio e carregar no /obs.
    const bare = { map: skinMat.map, color: new THREE.Color(1, 1, 1) } as THREE.MeshStandardMaterial
    const [iris, skin] = [skinColor(bare, source, ids, 2048), skinColor(bare, source, cheek, 2048)]
    // Cabeça com o olho em malha separada: no anel só há pele da pálpebra, e a íris sairia cor de pele.
    return Math.hypot(iris.r - skin.r, iris.g - skin.g, iris.b - skin.b) < 0.1 ? undefined : iris.getHex()
  }

  /** Cor da íris pintada, medida junto com o tamanho do olho (sem precisar dos 68 pontos). */
  function drawnIris(): number | undefined {
    const seen = eyes.flatMap((e) => (e.drawn ?? e.own)?.iris?.color ? [(e.drawn ?? e.own)!.iris!.color] : [])
    if (!seen.length) return undefined
    const [r, g, b] = [0, 1, 2].map((k) => Math.round(seen.reduce((s, c) => s + c[k], 0) / seen.length))
    return (r << 16) | (g << 8) | b
  }

  /**
   * Olho de cor bem diferente da pele (vermelho num rosto azul) que passa do contorno encaixado: o contorno vai
   * até onde a cor acaba, e o globo leva a pintura. Sem isto sobrava olho pintado na pele, e a piscada não o
   * cobria. No olho humano a cor já muda na borda e nada se mexe. `null` se não é assim. `vivid`: já se sabe que o olho é de gato,
   * e basta a cor se destacar do pelo; o preto em volta é pelo, e não moldura.
   */
  function followPaint(fits: EyeFit[], vivid = false): EyeFit[] | null {
    if (!paintOn) return null
    const grown = fits.map((e): EyeFit | null => {
      const c = mid(...e.rim)
      const box = (l: V3[], k: number) => Math.max(...l.map((p) => p[k])) - Math.min(...l.map((p) => p[k]))
      const wide = box(e.rim, 0)
      const map = new DepthMap(P, edit.tri, c[0] - 1.2 * wide, c[1] - 1.2 * wide, 241, 241, wide / 100)
      const see = paintOn(map)
      const off = (q: number[], o: number[]) => Math.hypot(q[1] - o[1], q[2] - o[2])
      const middle = (l: V3[]) => [0, 1, 2].map((k) => l.map((q) => q[k]).sort((x, y) => x - y)[l.length >> 1]) as V3
      const rays = Array.from({ length: 48 }, (_, i) => [Math.cos((i / 24) * Math.PI), Math.sin((i / 24) * Math.PI)])
      const tones = (l: number[][], ds: number[]) => l.flatMap(([x, y]) => ds.flatMap((d) => { const q = see(c[0] + x * d * wide, c[1] + y * d * wide); return q ? [q] : [] }))
      // Só a metade de baixo: em cima a sombra da sobrancelha apaga a cor.
      const low = rays.filter(([x, y]) => y < 0 && Math.abs(x) < 0.8)
      const [inner, outer] = [tones(low, [0.04, 0.08, 0.12]), tones(low, [0.8, 0.9, 1])]
      if (inner.length < 8 || outer.length < 8) return null
      const color = middle(inner)
      const [eye, skin] = [lab(color), lab(middle(outer))]
      if (off(eye, skin) < (vivid ? 25 : 40)) return null
      // O preto que emoldura o olho também é olho: na pálpebra, ele descia com ela como um buraco. Sombra na pele guarda a cor.
      const tint = (q: number[]) => Math.hypot(q[1], q[2])
      const dark = (q: number[]) => q[0] < 0.4 * skin[0] && tint(q) < 0.45 * tint(skin)
      const outline = e.rim.map((p): [number, number] => [p[0], p[1]])
      const walk = (black: boolean) => rays.map(([x, y]) => {
        const start = reachOutline(outline, [c[0], c[1]], x * wide, y * wide)
        let far = start
        for (let d = start; d < 1.1 && d < far + 0.05; d += 0.01) { const q = see(c[0] + x * d * wide, c[1] + y * d * wide); if (q && (off(lab(q), eye) < off(lab(q), skin) || (black && dark(lab(q))))) far = d }
        return [start, far]
      })
      // Moldura dá boa parte da volta; preto em poucos raios é a sombra da sobrancelha.
      const [plain, framed] = [walk(false), walk(true)]
      const reach = !vivid && framed.filter((r, i) => r[1] > plain[i][1] + 0.02).length > 16 ? framed : plain
      if (reach.reduce((a, [start, far]) => a + far / start, 0) / 48 < (vivid ? 1.02 : 1.08)) return null
      // Mediana da vizinhança tira um raio que escorreu por uma mancha; a média alisa.
      const calm = reach.map((_, i) => [-2, -1, 0, 1, 2].map((k) => reach[(i + k + 48) % 48][1]).sort((x, y) => x - y)[2])
      const smoothed = rays.map((_, i) => Math.max(reach[i][0], (calm[(i + 47) % 48] + 2 * calm[i] + calm[(i + 1) % 48]) / 4) * wide)
      // A pupila encostada na borda interrompe a cor, e o contorno entrava ali como uma mordida: o olho não tem reentrância.
      const whole = vivid && hull(rays.map(([x, y], i): [number, number] => [x * smoothed[i], y * smoothed[i]]))
      const rim = rays.map(([x, y], i): V3 => {
        const d = whole ? Math.max(smoothed[i], reachOutline(whole, [0, 0], x, y)) : smoothed[i]
        const [px, py] = [c[0] + x * d, c[1] + y * d]
        const z = map.at(px, py)
        return [px, py, Math.abs(z - c[2]) < 0.6 * wide ? z : c[2]]
      })
      const at = mid(...rim)
      const radius = 0.62 * box(rim, 0)
      const upper = lidLine(rim, true)
      const closed = lidLine(rim, false).map((p): V3 => { const t = along(upper, p[0]); return [p[0], p[1] + (t[1] - p[1]) * 0.18, p[2] + (t[2] - p[2]) * 0.18] })
      // Perto da borda e atrás dela vale a cor lisa do olho: nunca a pele nem a sombra da pálpebra.
      const clean = withoutGlint(see, color, wide)
      const paint: Paint = (x, y) => {
        const k = smooth((-polygonDistance(rim, x, y) / wide - 0.03) / 0.1)
        const q = k ? clean(x, y) : null
        const at = q ?? see(x, y)
        if (at && dark(lab(at))) return at
        if (!q) return color
        // De 0 (cor da pele) a 1 (cor do olho), sem degrau: a sombra fica no meio do caminho.
        const [a, b] = [off(lab(q), eye), off(lab(q), skin)]
        const w = k * smooth((b / (a + b || 1) - 0.25) / 0.25)
        return color.map((m, i) => m + (q[i] - m) * w) as V3
      }
      return { ...e, rim, closed, radius, center: [at[0], at[1], at[2] - 0.8 * radius], own: { look: [at[0], at[1]], paint },
        stretch: [0, 1].map((k) => (e.stretch[k] * box(rim, k)) / box(e.rim, k)) as [number, number] }
    })
    // Vem em par: num olho só é mancha de pintura ou sombra.
    return grown[0] && grown[1] ? [grown[0], grown[1]] : null
  }

  /** Rosto realista com os olhos pintados: guarda a íris e o branco da foto em vez de trocá-los por um globo de fábrica. */
  function keepOwn(fits: EyeFit[]): EyeFit[] {
    if (!lm.points || !paintOn) return fits
    for (const k of [36, 42]) {
      if (lidGape(lm.points.slice(k, k + 6).map(here)) < 0.2) return fits // olho fechado
    }
    const rims = fits.map((e) => e.rim.map(([x, y]): [number, number] => [x, y]))
    const wide = rims.map((r) => Math.max(...r.map((p) => p[0])) - Math.min(...r.map((p) => p[0])))
    const see = fits.map((e, k) => { const [x, y] = mid(...e.rim); return paintOn(new DepthMap(P, edit.tri, x - 0.9 * wide[k], y - 0.9 * wide[k], 217, 217, wide[k] / 120)) })
    const found = ownIrises(see, rims)
    if (!found) {
      // Olho de gato com a pupila metida na sombra da pálpebra: a íris não se lê e o globo é o de fábrica, mas o contorno segue a
      // cor viva até o fim. Sem isto sobrava amarelo no canto de dentro do olho fechado (tabaxi preto).
      const cat = opts.mouthOptions?.cat && followPaint(fits, true)
      return cat ? cat.map((e) => ({ ...e, own: undefined })) : fits
    }
    const cheek = cheekTone(fits.map((e) => e.rim), see)
    const grown = fits.map((e, k) => { const near = toPaintedEdge(e, see[k], found[k]); return cheek ? growToPaint(near, see[k], found[k], cheek) : near })
    const flat = grown.map((e) => e.rim.map(([x, y]): [number, number] => [x, y]))
    const tall = (l: number[][]) => Math.max(...l.map((p) => p[1])) - Math.min(...l.map((p) => p[1]))
    // O contorno cresceu muito: a íris foi medida num pedaço do olho, e agora ele está inteiro.
    const iris = flat.some((r, k) => tall(r) > 1.25 * tall(rims[k])) ? ownIrises(see, flat) ?? found : found
    return grown.map((e, k) => ({ ...e, own: { iris: iris[k], look: iris[k].look, paint: ownPaint(see[k], flat[k], iris[k], cheek) } }))
  }

  /** A pele (Lab) bem abaixo dos dois olhos: a cor mais comum, que um nariz de palhaço de um lado só não muda. */
  function cheekTone(rims: V3[][], see: ((x: number, y: number) => V3 | null)[]): V3 | null {
    const tones = rims.flatMap((rim, k) => {
      const low = lidLine(rim, false)
      const [x0, x1] = [low[0][0], low[low.length - 1][0]]
      return Array.from({ length: 25 }, (_, i) => x0 + ((x1 - x0) * i) / 24).flatMap((x) => [0.5, 0.55, 0.6].flatMap((d) => { const q = see[k](x, along(low, x)[1] - d * (x1 - x0)); return q ? [lab(q) as V3] : [] }))
    })
    if (tones.length < 50) return null
    const alike = tones.map((q) => tones.filter((o) => Math.hypot(q[1] - o[1], q[2] - o[2]) < 9)).reduce((m, l) => (l.length > m.length ? l : m))
    return [0, 1, 2].map((c) => alike.map((q) => q[c]).sort((a, b) => a - b)[alike.length >> 1]) as V3
  }

  /**
   * Olho de desenho bem maior que o contorno dos pontos: sobrava íris e branco abaixo da pálpebra fechada. Em leque
   * a partir do meio, o contorno vai até onde a cor do olho acaba. Só para baixo e para os lados: em cima há cílio e sobrancelha.
   */
  function growToPaint(e: EyeFit, see: (x: number, y: number) => V3 | null, iris: OwnIris, cheek: V3): EyeFit {
    const wide = Math.max(...e.rim.map((p) => p[0])) - Math.min(...e.rim.map((p) => p[0]))
    const hue = (q: number[], o: number[]) => Math.hypot(q[1] - o[1], q[2] - o[2])
    const [white, color] = [lab(iris.white), lab(iris.color)]
    const apart = (o: number[]) => hue(o, cheek) > Math.max(12, 0.5 * Math.hypot(cheek[1], cheek[2]))
    // Branco mais escuro que a pele é o rosado da pálpebra.
    const [pale, dark] = [apart(white) && white[0] > cheek[0] - 10, apart(color)]
    // Olho que é uma mancha escura em pele clara, sem branco à vista: vale o escuro, para todos os lados, com os cílios colados nele.
    const blot = white[0] <= cheek[0] - 10 && color[0] < cheek[0] - 45
    // O traço da pálpebra também é escuro e sem cor: a íris só vale perto dela, o preto, só dentro dela, e o branco, onde é claro.
    const isEye = (x: number, y: number) => {
      const c = see(x, y)
      if (!c) return false
      const q = lab(c)
      if (blot) return q[0] < (cheek[0] + color[0]) / 2
      const skin = 0.8 * hue(q, cheek)
      return (pale && q[0] > 40 && hue(q, white) < skin) || (dark && Math.hypot(x - iris.look[0], y - iris.look[1]) < (q[0] < 25 ? 1.1 : 1.7) * iris.radius && hue(q, color) < skin)
    }
    const c = mid(...e.rim)
    const outline = e.rim.map((p): [number, number] => [p[0], p[1]])
    const rays = Array.from({ length: 48 }, (_, i) => [Math.cos((i / 24) * Math.PI), Math.sin((i / 24) * Math.PI)])
    const start = rays.map(([x, y]) => reachOutline(outline, [c[0], c[1]], x * wide, y * wide))
    const spill = rays.map(([x, y], i) => {
      let end = 0
      if (blot || y < 0.3) for (let d = 0.005; d < 0.55 && d < end + 0.025; d += 0.005) if (isEye(c[0] + x * (start[i] + d) * wide, c[1] + y * (start[i] + d) * wide)) end = d
      return end && end + 0.01
    })
    const calm = spill.map((_, i) => [-2, -1, 0, 1, 2].map((k) => spill[(i + k + 48) % 48]).sort((a, b) => a - b)[2])
    // Cor que não acaba é pele parecida; pouca volta é mancha.
    if (Math.max(...calm) > 0.5 || calm.filter((d) => d > 0.03).length < 6) return e
    const [low, high] = [lidLine(e.rim, false), lidLine(e.rim, true)]
    const rim = hull(rays.map(([x, y], i): [number, number] => {
      const d = start[i] + (calm[(i + 47) % 48] + 2 * calm[i] + calm[(i + 1) % 48]) / 4
      return [c[0] + x * d * wide, c[1] + y * d * wide]
    })).map(([x, y]): V3 => [x, y, along(y > c[1] ? high : low, x)[2]])
    const size = (l: V3[], k: number) => Math.max(...l.map((p) => p[k])) - Math.min(...l.map((p) => p[k]))
    const upper = lidLine(rim, true)
    const closed = lidLine(rim, false).map((p): V3 => { const t = along(upper, p[0]); return [p[0], p[1] + (t[1] - p[1]) * 0.18, p[2] + (t[2] - p[2]) * 0.18] })
    const at = mid(...rim)
    return { ...e, rim, closed, grown: true, radius: Math.max(e.radius, 0.62 * size(rim, 0)), center: [at[0], at[1], e.center[2]],
      stretch: [0, 1].map((k) => (e.stretch[k] * size(rim, k)) / size(e.rim, k)) as [number, number] }
  }

  /**
   * O contorno dos pontos erra por milímetros e deixava uma faixa de íris e de branco na borda da pálpebra, que
   * esticava sobre o olho fechado. Aqui cada lado vai até onde a pintura do olho acaba.
   */
  function toPaintedEdge(e: EyeFit, see: (x: number, y: number) => V3 | null, iris: OwnIris): EyeFit {
    const [x0, x1] = [Math.min(...e.rim.map((p) => p[0])), Math.max(...e.rim.map((p) => p[0]))]
    const wide = x1 - x0
    const hue = (q: number[], o: number[]) => Math.hypot(q[1] - o[1], q[2] - o[2])
    // Olho de gato: a íris toma o olho todo e passa pelo branco, e o que se leu como íris é a pupila. O preto dela não diz onde o olho acaba.
    const catEye = lab(iris.color)[0] < 25 && Math.hypot(lab(iris.white)[1], lab(iris.white)[2]) > 25
    const eye = catEye ? [lab(iris.white)] : [lab(iris.white), lab(iris.color)]
    const reach = (dir: number) => (!catEye ? 0.11 : dir > 0 ? 0.26 : 0.19)
    const N = 24
    const [low, high] = [lidLine(e.rim, false), lidLine(e.rim, true)]
    const [down, up] = ([[low, -1], [high, 1]] as const).map(([line, dir]) => {
      const at = Array.from({ length: N + 1 }, (_, i) => x0 + (wide * i) / N)
      const from = at.map((x) => along(line, x)[1])
      const tones = at.flatMap((x, i) => [0.2, 0.24, 0.28].flatMap((d) => { const q = see(x, from[i] + dir * d * wide); return q && Math.max(...q) > 0 ? [lab(q)] : [] }))
      if (tones.length < N) return at.map(() => 0)
      const skin = [0, 1, 2].map((c) => tones.map((q) => q[c]).sort((a, b) => a - b)[tones.length >> 1])
      // Pele sem cor própria (estátua, palhaço) ou íris do tom da pele (a sombra passaria por olho): não dá para separar.
      const tint = Math.hypot(skin[1], skin[2])
      // O olho de gato tem cor viva: destaca-se até do pelo preto.
      if ((tint < 10 && !(catEye && hue(eye[0], skin) > 20)) || hue(eye[0], skin) < 0.4 * tint || (!catEye && hue(eye[1], skin) < 0.5 * tint)) return at.map(() => 0)
      // Traço escuro só é olho dentro da íris; fora dela é cílio, que fica na pele.
      const isEye = (x: number, y: number) => {
        const q = see(x, y) && lab(see(x, y)!)
        // O delineado escuro do gato, colado ao olho: na pele clara ele descia com a pálpebra como uma mancha no canto de dentro.
        if (q && catEye && dir > 0 && skin[0] > 40 && q[0] < 0.55 * skin[0]) return true
        if (!q || (q[0] < 25 && !(catEye && Math.hypot(q[1], q[2]) > 12) && Math.hypot(x - iris.look[0], y - iris.look[1]) > 1.1 * iris.radius)) return false
        return Math.min(...eye.map((o) => hue(q, o))) < hue(q, skin)
      }
      const far = at.map((x, i) => {
        let end = 0
        for (let d = 0.005; d < reach(dir) + 0.04 && d < end + 0.025; d += 0.005) {
          if (isEye(x, from[i] + dir * d * wide)) end = d
        }
        return end && end + 0.01
      })
      // O canto de dentro do olho de gato é comprido, e o recorte humano o deixa na pele. No de fora, a sobra grande é sombra.
      if (catEye) for (const inner of [true, false]) {
        const half = far.map((_, i) => i).filter((i) => ((at[i] - (x0 + x1) / 2) * (x0 + x1) < 0) === inner)
        if (half.some((i) => far[i] > (inner ? reach(dir) : 0.11))) for (const i of half) far[i] = 0
      }
      // Sobra de olho é uma faixa curta em boa parte da borda. Mancha solta ou claro que não acaba logo é outra coisa (olheira, barba).
      if (far.some((d) => d > reach(dir)) || far.filter(Boolean).length < N / 3) return at.map(() => 0)
      // Mediana tira a mancha solta, o maior da vizinhança cobre o meio dela e a média alisa; os cantos não andam.
      const around = (l: number[], i: number) => [-1, 0, 1].map((k) => l[Math.max(0, Math.min(N, i + k))])
      let calm = far.map((_, i) => around(far, i).sort((a, b) => a - b)[1])
      calm = calm.map((_, i) => Math.max(...around(calm, i)))
      calm = calm.map((_, i) => around(calm, i).reduce((a, b) => a + b, 0) / 3)
      return calm.map((d, i) => d * wide * smooth(Math.min(i, N - i) / 3))
    })
    return shiftRim(e, down, up)
  }

  /** Afasta as bordas de baixo e de cima, cada uma o tanto dado de canto a canto. */
  function shiftRim(e: EyeFit, down: number[], up: number[]): EyeFit {
    const [low, high] = [lidLine(e.rim, false), lidLine(e.rim, true)]
    const [N, x0, wide] = [down.length - 1, low[0][0], low[low.length - 1][0] - low[0][0]]
    const more = (l: number[], x: number) => { const t = Math.max(0, Math.min(N - 1e-6, ((x - x0) / wide) * N)); const i = Math.floor(t); return l[i] + (l[i + 1] - l[i]) * (t - i) }
    const top = new Set(high)
    const rim = e.rim.map((p): V3 => [p[0], p[1] + (top.has(p) ? more(up, p[0]) : -more(down, p[0])), p[2]])
    const tall = (l: V3[]) => Math.max(...l.map((p) => p[1])) - Math.min(...l.map((p) => p[1]))
    const upper = lidLine(rim, true)
    const closed = lidLine(rim, false).map((p): V3 => { const t = along(upper, p[0]); return [p[0], p[1] + (t[1] - p[1]) * 0.18, p[2] + (t[2] - p[2]) * 0.18] })
    return { ...e, rim, closed, stretch: [e.stretch[0], (e.stretch[1] * tall(rim)) / tall(e.rim)] }
  }

  /** Leitor da cor pintada (sRGB, 0–255) em (x, y) vista por um mapa de frente. Só antes dos cortes. */
  function painter(): ((map: DepthMap) => (x: number, y: number) => V3 | null) | null {
    const uv = source.getAttribute('uv')
    const tint = source.getAttribute('color')
    const texel = uv && readTexels(muzzleSkin as THREE.MeshStandardMaterial, 2048)
    if (!texel && !tint) return null
    return (map) => (x, y) => {
      const q = map.hit(x, y)
      if (!q) return null
      const mix = (f: (v: number) => number) => q.v.reduce((s, v, c) => s + f(v) * q.k[c], 0)
      if (texel) return texel(mix((v) => uv.getX(v)), mix((v) => uv.getY(v)))
      const c = new THREE.Color(mix((v) => tint.getX(v)), mix((v) => tint.getY(v)), mix((v) => tint.getZ(v))).convertLinearToSRGB()
      return [c.r * 255, c.g * 255, c.b * 255]
    }
  }

  /**
   * Branco esverdeado ou à sombra tem quase o matiz da pele, e o contorno parava antes dele: sobrava um fio claro
   * sob o olho fechado. Em cada coluna, a cor logo dentro da borda continua para fora enquanto se parece mais com ela
   * (claridade incluída) do que com a pele logo depois. O escuro é cílio e fica na pele.
   */
  function toToneEdge(e: EyeFit): { golden: number; fit: (amber: boolean) => EyeFit } {
    if (!paintOn || e.drawn) return { golden: 0, fit: () => e }
    const low = lidLine(e.rim, false)
    const [x0, wide] = [low[0][0], low[low.length - 1][0] - low[0][0]]
    const c = mid(...e.rim)
    const see = paintOn(new DepthMap(P, edit.tri, c[0] - 0.9 * wide, c[1] - 0.9 * wide, 217, 217, wide / 120))
    const tone = (x: number, y: number) => { const q = see(x, y); return q && lab(q) }
    const N = 24
    // O ponto mais claro da pintura do olho (Lab): diz quanta luz chega ali.
    const outline = e.rim.map((q): [number, number] => [q[0], q[1]])
    const inside = Array.from({ length: 192 }, (_, i) => {
      const [dx, dy] = [Math.cos((i / 24) * Math.PI) * wide, Math.sin((i / 24) * Math.PI) * wide]
      const d = reachOutline(outline, [c[0], c[1]], dx, dy) * 0.2 * (1 + Math.floor(i / 48))
      return tone(c[0] + dx * d, c[1] + dy * d)?.[0] ?? -1
    }).filter((q) => q >= 0).sort((a, b) => a - b)
    const light = inside.length > 96 ? inside[Math.floor(0.95 * inside.length)] : undefined
    const golden: (number | null)[] = []
    const plain = Array.from({ length: N + 1 }, (_, i) => {
      const x = x0 + (wide * i) / N
      const y = along(low, x)[1]
      const [own, skin] = [tone(x, y + 0.03 * wide), tone(x, y - 0.25 * wide)]
      // Olho âmbar em pele cinza: a sombra engana a claridade, e o que separa os dois é só o amarelo.
      if (skin && Math.max(Math.abs(skin[1]), Math.abs(skin[2])) < 8) {
        golden[i] = amberEdge((q) => (tone(x, y - q * wide)?.[2] ?? -99) - skin[2])
      }
      // Tão rosado quanto a pele, já é pele: a borda está certa.
      if (!own || !skin || own[0] < 20 || dist(own, skin) < 10 || own[1] > skin[1] - 3) return 0
      let d = 0
      while (d < 0.2) { const q = tone(x, y - (d + 0.01) * wide); if (!q || q[0] < 0.6 * own[0] || dist(q, own) >= dist(q, skin)) break; d += 0.01 }
      return d
    })
    const fit = (amber: boolean): EyeFit => {
      const far = amber ? plain.map((_, i) => golden[i] ?? 0) : plain
      // Sobra é um fio. Cor que não acaba logo é pele rosada, sombra ou pintura de guerra: não dá para separar.
      if (far.slice(4, -4).some((d) => d > (amber ? 0.29 : 0.135)) || far.filter((d) => d > 0.03).length < 5) return { ...e, light }
      const near = (l: number[], i: number) => [-2, -1, 0, 1, 2].map((k) => l[Math.max(0, Math.min(N, i + k))])
      let calm = far.map((_, i) => near(far, i).sort((a, b) => a - b)[2])
      calm = calm.map((_, i) => Math.max(...near(calm, i)))
      for (let k = 0; k < 4; k++) calm = calm.map((_, i) => near(calm, i).reduce((a, b) => a + b, 0) / 5)
      return shiftRim({ ...e, light }, calm.map((d, i) => d * wide * smooth(Math.min(i, N - i) / (amber ? 1.5 : 3))), calm.map(() => 0))
    }
    return { golden: golden.filter((d) => d != null).length, fit }
  }

  /**
   * Os dois olhos. Quando a textura mostra um olho pintado bem maior que o humano encaixado
   * (desenho), o recorte segue o contorno pintado e o globo cresce junto. Dentro da folga
   * (rosto humano, estátua) nada muda.
   */
  function fitEyes(): EyeFit[] {
    const fits = [fitEye(0), fitEye(1)]
    if (!paintOn) return fits
    const apart = dist(here(lm.eyeLeft), here(lm.eyeRight))
    const box = (e: EyeFit) => [0, 1].map((k) => Math.max(...e.rim.map((p) => p[k])) - Math.min(...e.rim.map((p) => p[k])))
    const human = Math.min(...fits.map((e) => box(e)[0] / e.stretch[0]))
    const marks = [here(lm.eyeLeft), here(lm.eyeRight)]
    const paints: Paint[] = []
    const looks: ((x: number, y: number) => V3 | null)[] = []
    const views = marks.map(([mx, my], k) => {
      const step = human / 40
      const map = new DepthMap(P, edit.tri, mx - 1.6 * human, my - 1.6 * human, 129, 129, step)
      const seeColor = paintOn(map)
      looks[k] = seeColor
      // Armação de óculos ou sobrancelha grossa se emenda na íris, e a medida desiste ou cresce para cima.
      const near = map.at(mx, my) + 0.42 * human
      return [paintedEye(seeColor, [mx, my], human), paintedEye((x, y) => (map.at(x, y) > near ? null : seeColor(x, y)), [mx, my], human)]
    })
    // Se isso acontece num dos olhos, os dois valem pela medida sem o que está bem à frente deles.
    const crowded = views.some(([whole, clear]) => clear && !(whole && clear.height >= 0.85 * whole.height))
    // Sobrancelha grossa colada ao olho escuro (ilustração): a mancha das duas não é um olho grande. Do meio do olho à
    // sobrancelha, os olhos de desenho certos sobem até 0,48 do caminho; os dois enganos vistos, 0,75 e 1,27.
    // E pintura de guerra escura em volta do olho: no desenho o branco (ou o brilho) passa da pele em 5 a 24 de clareza;
    // na mancha de tinta, o mais claro ficou 7 a 13 abaixo dela.
    const notAnEye = (eye: PaintedEye, k: number) => {
      if (!lm.points) return false
      const [x, y] = marks[k]
      const brow = lm.points.slice(17 + 5 * k, 22 + 5 * k).map(here).reduce((a, q) => (Math.abs(q[0] - x) < Math.abs(a[0] - x) ? q : a))
      if (Math.max(...eye.outline.map((p) => p[1])) - y > 0.6 * (brow[1] - y)) return true
      const ring = eye.outline.map(([a, b]): V3 => [a, b, 0])
      const light = Array.from({ length: 1681 }, (_, i): [number, number] => [eye.center[0] + ((i % 41) / 20 - 1) * eye.width, eye.center[1] + (Math.floor(i / 41) / 20 - 1) * eye.height])
        .flatMap((q) => { const c = polygonDistance(ring, ...q) < 0 ? looks[k](...q) : null; return c ? [lab(c)[0]] : [] }).sort((a, b) => a - b)
      return light[Math.floor(0.95 * light.length)] < lab(eye.skin)[0]
    }
    const seen = fits.map((e, k) => {
      const [w, h] = box(e)
      const [whole, clear] = views[k]
      const drawn = crowded ? clear ?? whole : whole
      if (!drawn || (drawn.width <= 1.15 * w && drawn.height <= 1.35 * h) || notAnEye(drawn, k)) return null
      paints[k] = keepPaint(looks[k], drawn)
      return drawn
    })
    // Bicho ou robô lido pela pintura: o olho de botão não tem branco, e a medida acima punha o focinho claro no lugar dele.
    const buttons = (lens: boolean, pale = false): boolean => {
      if (lm.points) return false
      const full = marks.map(([mx, my]) => paintOn(new DepthMap(P, edit.tri, mx - 0.6 * apart, my - 0.6 * apart, 241, 241, apart / 200)))
      const [one, two] = marks.map((m, k) => {
        const skin = pale ? paleSkin(full[k], [m[0], m[1]], apart) : undefined
        return skin === null ? null : buttonEye(full[k], [m[0], m[1]], apart, lens, skin)
      })
      if (!one || !two || Math.max(one.width, two.width) > 1.6 * Math.min(one.width, two.width)) return false
      for (const [k, eye] of [one, two].entries()) [seen[k], looks[k], paints[k]] = [eye, full[k], keepPaint(full[k], eye)]
      return true
    }
    if (!buttons(false) && !(seen[0] && seen[1])) buttons(false, true)
    if (!seen[0] && !seen[1]) {
      // Olhão em que a janela da medida cabe inteira no branco. Vem em par de tamanho parecido; um só é engano.
      const wide = marks.map(([mx, my]) => paintOn(new DepthMap(P, edit.tri, mx - 3.2 * human, my - 3.2 * human, 257, 257, human / 40)))
      const goggles = (size: number, pupil?: number) => marks.map(([mx, my], k) => goggleEye(wide[k], [mx, my], size, pupil))
      let [one, two] = goggles(human)
      if (!one && !two && !lm.points) [one, two] = goggles(0.5 * human, 0.65)
      if (one && two && Math.max(one.width, two.width) <= 1.6 * Math.min(one.width, two.width)) {
        // Franja por cima de um deles: a pálpebra dos dois fica com a cor mais clara, a da pele.
        one.skin = two.skin = lab(one.skin)[0] > lab(two.skin)[0] ? one.skin : two.skin
        for (const [k, eye] of [one, two].entries()) [seen[k], looks[k], paints[k]] = [eye, wide[k], keepPaint(wide[k], eye)]
      } else if (!buttons(true)) return followPaint(fits) ?? keepOwn(fits)
    }
    // Um lado encoberto (franja, sombra): espelha o outro em volta do ponto marcado. Um lado medido bem mais
    // estreito perdeu um pedaço do branco: espelha o outro em volta da íris, e a pintura segue a dele.
    const pair = seen.map((s, k): PaintedEye => {
      const o = seen[1 - k]
      if (s && !(o && s.width < 0.88 * o.width)) return s
      const [from, to] = s ? [o!.look, s.look] : [marks[1 - k], marks[k]]
      const flip = (q: [number, number]): [number, number] => [to[0] - (q[0] - from[0]), to[1] + q[1] - from[1]]
      const flipBack = (q: [number, number]): [number, number] => [from[0] - (q[0] - to[0]), from[1] + q[1] - to[1]]
      const same = { ...o!, center: flip(o!.center), look: flip(o!.look), blank: o!.blank.map((side) => -side), outline: o!.outline.map(flip).reverse() }
      if (s) { paints[k] = keepPaint(looks[k], same); return same }
      paints[k] = (x, y) => paints[1 - k](...flipBack([x, y]))
      looks[k] = (x, y) => looks[1 - k](...flipBack([x, y]))
      return same
    })
    // Olhão com a pupila fora do centro: a folga é entre os brancos.
    const room = Math.max(apart, Math.hypot(pair[1].center[0] - pair[0].center[0], pair[1].center[1] - pair[0].center[1]))
    const radii = pair.flatMap((s) => (s.iris ? [s.iris.radius] : []))
    return fits.map((e, k) => {
      const s = pair[k]
      // Teto: os dois globos não podem se encostar no meio do nariz.
      const cap = Math.min(1, (0.85 * room) / s.width, (0.95 * room) / s.height)
      const [sw, sh] = [s.width * cap, s.height * cap]
      const old = mid(...e.rim)
      const ring = (slack: number) => Array.from({ length: 48 }, (_, i): V3 => {
        const [dx, dy] = [Math.cos((i / 24) * Math.PI) * sw, Math.sin((i / 24) * Math.PI) * sh]
        const t = reachOutline(s.outline, s.center, dx, dy) * cap * slack
        const [x, y] = [s.center[0] + dx * t, s.center[1] + dy * t]
        const z = depth.at(x, y)
        return [x, y, Number.isFinite(z) && Math.abs(z - old[2]) < 1.5 ? z : old[2]]
      })
      // O recorte é rente à pintura (cílio e dobra ficam na pele); a pálpebra vai além dele e cobre a beira.
      const [rim, lid] = [ring(1), ring(1.17)]
      // Folga também nos cantos: recorte perto da beira do globo afundaria com ele.
      const radius = Math.max(0.62 * Math.max(sw, sh), 1.25 * Math.max(...lid.map((p) => Math.hypot(p[0] - s.center[0], p[1] - s.center[1]))))
      const [lower, upper] = [lidLine(rim, false), lidLine(rim, true)]
      const closed = lower.map((p): V3 => { const t = along(upper, p[0]); return [p[0], p[1] + (t[1] - p[1]) * 0.18, p[2] + (t[2] - p[2]) * 0.18] })
      return {
        side: e.side, rim, closed, radius,
        center: [s.center[0], s.center[1], old[2] - radius * 0.8],
        stretch: e.stretch,
        drawn: { human: e, lid, paint: paints[k], ...lidPaint(looks[k], s, lid, pair[1 - k].skin), look: s.look, iris: s.iris && { color: s.iris.color, radius: (cap * radii.reduce((a, b) => a + b, 0)) / radii.length } },
      }
    })
  }

  /**
   * Cores da pálpebra fabricada: a pele logo além de cada ponto da borda (rubor, sombra do
   * rosto), sem cabelo nem sobrancelha, e a do traço dos cílios pintado em volta do olho.
   */
  function lidPaint(see: (x: number, y: number) => V3 | null, eye: PaintedEye, ring: V3[], other: V3): { around: V3[]; lash: V3; skin: V3 } {
    const from = (p: V3, t: number) => see(eye.center[0] + (p[0] - eye.center[0]) * t, eye.center[1] + (p[1] - eye.center[1]) * t)
    // Brilho forte de um lado do rosto passa por pele: vale, das peles lidas nos dois olhos, a que mais aparece por cima deste, de onde a pálpebra desce.
    const near = ring.filter((p) => p[1] > eye.center[1]).flatMap((p) => [1.08, 1.2, 1.32].flatMap((t) => { const c = from(p, t); return c ? [lab(c)] : [] }))
    const [mine, theirs] = [lab(eye.skin), lab(other)]
    const votes = near.reduce((s, n) => { const [a, b] = [gapOf(n, mine), gapOf(n, theirs)]; return Math.min(a, b) < 22 ? s + Math.sign(b - a) : s }, 0)
    const skin = votes < 0 ? other : eye.skin
    const base = lab(skin)
    let around = ring.map((p): V3 => {
      const near = [1.02, 1.08, 1.14, 1.2, 1.26, 1.32].flatMap((t) => { const c = from(p, t); return c && gapOf(lab(c), base) < 22 ? [c] : [] })
      return near.length < 2 ? skin : [0, 1, 2].map((c) => near.map((q) => q[c]).sort((a, b) => a - b)[near.length >> 1]) as V3
    })
    const n = ring.length
    for (let pass = 0; pass < 10; pass++) around = around.map((_, i) => [0, 1, 2].map((c) => (around[(i + n - 1) % n][c] + 2 * around[i][c] + around[(i + 1) % n][c]) / 4) as V3)
    const dark = ring.filter((p) => p[1] > eye.center[1]).flatMap((p) => [0.8, 0.84, 0.88, 0.92, 0.96].flatMap((t) => { const c = from(p, t); return c ? [c] : [] }))
      .sort((a, b) => lab(a)[0] - lab(b)[0])
    const line = dark[Math.floor(0.2 * dark.length)]
    return { around, skin, lash: line && lab(line)[0] < base[0] - 25 ? line : skin.map((c) => c * 0.35) as V3 }
  }

  /**
   * Pintura do olho realista para o globo inteiro. O que a pálpebra esconde: a íris se completa com o lado
   * oposto dela mesma, e o resto é o branco do próprio olho.
   */
  function ownPaint(see: (x: number, y: number) => V3 | null, rim: [number, number][], eye: OwnIris, cheek: V3 | null): Paint {
    const o = mid(...rim.map(([x, y]): V3 => [x, y, 0]))
    /** Quanto um ponto está dentro do contorno, em raios da íris. */
    const inner = (x: number, y: number) => -polygonDistance(rim.map(([a, b]): V3 => [a, b, 0]), x, y) / eye.radius
    // A cor de cada anel da íris, da pupila à beira: nem o brilho pintado nem o cílio, que só pegam parte da volta.
    const rings = Array.from({ length: 13 }, (_, k): V3 => {
      const l = Array.from({ length: 24 }, (_, i): [number, number] => [eye.look[0] + (k / 12) * eye.radius * Math.cos((i * Math.PI) / 12), eye.look[1] + (k / 12) * eye.radius * Math.sin((i * Math.PI) / 12)])
        .flatMap((q) => { const c = inner(...q) > 0.1 ? see(...q) : null; return c ? [c] : [] }).sort((a, b) => lab(a)[0] - lab(b)[0])
      return l.length > 5 ? l[Math.floor(0.4 * l.length)] : eye.color
    })
    const ring = (d: number) => { const t = Math.min(11.999, d * 12), k = Math.floor(t); return rings[k].map((q, i) => q + (rings[k + 1][i] - q) * (t - k)) as V3 }
    /** Sem o brilho pintado: o globo já tem o dele, que se move, e os dois juntos apagavam a pupila. */
    const matte = (c: V3, d: number) => { const own = ring(d); const k = smooth((lab(c)[0] - lab(own)[0] - 10) / 12) * smooth((1.05 - d) / 0.15); return c.map((q, i) => q + (own[i] - q) * k) as V3 }
    // Branco tingido da cor da pele é sombra da foto ou pele que escorreu na textura: volta ao neutro. Olho amarelo ou vermelho de criatura fica.
    const [pale, tint] = [lab(eye.white), cheek ? Math.hypot(cheek[1], cheek[2]) : 0]
    const skinny = cheek && tint > 8 ? smooth(((pale[1] * cheek[1] + pale[2] * cheek[2]) / tint / tint - 0.2) / 0.3) * smooth((1.2 * tint - Math.hypot(pale[1], pale[2])) / (0.2 * tint)) : 0
    const light = Math.min(1.35, Math.max(1, 62 / Math.max(1, pale[0])))
    // A textura perde a pupila miúda: o meio da íris clara escurece até o preto dela.
    const [core, around] = [lab(ring(0.12))[0], lab(ring(0.65))[0]]
    const faint = smooth((core / Math.max(1, around) - 0.3) / 0.35)
    const clear = (c: V3, d: number) => {
      const [w, p] = [smooth((d - 0.95) / 0.2), 1 - 0.9 * faint * smooth((0.44 - d) / 0.12)]
      const bright = Math.max(...c) * light
      return c.map((q, i) => (q + ([1, 0.95, 0.9][i] * bright - q) * 0.85 * skinny * w) * p) as V3
    }
    // Olho fundo, na sombra: o branco médio saltava como um fio claro junto à pálpebra. Em volta do olho, quanto o branco
    // pintado logo antes da beira é mais escuro que ele (onde a íris encosta na pálpebra não há branco: vale o vizinho).
    const SIDES = 48
    const raws = Array.from({ length: SIDES }, (_, k) => {
      const [ux, uy] = [Math.cos((k * 2 * Math.PI) / SIDES), Math.sin((k * 2 * Math.PI) / SIDES)]
      for (let r = 4; r > 0; r -= 0.05) {
        const q: [number, number] = [o[0] + r * eye.radius * ux, o[1] + r * eye.radius * uy]
        if (inner(...q) < 0.3) continue
        if (Math.hypot(q[0] - eye.look[0], q[1] - eye.look[1]) < 1.15 * eye.radius) return NaN
        const c = see(...q)
        return c ? Math.min(1, Math.max(0.35, Math.max(...c) / Math.max(1, ...eye.white))) : NaN
      }
      return NaN
    })
    const dims = raws.map((_, k) => {
      for (let w = 2; w <= SIDES / 2; w++) {
        const l = Array.from({ length: 2 * w + 1 }, (_, i) => raws[(k + i - w + SIDES) % SIDES]).filter((q) => !Number.isNaN(q)).sort((a, b) => a - b)
        if (l.length > 2) return l[l.length >> 1]
      }
      return 1
    })
    const dim = (x: number, y: number) => { const f = ((Math.atan2(y - o[1], x - o[0]) / (2 * Math.PI) + 1) % 1) * SIDES, k = Math.floor(f) % SIDES; return dims[k] + (dims[(k + 1) % SIDES] - dims[k]) * (f % 1) }
    return (x, y) => clear(tone(x, y), Math.hypot(x - eye.look[0], y - eye.look[1]) / eye.radius)
    function tone(x: number, y: number): V3 {
      const [dx, dy] = [x - eye.look[0], y - eye.look[1]]
      const d = Math.hypot(dx, dy) / eye.radius
      const own = smooth((inner(x, y) - 0.08) / 0.27)
      const raw = own > 0 ? see(x, y) : null
      const mine = raw && matte(raw, d)
      if (mine && own >= 1) return mine
      // Do lado de fora: a íris pelo ponto oposto (ou pelo espelhado na altura); o branco escurece para o fundo.
      const far = Math.hypot(x - o[0], y - o[1]) / eye.radius
      const white = eye.white.map((q) => q * (1 - 0.25 * smooth((far - 2) / 2)) * dim(x, y)) as V3
      const twin = ([[-dx, -dy], [dx, -dy]] as const).map(([a, b]): [number, number] => [eye.look[0] + a, eye.look[1] + b]).find((q) => inner(...q) > 0.1)
      const seen = twin && see(...twin)
      // Nem o brilho nem o cílio do lado oposto se repetem deste lado.
      const iris = seen && Math.abs(lab(seen)[0] - lab(ring(d))[0]) < 12 ? seen : ring(d)
      const t = smooth((d - 0.95) / 0.2)
      const hidden = iris.map((q, i) => q + (white[i] - q) * t) as V3
      return mine ? hidden.map((q, i) => q + (mine[i] - q) * own) as V3 : hidden
    }
  }

  /**
   * Guarda a pintura do olho antes do recorte. Fora do contorno só há íris continuada ou o
   * branco do olho: é o que o globo mostra quando vira, nunca pele nem cílio.
   */
  function keepPaint(see: (x: number, y: number) => V3 | null, eye: PaintedEye): Paint {
    const N = 192
    const [cx, cy] = eye.center
    const step = (1.7 * Math.max(eye.width, eye.height)) / N
    const grid = new Float32Array(N * N * 3)
    let last: V3 = [245, 245, 245]
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const [dx, dy] = [(i - N / 2) * step, (j - N / 2) * step]
      const far = dx || dy ? reachOutline(eye.outline, eye.center, dx, dy) : 2
      const t = Math.min(1, 0.95 * far)
      last = see(cx + dx * t, cy + dy * t) ?? last
      const [ix, iy, r] = [cx + dx - eye.look[0], cy + dy - eye.look[1], eye.iris?.radius ?? 0]
      // Do lado sem branco pintado, tudo além da íris (mais alta que larga) é branco: o risco da beira andaria com ela.
      const w = r && eye.blank.some((s) => s * ix > 0) ? smooth((Math.hypot(ix / (1.1 * r), iy / (1.4 * r)) - 0.92) / 0.12)
        : Math.hypot(ix, iy) < 1.05 * r ? 0 : smooth((1.02 - far) / 0.08)
      grid.set(last.map((c, q) => c + (eye.white[q] - c) * w), (j * N + i) * 3)
    }
    return (x, y) => {
      const [u, v] = [(x - cx) / step + N / 2, (y - cy) / step + N / 2].map((q) => Math.min(N - 1.001, Math.max(0, q)))
      const [i, j] = [Math.floor(u), Math.floor(v)]
      const mix = (c: number) => {
        const g = (a: number, b: number) => grid[((j + b) * N + i + a) * 3 + c]
        const [p, q] = [u - i, v - j]
        return (g(0, 0) * (1 - p) + g(1, 0) * p) * (1 - q) + (g(0, 1) * (1 - p) + g(1, 1) * p) * q
      }
      return [mix(0), mix(1), mix(2)]
    }
  }

  /**
   * Olho grande num rosto curvo olha para o lado: o globo se apoia no plano do recorte (e não
   * reto para a frente, que afundava o lado de dentro). Raio com folga até o ponto mais longe.
   */
  function restGlobe(eye: EyeFit, rim: V3[]): void {
    if (rim.length < 8) return
    const o = mid(...rim)
    // Plano z = a·x + b·y por mínimos quadrados.
    let [xx, xy, yy, xz, yz] = [0, 0, 0, 0, 0]
    for (const p of rim) {
      const [x, y, z] = [p[0] - o[0], p[1] - o[1], p[2] - o[2]]
      xx += x * x; xy += x * y; yy += y * y; xz += x * z; yz += y * z
    }
    const det = xx * yy - xy * xy
    if (!(det > 1e-9)) return
    let [a, b] = [(xz * yy - yz * xy) / det, (yz * xx - xz * xy) / det]
    const steep = Math.hypot(a, b)
    if (steep > 1) { a /= steep; b /= steep } // no máximo 45°
    const l = Math.hypot(a, b, 1)
    const n: V3 = [-a / l, -b / l, 1 / l]
    const parts = rim.map((p) => {
      const d = [p[0] - o[0], p[1] - o[1], p[2] - o[2]]
      const up = d[0] * n[0] + d[1] * n[1] + d[2] * n[2]
      return [up, Math.sqrt(Math.max(0, d[0] ** 2 + d[1] ** 2 + d[2] ** 2 - up * up))]
    })
    const reach = parts.map((q) => q[1]).sort((x, y) => x - y)[Math.floor(parts.length * 0.97)]
    // Teto: os dois globos não podem se atravessar.
    eye.radius = Math.min(Math.max(eye.radius, 1.4 * reach), 0.52 * Math.abs(eyes[0].center[0] - eyes[1].center[0]))
    const R = eye.radius * LID_LIFT
    const back = parts.map(([up, r]) => Math.sqrt(Math.max(0, R * R - r * r)) - up).sort((x, y) => x - y)[Math.floor(parts.length * 0.75)]
    eye.center = [0, 1, 2].map((k) => o[k] - n[k] * back) as V3
  }

  /** Até onde ir na direção (dx, dy) a partir do centro para tocar o contorno convexo. */
  function reachOutline(poly: [number, number][], c: [number, number], dx: number, dy: number): number {
    let far = 0
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [ax, ay] = [poly[j][0] - c[0], poly[j][1] - c[1]]
      const [ex, ey] = [poly[i][0] - poly[j][0], poly[i][1] - poly[j][1]]
      const den = dx * ey - dy * ex
      if (Math.abs(den) < 1e-12) continue
      const [t, u] = [(ax * ey - ay * ex) / den, (ax * dy - ay * dx) / den]
      if (t > far && u >= -1e-9 && u <= 1 + 1e-9) far = t
    }
    return far || 1
  }

  /** A linha de `findCrease` quando a boca já é aberta: o meio do vão. */
  function gapLine(g: MouthGap, line: V3[]): V3[] {
    return Array.from({ length: 65 }, (_, i): V3 => {
      const x = line[0][0] + ((line[line.length - 1][0] - line[0][0]) * i) / 64
      const y = along(line, x)[1]
      const out = Math.max(0, g.x0 - x, x - g.x1)
      return [x, y, ((g.lower(x) + g.upper(x)) / 2 - y) * (1 - smooth(out / (0.2 * g.width)))]
    })
  }

  /** O corte tira a pele que ficou atrás dos lábios do sulco fechado; o de baixo sobe o que ela deixou de fresta. */
  function shutSlit(g: MouthGap): void {
    const N = 48
    const cell = g.width / 120
    const seen = new DepthMap(P, edit.tri, xL - 2 * cell, Math.min(...seam.map((p) => p[1])) - 30 * cell, Math.ceil((xR - xL) / cell) + 5, 160, cell)
    let slit = Array.from({ length: N + 1 }, (_, k) => {
      const [x, y] = along(seam, xL + ((xR - xL) * k) / N)
      const skin = g.front(x) - 0.3 * (g.front(x) - g.back(x))
      const reach = (dir: number) => { for (let d = 0; d < 24; d++) if (seen.at(x, y + dir * d * cell) > skin) return d * cell; return 0 }
      return reach(1) + reach(-1)
    })
    for (let pass = 0; pass < 2; pass++) slit = slit.map((q, k) => (slit[Math.max(0, k - 1)] + 2 * q + slit[Math.min(N, k + 1)]) / 4)
    for (let v = 0; v < edit.count; v++) {
      const [x, y] = [P[v * 3], P[v * 3 + 1]]
      const s = along(seam, x)
      if ((lip.get(v) ?? (y < s[1] ? -1 : 1)) > 0) continue
      const f = Math.max(0, Math.min(1, (x - xL) / (xR - xL))) * N
      const k = Math.min(N - 1, Math.floor(f))
      const beside = Math.max(0, xL - x, x - xR)
      P[v * 3 + 1] += (slit[k] + (slit[k + 1] - slit[k]) * (f - k)) * Math.exp(-(((y - s[1]) / (0.5 * g.width)) ** 2) - (beside / (0.1 * g.width)) ** 2)
    }
  }

  /**
   * Movimento das paredes do vão: o assoalho segue o lábio de baixo, o céu segue o de cima, e no
   * fundo (garganta) e nos cantos um passa no outro aos poucos. A pele estica em vez de rasgar.
   */
  function followGap(g: MouthGap): void {
    const N = 32
    const rimAt = (side: 1 | -1) => Array.from({ length: N + 1 }, (_, k) => {
      const x = g.x0 + ((g.x1 - g.x0) * k) / N
      const goal: V3 = [x, side > 0 ? g.upper(x) : g.lower(x), g.front(x)]
      let [best, near] = [Infinity, -1]
      for (const [v, s] of lip) {
        const d = s === side ? dist([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]], goal) : Infinity
        if (d < best) { best = d; near = v }
      }
      return near
    })
    jaws = g.jaw(P, edit.tri, n0) // o recorte dos olhos criou vértices
    const [top, low] = [rimAt(1), rimAt(-1)]
    if (top.includes(-1) || low.includes(-1)) return
    const wall: { v: number; at: number; jaw: number; k: number }[] = []
    const zone: number[] = []
    for (let v = 0; v < n0; v++) {
      const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
      if (g.inside(x, y, z)) {
        wall.push({ v, at: clamp01((x - g.x0) / (g.x1 - g.x0)) * N, jaw: jaws[v], k: smooth((g.front(x) - z) / (0.12 * g.width)) })
        zone.push(v)
      } else {
        const end = x < (g.x0 + g.x1) / 2 ? g.x0 : g.x1
        if (Math.hypot(x - end, y - g.middle(end, z), z - g.front(end)) < 0.22 * g.width) zone.push(v)
      }
    }
    const around = ringOf(zone)
    for (const d of moves.values()) {
      const line = (ids: number[]) => {
        let l = ids.map((v): V3 => [d[v * 3], d[v * 3 + 1], d[v * 3 + 2]])
        for (let pass = 0; pass < 3; pass++) l = l.map((q, k) => mid(l[Math.max(0, k - 1)], q, q, l[Math.min(N, k + 1)]))
        return (at: number, c: number) => { const k = Math.min(N - 1, Math.floor(at)); return l[k][c] + (l[k + 1][c] - l[k][c]) * (at - k) }
      }
      const [up, down] = [line(top), line(low)]
      for (const { v, at, jaw, k } of wall) {
        for (let c = 0; c < 3; c++) d[v * 3 + c] += (up(at, c) * (1 - jaw) + down(at, c) * jaw - d[v * 3 + c]) * k
      }
      for (let pass = 0; pass < 10; pass++) {
        const old = d.slice()
        for (const v of zone) {
          const ring = around.get(v)
          if (!ring) continue
          for (let c = 0; c < 3; c++) d[v * 3 + c] = (old[v * 3 + c] + ring.reduce((s, i) => s + old[i * 3 + c], 0) / ring.length) / 2
        }
      }
    }
  }

  /** Pele do olho grande, seguida pela malha a partir do que se vê de frente dentro do contorno. */
  function facingSkin(eye: EyeFit): Set<number> {
    const close = Array.from({ length: edit.count }, (_, v) => v).filter(aroundRim(eye, 0.3))
    const out = new Set(close.filter((v) => P[v * 3 + 2] > depth.at(P[v * 3], P[v * 3 + 1]) - 0.15))
    spread(out, ringOf(close))
    return out
  }

  /** Ponto da boca já aberta (dente, céu, língua), e não da pele do rosto. */
  function inMouth(v: number): boolean {
    const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
    return !!gap && (gap.inside(x, y, z) || (x > gap.x0 && x < gap.x1 && y < gap.upper(x) && y > gap.lower(x)))
  }

  /** Teste "a menos de `reach` do contorno do olho"; a caixa em volta descarta quase todos sem conta. */
  function aroundRim(eye: EyeFit, reach: number): (v: number) => boolean {
    const [xs, ys] = [eye.rim.map((q) => q[0]), eye.rim.map((q) => q[1])]
    const [x0, x1, y0, y1] = [Math.min(...xs) - reach, Math.max(...xs) + reach, Math.min(...ys) - reach, Math.max(...ys) + reach]
    return (v) => {
      const [x, y] = [P[v * 3], P[v * 3 + 1]]
      return x > x0 && x < x1 && y > y0 && y < y1 && polygonDistance(eye.rim, x, y) < reach
    }
  }

  /** Retalhos que o recorte do olho soltou do resto da malha saem. */
  function dropIslands(rim: Set<number>): void {
    const all = new Set(edit.tri)
    const ring = ringOf([...all])
    const left = new Set(all)
    const pieces: Set<number>[] = []
    for (const v of all) {
      if (!left.has(v)) continue
      const piece = new Set([v])
      spread(piece, ring)
      for (const o of piece) left.delete(o)
      pieces.push(piece)
    }
    const biggest = Math.max(...pieces.map((q) => q.size))
    for (const piece of pieces) {
      if (piece.size < 0.02 * biggest && [...rim].some((v) => piece.has(v))) edit.removeTriangles((a) => piece.has(a))
    }
  }

  function spotOf(v: number): string { return `${P[v * 3].toFixed(4)},${P[v * 3 + 1].toFixed(4)},${P[v * 3 + 2].toFixed(4)}` }
  function twinsOf(verts: Iterable<number>): Map<string, number[]> {
    const out = new Map<string, number[]>()
    for (const v of verts) { const l = out.get(spotOf(v)); if (l) l.push(v); else out.set(spotOf(v), [v]) }
    return out
  }

  /** Cresce o conjunto pelos vizinhos de malha que estejam em `ring`. */
  function spread(out: Set<number>, ring: Map<number, number[]>): void {
    const twins = twinsOf(ring.keys())
    const queue = [...out]
    for (let k = 0; k < queue.length; k++) {
      for (const o of [...(ring.get(queue[k]) ?? []), ...(twins.get(spotOf(queue[k])) ?? [])]) {
        if (!out.has(o) && ring.has(o)) { out.add(o); queue.push(o) }
      }
    }
  }

  /** Mão ou roupa encostada no queixo fica quieta: só se mexe o que a malha liga ao rosto. */
  function keepToHead(weight: Float32Array): void {
    const moving: number[] = []
    for (let v = 0; v < weight.length; v++) if (weight[v]) moving.push(v)
    const out = new Set(moving.filter((v) => lip.has(v)))
    spread(out, ringOf(moving))
    for (const v of moving) if (!out.has(v)) weight[v] = 0
  }

  /**
   * Gola, ombro e colar encostados no queixo ficam quietos. Em linha reta estão tão perto do lábio
   * quanto o queixo; pela malha é preciso dar a volta por baixo dele. O que sobra dessa volta sobre
   * a linha reta apaga o movimento, e só abaixo da boca.
   */
  function keepToChin(weight: Float32Array): void {
    // Com o vão do modelo, `lip` é uma faixa larga que num busto baixo pega até o peito,
    // e o ar entre a bochecha e uma mão erguida passa por vão: vale só o meio da beira de baixo.
    const edge = (v: number) => { const x = P[v * 3]; return Math.abs(x - (xL + xR) / 2) < (xR - xL) / 4 && dist([x, P[v * 3 + 1], P[v * 3 + 2]], [x, gap!.lower(x), gap!.front(x)]) < 0.06 * gap!.width }
    const low = gap ? [...lip].filter(([v, side]) => side < 0 && edge(v)).map(([v]) => v) : lipRim.filter((r) => !r.upper).map((r) => r.v)
    const verts: number[] = []
    for (let v = 0; v < weight.length; v++) if (weight[v]) verts.push(v)
    const ring = ringOf(verts)
    const twins = twinsOf(ring.keys())
    const gone = (a: number, b: number) => Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2])
    const walked = new Map<number, number>()
    const from = new Map<number, number>()
    let queue = low.filter((v) => ring.has(v))
    if (!queue.length) return
    for (const v of queue) { walked.set(v, 0); from.set(v, v) }
    while (queue.length) {
      const next = new Set<number>()
      for (const v of queue) {
        for (const o of [...ring.get(v)!, ...twins.get(spotOf(v))!]) {
          const w = walked.get(v)! + gone(v, o)
          if (!ring.has(o) || w >= (walked.get(o) ?? Infinity) - 1e-6) continue
          walked.set(o, w)
          from.set(o, from.get(v)!)
          next.add(o)
        }
      }
      queue = [...next]
    }
    const throat = opts.mouthOptions?.throat === 'sink' ? throatAt(walked) : Infinity
    for (const v of verts) {
      const under = smooth((along(seam, P[v * 3])[1] - P[v * 3 + 1] - 0.5) / 1.5)
      if (!under) continue
      // Daqui para baixo é lenço ou pescoço: soldado ao queixo pela geração, descia inteiro com a boca (tabaxis do dono).
      if (throat < Infinity) weight[v] *= 1 - under * smooth(((walked.get(v) ?? Infinity) / throat - 0.85) / 0.35)
      const round = walked.has(v) ? walked.get(v)! - gone(v, from.get(v)!) : Infinity
      // O fundo do queixo já dá uma volta de 2: parado, furava o queixo que descia (visto num barbudo importado).
      // Com o vão do modelo o corpo vem logo abaixo e esticaria junto: ali o corte segue apertado.
      weight[v] *= 1 - under * (gap ? smooth((round - 0.5) / 1.2) : smooth((round - 1.2) / 2.4))
    }
  }

  /** Quanto se anda do lábio de baixo até a garganta: a pele contorna o queixo, vai para trás e ali vira para baixo. */
  function throatAt(walked: Map<number, number>): number {
    const STEP = 0.5
    const back: number[] = []
    for (const [v, w] of walked) {
      if (w > 12 || Math.abs(P[v * 3] - (xL + xR) / 2) > 0.12 * (xR - xL)) continue
      const k = Math.floor(w / STEP)
      back[k] = Math.min(back[k] ?? Infinity, P[v * 3 + 2])
    }
    for (let k = 1; k < back.length; k++) back[k] ??= back[k - 1]
    for (let k = 1; k + 3 < back.length; k++) if (back[0] - back[k] > 1.2 && back[k] - back[k + 3] < 0.45) return (k + 0.5) * STEP
    return Infinity
  }

  /**
   * Boca já aberta ou rosto bem mais largo que a referência: vizinhos de malha podem cair em partes
   * diferentes dela. Onde isso rasgaria a pele, o movimento é nivelado entre os vizinhos. Na boca e nas
   * pálpebras cortadas por nós as bordas têm de se separar: ficam como estão.
   */
  function easeTears(): void {
    const all = Array.from({ length: n0 }, (_, v) => v)
    const around = ringOf(all)
    const twins = [...twinsOf(all).values()].filter((l) => l.length > 1)
    const from: number[] = []
    const to: number[] = []
    for (const [v, ring] of around) for (const o of ring) if (v < o) { from.push(v); to.push(o) }
    const limit = Float32Array.from(from, (v, e) => {
      const o = to[e]
      return (1.2 * Math.sqrt((P[v * 3] - P[o * 3]) ** 2 + (P[v * 3 + 1] - P[o * 3 + 1]) ** 2 + (P[v * 3 + 2] - P[o * 3 + 2]) ** 2) + 0.02) ** 2
    })
    const apart = new Set(gap ? [] : [...lip.keys(), ...lidRim.map((r) => r.v)])
    for (const d of moves.values()) {
      const zone = new Set<number>()
      for (let e = 0; e < from.length; e++) {
        const [v, o] = [from[e] * 3, to[e] * 3]
        const [x, y, z] = [d[v] - d[o], d[v + 1] - d[o + 1], d[v + 2] - d[o + 2]]
        if (x * x + y * y + z * z > limit[e]) zone.add(from[e]).add(to[e])
      }
      if (!zone.size) continue
      for (let grow = 0; grow < 2; grow++) for (const v of [...zone]) for (const o of around.get(v) ?? []) zone.add(o)
      // Costura de UV: os vértices do mesmo ponto andam juntos, senão ela abre.
      for (const l of twins) if (l.some((v) => zone.has(v))) for (const v of l) zone.add(v)
      for (const v of apart) zone.delete(v)
      for (let pass = 0; pass < 24; pass++) {
        const next: [number, number, number, number][] = []
        for (const v of zone) {
          const ring = around.get(v)
          if (!ring) continue
          const m = [0, 0, 0]
          for (const o of ring) for (let c = 0; c < 3; c++) m[c] += d[o * 3 + c] / ring.length
          next.push([v, m[0], m[1], m[2]])
        }
        for (const [v, x, y, z] of next) { d[v * 3] = x; d[v * 3 + 1] = y; d[v * 3 + 2] = z }
      }
    }
  }

  function fitEye(e: 0 | 1): EyeFit {
    const size = opts.eyeOptions?.size ?? 1
    let rim = tpl.eyes[e].map((i) => place(tp(i)))
    const c = mid(...rim)
    const xs = rim.map((p) => p[0])
    const width = Math.max(...xs) - Math.min(...xs)
    const ys = rim.map((p) => p[1])
    // Modelo esculpido de olhos fechados: abre até uma proporção humana.
    const tall = Math.max(...ys) - Math.min(...ys) || 1e-3
    let open = Math.max(1, (0.42 * width) / tall)
    if (lm.points) {
      // Com pontos detectados vale a abertura do próprio personagem. Na referência os pontos das
      // pálpebras ficam por dentro do contorno do corte; encaixados nas pálpebras detectadas, o
      // contorno caía fora delas e o olho saía arregalado (medido num busto realista: contorno
      // de 1,17 de altura para pálpebras a 0,75).
      const k = (c[0] < 0) === (here(lm.points[36])[0] < here(lm.points[45])[0]) ? 36 : 42
      const pt = (i: number) => here(lm.points![k + i])
      const [lo, up] = [lidLine(rim, false), lidLine(rim, true)]
      const seen = (pt(1)[1] + pt(2)[1] - pt(4)[1] - pt(5)[1]) / 2
      const mine = (along(up, pt(1)[0])[1] + along(up, pt(2)[0])[1] - along(lo, pt(4)[0])[1] - along(lo, pt(5)[0])[1]) / 2
      // Olho esculpido fechado (mesma régua de openShut) segue abrindo até a proporção humana.
      if (lidGape(lm.points.slice(k, k + 6).map(here)) > 0.2 && seen > 0 && mine > 1e-3) open = Math.min(1.5, Math.max(0.5, seen / mine))
    }
    rim = rim.map((p) => [c[0] + (p[0] - c[0]) * size, c[1] + (p[1] - c[1]) * size * open, p[2]])
    const radius = 0.62 * width * size
    // Encontro das pálpebras: a borda de baixo, um pouco erguida.
    const lower = lidLine(rim, false)
    const upper = lidLine(rim, true)
    const closed = lower.map((p): V3 => {
      const t = along(upper, p[0])
      return [p[0], p[1] + (t[1] - p[1]) * 0.18, p[2] + (t[2] - p[2]) * 0.18]
    })
    const center: V3 = [c[0], c[1], c[2] - radius * 0.8]
    return { side: e === 0 ? 'Left' : 'Right', rim, closed, center, radius, stretch: [size, size * open] }
  }

  /** Metade de cima ou de baixo do contorno, de canto a canto, com x crescente. */
  function lidLine(rim: V3[], upper: boolean): V3[] {
    const a = rim.reduce((m, p, i) => (p[0] < rim[m][0] ? i : m), 0)
    const b = rim.reduce((m, p, i) => (p[0] > rim[m][0] ? i : m), 0)
    const walk = (step: number) => {
      const out = [rim[a]]
      for (let i = a; i !== b;) { i = (i + step + rim.length) % rim.length; out.push(rim[i]) }
      return out
    }
    const [p, q] = [walk(1), walk(-1)]
    const avg = (l: V3[]) => l.reduce((s, v) => s + v[1], 0) / l.length
    const line = (avg(p) > avg(q)) === upper ? p : q
    return [...line].sort((m, k) => m[0] - k[0])
  }

  function linkToTemplate() {
    const cell = 0.6
    // Chave numérica: montar um texto por célula visitada custava mais que a busca inteira.
    const key = (i: number, j: number, k: number) => ((i + 512) * 1024 + j + 512) * 1024 + k + 512
    const grid = new Map<number, number[]>()
    const tris = new Map<number, number[]>()
    // Caixa da pele do modelo de referência já ajustada, com a folga da busca (4 células). Fora
    // dela não há o que procurar: poupa a nuca inteira e acompanha bocas mais largas que a humana.
    const lo: V3 = [Infinity, Infinity, Infinity]
    const hi: V3 = [-Infinity, -Infinity, -Infinity]
    for (const i of skinVerts) {
      const p = fitted.get(i)!
      for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], p[c] - 4 * cell); hi[c] = Math.max(hi[c], p[c] + 4 * cell) }
      const k = key(Math.floor(p[0] / cell), Math.floor(p[1] / cell), Math.floor(p[2] / cell))
      const bucket = grid.get(k)
      if (bucket) bucket.push(i); else grid.set(k, [i])
    }
    for (let t = 0; t < skin.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const l = tris.get(skin[t + k])
        if (l) l.push(t); else tris.set(skin[t + k], [t])
      }
    }
    const m = edit.count
    const vert = new Uint16Array(m * 3)
    const bary = new Float32Array(m * 3)
    const weight = new Float32Array(m)
    for (let v = 0; v < m; v++) {
      const p: V3 = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
      if (p.some((x, c) => !(x >= lo[c] && x <= hi[c]))) continue
      const s = lip.get(v) ?? 0
      // Presa é dura: além da linha da boca ela anda toda como o lábio de onde nasce, no meio dela.
      const tusk = tusks.find((t) => p[0] > t.from && p[0] < t.to && s === (t.up ? -1 : 1))
      const past = tusk ? (p[1] - along(seam, p[0])[1]) * -s : 0
      if (tusk && past > -0.3) {
        p[0] += (tusk.x - p[0]) * smooth((past + 0.3) / 0.3)
        const [, y, z] = along(seam, p[0])
        p[1] = y + s * Math.max(0.05, -past)
        p[2] = Math.min(p[2], z)
      }
      const fits = (i: number) => s === 0 || (side.get(i) ?? s) === s
      let near = -1
      let best = Infinity
      const [ci, cj, ck] = p.map((x) => Math.floor(x / cell))
      for (let ring = 0; ring <= 4; ring++) {
        for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) for (let k = -ring; k <= ring; k++) {
          if (Math.max(Math.abs(i), Math.abs(j), Math.abs(k)) !== ring) continue
          const bucket = grid.get(key(ci + i, cj + j, ck + k))
          if (bucket) for (const c of bucket) {
            const d = dist(p, fitted.get(c)!)
            if (d < best && fits(c)) { best = d; near = c }
          }
        }
        if (best <= ring * cell) break
      }
      if (near < 0) continue
      let bestT = Infinity
      for (const t of tris.get(near) ?? []) {
        const ids = [skin[t], skin[t + 1], skin[t + 2]]
        if (!ids.every(fits)) continue
        const [a, b, c] = ids.map((i) => fitted.get(i)!)
        const q = closestOnTriangle(p, a, b, c)
        const d = dist(p, [0, 1, 2].map((k) => a[k] * q[0] + b[k] * q[1] + c[k] * q[2]) as V3)
        if (d < bestT) { bestT = d; vert.set(ids, v * 3); bary.set(q, v * 3) }
      }
      if (bestT === Infinity) { bestT = best; vert.set([near, near, near], v * 3); bary.set([1, 0, 0], v * 3) }
      weight[v] = 1 - smooth((bestT - 0.9) / 1.6)
    }
    return { vert, bary, weight }
  }

  /**
   * Casca dupla em volta da boca: com a mandíbula aberta a folha de trás recuava menos que a pele da frente e saía por ela,
   * num pedaço cinzento no queixo. Ela copia o movimento da pele logo à frente; rente aos lábios, cada lado segue o seu.
   */
  function lineMouth(): void {
    const [wide, x0] = [xR - xL, (xL + xR) / 2]
    const above = (v: number) => (P[v * 3 + 1] - along(seam, P[v * 3])[1]) / wide
    const map = new DepthMap(P, edit.tri, x0 - 1.7 * wide, along(seam, x0)[1] - 2.2 * wide, 341, 301, wide / 100)
    const near = (v: number) => v < n0 && Math.abs(P[v * 3] - x0) < 1.6 * wide && above(v) > -2 && above(v) < 0.4 && map.at(P[v * 3], P[v * 3 + 1]) - P[v * 3 + 2] < 0.15 * wide
    const back = backSheet(0.16 * wide, near).flatMap((v) => { const hit = Math.abs(above(v)) > 0.03 && map.hit(P[v * 3], P[v * 3 + 1]); return hit && hit.v.every((q) => q < n0) ? [{ v, hit }] : [] })
    const behind = new Set(back.map((b) => b.v))
    for (const [name, m] of moves) {
      if (EXACT.has(name)) continue
      for (const { v, hit } of back) if (!hit.v.some((q) => behind.has(q))) for (let c = 0; c < 3; c++) m[v * 3 + c] = hit.v.reduce((s, q, j) => s + m[q * 3 + c] * hit.k[j], 0)
    }
  }

  /** Vértices da folha de trás de uma casca dupla. O avesso de uma dobra comum é estreito e não conta. */
  function backSheet(radius: number, among: (v: number) => boolean): number[] {
    const spot = (v: number) => [0, 1, 2].map((c) => Math.round(P[v * 3 + c] * 1e4)).join()
    const back = new Map<string, { near: Set<string>; ids: Set<number>; area: number }>()
    const front = new Set<string>()
    for (let t = 0; t < edit.tri.length; t += 3) {
      const ids = [edit.tri[t], edit.tri[t + 1], edit.tri[t + 2]]
      if (!ids.some(among)) continue
      const [a, b, c] = ids.map((v) => v * 3)
      const turned = ((P[b] - P[a]) * (P[c + 1] - P[a + 1]) - (P[b + 1] - P[a + 1]) * (P[c] - P[a])) * (mirrored ? -1 : 1)
      const keys = ids.map(spot)
      if (turned >= 0) { for (const k of keys) front.add(k); continue }
      keys.forEach((k, i) => {
        const at = back.get(k) ?? { near: new Set(), ids: new Set(), area: 0 }
        back.set(k, at)
        for (const q of keys) at.near.add(q)
        at.ids.add(ids[i])
        at.area -= turned / 6
      })
    }
    const out: number[] = []
    const seen = new Set<string>()
    for (const start of back.keys()) {
      if (seen.has(start) || front.has(start)) continue
      seen.add(start)
      const piece = [start]
      for (let i = 0; i < piece.length; i++) for (const q of back.get(piece[i])!.near) if (!seen.has(q) && !front.has(q)) { seen.add(q); piece.push(q) }
      const area = piece.reduce((s, k) => s + back.get(k)!.area, 0)
      if (area < 4 * radius ** 2) continue
      for (const k of piece) for (const v of back.get(k)!.ids) if (among(v) && P[v * 3 + 2] < depth.at(P[v * 3], P[v * 3 + 1]) - 0.03) out.push(v)
    }
    return out
  }

  /** Faz as duas bordas se encontrarem exatamente e passarem por fora do globo. */
  function closeLid(eye: EyeFit): void {
    settleLid(eye)
    // Costura de UV cortada pelo recorte: os dois lados andam juntos.
    if (eye.drawn) weldMoves((v) => polygonDistance(eye.rim, P[v * 3], P[v * 3 + 1]) < 0.5 * eye.radius && P[v * 3 + 2] > eye.center[2] - eye.radius)
  }

  /** Mesmo movimento para vértices no mesmo lugar. */
  function weldMoves(among: (v: number) => boolean): void {
    const same = new Map<string, number[]>()
    for (let v = 0; v < n0; v++) {
      if (!among(v)) continue
      const k = [0, 1, 2].map((c) => Math.round(P[v * 3 + c] * 1e4)).join()
      const l = same.get(k)
      if (l) l.push(v); else same.set(k, [v])
    }
    for (const l of same.values()) {
      if (l.length < 2) continue
      for (const d of moves.values()) for (let c = 0; c < 3; c++) {
        const m = l.reduce((s, v) => s + d[v * 3 + c], 0) / l.length
        for (const v of l) d[v * 3 + c] = m
      }
    }
  }

  /**
   * Perto dos cantos, um ponto da pálpebra de baixo podia seguir a de cima da referência, e o vizinho, a de baixo: no
   * sorriso a borda fazia um degrau. O movimento de cada expressão é alisado ao longo da volta do olho.
   */
  function evenRim(eye: EyeFit, rim: number[]): void {
    const c = mid(...eye.rim)
    const turnOf = (v: number) => Math.atan2(P[v * 3 + 1] - c[1], P[v * 3] - c[0])
    const loop = [...rim].sort((a, b) => turnOf(a) - turnOf(b))
    const n = loop.length
    if (n < 8) return
    const step = loop.map((v, i) => { const w = loop[(i + 1) % n]; return Math.hypot(P[w * 3] - P[v * 3], P[w * 3 + 1] - P[v * 3 + 1]) })
    const at = step.reduce((l, d) => [...l, l[l.length - 1] + d], [0])
    const whole = at[n]
    // Peso de cada vizinho: perto na volta, e quanto da borda ele representa.
    const near = loop.map((_, i) => {
      const l = loop.flatMap((_, j) => {
        const d = Math.abs(at[i] - at[j])
        const k = Math.exp(-((Math.min(d, whole - d) / (0.3 * eye.radius)) ** 2)) * (step[j] + step[(j + n - 1) % n] + 1e-6)
        return k > 1e-9 ? [[j, k]] : []
      })
      const sum = l.reduce((a, [, k]) => a + k, 0)
      return l.map(([j, k]) => [j, k / sum])
    })
    for (const [name, m] of moves) {
      if (EXACT.has(name)) continue
      const old = loop.map((v) => [m[v * 3], m[v * 3 + 1], m[v * 3 + 2]])
      if (old.every((q) => !q[0] && !q[1] && !q[2])) continue
      loop.forEach((v, i) => { for (let k = 0; k < 3; k++) m[v * 3 + k] = near[i].reduce((a, [j, w]) => a + old[j][k] * w, 0) })
    }
  }

  /**
   * Casca dupla: a folha de trás copia o movimento da pele logo à frente dela. Cada uma subindo no globo por conta própria,
   * sorriso, bochecha e olho apertado somados levavam a de trás para a frente da pálpebra, em degraus cinzentos.
   */
  function followFront(eye: EyeFit, back: number[], rim: number[]): void {
    if (!back.length || !rim.length) return
    const cell = eye.radius / 40
    const map = new DepthMap(P, edit.tri, eye.center[0] - 2.8 * eye.radius, eye.center[1] - 2.8 * eye.radius, 225, 225, cell)
    const lead = back.map((v) => {
      const flat = (q: number) => Math.hypot(P[q * 3] - P[v * 3], P[q * 3 + 1] - P[v * 3 + 1])
      const edge = rim.reduce((a, b) => (flat(b) < flat(a) ? b : a))
      // Junto à borda a vista de frente pode cair em cílio ou canto que não se mexe.
      const hit = flat(edge) > 0.15 * eye.radius && map.hit(P[v * 3], P[v * 3 + 1])
      return hit && !hit.v.some((q) => lining.has(q)) ? hit : { v: [edge], k: [1] }
    })
    for (const [name, m] of moves) {
      if (EXACT.has(name)) continue
      back.forEach((v, i) => { for (let c = 0; c < 3; c++) m[v * 3 + c] = lead[i].v.reduce((s, q, j) => s + m[q * 3 + c] * lead[i].k[j], 0) })
    }
  }

  function settleLid(eye: EyeFit): void {
    const d = moves.get(`eyeBlink${eye.side}`)!
    const mine = lidRim.filter((x) => x.eye === eye).map((x) => x.v).sort((a, b) => P[a * 3] - P[b * 3])
    if (mine.length < 4) return
    // Olho grande: quem fecha é a pálpebra fabricada. Esticar a pele até lá arrastaria cílio e sobrancelha.
    if (eye.drawn) for (let v = 0; v < d.length; v++) d[v] *= 0.12
    const [lower, upper] = [lidLine(eye.rim, false), lidLine(eye.rim, true)]
    const isUpper = (x: number, y: number) => y > (along(lower, x)[1] + along(upper, x)[1]) / 2
    for (const up of eye.drawn ? [] : [true, false]) {
      const rim = mine.filter((v) => isUpper(P[v * 3], P[v * 3 + 1]) === up)
      if (rim.length < 2) continue
      // Erro da borda em x: onde devia chegar menos onde a referência a leva.
      const miss = rim.map((v): V3 => {
        const goal = along(eye.closed, P[v * 3])
        return [P[v * 3], goal[1] + (up ? -0.03 : 0.01) * (eye.grown ? 2.5 : 1) - P[v * 3 + 1] - d[v * 3 + 1], -d[v * 3]]
      })
      for (let v = 0; v < n0; v++) {
        const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
        if (z < eye.center[2] - eye.radius || isUpper(x, y) !== up) continue
        const away = Math.max(0, polygonDistance(eye.rim, x, y))
        const k = 1 - smooth(away / (0.9 * eye.radius))
        if (!k) continue
        const e = along(miss, x)
        d[v * 3] += e[2] * k
        d[v * 3 + 1] += e[1] * k
      }
    }
    const [over, half] = [eye.radius * LID_LIFT, eye.radius * 1.015]
    const near: number[] = []
    for (let v = 0; v < n0; v++) {
      // Dente e céu da boca passam por trás do olho grande: empurrados para a frente, furariam o lábio.
      if (eye.drawn && (inMouth(v) || P[v * 3 + 2] < depth.at(P[v * 3], P[v * 3 + 1]) - 0.35)) continue
      if (P[v * 3 + 2] > eye.center[2] - 0.2 * over && Math.hypot(P[v * 3] - eye.center[0], P[v * 3 + 1] - eye.center[1]) < 2.6 * eye.radius) near.push(v)
    }
    const around = ringOf(near)
    const rim = new Set(mine)
    const held: [v: number, k: number][] = []
    const holds = aroundRim(eye, 0.35 * eye.radius)
    if (eye.drawn) for (let v = 0; v < n0; v++) {
      if (!holds(v)) continue
      const k = smooth(polygonDistance(eye.rim, P[v * 3], P[v * 3 + 1]) / (0.35 * eye.radius))
      if (k < 1) held.push([v, k])
    }
    if (!eye.drawn) evenRim(eye, mine.filter((v) => !lining.has(v)))
    for (const name of moves.keys()) {
      if (/(Left|Right)$/.exec(name)?.[1] === (eye.side === 'Left' ? 'Right' : 'Left')) continue
      const m = moves.get(name)!
      const lift = () => {
        for (const v of near) {
          if (!m[v * 3] && !m[v * 3 + 1] && !m[v * 3 + 2]) continue
          const [R, Rm] = lining.has(v) ? [over - 0.06, half - 0.06] : [over, half]
          if (!EXACT.has(name)) {
            // Nenhuma expressão leva a pele para dentro do globo. Assim a soma de várias
            // (sorriso + bochecha + olho apertado) também não o atravessa. O piscar fica de
            // fora: a pálpebra precisa descer rente ao globo para as duas bordas se encontrarem.
            const p = [0, 1, 2].map((c) => P[v * 3 + c] - eye.center[c])
            const r = Math.hypot(p[0], p[1], p[2])
            const toward = (m[v * 3] * p[0] + m[v * 3 + 1] * p[1] + m[v * 3 + 2] * p[2]) / r
            // Cada expressão gasta no máximo metade da folga até o globo: duas somadas ainda cabem.
            // No olho humano isso vale para a pálpebra: parada mais embaixo, a pele dobraria sob a bochecha que sobe.
            const cut = Math.min(0, toward + Math.max(0, r - 1.1 * R) / 2) * (eye.drawn ? 1 : 1 - smooth(polygonDistance(eye.rim, P[v * 3], P[v * 3 + 1]) / (0.5 * eye.radius)))
            if (cut < 0) for (let c = 0; c < 3; c++) m[v * 3 + c] -= (cut * p[c]) / r
          }
          const q = [0, 1, 2].map((c) => P[v * 3 + c] + m[v * 3 + c] - eye.center[c])
          const h = Math.hypot(q[0], q[1])
          if (h < R) m[v * 3 + 2] += Math.max(0, Math.sqrt(R * R - h * h) - q[2])
          // O caminho até lá é uma reta: a meio do piscar ela cortaria o globo por dentro.
          const mid = [0, 1, 2].map((c) => P[v * 3 + c] + m[v * 3 + c] / 2 - eye.center[c])
          const hh = Math.hypot(mid[0], mid[1])
          if (hh < Rm) m[v * 3 + 2] += 2 * Math.max(0, Math.sqrt(Rm * Rm - hh * hh) - mid[2])
        }
      }
      // Olho grande chega perto da boca: abrir a mandíbula não pode puxar a borda dele e mostrar o vazio.
      if (eye.drawn && !EXACT.has(name) && !/^(eye|brow)/.test(name)) {
        for (const [v, k] of held) for (let c = 0; c < 3; c++) m[v * 3 + c] *= k
      }
      // Vale para qualquer expressão: um sorriso largo também empurra a bochecha contra o globo.
      lift()
      if (!/^(eye|brow|cheekSquint)/.test(name)) continue
      // A pálpebra estica por igual: sem isto, cada vértice sobe no globo por conta própria e enruga.
      for (let pass = 0; pass < 12; pass++) {
        const old = m.slice()
        for (const v of near) {
          const ring = around.get(v)
          if (rim.has(v) || !ring) continue
          for (let c = 0; c < 3; c++) m[v * 3 + c] = (old[v * 3 + c] + ring.reduce((s, i) => s + old[i * 3 + c], 0) / ring.length) / 2
        }
      }
      lift()
    }
    followFront(eye, near.filter((v) => lining.has(v)), mine.filter((v) => !lining.has(v)))
    // Sorriso, bochecha e olho apertado sobem a pálpebra de baixo; fechada, a de cima passa pela frente dela.
    if (!eye.drawn) for (const v of near) {
      const [x, y] = [P[v * 3], P[v * 3 + 1]]
      if (!isUpper(x, y) || (eye.grown && lining.has(v))) continue
      const above = (y + d[v * 3 + 1] - along(eye.closed, x)[1]) / eye.radius
      const [from, to] = [eye.closed[0][0], eye.closed[eye.closed.length - 1][0]]
      d[v * 3 + 2] += (eye.grown ? 2 * LID_OVER : LID_OVER) * eye.radius * (1 - smooth(above / (eye.grown ? 0.9 : 0.6))) * smooth(Math.min(x - from, to - x) / (0.12 * (to - from)))
    }
    // O alisamento ainda empurrava a folha de trás para a frente: fechada, ela fica sempre por baixo da pálpebra.
    for (const v of near) {
      if (!lining.has(v)) continue
      const h = Math.hypot(P[v * 3] + d[v * 3] - eye.center[0], P[v * 3 + 1] + d[v * 3 + 1] - eye.center[1])
      if (h < over) d[v * 3 + 2] = Math.min(d[v * 3 + 2], eye.center[2] + Math.sqrt(over * over - h * h) - 0.06 - P[v * 3 + 2])
    }
  }

  /**
   * A geração funde os óculos na pele, e a armação entortava com a bochecha e o nariz (gnomo do dono). Em volta dos olhos
   * e na ponte a pele fica parada; pálpebras, sobrancelha acima do aro e o resto do rosto seguem normais.
   */
  function holdGlasses(): void {
    const [a, b] = [here(lm.eyeLeft), here(lm.eyeRight)]
    const apart = Math.hypot(b[0] - a[0], b[1] - a[1])
    const free = new Map<number, number>()
    for (let v = 0; v < n0; v++) {
      const [x, y] = [P[v * 3], P[v * 3 + 1]]
      // As lentes pendem um pouco abaixo dos olhos.
      const lens = Math.min(...[a, b].map((e) => Math.hypot(x - e[0], y - e[1] + 0.07 * apart))) - 0.45 * apart
      const bridge = Math.max(Math.abs(x - (a[0] + b[0]) / 2) - 0.5 * apart, Math.abs(y - (a[1] + b[1]) / 2) - 0.08 * apart)
      const k = smooth(Math.min(lens, bridge) / (0.45 * apart))
      const lid = eyes.length ? 1 - smooth(Math.min(...eyes.map((e) => polygonDistance(e.rim, x, y) / (0.5 * e.radius)))) : 0
      if (k < 1) free.set(v, Math.max(k, lid))
    }
    for (const [name, m] of moves) {
      if (/^eye(Blink|Look)/.test(name)) continue
      // O nariz franzido inteiro subia contra a armação parada e dobrava a pele logo abaixo dela.
      if (name.startsWith('noseSneer')) m.forEach((d, i) => { m[i] = 0.55 * d })
      for (const [v, k] of free) for (let c = 0; c < 3; c++) m[v * 3 + c] *= k
    }
  }

  /**
   * Sorriso de boca fechada: cada lábio subia um tanto, e entre os dois abria um fio de gengiva e dente. Nas expressões
   * que não abrem a boca, o lábio de baixo sobe junto com o de cima; quem abre é a mandíbula (e o lábio erguido).
   */
  function sealLips(): void {
    const rims = [false, true].map((up) => lipRim.filter((q) => q.upper === up).map((q) => q.v))
    if (rims.some((l) => l.length < 4)) return
    const line = (l: number[], m?: Float32Array) => l.map((v): V3 => [P[v * 3] + (m?.[v * 3] ?? 0), P[v * 3 + 1] + (m?.[v * 3 + 1] ?? 0), 0]).sort((a, b) => a[0] - b[0])
    const [low, high] = rims.map((l) => line(l))
    const wide = xR - xL
    for (const name of moves.keys()) {
      if (!/^(mouth(Smile|Stretch|Dimple|Press|Left|Right)|cheekSquint|noseSneer)/.test(name)) continue
      const m = moves.get(name)!
      const [down, up] = rims.map((l) => line(l, m))
      const N = 32
      let part = Array.from({ length: N + 1 }, (_, i) => {
        const x = xL + (wide * i) / N
        return Math.max(0, along(up, x)[1] - along(down, x)[1] - Math.max(0, along(high, x)[1] - along(low, x)[1]))
      })
      if (Math.max(...part) < 1e-4) continue
      part = part.map((_, i) => Math.max(...[-1, 0, 1].map((k) => part[Math.max(0, Math.min(N, i + k))])) + 0.004 * wide)
      for (let v = 0; v < n0; v++) {
        const [x, y] = [P[v * 3], P[v * 3 + 1]]
        const s = along(seam, x)
        if ((lip.get(v) ?? (y < s[1] ? -1 : 1)) > 0 || P[v * 3 + 2] < lipFront(x) - 2) continue
        const f = Math.max(0, Math.min(1, (x + m[v * 3] - xL) / wide)) * N
        const k = Math.min(N - 1, Math.floor(f))
        const beside = Math.max(0, xL - x, x - xR)
        m[v * 3 + 1] += (part[k] + (part[k + 1] - part[k]) * (f - k)) * Math.exp(-(((y - s[1]) / (0.35 * wide)) ** 2) - (beside / (0.05 * wide)) ** 2)
      }
    }
  }

  /** Na referência o lábio de baixo desce em reta do canto ao meio, e a boca aberta virava um V. Aqui ele desce em arco. */
  function roundMouth(): ((x: number, y: number) => number) | null {
    const open = moves.get('jawOpen')!
    const [mx, half] = [(xL + xR) / 2, (xR - xL) / 2]
    const fall = (from: number, to: number) => {
      const l = [...lip].filter(([v, s]) => { const u = Math.abs(P[v * 3] - mx) / half; return s < 0 && u >= from && u < to })
      return l.length ? l.reduce((a, [v]) => a + open[v * 3 + 1], 0) / l.length : NaN
    }
    const line = Array.from({ length: 10 }, (_, k): V3 => [(k + 0.5) / 10, fall(k / 10, (k + 1) / 10), 0]).filter((q) => Number.isFinite(q[1]))
    if (line.length < 8) return null
    const [deep, corner] = [line[0][1], line[line.length - 1][1]]
    if (deep > corner) return null
    return (x, y) => {
      const u = Math.abs(x - mx) / half
      if (u >= 1) return 0
      const more = Math.min(0, corner + (deep - corner) * Math.sqrt(1 - u * u) - along(line, u)[1])
      return more * (1 - smooth(Math.max(0, along(seam, x)[1] - y - 0.3) / 2.5)) * smooth((1 - u) / 0.15)
    }
  }

  /** Vizinhos de cada vértice, com os coincidentes (costura de UV) tratados como um só. */
  function ringOf(verts: number[]): Map<number, number[]> {
    const wanted = new Set(verts)
    const key = (v: number) => `${P[v * 3].toFixed(4)},${P[v * 3 + 1].toFixed(4)},${P[v * 3 + 2].toFixed(4)}`
    const rings = new Map<string, Set<number>>()
    for (const v of wanted) rings.set(key(v), new Set())
    for (let t = 0; t < edit.tri.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const v = edit.tri[t + k]
        if (wanted.has(v)) rings.get(key(v))!.add(edit.tri[t + ((k + 1) % 3)]).add(edit.tri[t + ((k + 2) % 3)])
      }
    }
    return new Map(verts.map((v): [number, number[]] => [v, [...rings.get(key(v))!]]).filter(([, r]) => r.length))
  }

  function addPart(group: THREE.Group, name: string, pos: number[] | Float32Array, tri: ArrayLike<number>, mat: THREE.Material,
    deltas: Map<string, Float32Array>, shade?: (v: number) => number | number[]): void {
    const geo = new THREE.BufferGeometry()
    const m = pos.length / 3
    const out = new Float32Array(pos.length)
    for (let i = 0; i < m; i++) out.set(toMesh(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]), i * 3)
    geo.setAttribute('position', new THREE.BufferAttribute(out, 3))
    const index = Array.from(tri)
    if (mirrored) for (let t = 0; t < index.length; t += 3) [index[t + 1], index[t + 2]] = [index[t + 2], index[t + 1]]
    geo.setIndex(index)
    geo.computeVertexNormals()
    if (shade) {
      const tones = Array.from({ length: m }, (_, i) => { const q = shade(i); return typeof q === 'number' ? [q, q, q] : q })
      geo.setAttribute('color', new THREE.BufferAttribute(Float32Array.from(tones.flat()), tones[0].length))
    }
    if (deltas.size) {
      geo.morphTargetsRelative = true
      geo.morphAttributes.position = [...deltas].map(([k, d]) => {
        const a = new THREE.BufferAttribute(new Float32Array(d.length), 3)
        for (let i = 0; i < m; i++) a.setXYZ(i, ...turn(d[i * 3], d[i * 3 + 1], d[i * 3 + 2]))
        a.name = k
        return a
      })
    }
    const part = new THREE.Mesh(geo, mat)
    part.name = `${group.name}_${name}`
    part.updateMorphTargets()
    group.add(part)
  }

  /**
   * Língua fechada e lisa no lugar da de referência, que é aberta por baixo e aparecia rasgada para fora da
   * boca. Cada fileira é um anel; `tongueOut` leva os da frente por cima dos dentes e do lábio de baixo.
   */
  function makeTongue(from: number[], moves: Map<string, Float32Array>, front: number): { pos: number[]; tri: number[]; deltas: Map<string, Float32Array> } {
    const n = from.length / 3
    const zs = Array.from({ length: n }, (_, k) => from[k * 3 + 2])
    const [lo, hi] = [Math.min(...zs), Math.max(...zs)]
    const mx = (xL + xR) / 2
    const [ROWS, SEG] = [28, 24]
    const share = (j: number) => 1 - (1 - j / ROWS) ** 2 // fileiras mais juntas na ponta, que é redonda
    // Medidas da referência por fileira, alisadas: meia largura, topo e fundo.
    let rows = Array.from({ length: ROWS + 1 }, (_, j) => {
      const z = lo + (hi - lo) * share(j)
      const near = zs.flatMap((q, k) => (Math.abs(q - z) < (hi - lo) / 12 ? [k] : []))
      const ys = near.map((k) => from[k * 3 + 1])
      return [Math.max(...near.map((k) => Math.abs(from[k * 3] - mx))), Math.max(...ys), Math.min(...ys)]
    })
    for (let pass = 0; pass < 3; pass++) rows = rows.map((r, j) => r.map((q, c) => ((rows[j - 1] ?? r)[c] + q + (rows[j + 1] ?? r)[c]) / 3))
    const lipY = along(seam, mx)[1]
    const line = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, rows[Math.round((1 - Math.sqrt(0.6)) * ROWS)][1] - 0.2 * M[1], lo + 0.4 * (hi - lo)),
      new THREE.Vector3(0, lipY + 0.2 * M[1], front - 0.9 * M[2]),
      new THREE.Vector3(0, lipY + 0.18 * M[1], front + 0.15 * M[2]),
      new THREE.Vector3(0, lipY - 0.45 * M[1], front + 0.95 * M[2]),
      new THREE.Vector3(0, lipY - 1.45 * M[1], front + 1.15 * M[2]),
    ])
    const width = 0.32 * (xR - xL)
    const pos: number[] = []
    const out: number[] = []
    const tri: number[] = []
    rows.forEach(([half, top, low], j) => {
      const t = share(j)
      const tip = Math.sqrt(1 - clamp01((t - 0.8) / 0.2) ** 2) // a ponta fecha redonda
      const go = smooth((t - 0.15) / 0.35)
      const at = clamp01((t - 0.4) / 0.6)
      const [c, dir] = [line.getPointAt(at), line.getTangentAt(at)]
      const round = Math.sqrt(1 - clamp01((at - 0.62) / 0.38) ** 2)
      for (let k = 0; k < SEG; k++) {
        const a = (k / SEG) * 2 * Math.PI
        const [u, v] = [Math.cos(a), Math.sin(a) - (Math.sin(a) > 0 ? 0.22 * Math.exp(-((Math.cos(a) / 0.18) ** 2)) : 0)] // sulco no meio
        const y = (top + low) / 2 + (v * (top - low) * (0.35 + 0.65 * tip)) / 2
        pos.push(mx + u * half * tip, y, lo + (hi - lo) * t)
        const rise = v * 0.24 * M[1] * (0.4 + 0.6 * round)
        out.push((mx + u * width * round - pos[pos.length - 3]) * go, (c.y + dir.z * rise - y) * go, (c.z - dir.y * rise - pos[pos.length - 1]) * go)
        if (j === ROWS) continue
        const [q, r] = [j * SEG + k, j * SEG + ((k + 1) % SEG)]
        tri.push(q, r, q + SEG, r, r + SEG, q + SEG)
      }
    })
    // Nas outras expressões, segue os quatro pontos mais perto da referência.
    const near = Array.from({ length: pos.length / 3 }, (_, v) => zs.map((_, k) => [Math.hypot(from[k * 3] - pos[v * 3], from[k * 3 + 1] - pos[v * 3 + 1], from[k * 3 + 2] - pos[v * 3 + 2]), k])
      .sort((a, b) => a[0] - b[0]).slice(0, 4).map((q) => q[1]))
    const deltas = new Map([...moves].map(([name, d]): [string, Float32Array] => [name, Float32Array.from(pos, (_, i) => near[Math.floor(i / 3)].reduce((sum, k) => sum + d[k * 3 + (i % 3)], 0) / 4)]))
    deltas.set('tongueOut', Float32Array.from(out))
    return { pos, tri, deltas }
  }

  /** Vértices de cada peça solta de uma lista de triângulos (cada dente é uma). */
  function islands(tri: ArrayLike<number>): number[][] {
    const up = new Map<number, number>()
    const root = (i: number): number => { while ((up.get(i) ?? i) !== i) i = up.get(i)!; return i }
    for (let t = 0; t < tri.length; t += 3) for (const k of [1, 2]) up.set(root(tri[t + k]), root(tri[t]))
    const out = new Map<number, number[]>()
    for (const i of new Set(Array.from(tri))) { const r = root(i); if (!out.has(r)) out.set(r, []); out.get(r)!.push(i) }
    return [...out.values()]
  }

  /**
   * Presa de orc: nasce no canino de baixo, sai por entre os lábios e sobe por fora, rente à pele.
   * Anda com o lábio de baixo por onde sai: presa só à mandíbula, a base ficava descoberta quando ele descia mais.
   */
  function tusk(canine: number[], pos: number[], tri: number[], deltas: Map<string, Float32Array>, grow: number): void {
    const at = (k: number) => canine.reduce((s, v) => s + pos[v * 3 + k], 0) / canine.length
    const side = Math.sign(at(0) - (xL + xR) / 2)
    const thick = 0.3 * M[1] * Math.sqrt(grow)
    const x0 = at(0)
    const lipY = along(seam, x0)[1]
    const out = (x: number, y: number) => { const z = depth.at(x, y); return Math.max(lipFront(x) - 0.2, Number.isFinite(z) ? z : -Infinity) }
    const path = new THREE.CatmullRomCurve3([
      [x0, lipY - 0.6 * M[1], at(2)],
      [x0, lipY - 0.05 * M[1], lipFront(x0) - 0.1],
      ...[0.35, 0.8, 1.3].map((h) => {
        const [x, y] = [x0 + side * 0.12 * h * M[0], lipY + h * M[1] * grow]
        return [x, y, out(x, y) + 0.7 * thick]
      }),
    ].map((p) => new THREE.Vector3(...(p as V3))))
    const [ROWS, SEG] = [16, 12]
    const base = pos.length / 3
    for (let j = 0; j <= ROWS; j++) {
      const t = j / ROWS
      const [c, dir] = [path.getPointAt(t), path.getTangentAt(t)]
      const across = new THREE.Vector3(1, 0, 0).addScaledVector(dir, -dir.x).normalize()
      const over = new THREE.Vector3().crossVectors(dir, across)
      const r = thick * Math.sqrt(1 - t ** 1.6)
      for (let k = 0; k < SEG; k++) {
        const a = (k / SEG) * 2 * Math.PI
        const p = c.clone().addScaledVector(across, r * Math.cos(a)).addScaledVector(over, r * Math.sin(a))
        pos.push(p.x, p.y, p.z)
        if (j === ROWS) continue
        const [q, n] = [base + j * SEG + k, base + j * SEG + ((k + 1) % SEG)]
        tri.push(q, n, q + SEG, n, n + SEG, q + SEG)
      }
    }
    // O ponto do lábio de baixo por onde ela sai: é a pele que desce com a mandíbula.
    const jaw = moves.get('jawOpen')!
    const drop = deltas.get('jawOpen')?.[canine[0] * 3 + 1] ?? 0
    let [lip, near] = [-1, Infinity]
    for (let v = 0; v < n0; v++) {
      if (jaw[v * 3 + 1] > 0.5 * drop || P[v * 3 + 1] > lipY) continue
      const far = Math.hypot(P[v * 3] - x0, P[v * 3 + 1] - lipY, P[v * 3 + 2] - lipFront(x0))
      if (far < near) [lip, near] = [v, far]
    }
    const count = (ROWS + 1) * SEG
    for (const name of new Set([...deltas.keys(), ...moves.keys()])) {
      const step = lip < 0 ? deltas.get(name)?.subarray(canine[0] * 3) : moves.get(name)?.subarray(lip * 3)
      if (!deltas.has(name) && !(step && Math.hypot(step[0], step[1], step[2]) > 0.02)) continue
      const more = new Float32Array((base + count) * 3)
      more.set(deltas.get(name) ?? [])
      if (step) for (let v = 0; v < count; v++) for (let k = 0; k < 3; k++) more[(base + v) * 3 + k] = step[k]
      deltas.set(name, more)
    }
  }

  /**
   * Focinho curto: a pele de baixo do queixo fica quase na altura da boca e desce pouco com a mandíbula. Com a boca aberta ela
   * aparecia por dentro, à frente do forro, como uma placa parda (tabaxi preto). Ela desce até o lábio de baixo aberto.
   */
  function sinkThroat(): void {
    const [mx, half] = [(xL + xR) / 2, Math.abs(xR - xL) / 2]
    const jaw = moves.get('jawOpen')!
    const fall = Math.min(0, ...[...lip].filter(([v, side]) => side < 0 && Math.abs(P[v * 3] - mx) < 0.2 * half && Math.abs(P[v * 3 + 1] - along(seam, P[v * 3])[1]) < 0.3).map(([v]) => jaw[v * 3 + 1]))
    const [back, ahead] = [new Set<number>(), new Set<number>()]
    for (let t = 0; t < skinTri.length; t += 3) {
      const [a, b, c] = [skinTri[t] * 3, skinTri[t + 1] * 3, skinTri[t + 2] * 3]
      const nz = ((P[b] - P[a]) * (P[c + 1] - P[a + 1]) - (P[c] - P[a]) * (P[b + 1] - P[a + 1])) * (mirrored ? -1 : 1)
      for (const v of [a, b, c]) (nz < 0 ? back : ahead).add(v / 3)
    }
    for (const v of back) {
      if (v >= n0 || ahead.has(v) || rimOf.has(v)) continue
      const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
      const [, sy, sz] = along(seam, x)
      if (z > sz - 1.5 || !(depth.at(x, y) > z + 0.4)) continue
      const off = y - sy
      const k = (1 - smooth((Math.abs(x - mx) - half) / (0.4 * half))) * (1 - smooth((off - 1) / 1)) * (1 - smooth((-off - 1.5) / 1)) * (1 - smooth((sz - z - 9) / 2)) // mais fundo que isso já é a nuca
      const goal = sy + fall - 0.3 - y
      if (goal < jaw[v * 3 + 1]) jaw[v * 3 + 1] += k * (goal - jaw[v * 3 + 1])
    }
  }

  function buildMouth(o: MouthOptions): THREE.Group {
    const group = new THREE.Group()
    group.name = MOUTH_INTERIOR_NAME
    const verts = new Map<TemplatePart, number[]>()
    // Longe dos lábios o encaixe volta à escala geral; o fundo da boca segue a escala da boca.
    const lipZ = tpl.seam[tpl.seam.length >> 1][2] - origin[2]
    const deep = Math.min(1, M[0] / S[0])
    const spots = new Map<number, V3>()
    for (const part of ['inner', 'gums', 'tongue', 'teeth'] as const) {
      const ids = [...new Set(tpl.parts[part])]
      verts.set(part, ids)
      for (const i of ids) {
        if (spots.has(i)) continue
        const p = tp(i)
        const q: V3 = [p[0], p[1], Math.max(p[2], lipZ - 1.5)]
        const spot = place(q)
        spot[2] -= (q[2] - p[2]) * S[2] * deep
        spots.set(i, spot)
      }
    }
    // Em boca larga os lábios cobrem mais que os humanos: as arcadas se aproximam para aparecer com ela aberta,
    // e são mais estreitas que a boca, senão o molar sai pelo canto.
    if (broad) {
      for (const i of new Set([...verts.get('teeth')!, ...verts.get('gums')!, ...verts.get('tongue')!])) {
        const p = spots.get(i)!
        p[0] = (xL + xR) / 2 + 0.8 * (p[0] - (xL + xR) / 2)
      }
    }
    // De baixo é o que anda com a mandíbula: pela altura, canino e molar de baixo contavam metade em cada arcada.
    const jaw = tpl.shapes.get('jawOpen')!
    const below = new Set<number>()
    jaw.idx.forEach((i, k) => { if (Math.hypot(jaw.d[k * 3], jaw.d[k * 3 + 1], jaw.d[k * 3 + 2]) > 0.3) below.add(i) })
    // Boca humana toda aberta mostra a ponta dos dentes de cima; na referência o lábio os cobria.
    for (const i of new Set([...verts.get('teeth')!, ...verts.get('gums')!])) spots.get(i)![1] += below.has(i) ? (broad ? 0.5 : 0) : broad ? -1 : -0.35 * M[1]
    // A língua descansa atrás dos dentes de baixo; no meio da boca ela enchia a abertura como um tapete.
    for (const i of verts.get('tongue')!) spots.get(i)![1] -= 0.55 * M[1]
    const wish = opts.look?.teeth ?? {}
    const grow = TOOTH_SIZE[wish.size ?? 'medium']
    if (wish.kind === 'none') verts.set('teeth', [])
    const cut = wish.kind ? 1 : o.incisors ?? 1
    if (wish.kind !== 'none' && (grow !== 1 || cut !== 1 || wish.kind === 'serrated')) for (const tooth of islands(tpl.parts.teeth)) {
      const tall = grow * (tpl.canines.some((c) => c.includes(tooth[0])) ? 1 : cut)
      const up = below.has(tooth[0]) ? 1 : -1 // para onde a ponta aponta
      const tip = Math.max(...tooth.map((i) => up * spots.get(i)![1]))
      const crown = tooth.filter((i) => tip - up * spots.get(i)![1] < M[1])
      const [cx, cz] = [0, 2].map((k) => mid(...crown.map((i) => spots.get(i)!))[k])
      for (const i of crown) {
        const p = spots.get(i)!
        const t = 1 - (tip - up * p[1]) / M[1] // 1 = ponta
        p[1] += up * t * M[1] * (tall - 1 + (wish.kind === 'serrated' ? 0.25 : 0))
        // Incisivo de gato é um dentinho solto, de ponta arredondada, e não um bloco encostado no vizinho.
        if (tall < 1) p[0] += (cx - p[0]) * t * t * 0.5
        if (wish.kind !== 'serrated') continue
        p[0] += (cx - p[0]) * t * 0.92
        p[2] += (cz - p[2]) * t * 0.92
      }
    }
    // Gato: os da frente são miúdos, iguais e juntos, com um vão antes da presa. Os de gente, só encurtados, viravam dois blocos soltos no sorriso.
    if (o.cat && !wish.kind) for (const low of [false, true]) {
      const middle = (c: number[]) => mid(...c.map((i) => spots.get(i)!))[0]
      const arch = islands(tpl.parts.teeth).filter((c) => below.has(c[0]) === low)
      const [first, last] = [Math.min, Math.max].map((pick) => pick(...arch.filter((c) => tpl.canines.some((q) => q.includes(c[0]))).map(middle)))
      const row = arch.filter((c) => middle(c) > first + 0.01 && middle(c) < last - 0.01).sort((c, d) => middle(c) - middle(d))
      const wide = (0.62 * (last - first)) / row.length
      // Pontas na mesma altura e quase na mesma frente: no arco de gente os dos lados sobem e recuam, e a gengiva passava por cima deles.
      const edge = (c: number[], axis: number, way: number) => way * Math.max(...c.map((i) => way * spots.get(i)![axis]))
      const [tip, face] = [edge(row.flat(), 1, low ? 1 : -1), edge(row.flat(), 2, 1)]
      row.forEach((c, k) => {
        const [rise, ahead] = [tip - edge(c, 1, low ? 1 : -1), face - 0.04 * Math.abs(k - (row.length - 1) / 2) - edge(c, 2, 1)]
        const xs = c.map((i) => spots.get(i)![0])
        const [lo, hi] = [Math.min(...xs), Math.max(...xs)]
        const to = (first + last) / 2 + (k - (row.length - 1) / 2) * wide
        for (const i of c) { const q = spots.get(i)!; q[0] = to + (q[0] - (lo + hi) / 2) * Math.min(1, wide / (hi - lo)); q[1] += rise; q[2] += ahead }
      })
    }
    if (wish.kind === 'vampire' || (o.fangs && !wish.kind)) {
      // Presa de vampiro é mais longa que a de criatura, sobretudo a de cima.
      const long = wish.kind ? 1.2 * M[1] * grow : 0.55
      // Em boca estreita o canino fica escondido no canto: vira presa o dente que está a 0,6 da meia boca.
      const [half, all] = [(xR - xL) / 2, islands(tpl.parts.teeth)]
      const far = (c: number[], s: number) => Math.abs(mid(...c.map((i) => spots.get(i)!))[0] - (xL + xR) / 2 - s * 0.6 * half)
      const chosen = !wish.kind ? tpl.canines : [-1, 1].flatMap((s) => [true, false].map((low) =>
        all.filter((c) => below.has(c[0]) === low).reduce((a, b) => (far(b, s) < far(a, s) ? b : a))))
      for (const c of chosen) {
        const [ys, cx, cz] = [c.map((i) => spots.get(i)![1]), ...[0, 2].map((k) => mid(...c.map((i) => spots.get(i)!))[k])] as [number[], number, number]
        const [lo, hi] = [Math.min(...ys), Math.max(...ys)]
        const down = raw(c[0])[1] > tpl.seam[12][1]
        for (const i of c) {
          const p = spots.get(i)!
          const t = clamp01(down ? (hi - p[1]) / (hi - lo) : (p[1] - lo) / (hi - lo)) // 1 = ponta
          p[1] += (down ? -1 : 1) * t * t * (wish.kind && !down ? 0.4 : 1) * long
          // Na criatura, cone de raiz grossa e ponta aguda, curvado para trás: só afinada em 0,75, a presa acabava quadrada.
          const thin = wish.kind ? 1 - 0.75 * t : 1.7 * (1 - t) + 0.12
          p[0] = cx + (p[0] - cx) * thin
          p[2] = cz + (p[2] - cz) * thin - (wish.kind ? 0 : 0.12 * t * t)
        }
      }
    }
    // Dentes, gengiva e língua recuam juntos até caberem atrás dos lábios.
    let back = 0
    // Também nas expressões que esticam os lábios contra os dentes.
    const tight = [[], ['mouthSmileLeft', 'mouthSmileRight'], ['mouthStretchLeft', 'mouthStretchRight'], ['mouthDimpleLeft', 'mouthDimpleRight']]
    for (const pose of tight) {
      const skinP = P.slice(0, n0 * 3)
      for (const name of pose) moves.get(name)!.forEach((x, i) => { skinP[i] += x })
      const map = new DepthMap(skinP, skinTri, -5, -5, 101, 101, 0.1)
      for (const part of ['gums', 'tongue', 'teeth'] as const) {
        for (const i of verts.get(part)!) {
          const p = spots.get(i)!
          const skinZ = map.at(p[0], p[1])
          if (skinZ > -4) back = Math.max(back, p[2] - skinZ + (pose.length ? 0.12 : 0.3))
        }
      }
    }
    back = Math.min(back, 3)
    // Com o lábio erguido, a pele sob o nariz sobe e recua: a raiz dos dentes de cima fica atrás dela também aí.
    const raisedP = P.slice(0, n0 * 3)
    for (const name of ['mouthUpperUpLeft', 'mouthUpperUpRight', 'noseSneerLeft', 'noseSneerRight']) moves.get(name)?.forEach((x, i) => { raisedP[i] += x })
    const raised = new DepthMap(raisedP, skinTri, -5, -5, 101, 101, 0.1)
    // Aberta, o queixo desce e recua: o forro da boca atravessava a pele dele.
    const reach = Math.max(5, Math.ceil(Math.max(-xL, xR) + 2))
    const dropped = new DepthMap(P.slice(0, n0 * 3).map((x, i) => x + moves.get('jawOpen')![i]), skinTri, -reach, -9, 20 * reach + 1, 141, 0.1)
    const jawAt = new Map([...jaw.idx].map((i, k) => [i, [0, 1, 2].map((c) => jaw.d[k * 3 + c] * M[c] * opts.gain)]))
    const front = along(seam, (xL + xR) / 2)[2]
    // Cabeça fina ou focinho curto: o interior encolhe em profundidade até caber dentro dela.
    const behind = new DepthMap(Float32Array.from(P.slice(0, n0 * 3), (x, i) => (i % 3 === 2 ? -x : x)), skinTri, -5, -6, 101, 111, 0.1)
    const rooms: number[] = []
    for (const p of spots.values()) {
      const wall = -behind.at(p[0], p[1])
      const z = p[2] - back
      // Parede atrás só conta se for outra superfície, não a própria pele da frente (máscaras).
      if (Number.isFinite(wall) && wall < depth.at(p[0], p[1]) - 1 && z < front - 0.5) rooms.push((front - wall - 0.3) / (front - z))
    }
    // Décimo percentil: um vértice na beira da silhueta não decide por todos.
    const room = Math.min(1, Math.max(0.15, rooms.sort((a, b) => a - b)[Math.floor(rooms.length / 10)] ?? 1))
    const squeeze = (z: number) => (z < front ? front - (front - z) * room : z)
    // Num sorriso de lábio erguido aparecia mais gengiva que dente: os de cima ficam mais altos, com a gengiva junto.
    // Só depois do encaixe: antes dele, a raiz mais alta batia na pele sob o nariz e a arcada inteira recuava.
    let tall = 1.3
    if (!broad && verts.get('teeth')!.length) {
      const tops = [...new Set([...verts.get('teeth')!, ...verts.get('gums')!])].filter((i) => !below.has(i))
      const middle = verts.get('teeth')!.filter((i) => !below.has(i) && Math.abs(spots.get(i)![0] - (xL + xR) / 2) < 0.12 * Math.abs(xR - xL))
      const edge = Math.min(...middle.map((i) => spots.get(i)![1]))
      // Onde o lábio de cima desce no meio, ele tapava os dentes da frente e só os do canto apareciam, como presas.
      const mx = (xL + xR) / 2
      const dip = Math.min(0.6 * M[1], Math.max(0, edge - (along(seam, mx)[1] - 0.6 * M[1])))
      // Boca grande para o rosto sobe mais que os dentes ao sorrir: eles crescem até o lábio erguido.
      const tips = islands(tpl.parts.teeth).filter((c) => !below.has(c[0]))
        .map((c) => c.map((i) => spots.get(i)!).reduce((a, b) => (b[1] < a[1] ? b : a))).map((p) => [...p] as V3).sort((a, b) => a[0] - b[0])
      const lifted = [...lip].filter(([v, side]) => side > 0 && Math.abs(P[v * 3] - mx) < 0.15 * (xR - xL))
        .map(([v]) => P[v * 3 + 1] + ['mouthSmileLeft', 'mouthSmileRight', 'mouthUpperUpLeft', 'mouthUpperUpRight'].reduce((sum, n) => sum + 0.7 * (moves.get(n)?.[v * 3 + 1] ?? 0), 0))
      const rim = Math.min(...verts.get('gums')!.filter((i) => !below.has(i) && spots.get(i)![1] > edge && Math.abs(spots.get(i)![0] - mx) < 0.15 * (xR - xL)).map((i) => spots.get(i)![1]))
      tall = Math.min(2, Math.max(1.3, (Math.min(...lifted) - edge) / (rim - edge) || 1.3))
      for (const i of tops) {
        const p = spots.get(i)!
        // O que passa de 1,3 conta da ponta de cada dente: contado da mais baixa, deixava os dentes desiguais.
        const high = (p[1] - edge) * 1.3 + (tall - 1.3) * Math.max(0, p[1] - along(tips, p[0])[1] - 0.35 * M[1])
        // Só a ponta desce: a linha da gengiva fica onde estava, senão ela volta a aparecer no sorriso.
        p[1] = edge + high - dip * clamp01(1 - high / 0.9) * clamp01((0.94 - (2 * Math.abs(p[0] - mx)) / Math.abs(xR - xL)) / 0.35)
      }
    }
    // A arcada de baixo sobe para o fundo: com a boca aberta, e mais de lado, os molares amontoavam-se acima do lábio
    // como uma presa torta. Eles descem até a linha dos dentes da frente, com a gengiva junto.
    const crowns = islands(verts.get('teeth')!.length ? tpl.parts.teeth : []).filter((c) => below.has(c[0]))
      .map((c) => { const q = c.map((i) => spots.get(i)!); return [mid(...q)[0], Math.max(...q.map((p) => p[1])), front - mid(...q)[2]] as V3 }).sort((a, b) => a[0] - b[0])
    if (crowns.length > 4 && crowns.some((c) => Math.abs(c[0] - (xL + xR) / 2) < 0.15 * (xR - xL))) {
      const middle = crowns.filter((c) => Math.abs(c[0] - (xL + xR) / 2) < 0.15 * (xR - xL))
      const [level, near] = [1, 2].map((k) => Math.min(...middle.map((c) => c[k])))
      const sink = crowns.map(([x, y, far]): V3 => [x, Math.max(0, y - level) + 0.12 * Math.max(0, far - near), 0])
      for (const i of new Set([...verts.get('teeth')!, ...verts.get('gums')!])) if (below.has(i)) { const p = spots.get(i)!; p[1] -= along(sink, p[0])[1] }
    }
    // Os molares de baixo, vistos por cima com a boca aberta, pareciam papel amassado: pontas afiadas demais. Elas ficam redondas.
    const pearl = wish.kind === 'serrated' ? [] : islands(verts.get('teeth')!.length ? tpl.parts.teeth : [])
      .filter((c) => below.has(c[0]) && Math.abs(c.reduce((sum, i) => sum + tpl.positions[i * 3], 0) / c.length) > MOLAR_X)
    if (pearl.length) {
      const beside = new Map(pearl.flat().map((i) => [i, new Set<number>()]))
      const T = tpl.parts.teeth
      for (let t = 0; t < T.length; t++) { const u = t - (t % 3); for (const k of [0, 1, 2]) if (T[u + k] !== T[t]) beside.get(T[t])?.add(T[u + k]) }
      for (const c of pearl) {
        const span = () => [0, 1, 2].map((x) => { const v = c.map((i) => spots.get(i)![x]); return [Math.min(...v), Math.max(...v)] })
        const full = span()
        for (let pass = 0; pass < 5; pass++) {
          const next = c.map((i) => mid(...[...beside.get(i)!].map((j) => spots.get(j)!)))
          c.forEach((i, k) => { const p = spots.get(i)!; for (const x of [0, 1, 2]) p[x] += 0.6 * (next[k][x] - p[x]) })
        }
        // Alisar encolhe: cada dente volta à largura que tinha, senão a fileira abria vãos.
        const less = span()
        for (const i of c) { const p = spots.get(i)!; for (const x of [0, 1, 2]) p[x] = full[x][0] + ((p[x] - less[x][0]) / (less[x][1] - less[x][0] || 1)) * (full[x][1] - full[x][0]) }
      }
    }
    // Acima da boca a raiz dos dentes recua para trás da pele, também com o lábio erguido. Dente e gengiva recuam
    // juntos, pelo maior recuo em volta: cada vértice por si achatava os dentes na gengiva, e um atravessava o outro.
    const uppers = [...new Set([...verts.get('gums')!, ...verts.get('teeth')!])].filter((i) => !below.has(i))
    const needs = uppers.map((i) => {
      const p = spots.get(i)!
      const z = squeeze(p[2] - back)
      const lip = along(seam, p[0])[1]
      const root = clamp01((p[1] - lip - 0.7) / 0.6)
      let wall = root && p[1] > lip + 0.4 ? Math.min(z, lipFront(p[0]) - 0.3) : z
      if (root) for (const dx of [-0.3, 0, 0.3]) for (const dy of [-0.3, 0, 0.3, 0.6]) for (const map of [depth, raised]) {
        const skinZ = map.at(p[0] + dx, p[1] + dy)
        // Muito atrás já não é a pele sob o nariz, é o fundo visto pela boca aberta.
        if (skinZ > z - 0.7) wall = Math.min(wall, skinZ - 0.3)
      }
      return (z - wall) * root
    })
    const pulls = uppers.map((i, k) => ({ p: spots.get(i)!, need: needs[k] })).filter((q) => q.need > 0).sort((a, b) => b.need - a.need)
    const tuck = new Map(uppers.map((i) => {
      const [x, y] = spots.get(i)!
      return [i, pulls.find(({ p }) => (p[0] - x) ** 2 + (p[1] - y) ** 2 < 0.35 ** 2)?.need ?? 0]
    }))
    // A raiz do dente, que já nascia dentro da gengiva, entra mais: rente a ela, furava a gengiva em pedaços.
    const gumIds = verts.get('gums')!
    const gumAt = new Map(gumIds.map((i, k) => [i, k]))
    const gumMap = new DepthMap(Float32Array.from(gumIds.flatMap((i) => spots.get(i)!)), tpl.parts.gums.map((i) => gumAt.get(i)!), -5, -5, 201, 201, 0.05)
    for (const i of verts.get('teeth')!) {
      const p = spots.get(i)!
      if (tuck.has(i) && p[2] < gumMap.at(p[0], p[1])) tuck.set(i, tuck.get(i)! + 0.08)
    }
    // Aberta, a arcada de baixo desce inteira, e a pele de um queixo fino ou preso ao pescoço desce menos: a gengiva
    // saía por baixo dele. Dente e gengiva que ficariam para fora não são criados: é o fundo, que de frente não se vê.
    const opened = P.slice(0, n0 * 3).map((x, i) => x + moves.get('jawOpen')![i])
    // A primeira pele virada para baixo, abaixo dos lábios e atrás deles: é a de fora do queixo, não o tronco.
    const chin = skinTri.filter((_, i) => {
      const [a, b, c] = [0, 1, 2].map((k) => skinTri[i - (i % 3) + k] * 3)
      const up = (opened[b + 2] - opened[a + 2]) * (opened[c] - opened[a]) - (opened[b] - opened[a]) * (opened[c + 2] - opened[a + 2])
      return (mirrored ? up > 0 : up < 0) && [a, b, c].every((v) => opened[v + 1] < along(seam, opened[v])[1] - 0.4 && opened[v + 2] < front - 1)
    })
    const under = new DepthMap(Float32Array.from({ length: n0 * 3 }, (_, i) => opened[i - (i % 3) + [0, 2, 1][i % 3]]), chin, -5, front - 10, 101, 96, 0.1)
    // O mesmo com a boca fechada: a face é a mesma, no lugar de repouso.
    const underShut = new DepthMap(Float32Array.from({ length: n0 * 3 }, (_, i) => P[i - (i % 3) + [0, 2, 1][i % 3]]), chin, -5, front - 10, 101, 96, 0.1)
    const lows = [...verts.get('gums')!, ...verts.get('teeth')!].filter((i) => jawAt.has(i))
    const outside = lows.filter((i) => { const [p, fall] = [spots.get(i)!, jawAt.get(i)!]; return under.at(p[0] + fall[0], squeeze(p[2] - back) + fall[2]) > p[1] + fall[1] - 0.1 })
    const out = new Set<number>(outside.length > 0.1 * lows.length ? outside : [])
    for (const tooth of out.size ? islands(tpl.parts.teeth) : []) if (tooth.some((i) => out.has(i))) for (const i of tooth) out.add(i)
    // Lábio apertado, enrolado ou erguido recua, e o sorriso somado a ele recua mais: os dentes atravessavam a pele.
    // Cada expressão leva a arcada inteira para trás o quanto o lábio dela recua, sozinha ou com o sorriso.
    const recess = new Map<string, [number, number]>()
    const bite = verts.get('teeth')!
    const nearLips = skinTri.filter((_, i) => [0, 1, 2].some((k) => { const v = skinTri[i - (i % 3) + k] * 3; return Math.abs(P[v] - (xL + xR) / 2) < xR - xL && Math.abs(P[v + 1] - along(seam, P[v])[1]) < 4 && P[v + 2] > front - 4 }))
    if (bite.length) {
      const poke = (pose: string[]): [number, number] => {
        const [skinP, d] = [P.slice(0, n0 * 3), new Float32Array(3)]
        for (const name of pose) moves.get(name)?.forEach((x, i) => { skinP[i] += x })
        const map = new DepthMap(skinP, nearLips, -5, -7, 101, 121, 0.1)
        const at = new Map(bite.map((i) => { const p = spots.get(i)!; return [i, [p[0], p[1], squeeze(p[2] - back) - (tuck.get(i) ?? 0)]] }))
        for (const name of pose) {
          const s = tpl.shapes.get(name)
          s?.idx.forEach((i, k) => { const p = at.get(i); if (p) { carry(i, s.d, k * 3, opts.gain, d, 0, true); for (let c = 0; c < 3; c++) p[c] += d[c] } })
        }
        const most: [number, number] = [0, 0]
        for (const [i, p] of at) {
          const over = p[2] + 0.12 - map.at(p[0], p[1])
          // Muito à frente da pele já não é o lábio: é o fundo visto pela boca aberta.
          if (over < 1.5) most[below.has(i) ? 1 : 0] = Math.max(most[below.has(i) ? 1 : 0], over)
        }
        return most
      }
      const smile = ['mouthSmileLeft', 'mouthSmileRight']
      const bases = [[], smile].map((pose) => ({ pose, at: poke(pose) }))
      for (const name of moves.keys()) {
        if (!/^mouth/.test(name) || /Right$/.test(name)) continue
        const pair = /Left$/.test(name) ? [name, name.replace(/Left$/, 'Right')] : [name]
        const more = bases.map((b) => poke([...b.pose, ...pair]).map((x, k) => x - b.at[k]))
        const need = [0, 1].map((k) => Math.max(0, ...more.map((m) => m[k])) / pair.length) as [number, number]
        if (need[0] > 0.02 || need[1] > 0.02) for (const q of pair) recess.set(q, need)
      }
    }
    const color = { inner: 0x6e2c32, gums: o.gumColor ?? 0xb4585c, tongue: o.tongueColor ?? 0xe07a7e, teeth: wish.color ?? o.teethColor ?? 0xf3eee4 }
    // Língua fosca: a luz de trás da cena batia de raspão no fundo dela, e o clarão azulado não escurece com a cor.
    // Gengiva fosca: a do fundo escurece pela cor, mas o brilho ficava e virava uma faixa clara na parede da boca.
    const rough = { inner: 0.75, gums: 0.8, tongue: 1, teeth: 0.4 }
    // Queixo curto demais para o interior: alguma parte dele fica na frente da pele que se vê ali (o pescoço) ou no vazio.
    const short = verts.get('inner')!.some((i) => {
      const [x, y, z] = spots.get(i)!
      return y < along(seam, x)[1] - 0.4 && !(depth.at(x, y) > squeeze(z))
    })
    for (const part of ['inner', 'gums', 'tongue', 'teeth'] as const) {
      if ((part === 'teeth' && wish.kind === 'none') || (part === 'tongue' && opts.look?.tongue === false)) continue
      const ids = verts.get(part)!
      const slot = new Map(ids.map((i, k) => [i, k]))
      let pos: number[] = []
      for (const i of ids) {
        const p = spots.get(i)!
        // Boca que vai de lado a lado do rosto: o forro passava do canto e saía pela bochecha. Volta até ter pele na frente.
        if (part === 'inner' && broad) {
          const [mx, z, fall] = [(xL + xR) / 2, squeeze(p[2]) + 0.2, jawAt.get(i) ?? [0, 0, 0]]
          const side = 0.3 * Math.sign(p[0] - mx)
          const hidden = () => depth.at(p[0] + side, p[1]) > z && dropped.at(p[0] + side + fall[0], p[1] + fall[1]) > z + fall[2]
          for (let n = 0; n < 40 && Math.abs(p[0] - mx) > 0.45 * (xR - xL) && !hidden(); n++) p[0] += 0.05 * (mx - p[0])
        }
        // O que aparecia embaixo do queixo sobe até ter pele na frente.
        const lip = along(seam, p[0])[1] - 0.4
        const deep = Math.max(squeeze(part === 'inner' ? p[2] : p[2] - back) - 0.5, front - 2.5)
        const bare = () => [-0.4, 0, 0.4].some((dx) => !(depth.at(p[0] + dx, p[1] - 0.4) > deep))
        while (short && p[1] < lip && bare()) p[1] = Math.min(lip, p[1] + 0.2)
        let z = part === 'inner' ? squeeze(p[2]) : p[2]
        // Acima da boca, nada do interior passa dos lábios: ali quem está na frente é o nariz.
        const cover = p[1] > along(seam, p[0])[1] + 0.4 ? lipFront(p[0]) - 0.3 : Infinity
        if (part === 'inner') {
          // Vale o ponto mais fundo em volta: sob o nariz a pele recua de repente.
          for (const dx of [-0.4, 0, 0.4]) {
            for (const dy of [-0.4, 0, 0.4]) {
              const skinZ = depth.at(p[0] + dx, p[1] + dy)
              if (Number.isFinite(skinZ)) z = Math.min(z, skinZ - 0.2)
            }
          }
          if (Number.isFinite(cover)) z = Math.min(z, cover)
          // Vale também para a bochecha ao lado da boca, que recua sob a armação dos óculos.
          const fall = jawAt.get(i) ?? [0, 0, 0]
          const off = p[1] - along(seam, p[0])[1]
          if (Math.abs(off) > 0.4) for (const dx of [-0.4, 0, 0.4]) for (const dy of [-0.4, 0, 0.4]) {
            const skinZ = dropped.at(p[0] + fall[0] + dx, p[1] + fall[1] + dy)
            // Muito atrás já não é o queixo, é o fundo visto pela boca aberta.
            if (skinZ > z + fall[2] - (off > 0 ? 3 : 2)) z = Math.min(z, skinZ - fall[2] - 0.2)
          }
        } else {
          z = squeeze(z - back)
          z -= tuck.get(i) ?? 0
        }
        let y = p[1]
        if (part !== 'teeth' || below.has(i)) {
          // Visto de lado, o forro saía por baixo de um queixo raso: fica acima da pele dele, também com a boca aberta.
          // E a raiz dos dentes de baixo também: com a boca marcada perto do queixo, ela furava o pescoço.
          const fall = jawAt.get(i) ?? [0, 0, 0]
          const floor = Math.max(...[-0.3, 0, 0.3].flatMap((dx) => [-0.3, 0, 0.3].flatMap((dz) => [under.at(p[0] + fall[0] + dx, z + fall[2] + dz) - fall[1], underShut.at(p[0] + dx, z + dz)]))) + 0.15
          if (y < floor) y = Math.min(floor, Math.max(y, lip))
        }
        pos.push(p[0], y, z)
      }
      let deltas = new Map<string, Float32Array>()
      for (const [name, s] of tpl.shapes) {
        const d = new Float32Array(pos.length)
        let moved = false
        for (let k = 0; k < s.idx.length; k++) {
          const at = slot.get(s.idx[k])
          if (at === undefined) continue
          carry(s.idx[k], s.d, k * 3, opts.gain, d, at * 3, true)
          // Só a parte do forro que desce com o lábio, e menos para o fundo.
          if (rounder && part === 'inner' && name === 'jawOpen' && d[at * 3 + 1] < -1) d[at * 3 + 1] += rounder(pos[at * 3], pos[at * 3 + 1]) * (1 - smooth((front - pos[at * 3 + 2] - 1) / 3))
          if (Math.hypot(d[at * 3], d[at * 3 + 1], d[at * 3 + 2]) > 0.02) moved = true
        }
        const need = part === 'teeth' || part === 'gums' ? recess.get(name) : undefined
        if (need) ids.forEach((i, k) => { d[k * 3 + 2] -= need[below.has(i) ? 1 : 0] })
        // Boca em bico: o forro avançava mais que o lábio de cima e aparecia por cima dele (homem azul). Fora da abertura, fica atrás da pele.
        if (part === 'inner' && moves.has(name) && /^mouth(Pucker|Funnel)$/.test(name)) {
          const push = moves.get(name)!
          const skin = new DepthMap(P.slice(0, n0 * 3).map((x, i) => x + push[i]), nearLips, -5, -7, 101, 121, 0.1)
          for (let k = 0; k < pos.length; k += 3) {
            const [x, y] = [pos[k] + d[k], pos[k + 1] + d[k + 1]]
            if (Math.abs(pos[k + 1] - along(seam, pos[k])[1]) < 0.4) continue
            const over = Math.max(...[-0.4, 0, 0.4].flatMap((dx) => [-0.4, 0, 0.4].map((dy) => pos[k + 2] + d[k + 2] + 0.2 - skin.at(x + dx, y + dy))).filter((q) => q < 3), 0)
            d[k + 2] -= over
          }
        }
        if (moved || need) deltas.set(name, d)
      }
      const made = part === 'tongue' ? makeTongue(pos, deltas, front) : null
      if (made) ({ pos, deltas } = made)
      const mat = new THREE.MeshStandardMaterial({ color: color[part], roughness: rough[part], metalness: 0, vertexColors: true, side: THREE.DoubleSide })
      // Sem sombras projetadas na cena, o fundo da boca escurece pela profundidade.
      const wide = Math.max(...pos.map((x, i) => (i % 3 ? 0 : Math.abs(x - (xL + xR) / 2))), 1e-3)
      const dark = (k: number) => {
        const t = clamp01((front - pos[k * 3 + 2] - 0.8 - (part === 'inner' ? 0 : back)) / (broad ? 9 : 4.5))
        // O brilho não escurece com a cor: dente quase preto e brilhando parecia metal amassado.
        const least = part === 'teeth' ? 0.3 : 0.05
        const tone = (1 - t) ** (part === 'inner' ? 3 : 2) * (1 - least) + least
        // Sulco no meio e beira escura: lisa e da cor da gengiva, a língua sumia no fundo da boca.
        if (part === 'tongue') {
          const u = Math.abs(pos[k * 3] - (xL + xR) / 2) / wide
          return tone * (1 - 0.35 * Math.exp(-((u / 0.1) ** 2))) * (1 - 0.6 * smooth((u - 0.55) / 0.45))
        }
        // O canto da boca aberta fica na sombra: aceso, o forro atrás do corte virava uma ponta vermelha por cima do bigode.
        if (part === 'inner') return tone * (1 - 0.8 * smooth((Math.abs(pos[k * 3] - (xL + xR) / 2) / (Math.abs(xR - xL) / 2) - 0.6) / 0.35))
        return part === 'teeth' && wish.shade !== undefined ? tone ** (2 * clamp01(wish.shade)) : tone
      }
      let tri = made?.tri ?? Array.from(tpl.parts[part], (i) => slot.get(i)!)
      if (part === 'inner') {
        // A parte alta da frente fica atrás do nariz e apareceria pelas narinas.
        const high = (k: number) => pos[k * 3 + 1] > along(seam, pos[k * 3])[1] + 1.2 && pos[k * 3 + 2] > front - 2.5
        tri = tri.filter((_, i) => { const t = i - (i % 3); return !(high(tri[t]) && high(tri[t + 1]) && high(tri[t + 2])) })
      }
      if (out.size && part !== 'inner' && !made) tri = tri.filter((_, i) => { const t = i - (i % 3); return ![0, 1, 2].some((k) => out.has(ids[tri[t + k]])) })
      if (part === 'inner' || part === 'gums') {
        // O fundo do forro atravessava a dobra entre o queixo e o pescoço, como um rasgo escuro nela, às vezes só o meio de um
        // triângulo. O que fica fora da pele não é criado: por dentro da boca a própria pele já o tapa.
        const at = (k: number): V3 => [pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]]
        const deepEnd = (k: number) => pos[k * 3 + 2] < front - 2.5 && pos[k * 3 + 1] < along(seam, pos[k * 3])[1] - 0.4
        const far = tri.filter((_, i) => { const t = i - (i % 3); return [0, 1, 2].every((c) => deepEnd(tri[t + c])) })
        const drop = new Set<number>()
        const jawMove = deltas.get('jawOpen')
        for (const [skin, move] of far.length ? [[P, null], [opened, jawMove]] as const : []) {
          const spot = (k: number): V3 => at(k).map((q, c) => q + (move?.[k * 3 + c] ?? 0)) as V3
          const outside = outsideSkin(skin, skinTri, mirrored, far.map(spot))
          for (let t = 0; t < tri.length; t += 3) {
            const ids = [tri[t], tri[t + 1], tri[t + 2]]
            if (drop.has(t) || !ids.every(deepEnd)) continue
            const [a, b, c] = ids.map(spot)
            if ([a, b, c, mid(a, b), mid(b, c), mid(c, a), mid(a, b, c)].some(outside)) drop.add(t)
          }
        }
        tri = tri.filter((_, i) => !drop.has(i - (i % 3)))
      }
      if (part === 'teeth') {
        // A raiz dos dentes de cima fica dentro da gengiva; a ponta dela furava a pele com o lábio erguido.
        const deepRoot = (k: number) => !below.has(ids[k]) && pos[k * 3 + 1] > along(seam, pos[k * 3])[1] + Math.max(1.3, tall * M[1])
        tri = tri.filter((_, i) => { const t = i - (i % 3); return !(deepRoot(tri[t]) || deepRoot(tri[t + 1]) || deepRoot(tri[t + 2])) })
      }
      if (part === 'teeth' && wish.kind === 'orc') for (const c of tpl.canines) {
        if (below.has(c[0])) tusk(c.map((i) => slot.get(i)!), pos, tri, deltas, grow)
      }
      addPart(group, part, pos, tri, mat, deltas, dark)
    }
    return group
  }

  /**
   * Pálpebras do olho grande pintado: duas folhas da cor da pele que saem da borda do recorte e se
   * encontram perto da pálpebra de baixo. Um morph anda em reta e o globo é redondo: em vez de
   * estufar a pálpebra, o globo recua o bastante (segundo valor) enquanto ela passa.
   */
  function lidShell(eye: EyeFit): [{ pos: number[]; tri: number[]; move: Float32Array; shade: (v: number) => number[]; skinward: (v: number) => [V3, number] }, number] {
    const [ROWS, COLS] = [11, 24]
    const { lid: rim, around, lash, skin } = eye.drawn!
    const R = eye.radius * LID_LIFT
    const front = (x: number, y: number) => {
      const h = Math.min(0.97 * R, Math.hypot(x - eye.center[0], y - eye.center[1]))
      return eye.center[2] + Math.sqrt(R * R - h * h)
    }
    // Além do recorte há pele: a pálpebra passa rente por cima dela (mecha de cabelo na frente não conta).
    const over = (x: number, y: number) => {
      const up = depth.at(x, y) + 0.03 * R - front(x, y)
      return up > 0 && up < 0.4 * R ? up : 0
    }
    // Para onde a pele aponta em (x, y), sem as dobras fundas da beira do olho.
    const slopeAt = (x: number, y: number): V3 => {
      const d = 0.12 * R
      const n = [depth.at(x - d, y) - depth.at(x + d, y), depth.at(x, y - d) - depth.at(x, y + d)].map((g) => (Number.isFinite(g) ? Math.max(-1, Math.min(1, g / (2 * d))) : 0))
      return [n[0], n[1], 1]
    }
    const [lower, upper] = [lidLine(rim, false), lidLine(rim, true)]
    const xs = rim.map((p) => p[0])
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)]
    const pos: number[] = []
    const move: number[] = []
    const tri: number[] = []
    const fade: number[] = []
    const slopes: V3[] = []
    const home: [number, number][] = [] // ponto da beira do olho de onde vem a cor
    // Além do recorte a pálpebra some aos poucos sobre a pele, e ali pega a luz como ela.
    const FRINGE = 0.16 * R
    // No contorno da cabeça não há pele por baixo: ali a borda fica curta, senão some contra o fundo.
    const skinAt = (x: number, y: number) => depth.at(x, y) > front(x, y) - 0.2 * R
    const [xa, xb] = [[x0, -1], [x1, 1]].map(([x, s]) => x + s * (skinAt(x + s * FRINGE, along(upper, x)[1]) ? FRINGE / 2 : 0.02 * (x1 - x0)))
    const xAt = (k: number) => xa + ((xb - xa) * k) / COLS
    for (const [line, far, dir] of [[upper, lower, 1], [lower, upper, -1]] as const) {
      let fringe = Array.from({ length: COLS + 1 }, (_, k) => {
        const [x, y] = [xAt(k), along(line, xAt(k))[1] + dir * FRINGE]
        return [-1, 0, 1].every((d) => skinAt(x + d * FRINGE, y)) ? FRINGE : 0.03 * R
      })
      for (let pass = 0; pass < 4; pass++) fringe = fringe.map((w, k) => ((fringe[k - 1] ?? w) + w + (fringe[k + 1] ?? w)) / 3)
      const base = pos.length / 3
      const lift: number[] = []
      for (let j = 0; j <= ROWS; j++) for (let k = 0; k <= COLS; k++) {
        const x = xAt(k)
        const [a, b] = [along(line, x)[1], along(far, x)[1]]
        const from = a + dir * fringe[k]
        if (!j) slopes.push(slopeAt(x, from))
        fade.push(j && k && k < COLS ? 1 : 0)
        // A de cima faz quase todo o caminho: a de baixo, subindo mais, virava um filete largo sob o olho.
        const to = a + (b - a) * (dir > 0 ? 0.95 : 0.05) - dir * 0.02 * R
        // As duas últimas fileiras são o traço dos cílios, que afina para os cantos.
        const lashes = dir > 0 ? Math.min(0.3 * Math.abs(to - a), 0.12 * R * Math.sqrt(Math.sin((Math.PI * k) / COLS))) : 0
        const y = j > ROWS - 2 ? to + (ROWS - j) * lashes : j ? a + ((to + 1.02 * lashes - a) * (j - 1)) / (ROWS - 3) : from
        const [z0, z1] = [front(x, a), front(x, y) + (dir > 0 ? 0.03 : 0.01) * R]
        lift.push(over(x, y))
        // Parte da beira do olho: a folha só anda sobre ele, e só a franja se espalha sobre a pele.
        pos.push(x, a, z0)
        home.push([x, a])
        move.push(0, y - a, z1 - z0)
        if (j && k) {
          const q = base + j * (COLS + 1) + k
          const [p, l, d] = [q - COLS - 1, q - 1, q - COLS - 2]
          if (dir > 0) tri.push(d, l, p, p, l, q); else tri.push(d, p, l, p, q, l)
        }
      }
      // Lisa: envolve o relevo por fora e alisa, em vez de copiar cada dobra da pele.
      const W = COLS + 1
      const near = (g: number[], i: number) => [-1, 0, 1].flatMap((b) => [-1, 0, 1].flatMap((a) => {
        const [j, k] = [Math.floor(i / W) + b, (i % W) + a]
        return j < 0 || k < 0 || j > ROWS || k > COLS ? [] : [g[j * W + k]]
      }))
      let soft = lift.map((_, i) => Math.max(...near(lift, i)))
      for (let pass = 0; pass < 4; pass++) { const g = soft; soft = g.map((_, i) => near(g, i).reduce((a, b) => a + b, 0) / near(g, i).length) }
      soft.forEach((up, i) => {
        const start = Math.max(soft[i % W], soft[W + (i % W)])
        pos[(base + i) * 3 + 2] += start
        move[(base + i) * 3 + 2] += Math.max(up, i < 2 * W ? start : 0) - start
      })
      // No meio do caminho o ponto anda em reta e cortaria o relevo da pele: a partida, uma linha sem área,
      // sobe o que falta. A de baixo só serve ao olho fechado: aberta fica dentro do globo, e chega à
      // superfície no fim da piscada. Rente à pele, ela aparecia no meio do caminho como uma linha sob o olho; funda
      // na mesma altura, aparecia pela boca aberta de quem tem o olho grande logo acima dela.
      if (dir < 0) {
        for (let q = base * 3 + 2; q < pos.length; q += 3) { pos[q] -= 1.2 * R; move[q] += 1.2 * R; pos[q - 1] += 0.5 * R; move[q - 1] -= 0.5 * R }
        continue
      }
      let rise: number[] = Array(W).fill(0)
      soft.forEach((_, i) => {
        const q = (base + i) * 3
        for (const t of [0.15, 0.3, 0.45, 0.6, 0.75]) {
          const [x, y, z] = [pos[q], pos[q + 1] + move[q + 1] * t, pos[q + 2] + move[q + 2] * t]
          const lack = over(x, y) && front(x, y) + over(x, y) - z
          rise[i % W] = Math.max(rise[i % W], Math.min(0.4 * R, lack / (1 - t)))
        }
      })
      rise = rise.map((_, k) => Math.max(...rise.slice(Math.max(0, k - 1), k + 2)))
      for (let pass = 0; pass < 2; pass++) rise = rise.map((w, k) => ((rise[k - 1] ?? w) + w + (rise[k + 1] ?? w)) / 3)
      soft.forEach((_, i) => { pos[(base + i) * 3 + 2] += rise[i % W]; move[(base + i) * 3 + 2] -= rise[i % W] })
    }
    // O globo recua só o que a de cima pede: a de baixo passa o caminho todo atrás dele.
    let sink = 0
    for (let i = 0; i < pos.length / 2; i += 3) for (const t of [0.15, 0.3, 0.5, 0.7, 0.85]) {
      const [y, z] = [pos[i + 1] + move[i + 1] * t, pos[i + 2] + move[i + 2] * t]
      sink = Math.max(sink, (front(pos[i], y) + 0.01 * R - z) / t)
    }
    // De lado se via o olho por baixo da folha fechada: do contorno dela uma saia desce para dentro da pele.
    // De frente fica de perfil; aberta, recolhe. Cada ponto repete a cor e a luz do ponto da folha acima dele.
    const W = COLS + 1
    const own: number[] = []
    // Vem antes na ordem de desenho: a borda transparente da folha se mistura com ela, não com o fundo.
    const skirt: number[] = []
    const sheet = pos.length / 3
    for (const base of [W, (ROWS + 2) * W]) for (let k = 0; k < W; k++) {
      const [q, at] = [(base + k) * 3, pos.length / 3]
      const [x, y, z] = [pos[q], pos[q + 1] + move[q + 1], pos[q + 2] + move[q + 2]]
      const skinZ = depth.at(x, y)
      pos.push(pos[q], pos[q + 1], pos[q + 2], pos[q], pos[q + 1], pos[q + 2])
      move.push(0, move[q + 1], move[q + 2], 0, move[q + 1], Math.min(z, Number.isFinite(skinZ) ? skinZ : front(x, y)) - 0.05 * R - pos[q + 2])
      // Nas pontas a folha é transparente; a saia usa a cor da coluna ao lado.
      const from = base + Math.max(1, Math.min(COLS - 1, k))
      own.push(from, from)
      if (!k) continue
      if (base === W) skirt.push(at - 2, at, at - 1, at, at + 1, at - 1); else skirt.push(at - 2, at - 1, at, at, at - 1, at + 1)
    }
    const above = (v: number) => (v < sheet ? v : own[v - sheet])
    const near = (x: number, y: number) => around[rim.reduce((m, p, i) => (Math.hypot(p[0] - x, p[1] - y) < Math.hypot(rim[m][0] - x, rim[m][1] - y) ? i : m), 0)]
    const shade = (i: number) => {
      const v = above(i)
      const j = Math.floor(v / (COLS + 1))
      const edge = near(...home[v])
      const t = 0.35 * smooth((j % (ROWS + 1)) / ROWS)
      const c = j === ROWS - 1 || j === ROWS ? lash : edge.map((q, i) => q + (skin[i] - q) * t)
      return new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace).toArray().concat(fade[v])
    }
    const skinward = (i: number): [V3, number] => {
      const v = above(i)
      const [half, j, k] = [Math.floor(v / ((ROWS + 1) * (COLS + 1))), Math.floor(v / (COLS + 1)) % (ROWS + 1), v % (COLS + 1)]
      const near = [-2, -1, 0, 1, 2].map((d) => slopes[half * (COLS + 1) + Math.max(0, Math.min(COLS, k + d))])
      return [[0, 1, 2].map((c) => near.reduce((s, n) => s + n[c], 0) / 5) as V3, [1, 0.85, 0.5, 0.2][j] ?? 0]
    }
    return [{ pos, tri: [...skirt, ...tri], move: Float32Array.from(move), shade, skinward }, Math.min(sink, 0.9 * eye.radius)]
  }

  function buildEyes(o: EyeOptions): THREE.Group {
    const group = new THREE.Group()
    group.name = EYE_ANATOMY_NAME
    // Película úmida (verniz): dá o ponto de luz no olho; sem ele o olhar fica morto.
    const wet = { clearcoat: 1, clearcoatRoughness: 0.06 }
    const white = new THREE.MeshPhysicalMaterial({ color: 0xf4f1ec, roughness: 0.25, metalness: 0, vertexColors: true, ...wet })
    // Olho à sombra da testa: o branco de fábrica, puro, saltava do rosto. Vale até o dobro do mais claro que há na pintura.
    const lit = Math.min(95, 2 * Math.max(...eyes.map((e) => e.light ?? 95), 22))
    white.color.multiplyScalar((((lit + 16) / 111) ** 3))
    const paper = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0, vertexColors: true, ...wet })
    const iris = new THREE.MeshPhysicalMaterial({ color: o.irisColor ?? 0x5b3a1e, roughness: 0.3, metalness: 0, vertexColors: true, ...wet })
    const pupil = new THREE.MeshPhysicalMaterial({ color: 0x050505, roughness: 0.15, metalness: 0, ...wet })
    const deg = Math.PI / 180
    // Se a espécie não muda o olho, o globo de desenho leva a pintura original: íris, brilho e tudo.
    const own = opts.eyeOptions ?? {}
    const plain = opts.look?.iris === false
    const keepsPaint = !plain && (own.keepPainted || (own.irisColor === undefined && own.irisFrac === undefined && own.size === undefined && !own.pupilShape?.startsWith('slit')))
    // Na íris a pintura fica dividida pela cor do material: o seletor de cor do painel continua valendo.
    const tone = iris.color.toArray().map((c) => Math.max(c, 0.02)) as V3
    if (keepsPaint && eyes.some((e) => e.drawn ?? e.own)) iris.color.setRGB(...tone)
    // Íris que quase enche o olho de um lado ao outro não tem para onde ir: o giro trazia por cima dela o que há em volta do olho.
    // Vale o mais cheio do par, para os dois girarem igual.
    const filled = Math.max(...eyes.map((e) => (2 * (e.drawn?.iris?.radius ?? 0)) / (Math.max(...e.rim.map((q) => q[0])) - Math.min(...e.rim.map((q) => q[0])) || 1)))
    const room = 1 - 0.65 * smooth((filled - 0.76) / 0.03)
    for (const eye of eyes) {
      const R = eye.radius
      const inward = eye.side === 'Left' ? 1 : -1 // direção do nariz
      // 0,34 do raio: o globo fabricado é maior que o real (0,62 da largura do olho, para cobrir a
      // abertura), e a íris humana tem uns 0,42 dessa largura de diâmetro.
      // Olho de desenho: a íris ocupa quase o olho todo; vale o tamanho da que está pintada.
      const seen = eye.drawn ?? (keepsPaint ? eye.own : undefined)
      const drawn = eye.drawn?.iris ? Math.min(0.62, Math.max(0.34, eye.drawn.iris.radius / R)) : 0.34
      const irisAt = Math.asin((seen && own.keepPainted ? undefined : o.irisFrac) ?? drawn)
      const narrow = o.pupilNarrow ?? 0.28
      const [w0, w1] = o.pupilShape === 'slit-vertical' ? [narrow, 1.7] : o.pupilShape === 'slit-horizontal' ? [1.7, narrow] : [1, 1]
      const size = Math.min(o.pupilFrac ?? (0.13 * drawn) / 0.34, Math.sin(irisAt) * 0.55)
      // Borda da pupila (elipse) em ângulo a partir do polo da frente, sempre dentro da íris.
      const pupilWide = (by: number) => (a: number) => Math.asin(Math.min((size * w0 * by * w1) / Math.hypot(w1 * Math.cos(a), w0 * by * Math.sin(a)), Math.sin(irisAt) * 0.93))
      const pupilAt = pupilWide(1)
      // Pupila em fenda reage: abre no susto e vira um risco com o olho apertado. A redonda, de gente, quase não muda.
      const react = o.pupilShape === 'slit-vertical' ? [[`eyeWide${eye.side}`, pupilWide(2.4)], [`eyeSquint${eye.side}`, pupilWide(0.5)]] as const : []
      /**
       * Pupila, íris e branco são faixas da MESMA esfera, coladas pelas bordas. Calotas soltas
       * por cima do globo afundavam nele a meio caminho do olhar, porque um morph anda em reta.
       */
      // Olho pintado olha para onde a íris está desenhada, não reto para a frente.
      const aim = new THREE.Quaternion()
      const painted = keepsPaint ? seen?.paint : undefined
      if (seen) {
        const [x, y] = [seen.look[0] - eye.center[0], seen.look[1] - eye.center[1]]
        const k = Math.min(1, (0.7 * R) / (Math.hypot(x, y) || 1))
        aim.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(x * k, y * k, Math.sqrt(R * R - (x * x + y * y) * k * k)).normalize())
      }
      const [shell, sink] = eye.drawn ? lidShell(eye) : [null, 0]
      const band = (name: string, from: (a: number) => number, to: (a: number) => number, rings: number, mat: THREE.Material, shade?: (t: number, j: number) => number, paint?: Paint, seg = 48, base: V3 = [1, 1, 1], moved: (readonly [string, (a: number) => number, (a: number) => number])[] = []) => {
        const pos: number[] = []
        const tri: number[] = []
        const shades: number[] = []
        for (let i = 0; i <= rings; i++) {
          for (let j = 0; j < seg; j++) {
            const a = (j / seg) * Math.PI * 2
            const phi = from(a) + ((to(a) - from(a)) * i) / rings
            pos.push(R * Math.sin(phi) * Math.cos(a), R * Math.sin(phi) * Math.sin(a), R * Math.cos(phi))
            shades.push(shade ? shade(i / rings, j) : 1)
            if (i < rings) {
              const [p, q] = [i * seg + j, i * seg + ((j + 1) % seg)]
              tri.push(p, p + seg, q, q, p + seg, q + seg)
            }
          }
        }
        // Olhar: giro em torno do centro do globo, igual para as três faixas.
        const deltas = new Map<string, Float32Array>()
        const v = new THREE.Vector3()
        if (seen) for (let k = 0; k < pos.length; k += 3) v.fromArray(pos, k).applyQuaternion(aim).toArray(pos, k)
        for (const [dir, yaw, pitch] of [['In', 30 * inward * room, 0], ['Out', -30 * inward * room, 0], ['Up', 0, -24], ['Down', 0, 26]] as const) {
          // Íris grande anda menos para o mesmo olhar; o giro inteiro a esconderia atrás da pálpebra.
          // Boca aberta logo abaixo: o globo é aparado ali, e olhar todo para cima mostraria o corte.
          const turnBy = !eye.drawn ? (seen ? 0.8 : 1) * deg : gap && dir === 'Up' ? 0.3 * deg : 0.65 * deg
          const rot = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch * turnBy, yaw * turnBy, 0))
          const d = new Float32Array(pos.length)
          for (let k = 0; k < pos.length; k += 3) {
            v.set(pos[k], pos[k + 1], pos[k + 2]).applyMatrix4(rot)
            d[k] = v.x - pos[k]; d[k + 1] = v.y - pos[k + 1]; d[k + 2] = v.z - pos[k + 2]
          }
          deltas.set(`eyeLook${dir}${eye.side}`, d)
        }
        for (const [name, from2, to2] of moved) {
          const d = new Float32Array(pos.length)
          for (let i = 0; i <= rings; i++) for (let j = 0; j < seg; j++) {
            const [a, k] = [(j / seg) * Math.PI * 2, (i * seg + j) * 3]
            const phi = from2(a) + ((to2(a) - from2(a)) * i) / rings
            v.set(R * Math.sin(phi) * Math.cos(a), R * Math.sin(phi) * Math.sin(a), R * Math.cos(phi))
            if (seen) v.applyQuaternion(aim)
            d.set([v.x - pos[k], v.y - pos[k + 1], v.z - pos[k + 2]], k)
          }
          deltas.set(name, d)
        }
        if (sink) deltas.set(`eyeBlink${eye.side}`, Float32Array.from(pos, (_, i) => (i % 3 === 2 ? -sink : 0)))
        // Do globo fica só o que o olhar mais virado mostra: o resto furaria a bochecha que sobe, ou apareceria na boca aberta.
        const shown = tri.filter((_, i) => [0, 1, 2].some((k) => {
          const q = tri[i - (i % 3) + k] * 3
          const [x, y] = [pos[q] + eye.center[0], pos[q + 1] + eye.center[1]]
          const out = polygonDistance(eye.rim, x, y)
          return out < 0.05 || (out < 0.55 * R && !(eye.drawn && gap && x > gap.x0 && x < gap.x1 && y < gap.upper(x) + 0.1 * gap.width))
        }))
        addPart(group, `${eye.side}_${name}`, pos.map((x, i) => x + eye.center[i % 3]), shown, mat, deltas, paint ? (k) => {
          const c = new THREE.Color().setRGB(...(paint(pos[k * 3] + eye.center[0], pos[k * 3 + 1] + eye.center[1]).map((q) => q / 255) as V3), THREE.SRGBColorSpace)
          return [c.r / base[0], c.g / base[1], c.b / base[2]]
        } : shade && ((k) => shades[k]))
      }
      if (painted) {
        const first = group.children.length
        const edge = seen?.iris ? Math.asin(Math.min(0.9, (1.08 * seen.iris.radius) / R)) : 0
        if (edge) band('iris', () => 0, () => edge, 32, iris, undefined, painted, 144, tone)
        band('painted', () => edge, () => 2, 56, paper, undefined, painted, 144)
        // A pintura já traz a própria sombra: luz quase igual à da pele em volta, para a beira não aparecer.
        // Só na beira: achatado por inteiro, o reflexo se espalhava e cobria o olho de névoa.
        const o = mid(...eye.rim)
        const flat = new THREE.Vector3(...turn(o[0] - eye.center[0], o[1] - eye.center[1], o[2] - eye.center[2])).normalize()
        const brim = Math.min(...eye.rim.map((q) => new THREE.Vector3(...turn(q[0] - eye.center[0], q[1] - eye.center[1], q[2] - eye.center[2])).normalize().dot(flat)))
        for (const part of group.children.slice(first)) {
          const normal = (part as THREE.Mesh).geometry.getAttribute('normal')
          const n = new THREE.Vector3()
          for (let i = 0; i < normal.count; i++) { n.fromBufferAttribute(normal, i).normalize(); n.lerp(flat, eye.drawn ? 0.1 + 0.65 * smooth((1 - n.dot(flat)) / (1 - brim)) : 0.1).normalize(); normal.setXYZ(i, n.x, n.y, n.z) }
        }
      } else if (plain) {
        // Sem íris: o globo todo da cor que o branco do olho tem na pintura do modelo.
        const paint = (eye.drawn ?? eye.own)?.paint
        const [r, x, y] = [1.3 * ((eye.drawn ?? eye.own)?.iris?.radius ?? 0.4 * R), ...((eye.drawn ?? eye.own)?.look ?? [0, 0])]
        const around = paint ? Array.from({ length: 24 }, (_, k) => paint(x + r * Math.cos((k * Math.PI) / 12), y + r * Math.sin((k * Math.PI) / 12))) : []
        const [cr, cg, cb] = [0, 1, 2].map((c) => around.map((q) => q[c]).sort((a, b) => a - b)[18] / 255)
        const ball = white.clone()
        if (paint) ball.color.setRGB(cr, cg, cb, THREE.SRGBColorSpace)
        // Nome próprio: a cor do branco medida para a receita, mais escura, não passa por cima desta.
        band('globe', () => 0, () => (eye.drawn ? 2 : Math.PI), 28, ball, (t) => 1 - 0.45 * smooth(t / 0.6))
      } else {
      band('pupil', () => 0, pupilAt, 3, pupil, undefined, undefined, undefined, undefined, react.map(([n, at]) => [n, () => 0, at] as const))
      // Íris mais clara junto à pupila e escura na borda (anel limbal).
      // Fibras: tom alternado em volta, mais forte no meio da íris.
      band('iris', pupilAt, () => irisAt, 6, iris, (t, j) => (1.1 - 0.75 * t * t) * (1 + (j % 2 ? -0.1 : 0.06) * Math.sin(Math.PI * t)), undefined, undefined, undefined, react.map(([n, at]) => [n, at, () => irisAt] as const))
      // O branco escurece para longe da íris, como a sombra das pálpebras: liso ele parece de boneco.
      band('eyeball', () => irisAt, () => (eye.drawn ? 2 : Math.PI), 22, white, (t) => (eye.drawn ? 0.95 : 0.7) - 0.35 * Math.min(1, t / 0.2))
      }
      if (shell) {
        const own = [mesh.material].flat()[0] as THREE.MeshStandardMaterial
        const skin = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: own.roughness ?? 0.8, metalness: 0, vertexColors: true, transparent: true, side: THREE.DoubleSide })
        addPart(group, `${eye.side}_lids`, shell.pos, shell.tri, skin, new Map([[`eyeBlink${eye.side}`, shell.move]]), shell.shade)
        const lid = group.children[group.children.length - 1] as THREE.Mesh
        // Aberta a pálpebra não tem área: a normal é a de quando está fechada.
        const normal = lid.geometry.getAttribute('normal')
        const o = mid(...eye.rim)
        const ahead = new THREE.Vector3(...turn(o[0] - eye.center[0], o[1] - eye.center[1], o[2] - eye.center[2])).normalize()
        for (let i = 0; i < normal.count; i++) {
          const at = [0, 1, 2].map((c) => shell.pos[i * 3 + c] + shell.move[i * 3 + c] - eye.center[c])
          // Um pouco mais chata que o globo: a luz emenda com a da pele em volta.
          const n = new THREE.Vector3(...turn(at[0], at[1], at[2])).normalize().lerp(ahead, 0.4).normalize()
          const [slope, share] = shell.skinward(i)
          n.lerp(new THREE.Vector3(...turn(...slope)).normalize(), share).normalize()
          normal.setXYZ(i, n.x, n.y, n.z)
        }
      }
    }
    return group
  }
}
