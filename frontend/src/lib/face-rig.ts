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
import * as THREE from 'three'
import { dist, fitWarp, rbfField, type Warp } from './face-warp'
import type { FaceTemplate, TemplatePart, V3 } from './face-template'
import { EditMesh } from './face-mesh-cut'
import { reduceGeometry } from './mesh-reduce'
import { buildMuzzleRig, muzzleFrame, skinColor } from './muzzle-rig'
import { computeFaceFrame, faceForward, meshCentroid, type FaceLandmarks } from './face-frame'

export const MOUTH_INTERIOR_NAME = 'GR3D_MouthInterior'
export const EYE_ANATOMY_NAME = 'GR3D_EyeAnatomy'

/** Acima disto, 52 morphs podem travar ou derrubar a aba do navegador. */
export const MAX_RIG_VERTICES = 200_000
/** Malha mais densa que isto é reduzida a este tamanho antes do rig (`reduceGeometry`). */
export const RIG_TARGET_VERTICES = 100_000
/** Acima disto, os morphs vão sem normais (o relevo não muda de sombra, mas cabe na GPU). */
const MAX_NORMAL_VERTICES = 40_000

export interface MouthOptions {
  /** Caninos longos e pontudos (criaturas). */
  fangs?: boolean
  /** Bico: as duas metades são rígidas (sem beiço, sem sorriso) e não há dentes. Só no rig de focinho. */
  beak?: boolean
  /** Tamanho dos dentes do focinho (1 = o do réptil pequeno; lobo pede mais). */
  toothScale?: number
  teethColor?: number
  tongueColor?: number
  gumColor?: number
}

export interface EyeOptions {
  /** Tamanho do olho em relação ao humano (1). */
  size?: number
  irisColor?: number
  /** Raio da íris / raio do globo. */
  irisFrac?: number
  pupilFrac?: number
  pupilShape?: 'round' | 'slit-vertical' | 'slit-horizontal'
  /** Largura da fenda em relação à pupila redonda. */
  pupilNarrow?: number
}

export interface FaceRigOptions {
  /** 1 = movimento humano medido. */
  gain: number
  mouth: boolean
  eyes: boolean
  mouthOptions?: MouthOptions
  eyeOptions?: EyeOptions
}

/** Fechar o olho é exato: exagerar atravessaria a pálpebra de baixo. */
const EXACT = new Set(['eyeBlinkLeft', 'eyeBlinkRight'])
const LID_EDGE = 0.25
const LIP_EDGE = 0.3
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

/** Mapa da superfície da frente (maior z) em uma grade xy. */
class DepthMap {
  private readonly z: Float32Array
  constructor(p: ArrayLike<number>, tri: ArrayLike<number>, private readonly x0: number, private readonly y0: number,
    private readonly w: number, private readonly h: number, private readonly step: number) {
    this.z = new Float32Array(w * h).fill(-Infinity)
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
          if (z > this.z[j * w + i]) this.z[j * w + i] = z
        }
      }
    }
  }

  at(x: number, y: number): number {
    const i = Math.round((x - this.x0) / this.step)
    const j = Math.round((y - this.y0) / this.step)
    return i < 0 || j < 0 || i >= this.w || j >= this.h ? -Infinity : this.z[j * this.w + i]
  }
}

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
}

const originals = new WeakMap<THREE.Mesh, { source: THREE.BufferGeometry; built: THREE.BufferGeometry }>()

/** A malha como veio do arquivo, mesmo depois de riggada. */
export function sourceGeometry(mesh: THREE.Mesh): THREE.BufferGeometry {
  const o = originals.get(mesh)
  return o && o.built === mesh.geometry ? o.source : mesh.geometry
}

/** Troca a geometria pela riggada e tira a anatomia de uma montagem anterior. */
function install(mesh: THREE.Mesh, source: THREE.BufferGeometry, built: THREE.BufferGeometry): void {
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

/** Constrói o rosto completo. Troca `mesh.geometry` e devolve os nomes dos morphs. */
export function buildFaceRig(mesh: THREE.Mesh, lm: FaceLandmarks, tpl: FaceTemplate, opts: FaceRigOptions): string[] {
  const source = reduceGeometry(sourceGeometry(mesh), RIG_TARGET_VERTICES)
  // O GLTFLoader guarda os nomes dos morphs só no dicionário da malha. Sem eles nos atributos,
  // os morphs que o modelo já tinha perderiam o nome e os ARKit antigos ficariam em dobro.
  if (mesh.morphTargetDictionary) {
    for (const [name, at] of Object.entries(mesh.morphTargetDictionary)) {
      for (const list of Object.values(source.morphAttributes)) if (list[at] && !list[at].name) list[at].name = name
    }
  }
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
  // esculpido ele não serve, porque não fabrica o globo; aí segue o caminho da cabeça de referência.
  const muzzle = muzzleFrame(lm)
  const muzzleSkin = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
  const beast = muzzle && buildMuzzleRig(source, muzzle, opts, [lm.eyeLeft, lm.eyeRight], muzzleSkin, MOUTH_INTERIOR_NAME, `${EYE_ANATOMY_NAME}_lids`)
  if (beast && !beast.eyes) beast.geometry.dispose()
  // Um globo achado e o outro não: um dos cliques dos olhos está fora (medido: um clique num
  // chifre punha a boca na testa). Melhor avisar do que montar torto.
  if (beast && beast.eyes === 1) {
    beast.geometry.dispose()
    throw new Error('Só achei o globo de um dos olhos. Clique bem no meio de cada olho e monte de novo.')
  }
  if (beast && beast.eyes) {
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
    openShut()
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
  if (opts.mouth) crease = findCrease(placeSeam())
  const seam = placeSeam()
  const [xL, xR] = [seam[0][0], seam[seam.length - 1][0]]
  const eyes: EyeFit[] = opts.eyes ? [0, 1].map((e) => fitEye(e as 0 | 1)) : []

  const onLipBand = (v: number) => {
    const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
    if (x < xL - 0.8 || x > xR + 0.8) return false
    const s = along(seam, x)
    return Math.abs(y - s[1]) < 1.6 && Math.abs(z - s[2]) < 1.3
  }
  const nearEye = (v: number, reach: number) => {
    const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
    return eyes.some((e) => z > e.center[2] - 0.6 && z < e.center[2] + e.radius + 2.5
      && Math.hypot(x - e.center[0], y - e.center[1]) < e.radius * 1.5 + reach)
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

  /** +1 lábio de cima, −1 de baixo, 0 fora da boca. */
  const lip = new Map<number, number>()
  const lipRim: { v: number; upper: boolean }[] = []
  if (opts.mouth) {
    // Bordas abertas da malha: arestas usadas por um triângulo só.
    const openEdges = () => {
      const all = new Set<string>()
      for (let t = 0; t < edit.tri.length; t += 3) for (let k = 0; k < 3; k++) all.add(`${edit.tri[t + k]}_${edit.tri[t + ((k + 1) % 3)]}`)
      return [...all].filter((e) => !all.has(e.split('_').reverse().join('_')))
    }
    const openBefore = new Set(openEdges())
    // Dobras e bolsas que o modelo já tenha atrás dos lábios tapariam a boca nova.
    const buried = (v: number) => {
      const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
      const s = along(seam, x)
      return x > xL && x < xR && Math.abs(y - s[1]) < 1.6 && z > s[2] - 6 && z < depth.at(x, y) - 0.3
    }
    edit.removeTriangles((a, b, c) => {
      if (buried(a) && buried(b) && buried(c)) return true
      // Lábio que dobra para dentro: fica a parte da frente, sai a que entra na boca.
      const [x, y, z] = [0, 1, 2].map((k) => (P[a * 3 + k] + P[b * 3 + k] + P[c * 3 + k]) / 3)
      return x > xL && x < xR && Math.abs(y - along(seam, x)[1]) < 1.6 && z > along(seam, x)[2] - 6 && z < depth.at(x, y) - 0.35
    })
    const above = (v: number) => {
      const d = P[v * 3 + 1] - along(seam, P[v * 3])[1]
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
        return P[a * 3 + 1] + (P[b * 3 + 1] - P[a * 3 + 1]) * t - along(seam, x)[1]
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
      if ((loose === undefined ? y - along(seam, x)[1] : above(loose)) < 0) for (let k = 0; k < 3; k++) edit.tri[t + k] = twin.get(tri[k]) ?? tri[k]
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
      const [a, b] = e.split('_').map(Number)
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
  }

  const lidRim: { v: number; eye: EyeFit }[] = []
  for (const eye of eyes) {
    const inBand = (v: number) => {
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
    edit.removeTriangles((a, b, c) => inBand(a) && inBand(b) && inBand(c)
      && polygonDistance(eye.rim, (P[a * 3] + P[b * 3] + P[c * 3]) / 3, (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) / 3) < 0)
    const used = new Set(edit.tri)
    for (const v of rim) if (used.has(v)) lidRim.push({ v, eye })
    // O globo encosta por trás da borda das pálpebras. Um vinco fundo não pode empurrá-lo
    // para dentro da cabeça: usa o quartil, e a pele que sobrar atrás se assenta sobre ele.
    const R = eye.radius * LID_LIFT
    const fits: number[] = []
    for (const { v, eye: e } of lidRim) {
      if (e !== eye) continue
      const d = Math.hypot(P[v * 3] - eye.center[0], P[v * 3 + 1] - eye.center[1])
      if (d < R * 0.98) fits.push(P[v * 3 + 2] - Math.sqrt(R * R - d * d))
    }
    if (fits.length) eye.center[2] = fits.sort((x, y) => x - y)[Math.floor(fits.length / 4)]
    for (let v = 0; v < edit.count; v++) {
      const h = Math.hypot(P[v * 3] - eye.center[0], P[v * 3 + 1] - eye.center[1])
      if (h >= R || P[v * 3 + 2] < eye.center[2] - 0.6) continue
      const out = signed(P[v * 3], P[v * 3 + 1])
      if (out < 0) continue // dentro da abertura só restam dobras fundas do modelo: ficam atrás do globo
      // A borda assenta no globo e a pele em volta volta aos poucos à forma do modelo. Olho
      // esculpido fechado tem um vinco ali; cortado, o vinco viraria uma borda em degraus.
      const on = eye.center[2] + Math.sqrt(R * R - h * h)
      P[v * 3 + 2] = on + (Math.max(P[v * 3 + 2], on) - on) * smooth(out / (0.45 * eye.radius))
    }
  }

  // ── 3. Movimento de cada vértice ──────────────────────────────────────────
  const fitted = new Map<number, V3>()
  for (const i of skinVerts) {
    const p = place(tp(i))
    // A pele em volta acompanha o olho que foi aberto ou aumentado.
    for (const e of eyes) {
      const k = 1 - smooth((Math.hypot(p[0] - e.center[0], p[1] - e.center[1]) / e.radius - 0.8) / 1.2)
      p[0] += (p[0] - e.center[0]) * (e.stretch[0] - 1) * k
      p[1] += (p[1] - e.center[1]) * (e.stretch[1] - 1) * k
    }
    fitted.set(i, p)
  }
  const link = linkToTemplate()
  const n0 = edit.count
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
    moves.set(name, d)
  }
  for (const eye of eyes) closeLid(eye)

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
  const edgeCount = new Map<string, number>()
  for (let t = 0; t < edit.tri.length; t += 3) for (let k = 0; k < 3; k++) edgeCount.set(`${edit.tri[t + k]}_${edit.tri[t + ((k + 1) % 3)]}`, t)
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
    const [a, b] = key.split('_').map(Number)
    if (edgeCount.has(`${b}_${a}`) || !rimOf.has(a) || !rimOf.has(b)) continue
    const [fa, fb] = [flap(a), flap(b)]
    edit.addTriangle(b, a, fa, edit.group[t / 3])
    edit.addTriangle(b, fa, fb, edit.group[t / 3])
  }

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

  install(mesh, source, built)

  // ── 4. Anatomia ───────────────────────────────────────────────────────────
  if (opts.mouth) mesh.add(buildMouth(opts.mouthOptions ?? {}))
  const eyeOptions = opts.eyeOptions ?? {}
  if (eyes.length) mesh.add(buildEyes(eyeOptions.irisColor === undefined ? { ...eyeOptions, irisColor: seenIris() } : eyeOptions))
  return names

  // ── Auxiliares (usam o encaixe acima) ─────────────────────────────────────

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
      const gap = (to[ids[0]][1] + to[ids[1]][1] - to[ids[2]][1] - to[ids[3]][1]) / 2
      if (gap > 0.2 * wide) continue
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

  /**
   * O corte tem de cair no vinco entre os lábios que o modelo já tem; 1 mm ao lado e uma
   * tira do outro lábio vem junto. Devolve [x, y da linha, quanto subir] ao longo da boca.
   */
  function findCrease(line: V3[]): V3[] {
    const [a, b] = [line[0][0], line[line.length - 1][0]]
    const step = 0.015
    const y0 = Math.min(...line.map((p) => p[1])) - 0.8
    const y1 = Math.max(...line.map((p) => p[1])) + 0.8
    const fine = new DepthMap(P, edit.tri, a, y0, Math.ceil((b - a) / step) + 1, Math.ceil((y1 - y0) / step) + 1, step)
    const N = 64
    const reach = 0.4
    const steps = Math.round((2 * reach) / step)
    // Caminho mais fundo de canto a canto, sem saltos (programação dinâmica).
    const cost: number[][] = []
    const prev: number[][] = []
    for (let i = 0; i <= N; i++) {
      const x = a + ((b - a) * i) / N
      const [, y] = along(line, x)
      const zs = Array.from({ length: steps + 1 }, (_, j) => fine.at(x, y - reach + j * step))
      const top = Math.max(...zs)
      cost.push(zs.map((z, j) => (Number.isFinite(z) ? Math.max(-0.6, z - top) : 0) + 0.8 * (j * step - reach) ** 2))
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
      if (seen > 0.2 * Math.abs(pt(3)[0] - pt(0)[0]) && mine > 1e-3) open = Math.min(1.5, Math.max(0.5, seen / mine))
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
    const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`
    const grid = new Map<string, number[]>()
    const side = new Map([...tpl.upperLip.map((i): [number, number] => [i, 1]), ...tpl.lowerLip.map((i): [number, number] => [i, -1])])
    const tris = new Map<number, number[]>()
    // Caixa da pele do modelo de referência já ajustada, com a folga da busca (4 células). Fora
    // dela não há o que procurar: poupa a nuca inteira e acompanha bocas mais largas que a humana.
    const lo: V3 = [Infinity, Infinity, Infinity]
    const hi: V3 = [-Infinity, -Infinity, -Infinity]
    for (const i of skinVerts) {
      const p = fitted.get(i)!
      for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], p[c] - 4 * cell); hi[c] = Math.max(hi[c], p[c] + 4 * cell) }
      const k = key(p[0], p[1], p[2])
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
      const fits = (i: number) => s === 0 || (side.get(i) ?? s) === s
      let near = -1
      let best = Infinity
      const [ci, cj, ck] = p.map((x) => Math.floor(x / cell))
      for (let ring = 0; ring <= 4; ring++) {
        for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) for (let k = -ring; k <= ring; k++) {
          if (Math.max(Math.abs(i), Math.abs(j), Math.abs(k)) !== ring) continue
          for (const c of grid.get(`${ci + i},${cj + j},${ck + k}`) ?? []) {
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

  /** Faz as duas bordas se encontrarem exatamente e passarem por fora do globo. */
  function closeLid(eye: EyeFit): void {
    const d = moves.get(`eyeBlink${eye.side}`)!
    const mine = lidRim.filter((x) => x.eye === eye).map((x) => x.v).sort((a, b) => P[a * 3] - P[b * 3])
    if (mine.length < 4) return
    const [lower, upper] = [lidLine(eye.rim, false), lidLine(eye.rim, true)]
    const isUpper = (x: number, y: number) => y > (along(lower, x)[1] + along(upper, x)[1]) / 2
    for (const up of [true, false]) {
      const rim = mine.filter((v) => isUpper(P[v * 3], P[v * 3 + 1]) === up)
      if (rim.length < 2) continue
      // Erro da borda em x: onde devia chegar menos onde a referência a leva.
      const miss = rim.map((v): V3 => {
        const goal = along(eye.closed, P[v * 3])
        return [P[v * 3], goal[1] + (up ? -0.03 : 0.01) - P[v * 3 + 1] - d[v * 3 + 1], -d[v * 3]]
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
    const R = eye.radius * LID_LIFT
    const Rm = eye.radius * 1.015
    const near: number[] = []
    for (let v = 0; v < n0; v++) {
      if (P[v * 3 + 2] > eye.center[2] - 0.2 * R && Math.hypot(P[v * 3] - eye.center[0], P[v * 3 + 1] - eye.center[1]) < 2.6 * eye.radius) near.push(v)
    }
    const around = ringOf(near)
    const rim = new Set(mine)
    for (const name of moves.keys()) {
      if (/(Left|Right)$/.exec(name)?.[1] === (eye.side === 'Left' ? 'Right' : 'Left')) continue
      const m = moves.get(name)!
      const lift = () => {
        for (const v of near) {
          if (!m[v * 3] && !m[v * 3 + 1] && !m[v * 3 + 2]) continue
          if (!EXACT.has(name)) {
            // Nenhuma expressão leva a pele para dentro do globo. Assim a soma de várias
            // (sorriso + bochecha + olho apertado) também não o atravessa. O piscar fica de
            // fora: a pálpebra precisa descer rente ao globo para as duas bordas se encontrarem.
            const p = [0, 1, 2].map((c) => P[v * 3 + c] - eye.center[c])
            const r = Math.hypot(p[0], p[1], p[2])
            const toward = (m[v * 3] * p[0] + m[v * 3 + 1] * p[1] + m[v * 3 + 2] * p[2]) / r
            // Cada expressão gasta no máximo metade da folga até o globo: duas somadas ainda cabem.
            const cut = Math.min(0, toward + Math.max(0, r - 1.1 * R) / 2)
            if (cut < 0) for (let c = 0; c < 3; c++) m[v * 3 + c] -= (cut * p[c]) / r
          }
          const q = [0, 1, 2].map((c) => P[v * 3 + c] + m[v * 3 + c] - eye.center[c])
          const h = Math.hypot(q[0], q[1])
          if (h < R) m[v * 3 + 2] += Math.max(0, Math.sqrt(R * R - h * h) - q[2])
          // O caminho até lá é uma reta: a meio do piscar ela cortaria o globo por dentro.
          const half = [0, 1, 2].map((c) => P[v * 3 + c] + m[v * 3 + c] / 2 - eye.center[c])
          const hh = Math.hypot(half[0], half[1])
          if (hh < Rm) m[v * 3 + 2] += 2 * Math.max(0, Math.sqrt(Rm * Rm - hh * hh) - half[2])
        }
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
    deltas: Map<string, Float32Array>, shade?: (v: number) => number): void {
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
      const c = new Float32Array(m * 3)
      for (let i = 0; i < m; i++) c.fill(shade(i), i * 3, i * 3 + 3)
      geo.setAttribute('color', new THREE.BufferAttribute(c, 3))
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
    if (o.fangs) {
      for (const c of tpl.canines) {
        const [ys, cx, cz] = [c.map((i) => spots.get(i)![1]), ...[0, 2].map((k) => mid(...c.map((i) => spots.get(i)!))[k])] as [number[], number, number]
        const [lo, hi] = [Math.min(...ys), Math.max(...ys)]
        const down = raw(c[0])[1] > tpl.seam[12][1]
        for (const i of c) {
          const p = spots.get(i)!
          const t = clamp01(down ? (hi - p[1]) / (hi - lo) : (p[1] - lo) / (hi - lo)) // 1 = ponta
          p[1] += (down ? -1 : 1) * t * t * 0.55
          p[0] += (cx - p[0]) * t * 0.75
          p[2] += (cz - p[2]) * t * 0.75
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
    const color = { inner: 0x6e2c32, gums: o.gumColor ?? 0xb4585c, tongue: o.tongueColor ?? 0xc0595c, teeth: o.teethColor ?? 0xf3eee4 }
    const rough = { inner: 0.75, gums: 0.4, tongue: 0.55, teeth: 0.25 }
    for (const part of ['inner', 'gums', 'tongue', 'teeth'] as const) {
      const ids = verts.get(part)!
      const slot = new Map(ids.map((i, k) => [i, k]))
      const pos: number[] = []
      for (const i of ids) {
        const p = spots.get(i)!
        let z = part === 'inner' ? squeeze(p[2]) : p[2]
        if (part === 'inner') {
          // Vale o ponto mais fundo em volta: sob o nariz a pele recua de repente.
          for (const dx of [-0.4, 0, 0.4]) {
            for (const dy of [-0.4, 0, 0.4]) {
              const skinZ = depth.at(p[0] + dx, p[1] + dy)
              if (Number.isFinite(skinZ)) z = Math.min(z, skinZ - 0.2)
            }
          }
        } else z = squeeze(z - back)
        pos.push(p[0], p[1], z)
      }
      const deltas = new Map<string, Float32Array>()
      for (const [name, s] of tpl.shapes) {
        const d = new Float32Array(pos.length)
        let moved = false
        for (let k = 0; k < s.idx.length; k++) {
          const at = slot.get(s.idx[k])
          if (at === undefined) continue
          carry(s.idx[k], s.d, k * 3, opts.gain, d, at * 3, true)
          if (Math.hypot(d[at * 3], d[at * 3 + 1], d[at * 3 + 2]) > 0.02) moved = true
        }
        if (moved) deltas.set(name, d)
      }
      if (part === 'tongue') {
        const zs = ids.map((_, k) => pos[k * 3 + 2])
        const [lo, hi] = [Math.min(...zs), Math.max(...zs)]
        const reach = front - hi + 2.2 * M[2]
        const d = new Float32Array(pos.length)
        for (let k = 0; k < ids.length; k++) {
          const t = clamp01((pos[k * 3 + 2] - lo) / (hi - lo))
          d[k * 3 + 1] = (1.7 * smooth(t * 1.6) - 0.7 * t ** 6) * M[1]
          d[k * 3 + 2] = reach * t * t
        }
        deltas.set('tongueOut', d)
      }
      const mat = new THREE.MeshStandardMaterial({ color: color[part], roughness: rough[part], metalness: 0, vertexColors: true, side: THREE.DoubleSide })
      // Sem sombras projetadas na cena, o fundo da boca escurece pela profundidade.
      const dark = (k: number) => {
        const t = clamp01((front - pos[k * 3 + 2] - 0.8 - (part === 'inner' ? 0 : back)) / 4.5)
        return (1 - t) ** (part === 'inner' ? 3 : 2) * 0.95 + 0.05
      }
      let tri = Array.from(tpl.parts[part], (i) => slot.get(i)!)
      if (part === 'inner') {
        // A parte alta da frente fica atrás do nariz e apareceria pelas narinas.
        const high = (k: number) => pos[k * 3 + 1] > along(seam, pos[k * 3])[1] + 1.2 && pos[k * 3 + 2] > front - 2.5
        tri = tri.filter((_, i) => { const t = i - (i % 3); return !(high(tri[t]) && high(tri[t + 1]) && high(tri[t + 2])) })
      }
      addPart(group, part, pos, tri, mat, deltas, dark)
    }
    return group
  }

  function buildEyes(o: EyeOptions): THREE.Group {
    const group = new THREE.Group()
    group.name = EYE_ANATOMY_NAME
    // Película úmida (verniz): dá o ponto de luz no olho; sem ele o olhar fica morto.
    const wet = { clearcoat: 1, clearcoatRoughness: 0.06 }
    const white = new THREE.MeshPhysicalMaterial({ color: 0xf4f1ec, roughness: 0.25, metalness: 0, vertexColors: true, ...wet })
    const iris = new THREE.MeshPhysicalMaterial({ color: o.irisColor ?? 0x5b3a1e, roughness: 0.3, metalness: 0, vertexColors: true, ...wet })
    const pupil = new THREE.MeshPhysicalMaterial({ color: 0x050505, roughness: 0.15, metalness: 0, ...wet })
    const deg = Math.PI / 180
    const seg = 48
    for (const eye of eyes) {
      const R = eye.radius
      const inward = eye.side === 'Left' ? 1 : -1 // direção do nariz
      // 0,34 do raio: o globo fabricado é maior que o real (0,62 da largura do olho, para cobrir a
      // abertura), e a íris humana tem uns 0,42 dessa largura de diâmetro.
      const irisAt = Math.asin(o.irisFrac ?? 0.34)
      const narrow = o.pupilNarrow ?? 0.28
      const [w0, w1] = o.pupilShape === 'slit-vertical' ? [narrow, 1.7] : o.pupilShape === 'slit-horizontal' ? [1.7, narrow] : [1, 1]
      const size = Math.min(o.pupilFrac ?? 0.13, Math.sin(irisAt) * 0.55)
      // Borda da pupila (elipse) em ângulo a partir do polo da frente, sempre dentro da íris.
      const pupilAt = (a: number) => Math.asin(Math.min((size * w0 * w1) / Math.hypot(w1 * Math.cos(a), w0 * Math.sin(a)), Math.sin(irisAt) * 0.93))
      /**
       * Pupila, íris e branco são faixas da MESMA esfera, coladas pelas bordas. Calotas soltas
       * por cima do globo afundavam nele a meio caminho do olhar, porque um morph anda em reta.
       */
      const band = (name: string, from: (a: number) => number, to: (a: number) => number, rings: number, mat: THREE.Material, shade?: (t: number, j: number) => number) => {
        const pos: number[] = []
        const tri: number[] = []
        const tone: number[] = []
        for (let i = 0; i <= rings; i++) {
          for (let j = 0; j < seg; j++) {
            const a = (j / seg) * Math.PI * 2
            const phi = from(a) + ((to(a) - from(a)) * i) / rings
            pos.push(R * Math.sin(phi) * Math.cos(a), R * Math.sin(phi) * Math.sin(a), R * Math.cos(phi))
            tone.push(shade ? shade(i / rings, j) : 1)
            if (i < rings) {
              const [p, q] = [i * seg + j, i * seg + ((j + 1) % seg)]
              tri.push(p, p + seg, q, q, p + seg, q + seg)
            }
          }
        }
        // Olhar: giro em torno do centro do globo, igual para as três faixas.
        const deltas = new Map<string, Float32Array>()
        const v = new THREE.Vector3()
        for (const [dir, yaw, pitch] of [['In', 30 * inward, 0], ['Out', -30 * inward, 0], ['Up', 0, -24], ['Down', 0, 26]] as const) {
          const rot = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch * deg, yaw * deg, 0))
          const d = new Float32Array(pos.length)
          for (let k = 0; k < pos.length; k += 3) {
            v.set(pos[k], pos[k + 1], pos[k + 2]).applyMatrix4(rot)
            d[k] = v.x - pos[k]; d[k + 1] = v.y - pos[k + 1]; d[k + 2] = v.z - pos[k + 2]
          }
          deltas.set(`eyeLook${dir}${eye.side}`, d)
        }
        addPart(group, `${eye.side}_${name}`, pos.map((x, i) => x + eye.center[i % 3]), tri, mat, deltas, shade && ((k) => tone[k]))
      }
      band('pupil', () => 0, pupilAt, 3, pupil)
      // Íris mais clara junto à pupila e escura na borda (anel limbal).
      // Fibras: tom alternado em volta, mais forte no meio da íris.
      band('iris', pupilAt, () => irisAt, 6, iris, (t, j) => (1.1 - 0.75 * t * t) * (1 + (j % 2 ? -0.1 : 0.06) * Math.sin(Math.PI * t)))
      // O branco escurece para longe da íris, como a sombra das pálpebras: liso ele parece de boneco.
      band('eyeball', () => irisAt, () => Math.PI, 22, white, (t) => 0.7 - 0.35 * Math.min(1, t / 0.2))
    }
    return group
  }
}
