/**
 * Rig de focinho: boca de animal ou réptil, que rasga o focinho dos dois lados e abre pela
 * mandíbula, como uma dobradiça. A cabeça humana de referência (face-rig.ts) não serve aqui:
 * ela tem lábios que se afastam num rosto chato, e esticada sobre um focinho põe boca e olhos
 * no lugar errado.
 *
 * O que se fabrica: o corte ao longo da linha da boca (de um canto, em volta da ponta do
 * focinho, até o outro canto), o céu da boca, o assoalho, os dentes de cima e de baixo e a
 * língua. A mandíbula e tudo o que vai nela giram em volta da linha que liga os dois cantos.
 *
 * Referencial do focinho, em larguras de boca: x para a direita, y para cima, z do meio dos
 * cantos para a ponta do focinho. O plano da boca é y = 0.
 */
import * as THREE from 'three'
import { grainOf, twinSkin } from './twin-skin'
import { filmOf, type Film } from './eye-film'
import { EditMesh } from './face-mesh-cut'
import type { FaceLandmarks, V3 } from './face-frame'
import type { EyeOptions, FaceLook, MouthOptions } from './face-rig'
import { findMouthGap, shutMouth, throatDark, throatFilm } from './mouth-gap'
import { blackEyes, globesMissed, lab, mirrored, ringTones, roundEyes, type Spot } from './painted-eye'
import { JAW_MAX } from './avatar-mapping'

export interface Muzzle {
  origin: THREE.Vector3
  right: THREE.Vector3
  up: THREE.Vector3
  fwd: THREE.Vector3
  /** Distância entre os cantos da boca, em unidades da malha. */
  width: number
  /** Dos cantos à ponta do focinho, em larguras de boca. */
  length: number
  /** Modelo espelhado: a ordem dos triângulos novos inverte. */
  mirrored: boolean
  /** Pontos marcados nos lábios de cima e de baixo. */
  lips: [V3, V3]
  /** Boca alargada até o fim da linha pintada: quanto o sorriso sobe, para a bochecha não cobrir os olhos. */
  calm?: number
}

const v = (a: V3) => new THREE.Vector3(a[0], a[1], a[2])
const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const smooth = (x: number) => { const t = clamp01(x); return t * t * (3 - 2 * t) }

/** Focinho mais comprido que isto (em larguras de boca) usa este rig. Medido em 60 modelos: rosto chato vai até 0,39; focinho, de 0,52 para cima. */
const MIN_LENGTH = 0.45
/** Focinho sem globo esculpido: a partir daqui os olhos viram fenda neste rig; mais curto (gato) vai para a cabeça de referência. Um lobo de olhos pintados lê 0,60. */
export const BLIND_LENGTH = 0.55
/** Eixo invertido: lados trocados ou lábios fundos atrás do bigode (Papai Noel dá 0,6), que não são focinho. */
const SUNK = 0.62
/** Tamanho dos dentes escolhido pelo usuário: quanto a coroa cresce. */
export const TOOTH_SIZE = { short: 0.6, medium: 1, long: 1.5 }
/** Abertura da mandíbula com jawOpen = 1. */
const GAPE = (30 * Math.PI) / 180
/** Claridade do forro da boca aberta do réptil, em partes da cor da gengiva. */
const FLESH = 0.42
/** Boca que já vem aberta: a articulação fica atrás do canto (em larguras de boca), como num crânio, senão a fala mal se nota. */
const HINGE_BACK = 0.25
/** A mandíbula só gira inteira a partir desta fração do focinho; antes disso a pele estica. */
const HINGE_BLEND = 0.35
/** Raio do olho que é só uma fenda na pele, em distâncias entre os olhos. */
const SLIT = 0.13
const NAMES = ['jawOpen', 'jawLeft', 'jawRight', 'jawForward', 'mouthFunnel', 'mouthPucker', 'tongueOut',
  ...['noseSneer', 'mouthUpperUp', 'mouthLowerDown', 'mouthSmile', 'mouthFrown', 'mouthStretch'].flatMap((q) => [q + 'Left', q + 'Right'])]

/** O referencial do focinho, ou `null` se os pontos descrevem um rosto chato. `scaly`: a boca do lagarto é mais larga que a distância entre
 *  os olhos, e medido por ela o focinho parecia chato; o rig de gente rasgava a cara (dragão-barbudo com os cantos marcados à mão). */
export function muzzleFrame(lm: FaceLandmarks, scaly = false): Muzzle | null {
  const [mL, mR] = [v(lm.mouthLeft), v(lm.mouthRight)]
  const right = mR.clone().sub(mL)
  const width = right.length()
  if (!(width > 1e-9)) return null
  right.divideScalar(width)
  const origin = mL.clone().add(mR).multiplyScalar(0.5)
  const fwd = v(lm.upperLip).add(v(lm.lowerLip)).multiplyScalar(0.5).sub(origin)
  fwd.addScaledVector(right, -fwd.dot(right))
  const length = fwd.length() / width
  if (!Number.isFinite(length)) return null
  fwd.normalize()
  const up = new THREE.Vector3().crossVectors(fwd, right)
  const eyes = v(lm.eyeLeft).add(v(lm.eyeRight)).multiplyScalar(0.5).sub(origin)
  const mirrored = eyes.dot(up) < 0
  const gauge = scaly ? Math.max(1, width / v(lm.eyeLeft).distanceTo(v(lm.eyeRight))) : 1
  if (!(length * gauge > (mirrored ? SUNK : MIN_LENGTH))) return null
  if (mirrored) up.negate()
  return { origin, right, up, fwd, width, length, mirrored, lips: [lm.upperLip, lm.lowerLip] }
}

/** Graus que a linha da boca tem de passar dos dois cantos marcados para valer mais que eles. */
const FARTHER = 15
/** Até onde os cantos vão, em graus da frente: mais atrás não se vê de frente, e a bochecha cairia junto com o queixo. */
const LIMIT = 66
/** Cara chata: quanto a boca avança dos cantos à ponta, em distâncias entre os olhos (kobold 0,34; focinhos, de 0,55 para cima). No focinho
 *  comprido a boca já aparece inteira, e os cantos mais atrás riscavam a bochecha com a gengiva (draconato). */
const BLUNT = 0.45
/**
 * Réptil de boca larga: a linha pintada segue pela lateral da cabeça, e os cantos marcados de frente ficam no meio do caminho (kobold:
 * a boca abria só numa lente no centro). Desenrola a pele em volta da cabeça, segue a linha escura de cada canto para trás e devolve
 * os cantos no fim dela, na mesma distância dos dois lados. Sem linha clara dos dois lados, devolve `null`.
 */
export function mouthEnds(geo: THREE.BufferGeometry, lm: FaceLandmarks, texel: ((u: number, v: number) => V3) | null): [V3, V3] | null {
  const [pos, uv, index] = [geo.getAttribute('position'), geo.getAttribute('uv'), geo.getIndex()]
  if (!texel || !uv) return null
  const [eL, eR, mL, mR] = [v(lm.eyeLeft), v(lm.eyeRight), v(lm.mouthLeft), v(lm.mouthRight)]
  const right = eR.clone().sub(eL)
  const E = right.length()
  if (!(E > 1e-9)) return null
  right.divideScalar(E)
  const corners = mL.clone().lerp(mR, 0.5)
  const fwd = v(lm.upperLip).lerp(v(lm.lowerLip), 0.5).sub(corners)
  fwd.addScaledVector(right, -fwd.dot(right))
  if (fwd.length() > BLUNT * E) return null
  fwd.normalize()
  const eyes = eL.clone().lerp(eR, 0.5)
  const up = new THREE.Vector3().crossVectors(fwd, right)
  if (up.dot(eyes.clone().sub(corners)) < 0) up.negate()
  const axis = eyes.clone().addScaledVector(fwd, -0.35 * E)
  // Mapa da pele por ângulo (0 = frente, meio grau por coluna) e altura.
  const [W, H, TOP, ROW] = [440, 360, 0.5, 0.005]
  const flat = (p: THREE.Vector3): V3 => { const d = p.clone().sub(axis).divideScalar(E); return [d.dot(right), d.dot(up), d.dot(fwd)] }
  const col = (x: number, z: number) => (Math.atan2(x, z) * 360) / Math.PI + W / 2
  const line = (y: number) => (TOP - y) / ROW
  const turn = (q: number[]) => Math.abs(q[0] - W / 2) / 2
  // Quem já tem os cantos na lateral da cabeça fica como está.
  if ([mL, mR].some((c) => { const [x, , z] = flat(c); return turn([col(x, z)]) > LIMIT - FARTHER })) return null
  const [far, glow] = [new Float32Array(W * H), new Float32Array(W * H)]
  const p = new THREE.Vector3()
  const count = index ? index.count : pos.count
  for (let t = 0; t + 2 < count; t += 3) {
    const ids = [0, 1, 2].map((k) => (index ? index.getX(t + k) : t + k))
    const q = ids.map((i) => flat(p.fromBufferAttribute(pos, i)))
    if (q.every((a) => a[1] > TOP) || q.every((a) => a[1] < TOP - H * ROW) || q.some((a) => Math.hypot(...a) > 3)) continue
    const cuts = Math.min(80, Math.ceil(Math.max(...[0, 1, 2].map((k) => Math.hypot(...q[k].map((c, a) => c - q[(k + 1) % 3][a])))) / (0.8 * ROW)))
    for (let j = 0; j <= cuts; j++) for (let k = 0; k <= cuts - j; k++) {
      const w = [j / cuts, k / cuts, (cuts - j - k) / cuts]
      const [x, y, z] = [0, 1, 2].map((a) => w[0] * q[0][a] + w[1] * q[1][a] + w[2] * q[2][a])
      const [c, l, reach] = [Math.floor(col(x, z)), Math.floor(line(y)), Math.hypot(x, z)]
      if (c < 0 || c >= W || l < 0 || l >= H || far[l * W + c] >= reach) continue
      const [red, green, blue] = texel(w[0] * uv.getX(ids[0]) + w[1] * uv.getX(ids[1]) + w[2] * uv.getX(ids[2]), w[0] * uv.getY(ids[0]) + w[1] * uv.getY(ids[1]) + w[2] * uv.getY(ids[2]))
      far[l * W + c] = reach
      glow[l * W + c] = 0.3 * red + 0.59 * green + 0.11 * blue
    }
  }
  /** Claridade média de 7 colunas por algumas linhas; `NaN` onde não há pele. */
  const mean = (x: number, from: number, to: number) => {
    let [sum, n] = [0, 0]
    for (let l = Math.max(0, from); l <= Math.min(H - 1, to); l++) for (let c = Math.max(0, x - 3); c <= Math.min(W - 1, x + 3); c++) if (far[l * W + c]) { sum += glow[l * W + c]; n++ }
    return n ? sum / n : NaN
  }
  const dark = (x: number, y: number) => 1 - mean(x, y - 1, y + 1) / Math.max(1, Math.min(mean(x, y - 9, y - 4), mean(x, y + 4, y + 9))) || 0
  // O melhor caminho inteiro, do canto para trás: escolhida passo a passo, a linha se perdia no vão entre duas escamas.
  const walk = (corner: THREE.Vector3, s: number) => {
    const [cx, cy, cz] = flat(corner)
    const [x0, y0] = [Math.round(col(cx, cz)), Math.round(line(cy))]
    const steps = Math.floor((LIMIT * 2 - Math.abs(x0 - W / 2)) / 2)
    const seen: number[][] = []
    const from: number[][] = []
    let score = Array.from({ length: H }, (_, l) => (Math.abs(l - y0) <= 10 ? 0 : -Infinity))
    for (let n = 0; n <= steps; n++) {
      seen.push(score.map((_, l) => (Math.abs(l - y0) <= 10 + 2 * n ? dark(x0 + 2 * s * n, l) : 0)))
      from.push(score.map((_, l) => (n ? [l, l - 1, l + 1, l - 2, l + 2].reduce((a, b) => ((score[b] ?? -Infinity) - 0.01 * Math.abs(b - l) > score[a] - 0.01 * Math.abs(a - l) ? b : a)) : l)))
      score = score.map((_, l) => score[from[n][l]] - 0.01 * Math.abs(from[n][l] - l) + seen[n][l])
    }
    const path: number[][] = []
    for (let n = steps, l = score.indexOf(Math.max(...score)); n >= 0; l = from[n--][l]) path.unshift([x0 + 2 * s * n, l, seen[n][l]])
    // Falha curta na linha (uma escama por cima) não é o fim dela.
    const stop = path.findIndex((_, n) => n + 5 <= path.length && path.slice(n, n + 5).every((q) => q[2] < 0.06))
    return stop < 0 ? path : path.slice(0, stop)
  }
  const sides = [walk(mL, -1), walk(mR, 1)]
  if (sides.some((path) => !path.length || turn(path[path.length - 1]) - turn(path[0]) < FARTHER)) return null
  const end = Math.min(...sides.map((path) => turn(path[path.length - 1])))
  const ends = sides.map((path) => {
    const [x, y] = path.reduce((a, b) => (Math.abs(turn(b) - end) < Math.abs(turn(a) - end) ? b : a))
    let reach = 0
    for (let l = y - 2; l <= y + 2; l++) for (let c = x - 2; c <= x + 2; c++) reach = Math.max(reach, far[l * W + c] || 0)
    const a = ((x + 0.5 - W / 2) * Math.PI) / 360
    return axis.clone().addScaledVector(right, Math.sin(a) * reach * E).addScaledVector(up, (TOP - (y + 0.5) * ROW) * E).addScaledVector(fwd, Math.cos(a) * reach * E).toArray() as V3
  })
  return [ends[0], ends[1]]
}

/** Quanto de pálpebra, em radianos, cada altura da faixa de pele cobre antes de voltar. */
const PELT_BAND = 0.9
/** Faixa de pele de onde vem o grão da pálpebra, em raios do olho. */
const GRAIN_BAND = 0.4
/** Largura da sombra na beira da órbita, em raios do olho. */
const SHADE = 0.12

/** Cor da pele esticada por cima do olho: a de cada lado entra pela beira e as duas se encontram no meio. Uma cor só para a pálpebra
 *  inteira virava um disco, porque em volta ela é clara embaixo e escura no canto do focinho (dragões). Sem as escamas, que vão por cima. */
function tautSkin(skin: number[], hue: Float32Array, hole: (k: number) => boolean, side: number): (x: number, y: number) => V3 {
  const [STEP, M] = [4, side / 4]
  const sum = new Float64Array(M * M * 4)
  for (const k of skin) {
    if (hole(k)) continue
    const at = (Math.floor(k / side / STEP) * M + Math.floor((k % side) / STEP)) * 4
    for (let c = 0; c < 3; c++) sum[at + c] += hue[k * 3 + c]
    sum[at + 3]++
  }
  const cells = Array.from({ length: M * M }, (_, i) => i)
  const around = Array.from({ length: 25 }, (_, i) => [(i % 5) - 2, Math.floor(i / 5) - 2])
  const known = cells.filter((i) => sum[i * 4 + 3] > STEP)
  const tone = new Float32Array(M * M * 3)
  const all = [0, 1, 2].map((c) => known.reduce((s, i) => s + sum[i * 4 + c] / sum[i * 4 + 3], 0) / (known.length || 1))
  for (const i of cells) tone.set(all, i * 3)
  // Média de um quadrado em volta: uma escama brilhante na beira não puxa a pálpebra.
  for (const i of known) { const l = around.map(([dx, dy]) => [(i % M) + dx, Math.floor(i / M) + dy]).filter(([x, y]) => x >= 0 && y >= 0 && x < M && y < M && sum[(y * M + x) * 4 + 3]).map(([x, y]) => y * M + x); const n = l.reduce((s, j) => s + sum[j * 4 + 3], 0); for (let c = 0; c < 3; c++) tone[i * 3 + c] = l.reduce((s, j) => s + sum[j * 4 + c], 0) / n }
  const fixed = new Set(known)
  const free = cells.filter((i) => !fixed.has(i)).map((i) => [i, [i % M ? i - 1 : i, i % M < M - 1 ? i + 1 : i, i >= M ? i - M : i, i < M * (M - 1) ? i + M : i]] as const)
  for (let pass = 0; pass < 300; pass++) for (const [i, l] of free) for (let c = 0; c < 3; c++) tone[i * 3 + c] = (tone[l[0] * 3 + c] + tone[l[1] * 3 + c] + tone[l[2] * 3 + c] + tone[l[3] * 3 + c]) / 4
  return (x, y) => {
    const [u, v] = [x, y].map((q) => Math.max(0, Math.min(M - 1.001, (q + 0.5) / STEP - 0.5)))
    const [i, fx, fy] = [Math.floor(v) * M + Math.floor(u), u % 1, v % 1]
    return [0, 1, 2].map((c) => (tone[i * 3 + c] * (1 - fx) + tone[(i + 1) * 3 + c] * fx) * (1 - fy) + (tone[(i + M) * 3 + c] * (1 - fx) + tone[(i + M + 1) * 3 + c] * fx) * fy) as V3
  }
}

export interface MuzzleRig {
  geometry: THREE.BufferGeometry
  /** Interior da boca, para pendurar na malha do rosto. */
  mouth: THREE.Mesh | null
  /** Pálpebras, para pendurar na malha do rosto. */
  lids: THREE.Mesh | null
  /** Quantos globos esculpidos foram achados (0, 1 ou 2). */
  eyes: number
  names: string[]
}

type Delta = (x: number, y: number, z: number, lower: boolean) => V3 | null

/**
 * Presas que saem por fora dos cantos da boca, em coordenadas do focinho: um par de peças claras e compridas, uma de cada
 * lado, que cruza a linha da boca. Pelo branco do focinho não serve: passa pelo queixo ou é tão largo quanto alto.
 */
export function sideTusks(P: ArrayLike<number>, tri: ArrayLike<number>, n: number, texel: ((u: number, v: number) => ArrayLike<number>) | null, uv: { getX(i: number): number; getY(i: number): number }): Set<number> {
  const none = new Set<number>()
  if (!texel) return none
  const near = (i: number) => P[i * 3 + 2] > -0.3 && Math.abs(P[i * 3]) < 1.8 && Math.abs(P[i * 3 + 1]) < 1
  const tone = new Map<number, V3>()
  for (let i = 0; i < Math.min(n, 2e5); i++) if (near(i)) tone.set(i, lab(Array.from(texel(uv.getX(i), uv.getY(i))) as V3))
  const light = [...tone.values()].map((q) => q[0]).sort((a, b) => a - b)
  if (light.length < 100) return none
  const pale = (i: number) => { const q = tone.get(i); return !!q && q[0] > 50 && q[0] > light[light.length >> 1] + 15 && Math.hypot(q[1], q[2]) < 38 }
  // Vértices no mesmo lugar (emenda da textura) contam como um.
  const first = new Map<string, number>()
  const parent = new Map<number, number>()
  const find = (i: number): number => { let r = i; while (parent.get(r) !== r) r = parent.get(r)!; parent.set(i, r); return r }
  for (const i of tone.keys()) {
    if (!pale(i)) continue
    const key = [0, 1, 2].map((k) => Math.round(P[i * 3 + k] * 1e4)).join()
    if (!first.has(key)) first.set(key, i)
    parent.set(i, first.get(key)!)
  }
  for (let t = 0; t < tri.length; t += 3) for (const [a, b] of [[tri[t], tri[t + 1]], [tri[t + 1], tri[t + 2]]]) if (parent.has(a) && parent.has(b)) parent.set(find(a), find(b))
  const groups = new Map<number, number[]>()
  for (const i of parent.keys()) { const r = find(i); const l = groups.get(r); if (l) l.push(i); else groups.set(r, [i]) }
  const sides: number[][][] = [[], []]
  for (const list of groups.values()) {
    if (list.length < 20) continue
    const [xs, ys] = [0, 1].map((c) => list.map((i) => P[i * 3 + c]))
    const s = Math.sign(xs[0])
    if (Math.min(...xs.map((x) => x * s)) < 0.3 || Math.min(...ys) > -0.2 || Math.max(...ys) < 0.03) continue
    // Comprida: ao longo do eixo dela, bem mais do que de través.
    const c = [0, 1, 2].map((k) => list.reduce((sum, i) => sum + P[i * 3 + k], 0) / list.length)
    let axis = [s, -1, 0]
    for (let pass = 0; pass < 12; pass++) {
      const next = [0, 0, 0]
      for (const i of list) { const d = [0, 1, 2].map((k) => P[i * 3 + k] - c[k]); const f = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2]; for (let k = 0; k < 3; k++) next[k] += f * d[k] }
      const len = Math.hypot(...next) || 1
      axis = next.map((q) => q / len)
    }
    let [along, across] = [0, 0]
    for (const i of list) { const d = [0, 1, 2].map((k) => P[i * 3 + k] - c[k]); const f = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2]; along += f * f; across += d[0] ** 2 + d[1] ** 2 + d[2] ** 2 - f * f }
    if (along > 1.5 * across) sides[s < 0 ? 0 : 1].push(list)
  }
  const pair = sides.map((l) => l.sort((a, b) => b.length - a.length)[0])
  if (!pair[0] || !pair[1] || Math.min(pair[0].length, pair[1].length) < 0.35 * Math.max(pair[0].length, pair[1].length)) return none
  // Manchas escuras do marfim ficam de fora da cor: entra também o que está colado à presa.
  const core = pair.flat().map((i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]])
  return new Set([...tone.keys()].filter((i) => core.some((q) => Math.hypot(P[i * 3] - q[0], P[i * 3 + 1] - q[1], P[i * 3 + 2] - q[2]) < 0.05)))
}

export function buildMuzzleRig(
  source: THREE.BufferGeometry, m: Muzzle, opts: { gain: number; mouth: boolean; eyes: boolean; mouthOptions?: MouthOptions; look?: FaceLook; eyeOptions?: EyeOptions },
  eyePoints: [V3, V3], material: THREE.Material, groupName: string, lidName: string,
): MuzzleRig {
  const { origin: o, right: r, up: u, fwd: w, width: W, length: Lz } = m
  // Focinho muito comprido: no mesmo ângulo a mandíbula cai mais do que a boca tem de largura, e de frente vira uma tira (kobold do dono).
  const gape = GAPE * Math.min(1, 0.96 / Lz)
  const toFace = (x: number, y: number, z: number): V3 => {
    const [dx, dy, dz] = [(x - o.x) / W, (y - o.y) / W, (z - o.z) / W]
    return [dx * r.x + dy * r.y + dz * r.z, dx * u.x + dy * u.y + dz * u.z, dx * w.x + dy * w.y + dz * w.z]
  }
  const turn = (x: number, y: number, z: number): V3 => [
    (x * r.x + y * u.x + z * w.x) * W, (x * r.y + y * u.y + z * w.y) * W, (x * r.z + y * u.z + z * w.z) * W,
  ]
  const toMesh = (x: number, y: number, z: number): V3 => {
    const d = turn(x, y, z)
    return [d[0] + o.x, d[1] + o.y, d[2] + o.z]
  }

  // ── Corte ao longo da linha da boca ───────────────────────────────────────
  const edit = new EditMesh(source, toFace, new Set(NAMES))
  const P = edit.p
  const REACH = 0.95
  // Boca que o modelo já traz aberta: não se corta nem se põe interior novo; a de baixo gira e a
  // garganta estica. Cortar pelo plano dos cantos rasgava a lateral do bico (visto numa águia).
  const hollow = opts.mouth ? findMouthGap(P, edit.tri, { left: [-0.5, 0, 0], right: [0.5, 0, 0], upper: toFace(...m.lips[0]), lower: toFace(...m.lips[1]) }, m.mirrored) : null
  // Sulco raso entre o focinho e o queixo não é boca aberta: fechá-lo jogava o queixo do tigre por cima do beiço (0,11 de fundura;
  // as bocas abertas de verdade, águia e lobisomem, têm 0,21 e 0,53).
  const gap = hollow && [-0.15, 0, 0.15].reduce((sum, x) => sum + hollow.front(x) - hollow.back(x), 0) / 3 > 0.16 ? hollow : null
  // Presas grandes para fora dos cantos (orc): cortadas na linha da boca, rasgavam ao meio. Ficam inteiras, com o beiço de cima,
  // e o corte para no canto da boca, antes delas.
  const uvs = source.getAttribute('uv')
  const ivory = opts.mouth && !gap && !opts.mouthOptions?.beak && uvs ? sideTusks(P, edit.tri, edit.count, readTexels(material as THREE.MeshStandardMaterial, 1024), uvs) : new Set<number>()
  // Bochecha redonda, bem mais larga que a boca (dragão de desenho, tigre, rato): o corte ia até a orelha, e metade dela caía como uma
  // prateleira. Medido em 52 focinhos: a 1/4 do comprimento a pele vai até 0,71 do meio; nas bochechas redondas, de 0,83 para cima.
  let plump = false
  if (!opts.mouthOptions?.beak) for (let i = 0; i < edit.count && !plump; i++) plump = Math.abs(P[i * 3]) > 0.8 && P[i * 3 + 2] > 0.25 * Lz && P[i * 3 + 1] > -0.25 && P[i * 3 + 1] < 0.05
  const END = ivory.size || plump ? 0.55 : REACH
  const inMouth = (x: number, z: number) => z > 0 && z < Lz * 1.4 && Math.abs(x) < END
  // A linha da boca de verdade não é reta: o vinco entre os beiços sobe e desce ao longo do
  // focinho. Procura-se o vinco em volta do focinho (ângulo visto de cima), perto do plano.
  const BINS = 48
  const [STEP, HALF] = [0.012, 16]
  const outer = Array.from({ length: BINS + 1 }, () => new Float32Array(2 * HALF + 1).fill(NaN))
  // Bico: a cor muda onde não há boca, e a superfície inteira escondia o gancho da ponta (aarakocra). Ali valem só os vértices.
  const beak = !!opts.mouthOptions?.beak
  /** Claridade (0 a 1) da pele naquele ponto; sem textura, tudo igual. */
  const glow = outer.map((cell) => new Float32Array(cell.length).fill(1))
  if (opts.mouth && !gap) {
    // Lê a superfície inteira, não só os vértices: na malha dos modelos gerados eles são poucos, o vinco não aparecia e o corte saía reto.
    const uv = source.getAttribute('uv')
    const texel = uv ? readTexels(material as THREE.MeshStandardMaterial, 1024) : null
    const near = (HALF + 1) * STEP
    for (let t = 0; t < edit.tri.length; t += 3) {
      const ids = [edit.tri[t], edit.tri[t + 1], edit.tri[t + 2]]
      const q = ids.map((i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]])
      if (q.every((p) => p[1] > near) || q.every((p) => p[1] < -near) || q.every((p) => !(p[2] > -0.05)) || q.every((p) => !(p[2] < Lz * 1.4)) || q.every((p) => !(Math.abs(p[0]) < REACH))) continue
      const cuts = beak ? 1 : Math.min(60, Math.ceil(Math.max(...[0, 1, 2].map((k) => Math.hypot(...q[k].map((c, axis) => c - q[(k + 1) % 3][axis])))) / (0.7 * STEP)))
      for (let j = 0; j <= cuts; j++) for (let k = 0; k <= cuts - j; k++) {
        const w = [j / cuts, k / cuts, (cuts - j - k) / cuts]
        const [x, y, z] = [0, 1, 2].map((axis) => w[0] * q[0][axis] + w[1] * q[1][axis] + w[2] * q[2][axis])
        const row = Math.round(y / STEP) + HALF
        if (!(z > -0.05) || row < 0 || row > 2 * HALF || !(Math.abs(x) < REACH) || !(z < Lz * 1.4)) continue
        const bin = Math.round((Math.atan2(Math.max(z, 0), x) / Math.PI) * BINS)
        const rad = Math.hypot(x, z)
        if (outer[bin][row] >= rad) continue
        outer[bin][row] = rad
        if (!texel) continue
        const [red, green, blue] = texel(w[0] * uv.getX(ids[0]) + w[1] * uv.getX(ids[1]) + w[2] * uv.getX(ids[2]), w[0] * uv.getY(ids[0]) + w[1] * uv.getY(ids[1]) + w[2] * uv.getY(ids[2]))
        glow[bin][row] = (0.3 * red + 0.59 * green + 0.11 * blue) / 255
      }
    }
  }
  const seam = new Float32Array(BINS + 1)
  {
    const cost: number[][] = []
    const from: number[][] = []
    for (let b = 0; b <= BINS; b++) {
      const cell = outer[b]
      // Perto dos cantos e na ponta a linha passa pelos pontos marcados.
      const pin = b === 0 || b === BINS ? 1e3 : beak ? 1.5 : 0.7
      // Vinco = a pele mais funda que os dois lados dela (beiço de cima e de baixo). Medir só a
      // fundura puxava a linha para onde o focinho afina, acima da boca (visto pelo dono no kobold).
      const crease = (row: number) => {
        const q = cell[row]
        let [lo, hi] = [-Infinity, -Infinity]
        for (let k = 1; k <= 4; k++) {
          if (cell[row - k] > lo) lo = cell[row - k]
          if (cell[row + k] > hi) hi = cell[row + k]
        }
        return Number.isNaN(q) || !Number.isFinite(lo) || !Number.isFinite(hi) ? 0 : Math.max(0, Math.min(lo, hi) - q)
      }
      // Linha pintada: mais escura que a pele logo acima e logo abaixo (média de 4 de cada lado).
      const line = (row: number) => {
        const side = (way: number) => {
          const near = [1, 2, 3, 4].map((k) => row + way * k).filter((k) => cell[k] > 0).map((k) => glow[b][k])
          return near.length > 1 ? near.reduce((sum, q) => sum + q, 0) / near.length : 0
        }
        const light = Math.min(side(-1), side(1))
        return cell[row] > 0 && light > 0 ? Math.max(0, 1 - glow[b][row] / light) : 0
      }
      cost.push(Array.from(cell, (_q, row) => pin * ((row - HALF) * STEP) ** 2 - crease(row) - (beak ? 0 : 0.06 * line(row))))
      from.push([])
      if (!b) continue
      for (let row = 0; row <= 2 * HALF; row++) {
        let best = row
        for (let q = Math.max(0, row - 2); q <= Math.min(2 * HALF, row + 2); q++) {
          if (cost[b - 1][q] + 0.006 * Math.abs(q - row) < cost[b - 1][best] + 0.006 * Math.abs(best - row)) best = q
        }
        cost[b][row] += cost[b - 1][best] + 0.006 * Math.abs(best - row)
        from[b][row] = best
      }
    }
    let row = cost[BINS].indexOf(Math.min(...cost[BINS]))
    for (let b = BINS; b >= 0; b--) {
      seam[b] = (row - HALF) * STEP
      if (b) row = from[b][row]
    }
    for (let pass = 0; pass < 2; pass++) for (let b = 1; b < BINS; b++) seam[b] = (seam[b - 1] + 2 * seam[b] + seam[b + 1]) / 4
  }
  function seamAt(x: number, z: number): number {
    const f = clamp01(Math.atan2(Math.max(z, 0), x) / Math.PI) * BINS
    const b = Math.min(BINS - 1, Math.floor(f))
    // Atrás dos cantos a linha volta ao plano: lá não há corte.
    return (seam[b] + (seam[b + 1] - seam[b]) * (f - b)) * smooth(z / 0.05 + 1)
  }
  const above = (i: number) => P[i * 3 + 1] - seamAt(P[i * 3], P[i * 3 + 2])
  // Sem a opção da boca não se corta (como no caminho humano): a mandíbula só deforma a pele.
  if (opts.mouth && !gap) edit.split((a, b) => {
    const [ya, yb] = [above(a), above(b)]
    if (!(ya * yb < 0) || ivory.has(a) || ivory.has(b)) return 0
    const t = ya / (ya - yb)
    return inMouth(P[a * 3] + (P[b * 3] - P[a * 3]) * t, P[a * 3 + 2] + (P[b * 3 + 2] - P[a * 3 + 2]) * t) ? t : 0
  })
  // ── Movimentos (os mesmos para a pele e para o que vai dentro da boca) ─────
  // Focinho comprido: a pele da bochecha segura o fundo da boca. Aberto até o canto, de frente ele aparecia dos dois lados
  // do focinho como duas manchas escuras soltas (kobold do dono).
  const cheek = beak || gap ? 0 : 0.35 * smooth((Lz - 0.8) / 0.2)
  const hinge = (z: number) => smooth((z / Lz - cheek) / (HINGE_BLEND + 0.3 * cheek))
  // Herbívoro: a arcada de baixo é mais estreita que a de cima. Aberta na largura do focinho, de frente a boca virava uma caixa
  // com duas abas escuras dos lados (minotauro).
  const flat = opts.look?.teeth?.kind === 'flat'
  const open = (angle: number): Delta => (x, y, z, lower) => {
    if (!lower) return null
    // Some para baixo: o corte seco em y = -1,2 deixava um degrau no pescoço (visto na ave de teste).
    const a = angle * hinge(z) * (1 - smooth((-y - 0.8) / 0.4))
    const r = z + (gap ? HINGE_BACK : 0)
    return [flat ? (-0.28 * x * a) / gape : 0, y * Math.cos(a) - r * Math.sin(a) - y, y * Math.sin(a) + r * Math.cos(a) - r]
  }
  const along = (z: number, a: number, b: number) => smooth((z - a * Lz) / (0.2 * Lz)) * (1 - smooth((z - b * Lz) / (0.2 * Lz)))
  /** Beiço de cima (ou de baixo) de um lado: sobe mostrando os dentes. */
  const lip = (s: number, upper: boolean, amount: number, from = 0.4, to = 1.5): Delta => (x, y, z, lower) => {
    if (lower === upper || z <= 0) return null
    // Morre antes do canto: em focinho largo a subida seca lá deixava a boca em trapézio.
    const k = smooth((x * s + 0.2) / 0.4) * (1 - smooth((Math.abs(x) - 0.15) / 0.35)) * along(z, from, to) * (1 - smooth(Math.abs(y - seamAt(x, z)) / 0.22))
    return k > 1e-4 ? [0, (upper ? 1 : -1) * amount * k, 0] : null
  }
  /**
   * A linha da boca de um lado, mais quanto mais longe do meio, com os dois beiços juntos (não abre fresta). O canto fica
   * lá atrás do focinho: mexer só nele, para trás, de frente não se via (sorriso do draconato). O meio fica reto: subindo
   * desde o centro, a boca virava um V.
   */
  const line = (s: number, out: number, lift: number, back: number): Delta => (x, y, z) => {
    const d = y - seamAt(x, z)
    const k = smooth((x * s - 0.1) / 0.36) * (z > 0 ? 1 : Math.exp(-((z / 0.3) ** 2))) * Math.exp(-((d / 0.24) ** 2))
    return k > 0.02 ? [out * s * k, lift * k, -back * k] : null
  }
  const sum = (...parts: Delta[]): Delta => (x, y, z, lower) => {
    let out: V3 | null = null
    for (const p of parts) {
      const d = p(x, y, z, lower)
      if (d) out = out ? [out[0] + d[0], out[1] + d[1], out[2] + d[2]] : d
    }
    return out
  }
  const g = opts.gain
  const calm = g * Math.sqrt(m.calm ?? 1)
  // Bico não tem beiço: as formas de lábio ficam com o nome (o driver as procura) e sem movimento. A linha da boca curva
  // assim mesmo: parada, a ave não sorria nem fazia cara triste.
  const soft = opts.mouthOptions?.beak ? 0 : g
  const moves: [string, Delta][] = [
    // Com gancho, a mandíbula que sobra é curta e fica atrás dele: de frente mal se via abrir. O bico curto inteiro é assim.
    ['jawOpen', (...at) => open((hooked ? 1.5 : beak && !gap ? 1.25 : 1) * gape * g)(...at)],
    ['jawLeft', (_x, _y, z, lower) => (lower ? [-0.1 * g * z * hinge(z), 0, 0] : null)],
    ['jawRight', (_x, _y, z, lower) => (lower ? [0.1 * g * z * hinge(z), 0, 0] : null)],
    ['jawForward', (_x, _y, z, lower) => (lower ? [0, 0, 0.06 * g * hinge(z)] : null)],
    // Vogais fechadas: num focinho o que se vê é a mandíbula abrir um pouco.
    ['mouthFunnel', open(gape * 0.25 * g)],
    // Beiço grosso de herbívoro mal se abre no bico: aberto como os outros, mostrava a fila toda de dentes.
    ['mouthPucker', open(gape * (flat ? 0.05 : 0.15) * g)],
    ...(['Left', 'Right'] as const).flatMap((name): [string, Delta][] => {
      const s = name === 'Left' ? -1 : 1
      return [
        // Beiço e canto andam pouco: somados (sorriso + beiço de cima) têm de abrir menos que a
        // altura de um dente (0,065), senão a boca fechada mostra uma faixa escura (visto pelo dono
        // no kobold).
        // Rosnado: sobe a ponta do focinho, sobre as presas. Na bochecha, atrás dela, abria um buraco escuro (kobold do dono).
        [`noseSneer${name}`, lip(s, true, 0.05 * soft)],
        // Boca que já vem aberta no modelo tem os dentes dela lá embaixo: só com o beiço, o sorriso não os mostrava (lobo).
        [`mouthUpperUp${name}`, gap ? sum(lip(s, true, 0.025 * soft), open(gape * 0.4 * soft)) : lip(s, true, 0.025 * soft)],
        [`mouthLowerDown${name}`, lip(s, false, 0.025 * soft)],
        // Só a linha: o beiço de cima subindo 0,008 a mais abria uma fresta com os dentes aparecendo (kobold).
        // Focinho de herbívoro é quase um bloco: com a curva inteira, os lados dele viravam duas orelhas na risada (minotauro).
        [`mouthSmile${name}`, flat ? line(s, 0.02 * g, 0.12 * g, 0.05 * g) : line(s, 0.09 * calm, 0.22 * calm, 0.05 * g)],
        [`mouthFrown${name}`, line(s, 0, -0.17 * calm, 0)],
        [`mouthStretch${name}`, line(s, 0.06 * g, 0, 0.035 * g)],
      ]
    }),
  ]

  const nt = edit.tri.length / 3
  // Lado de cada triângulo dentro da região da boca: 1 em cima, -1 embaixo, 0 fora.
  const sideOf = new Int8Array(nt)
  for (let t = 0; t < nt; t++) {
    let [cx, cy, cz] = [0, 0, 0]
    for (let k = 0; k < 3; k++) {
      const i = edit.tri[t * 3 + k] * 3
      cx += P[i] / 3; cy += P[i + 1] / 3; cz += P[i + 2] / 3
    }
    if (inMouth(cx, cz) && Math.abs(cy) < 0.6) sideOf[t] = cy < seamAt(cx, cz) ? -1 : 1
  }
  const n0 = edit.count
  const touch = new Int8Array(n0) // bit 1: usado em cima, bit 2: usado embaixo
  for (let t = 0; t < nt; t++) if (sideOf[t]) for (let k = 0; k < 3; k++) touch[edit.tri[t * 3 + k]] |= sideOf[t] > 0 ? 1 : 2
  const twin = new Map<number, number>()
  for (let i = 0; i < n0; i++) if (touch[i] === 3 && opts.mouth && !gap && !ivory.has(i)) twin.set(i, edit.clone(i))
  for (let t = 0; t < nt; t++) {
    if (sideOf[t] < 0) for (let k = 0; k < 3; k++) edit.tri[t * 3 + k] = twin.get(edit.tri[t * 3 + k]) ?? edit.tri[t * 3 + k]
  }

  // ── Quem é mandíbula: o que está ligado à borda de baixo do corte, à frente dos cantos ──
  const n = edit.count
  const parent = new Int32Array(n).map((_, i) => i)
  const find = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i }
  const join = (a: number, b: number) => { parent[find(a)] = find(b) }
  // Vértices duplicados (costura de UV) contam como um só, menos na borda do corte.
  const lowerRim = new Set(twin.values())
  const spot = new Map<string, number>()
  for (let i = 0; i < n; i++) {
    if (!(P[i * 3 + 2] > 0)) continue
    const key = `${Math.round(P[i * 3] * 1e4)},${Math.round(P[i * 3 + 1] * 1e4)},${Math.round(P[i * 3 + 2] * 1e4)},${lowerRim.has(i) ? 'b' : twin.has(i) ? 'c' : ''}`
    const first = spot.get(key)
    if (first === undefined) spot.set(key, i)
    else join(i, first)
  }
  for (let t = 0; t < nt; t++) {
    const tri = [edit.tri[t * 3], edit.tri[t * 3 + 1], edit.tri[t * 3 + 2]].filter((i) => P[i * 3 + 2] > 0)
    for (let k = 1; k < tri.length; k++) join(tri[0], tri[k])
  }
  // Gancho do bico: a ponta desce abaixo da linha da boca, e o corte a soltava da de cima; ela caía com a mandíbula. Pedaço
  // pequeno que só encosta no corte volta para o lado de cima.
  const bulk = new Map<number, number>()
  for (let i = 0; i < n; i++) bulk.set(find(i), (bulk.get(find(i)) ?? 0) + 1)
  const chunks = new Set([...lowerRim].map(find))
  const most = Math.max(...[...chunks].map((r) => bulk.get(r)!))
  const healed = new Set<number>()
  const hook = new Set([...chunks].filter((r) => bulk.get(r)! < 0.1 * most))
  if (hook.size) {
    const back = new Map([...twin].filter(([, i]) => hook.has(find(i))).map(([top, i]) => [i, top]))
    for (let k = 0; k < edit.tri.length; k++) edit.tri[k] = back.get(edit.tri[k]) ?? edit.tri[k]
    for (const [i, top] of back) { twin.delete(top); lowerRim.delete(i); healed.add(top) }
  }
  /** Gancho é o que ficou na ponta; no canto da boca são lascas da malha (lagarto, dragão). */
  const hooked = [...healed].some((i) => P[i * 3 + 2] > 0.6 * Lz)
  const jawRoots = new Set([...lowerRim].map(find))
  const topRoots = new Set([...twin.keys()].map(find))
  const leak = !opts.mouth || [...jawRoots].some((x) => topRoots.has(x))
  /** Quanto cada vértice vai com a mandíbula: 0 ou 1 com a boca cortada, contínuo com o vão do modelo. */
  const lower = new Float32Array(n)
  const jaws = gap?.jaw(P, edit.tri, n)
  if (jaws) {
    // A altura sozinha levava junto o que há embaixo do bico (penas do peito): a mandíbula vai só até
    // onde a pele chega andando pela malha a partir da ponta dela, e a garganta estica dali em diante.
    const far = walkFrom(toFace(...m.lips[1]), 0.5 * Lz + 0.4)
    for (let i = 0; i < n; i++) jaws[i] *= 1 - smooth((far[i] - 0.5 * Lz) / 0.4)
  }
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]
    if (!(z > 0)) continue
    if (jaws) { lower[i] = Math.abs(x) < REACH ? jaws[i] : 0; continue }
    if (healed.has(i) || hook.has(find(i))) continue
    // Malha com furos ou dobras pode ligar os dois lados por fora do corte: aí vale a posição.
    // Rente à linha a altura erra: vale o lado dos triângulos dele, senão um só ficava preso em cima e virava um fio
    // atravessado na boca aberta (minotauro).
    if (leak && i < n0 && (touch[i] === 1 || touch[i] === 2)) { lower[i] = touch[i] - 1; continue }
    lower[i] = leak ? Number((y < seamAt(x, z) || lowerRim.has(i)) && !twin.has(i) && y > -1.2 && Math.abs(x) < REACH) : Number(jawRoots.has(find(i)))
  }

  /** Bochecha redonda: o que está ao lado da boca fica com a cara, em qualquer altura. Só pela distância do
   *  corte, a bochecha logo abaixo dele descia inteira com a mandíbula e pendia em lascas dos dois lados (dragão de desenho). */
  const held = (x: number) => smooth((END - Math.abs(x)) / 0.4)
  // A pele junto da presa, ou da bochecha redonda, cede aos poucos: solta de uma vez, abria um buraco ao lado dela.
  if (END < REACH) {
    const hard = [...ivory].map((i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]])
    for (let i = 0; i < n; i++) {
      if (!lower[i]) continue
      const [x, y, z] = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]
      let d = ivory.has(i) ? 0 : Math.hypot(Math.max(0, END - Math.abs(x)), y - seamAt(x, z))
      for (const q of hard) d = Math.min(d, Math.hypot(x - q[0], y - q[1], z - q[2]))
      lower[i] *= smooth(d / 0.18)
      if (plump) lower[i] *= held(x)
    }
  }

  // Cabeça sentada no peito: quem desce do beiço de baixo pela pele chega à garganta e sai no peito, que está ligado à
  // mandíbula mas não é ela. O peito fica parado e a pele do queixo até a garganta estica.
  if (lowerRim.size) {
    const far = walkFrom(lowerRim, 3)
    const under: [far: number, z: number][] = []
    for (let i = 0; i < n; i++) if (lower[i] && far[i] < 3 && Math.abs(P[i * 3]) < 0.12) under.push([far[i], P[i * 3 + 2]])
    under.sort((q, r) => q[0] - r[0])
    let [throat, deepest, out] = [0, Infinity, false]
    for (const [d, z] of under) {
      if (z < deepest) [throat, deepest] = [d, z]
      else if (z > deepest + 0.15) { out = true; break }
    }
    if (out && throat > 0) {
      // Logo abaixo da boca, a pele virada para baixo é o queixo, por mais longe que esteja pela malha: esticada, ela descia
      // menos que o assoalho da boca e aparecia por cima da língua como uma folha da cor da pele (visto no lagarto).
      // O peito encostado ali (raposa) olha para a frente ou para cima.
      const up = new Float32Array(n)
      const size = new Float32Array(n)
      for (let t = 0; t < nt; t++) {
        const [a, b, c] = [0, 1, 2].map((k) => edit.tri[t * 3 + k] * 3)
        const [ux, uy, uz, wx, wy, wz] = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2], P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]]
        const ny = (uz * wx - ux * wz) * (m.mirrored ? -1 : 1)
        const area = Math.hypot(uy * wz - uz * wy, ny, ux * wy - uy * wx)
        for (const q of [a, b, c]) { up[q / 3] += ny; size[q / 3] += area }
      }
      for (let i = 0; i < n; i++) {
        const chin = smooth((0.35 + P[i * 3 + 1]) / 0.15) * smooth((0.5 - Math.abs(P[i * 3])) / 0.15) * smooth(-up[i] / (size[i] || 1) / 0.3)
        lower[i] *= 1 - smooth((far[i] - 0.8 * throat) / (0.4 * throat)) * (1 - chin)
      }
    }
  }

  /** Distância pela superfície, em larguras de boca, do ponto da malha mais perto de `from` (ou dos vértices dados); ∞ além de `limit`. */
  function walkFrom(from: V3 | Set<number>, limit: number): Float32Array {
    const id = new Int32Array(n)
    const seen = new Map<string, number>()
    const out = new Float32Array(n).fill(Infinity)
    let [start, near] = [0, Infinity]
    for (let i = 0; i < n; i++) {
      const key = [0, 1, 2].map((k) => Math.round(P[i * 3 + k] * 1e4)).join()
      id[i] = seen.get(key) ?? i
      if (id[i] === i) seen.set(key, i)
      if (from instanceof Set) { if (from.has(i)) out[id[i]] = 0; continue }
      const d = Math.hypot(P[i * 3] - from[0], P[i * 3 + 1] - from[1], P[i * 3 + 2] - from[2])
      if (d < near) [start, near] = [id[i], d]
    }
    if (near < Infinity) out[start] = 0
    for (let moved = true; moved;) {
      moved = false
      for (let t = 0; t < edit.tri.length; t++) {
        const [a, b] = [id[edit.tri[t]], id[edit.tri[t % 3 === 2 ? t - 2 : t + 1]]]
        if (a === b || (out[a] > limit && out[b] > limit)) continue
        const d = Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2])
        if (out[a] + d < out[b] - 1e-6) { out[b] = out[a] + d; moved = true }
        if (out[b] + d < out[a] - 1e-6) { out[a] = out[b] + d; moved = true }
      }
    }
    return out.map((_, i) => out[id[i]])
  }

  // ── Olhos: o globo já está esculpido; acha-se a esfera dele e a abertura das pálpebras ──
  interface Eye { name: 'Left' | 'Right'; score: number; c: V3; R: number; n: V3; a: V3; b: V3; top: number; bottom: number; az: [number, number]; paint?: Paint; oval?: boolean; still?: boolean; disc?: number }
  /** Olho pintado que sai da esfera: contorno da pintura e altura da pele, em ângulos vistos do centro do globo. `gilt`: a "pele" da beira ainda é íris. */
  interface Paint { c: V3; R: number; n: V3; a: V3; b: V3; color: THREE.Color; gilt: boolean; socket?: boolean; slid?: number; fold?: (az: number, el: number) => THREE.Color; az: [number, number]; edge: (az: number) => [number, number]; skin: (az: number, el: number) => number }
  const eyes: Eye[] = []
  const around: number[] = []
  const eyeSpan = Math.hypot(...eyePoints[0].map((q, k) => q - eyePoints[1][k])) / W
  /** Acha o globo de um olho. `twin` = raio do outro olho, já achado: com essa pista procura mais longe e aceita menos. */
  const findEye = (e: 0 | 1, name: Eye['name'], twin?: number, like?: Eye): Eye | undefined => {
    // `like`: o outro olho, já espelhado para este lado.
    let E: V3 = like ? [0, 1, 2].map((k) => like.c[k] + like.R * like.n[k]) as V3 : toFace(...eyePoints[e])
    const near: number[] = []
    for (let i = 0; i < n; i++) if (Math.hypot(P[i * 3] - E[0], P[i * 3 + 1] - E[1], P[i * 3 + 2] - E[2]) < 0.3 * eyeSpan) near.push(i)
    // Amostras da superfície em volta do clique (pontos dentro dos triângulos: o globo é liso e
    // tem poucos vértices depois da redução).
    const pts: number[] = []
    const slopes: number[] = []
    const isNear = new Uint8Array(n)
    for (const q of near) isNear[q] = 1
    for (let t = 0; t < edit.tri.length; t += 3) {
      const [i0, i1, i2] = [edit.tri[t], edit.tri[t + 1], edit.tri[t + 2]]
      if (!isNear[i0] && !isNear[i1] && !isNear[i2]) continue
      const [A, B, C] = [i0, i1, i2].map((q) => [P[q * 3], P[q * 3 + 1], P[q * 3 + 2]])
      const cr = [
        (B[1] - A[1]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[1] - A[1]),
        (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]),
        (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]),
      ]
      const area = Math.hypot(...cr) / 2
      for (let a1 = 0; a1 < 4; a1++) for (let b1 = 0; a1 + b1 < 4; b1++) {
        const [fa, fb] = [(a1 + 0.33) / 4, (b1 + 0.33) / 4]
        const q = [0, 1, 2].map((k) => A[k] + (B[k] - A[k]) * fa + (C[k] - A[k]) * fb)
        pts.push(q[0], q[1], q[2], area / 10)
        slopes.push(...cr)
      }
    }
    const nrm = (q: V3): V3 => { const l = Math.hypot(...q) || 1; return [q[0] / l, q[1] / l, q[2] / l] }
    /** O globo visto de um ponto: a normal ali e, por raio, quanto da pele em volta está na esfera. */
    const globe = (from: V3) => {
      const nE: V3 = [0, 0, 0]
      for (let q = 0; q < pts.length; q += 4) {
        if (Math.hypot(pts[q] - from[0], pts[q + 1] - from[1], pts[q + 2] - from[2]) < 0.03 * eyeSpan) for (let k = 0; k < 3; k++) nE[k] += slopes[(q / 4) * 3 + k]
      }
      if (!(Math.hypot(...nE) > 0)) return null
      let nn = nrm(nE)
      if (m.mirrored) nn = [-nn[0], -nn[1], -nn[2]]
      if (like && !facing(nn, like.n)) return null
      // O centro fica atrás do clique, na direção da normal; falta só o raio: o que deixa mais
      // superfície em volta do clique em cima da esfera.
      const tried: [number, number][] = []
      for (let cand = twin ? 0.75 * twin : 0.03 * eyeSpan; cand < (twin ? 1.35 * twin : 0.3 * eyeSpan); cand *= 1.06) {
        const c0 = [0, 1, 2].map((k) => from[k] - cand * nn[k])
        let [inside, all] = [0, 0]
        for (let q = 0; q < pts.length; q += 4) {
          if (Math.hypot(pts[q] - from[0], pts[q + 1] - from[1], pts[q + 2] - from[2]) > 0.6 * cand) continue
          all += pts[q + 3]
          if (Math.abs(Math.hypot(pts[q] - c0[0], pts[q + 1] - c0[1], pts[q + 2] - c0[2]) - cand) < 0.03 * cand) inside += pts[q + 3]
        }
        if (all > 0) tried.push([cand, inside / all])
      }
      return { from, nn, tried, score: Math.max(0, ...tried.map((q) => q[1])) }
    }
    // Olho esculpido não é esfera perfeita (pupila em relevo, pálpebra por cima): basta a maior
    // parte. Entre raios que servem quase igual, o maior.
    const pair = like?.score === 0 // o outro olho é só uma fenda: este também
    let found = pair ? { from: E, nn: like!.n, tried: [[0, 0]] as [number, number][], score: 0 } : globe(E)
    if (!found || (!pair && found.score < 0.6)) {
      // Marca na borda do olho (à mão ou automática): o globo está ali perto. Mais exigente, porque é palpite.
      const close: V3[] = []
      const tries = twin ? 150 : 60
      for (let q = 0; q < pts.length; q += 4) if (Math.hypot(pts[q] - E[0], pts[q + 1] - E[1], pts[q + 2] - E[2]) < (like ? 0.6 * like.R : (twin ? 0.25 : 0.14) * eyeSpan)) close.push([pts[q], pts[q + 1], pts[q + 2]])
      const best = Array.from({ length: Math.min(tries, close.length) }, (_, k) => globe(close[Math.floor((k * close.length) / Math.min(tries, close.length))]))
        .reduce((x, y) => (y && y.score > (x?.score ?? (twin ? 0.5 : 0.75)) ? y : x), null)
      if (!best) return undefined
      found = best
      E = best.from
    }
    let { nn, score } = found
    let R = Math.max(...found.tried.filter((q) => q[1] >= score - 0.03).map((q) => q[0]))
    // Num globo a nota sobe até o raio dele e cai. Se ainda sobe no fim da faixa, a esfera assentou na bochecha: o olho é só uma
    // fenda (minotauro), e a pálpebra saía três vezes maior que ele. Vale um olho comum, no ponto marcado.
    // Bolinha longe do ponto marcado é outra coisa: na hiena, um caroço da sobrancelha a dois raios do olho.
    const lump = !like && Math.hypot(...toFace(...eyePoints[e]).map((x, k) => x - E[k])) > 1.5 * R
    const slit = pair || lump || (!like && R === found.tried[found.tried.length - 1][0])
    if (slit) {
      E = toFace(...eyePoints[e])
      ;[R, score] = [SLIT * eyeSpan, 0]
      // Para onde a pele em volta olha, sem contar as faces de dentro da fenda.
      const all: V3 = [0, 0, 0]
      for (let q = 0; q < pts.length; q += 4) {
        const d = nrm([0, 1, 2].map((k) => (m.mirrored ? -1 : 1) * slopes[(q / 4) * 3 + k]) as V3)
        if (Math.hypot(pts[q] - E[0], pts[q + 1] - E[1], pts[q + 2] - E[2]) < R && d[0] * nn[0] + d[1] * nn[1] + d[2] * nn[2] > 0.5) for (let k = 0; k < 3; k++) all[k] += d[k] * pts[q + 3]
      }
      if (!(Math.hypot(...all) > 0)) return undefined
      nn = nrm(all)
    }
    const c = [0, 1, 2].map((k) => E[k] - R * nn[k]) as V3
    // Eixos do olho: `a` para o lado, `b` para cima, os dois na superfície do globo.
    if (Math.hypot(nn[0], nn[2]) < 1e-3) return undefined // olho virado direto para cima: sem eixo de lado, o olhar daria NaN
    const a = nrm([nn[2], 0, -nn[0]]) // (0,1,0) × n
    const b: V3 = [nn[1] * a[2] - nn[2] * a[1], nn[2] * a[0] - nn[0] * a[2], nn[0] * a[1] - nn[1] * a[0]]
    const els: number[] = []
    const azs: number[] = []
    for (let q = 0; q < pts.length; q += 4) {
      const d: V3 = [pts[q] - c[0], pts[q + 1] - c[1], pts[q + 2] - c[2]]
      const len = Math.hypot(...d)
      const along = (d[0] * nn[0] + d[1] * nn[1] + d[2] * nn[2]) / len
      if (Math.abs(len - R) > 0.04 * R || along < 0.5) continue
      els.push(Math.asin((d[0] * b[0] + d[1] * b[1] + d[2] * b[2]) / len))
      azs.push(Math.atan2(d[0] * a[0] + d[1] * a[1] + d[2] * a[2], len * along))
    }
    if (slit) for (const k of [-0.9, 0.9]) for (let i = 0; i < 20; i++) { els.push(k); azs.push(k) }
    if (els.length < 12) return undefined
    els.sort((x, y) => x - y)
    azs.sort((x, y) => x - y)
    const at = (list: number[], f: number) => list[Math.min(list.length - 1, Math.floor(f * list.length))]
    const [top, bottom] = [at(els, 0.97), at(els, 0.03)]
    // A pele colada à abertura dá a cor da pálpebra: mais longe já é pena ou pelo,
    // acima é sobrancelha, e na esfera é o próprio globo.
    const half = Math.max(top - bottom, at(azs, 0.97) - at(azs, 0.03)) / 2
    for (const i of near) {
      const d = [0, 1, 2].map((k) => P[i * 3 + k] - c[k])
      const len = Math.hypot(...d)
      const off = Math.acos(Math.max(-1, Math.min(1, (d[0] * nn[0] + d[1] * nn[1] + d[2] * nn[2]) / len))) - half
      if (Math.abs(len / R - 1) > 0.12 && len > 0.7 * R && len < 2.2 * R && off > 0.05 && off < 0.6 && d[0] * b[0] + d[1] * b[1] + d[2] * b[2] < 0 && i < source.getAttribute('position').count) around.push(i)
    }
    return { name, score, c, R, n: nn, a, b, top, bottom, az: [at(azs, 0.03), at(azs, 0.97)] }
  }
  /**
   * Olho pintado numa pele que não é esfera (águia): a casca redonda afundava na pele e deixava um canto do olho
   * aberto. Aqui a abertura é a própria pintura. Só vale se a casca redonda deixaria pintura à mostra.
   */
  /** O globo visto do meio da parte dele que está à mostra: marcado de lado, o olho saltado ficava com a beira de fora descoberta (kobold). */
  const centred = (ball: Eye): Eye => {
    const spots: [V3, number][] = []
    for (let t = 0; t < edit.tri.length; t += 3) {
      const [A, B, C] = [0, 1, 2].map((q) => new THREE.Vector3().fromArray(P, edit.tri[t + q] * 3))
      const d = A.clone().add(B).add(C).multiplyScalar(1 / 3).sub(new THREE.Vector3(...ball.c))
      const len = d.length()
      if (Math.abs(len / ball.R - 1) > 0.05) continue
      const cross = B.clone().sub(A).cross(C.clone().sub(A))
      if (Math.abs(cross.dot(d)) < 0.9 * cross.length() * len) continue // pele que só atravessa a esfera
      spots.push([d.multiplyScalar(1 / len).toArray(), cross.length()])
    }
    let eye = ball
    for (let pass = 0; pass < 4; pass++) {
      const near = spots.filter(([d]) => d[0] * eye.n[0] + d[1] * eye.n[1] + d[2] * eye.n[2] > 0.35)
      const n = new THREE.Vector3()
      for (const [d, w] of near) n.addScaledVector(new THREE.Vector3(...d), w)
      n.normalize()
      if (!(Math.hypot(n.x, n.z) > 0.1)) return ball
      const a = new THREE.Vector3(n.z, 0, -n.x).normalize()
      const b = new THREE.Vector3().crossVectors(n, a)
      const all = near.reduce((sum, q) => sum + q[1], 0)
      const span = (f: (d: THREE.Vector3) => number): [number, number] => {
        const list = near.map(([d, w]) => [f(new THREE.Vector3(...d)), w]).sort((x, y) => x[0] - y[0])
        const at = (part: number) => { let sum = 0; for (const [q, w] of list) if ((sum += w) >= part * all) return q; return 0 }
        return [at(0.015), at(0.985)]
      }
      const [bottom, top] = span((d) => Math.asin(Math.max(-1, Math.min(1, d.dot(b)))))
      eye = { ...ball, n: n.toArray(), a: a.toArray(), b: b.toArray(), bottom, top, az: span((d) => Math.atan2(d.dot(a), d.dot(n))) }
    }
    return eye
  }
  /** `socket`: sem olhar a cor, a abertura é a do globo esculpido. */
  const paintOf = (ball: Eye, vivid = false, socket = false): Paint | undefined => {
    const [STEP, HALF] = [0.05, 26]
    const SIDE = 2 * HALF + 1
    const uv = source.getAttribute('uv')
    const tint = source.getAttribute('color')
    const texel = uv ? readTexels(material as THREE.MeshStandardMaterial, 1024) : null
    if (!texel && !tint) return undefined
    const own = (material as THREE.MeshStandardMaterial).color ?? new THREE.Color(1, 1, 1)
    const toLab = (q: THREE.Color): V3 => { const h = q.clone().convertLinearToSRGB(); return lab([h.r * 255, h.g * 255, h.b * 255]) }
    const colorAt = (ids: number[], w: number[]): THREE.Color | null => {
      if (ids.some((i) => i >= source.getAttribute('position').count)) return null
      const mix = (f: (i: number) => number) => ids.reduce((sum, i, k) => sum + f(i) * w[k], 0)
      const q = texel
        ? new THREE.Color().setRGB(...texel(mix((i) => uv.getX(i)), mix((i) => uv.getY(i))).map((t) => t / 255) as V3, THREE.SRGBColorSpace)
        : new THREE.Color(mix((i) => tint.getX(i)), mix((i) => tint.getY(i)), mix((i) => tint.getZ(i)))
      return q.multiply(own)
    }
    let owl = false
    const looked = (eye: Pick<Eye, 'c' | 'R' | 'n' | 'a' | 'b'>, near: number, blind = false) => {
      // A pele mais de fora em cada direção, e a cor dela ali.
      const far = new Float32Array(SIDE * SIDE)
      const tone: (V3 | null)[] = Array(SIDE * SIDE).fill(null)
      const hue: (THREE.Color | null)[] = []
      const slope: V3[] = []
      const reach = 1.8 * eye.R
      const ray = new THREE.Ray(new THREE.Vector3(...eye.c))
      const hit = new THREE.Vector3()
      const dirs = Array.from({ length: SIDE * SIDE }, (_, k) => {
        const [az, el] = [((k % SIDE) - HALF) * STEP, (Math.floor(k / SIDE) - HALF) * STEP]
        return new THREE.Vector3(...[0, 1, 2].map((x) => Math.cos(el) * (Math.cos(az) * eye.n[x] + Math.sin(az) * eye.a[x]) + Math.sin(el) * eye.b[x]) as V3)
      })
      const [onward, aside, above] = [eye.n, eye.a, eye.b].map((q) => new THREE.Vector3(...q))
      for (let t = 0; t < edit.tri.length; t += 3) {
        const ids = [edit.tri[t], edit.tri[t + 1], edit.tri[t + 2]]
        const tri = new THREE.Triangle(...ids.map((i) => new THREE.Vector3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2])) as [THREE.Vector3, THREE.Vector3, THREE.Vector3])
        if ([tri.a, tri.b, tri.c].every((q) => q.distanceTo(ray.origin) > reach)) continue
        const flat = tri.getNormal(new THREE.Vector3())
        const middle = tri.getMidpoint(new THREE.Vector3())
        const wide = Math.max(...[tri.a, tri.b, tri.c].map((q) => q.distanceTo(middle)))
        middle.sub(ray.origin)
        // Só as direções dentro do cone do triângulo: varrer a grade inteira levava 7 s num kobold de malha densa.
        const [size, side, up, front] = [middle.length(), middle.dot(aside), middle.dot(above), middle.dot(onward)]
        const cone = size > wide ? Math.asin(wide / size) : Math.PI
        const tilt = Math.asin(Math.max(-1, Math.min(1, up / (size || 1))))
        const turn = Math.abs(tilt) + cone < Math.PI / 2 - 0.01 ? Math.asin(Math.min(1, Math.sin(cone) / Math.cos(tilt))) : Math.PI
        const cells = (at: number, reach: number) => [Math.max(0, Math.floor((at - reach) / STEP) + HALF - 1), Math.min(SIDE - 1, Math.ceil((at + reach) / STEP) + HALF + 1)]
        const [[x0, x1], [y0, y1]] = [cells(Math.atan2(side, front), turn), cells(tilt, cone)]
        for (let row = y0; row <= y1; row++) for (let k = row * SIDE + x0; k <= row * SIDE + x1; k++) {
          const ahead = middle.dot(dirs[k])
          if (ahead < 0 || middle.lengthSq() - ahead * ahead > wide * wide) continue
          ray.direction.copy(dirs[k])
          if (!ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit)) continue
          const len = hit.distanceTo(ray.origin)
          if (len > reach || len <= far[k]) continue
          far[k] = len
          slope[k] = flat.clone().multiplyScalar(Math.sign(flat.dot(dirs[k]))).toArray()
          hue[k] = colorAt(ids, tri.getBarycoord(hit, new THREE.Vector3())!.toArray())
          tone[k] = hue[k] && toLab(hue[k]!)
        }
      }
      const round = (k: number) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((x) => k + y * SIDE + x))
      if (blind) return { whole: new Set<number>(), far, tone, hue, slope, dirs, round, eyeTone: [0, 0, 0] as V3, dark: [] as boolean[] }
      const gapOf = (x: V3, y: V3) => Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])
      // Cor do olho: a do meio dele. É olho o que é quase dessa cor; o brilho no meio não conta, só o contorno.
      const heart = tone.filter((q, k) => q && Math.hypot((k % SIDE) - HALF, Math.floor(k / SIDE) - HALF) < near / STEP) as V3[]
      if (heart.length < 9) return undefined
      const chroma = (q: V3) => Math.hypot(q[1], q[2])
      // `vivid`: a cor do meio engana (pupila, contorno preto); a da íris é a mais viva dali.
      // Pupila grande (coruja): a íris começa mais longe do meio.
      const lively = (wide: number) => { const q = tone.filter((q, k) => q && Math.hypot((k % SIDE) - HALF, Math.floor(k / SIDE) - HALF) < wide / STEP).sort((x, y) => chroma(y!) - chroma(x!)) as V3[]; return q[Math.floor(0.1 * q.length)] ?? [0, 0, 0] }
      const wide = vivid && chroma(lively(0.6)) < 12
      owl ||= wide
      const eyeTone = vivid ? lively(wide ? 1 : 0.6) : [0, 1, 2].map((k) => heart.map((q) => q[k]).sort((x, y) => x - y)[heart.length >> 1]) as V3
      if (vivid && chroma(eyeTone) < (wide ? 15 : 12)) return undefined
      const dark = tone.map((q) => !!q && (vivid
        ? chroma(q) > 0.4 * chroma(eyeTone) && q[1] * eyeTone[1] + q[2] * eyeTone[2] > 0.95 * chroma(q) * chroma(eyeTone)
        : gapOf(q, eyeTone) < 30))
      // Uma casca a menos solta o olho da sombra da sobrancelha; depois ela volta.
      const core = dark.map((q, k) => q && round(k).every((i) => dark[i]))
      const start = core.map((q, k) => [q ? Math.hypot((k % SIDE) - HALF, Math.floor(k / SIDE) - HALF) : Infinity, k]).reduce((x, y) => (y[0] < x[0] ? y : x))
      if (start[0] > (owl ? 1 / STEP : 8)) return undefined
      const region = new Set([start[1]])
      for (const k of region) for (const i of [k - 1, k + 1, k - SIDE, k + SIDE]) if (core[i]) region.add(i)
      // O anel fino em volta da pupila grande se parte: valem os outros pedaços dele, não a pena da mesma cor em volta.
      const seen = new Set<number>()
      if (owl) for (const [k, q] of core.entries()) {
        if (!q || region.has(k) || seen.has(k) || Math.hypot((k % SIDE) - HALF, Math.floor(k / SIDE) - HALF) > start[0] + 3) continue
        const piece = new Set([k])
        for (const j of piece) for (const i of [j - 1, j + 1, j - SIDE, j + SIDE]) if (core[i]) piece.add(i)
        for (const j of piece) seen.add(j)
        if (piece.size < 2 * region.size) for (const j of piece) region.add(j)
      }
      // Pupila em fenda: a outra metade da íris está do outro lado de uma faixa escura e estreita, e não é muito maior que esta.
      if (vivid) for (const k of region) for (const s of [-1, 1]) for (let d = 2; d <= 8; d++) {
        const i = k + s * d
        if (Math.floor(i / SIDE) !== Math.floor(k / SIDE) || region.has(i) || (tone[i] && tone[i]![0] > eyeTone[0])) break
        if (!core[i]) continue
        const half = new Set([i])
        for (const q of half) for (const j of [q - 1, q + 1, q - SIDE, q + SIDE]) if (core[j] && !region.has(j)) half.add(j)
        if (half.size > 3 * region.size) break
        for (const q of half) region.add(q)
        for (let j = 1; j < d; j++) region.add(k + s * j)
        break
      }
      const whole = new Set([...region].flatMap(round))
      return { whole, far, tone, hue, slope, dirs, round, eyeTone, dark }
    }
    /** Sem globo nem cor de íris que sirva: perto do oval dado (meio e metades, em ângulo), o que mais se destaca do pelo em volta (siamês). */
    const standout = (tone: (V3 | null)[], first: number[]) => {
      const gap = ([x, y, w, h]: number[]) => {
        const sums = [[0, 0, 0, 0], [0, 0, 0, 0]]
        tone.forEach((q, k) => {
          const d = Math.hypot((((k % SIDE) - HALF) * STEP - x) / w, ((Math.floor(k / SIDE) - HALF) * STEP - y) / h)
          if (!q || d > 1.5 || (d > 0.9 && d < 1.1)) return
          const sum = sums[d < 1 ? 0 : 1]
          for (let c = 0; c < 3; c++) sum[c] += q[c]
          sum[3]++
        })
        const [a, b] = sums
        return a[3] && b[3] ? Math.hypot(...[0, 1, 2].map((c) => a[c] / a[3] - b[c] / b[3])) : 0
      }
      const most = (HALF - 4) * STEP
      let [best, top] = [first, 1.3 * gap(first)] // só sai do lugar se ganhar bastante
      for (const dx of [-0.3, -0.15, 0, 0.15, 0.3]) for (const dy of [-0.3, -0.15, 0, 0.15]) for (const s of [0.8, 1, 1.25]) for (const h of [0.6, 0.8, 1]) {
        const one = [first[0] + dx, first[1] + dy, s * first[2], h * s * first[2]]
        if (Math.abs(one[0]) + one[2] > most || Math.abs(one[1]) + one[3] > most) continue
        const q = gap(one)
        if (q > top) [best, top] = [one, q]
      }
      return best
    }
    // O globo estimado pode ser pequeno ou estar de lado: olha-se de novo, já de frente para a pintura.
    let eye: Pick<Eye, 'c' | 'R' | 'n' | 'a' | 'b'> = ball
    let view = socket ? looked(ball, 0, true) : looked(eye, 0.5 * Math.min(ball.top - ball.bottom, ball.az[1] - ball.az[0]))
    for (let pass = 0; pass < 3 && view && !socket; pass++) {
      const spots = [...view.whole].filter((k) => view!.far[k]).map((k) => new THREE.Vector3(...eye.c).addScaledVector(view!.dirs[k], view!.far[k]))
      const heart = new THREE.Box3().setFromPoints(spots).getCenter(new THREE.Vector3())
      const ahead = new THREE.Vector3()
      for (const k of view.whole) if (view.slope[k]) ahead.add(new THREE.Vector3(...view.slope[k]))
      ahead.normalize()
      if (Math.hypot(ahead.x, ahead.z) < 0.1) return undefined
      // Raio folgado: assim a pintura cabe em uns 45° para cada lado.
      const R = 1.5 * Math.max(...spots.map((q) => q.clone().sub(heart).projectOnPlane(ahead).length()))
      const a = new THREE.Vector3(ahead.z, 0, -ahead.x).normalize()
      // A pele no meio da pintura fica a um raio do centro.
      const lift = Math.max(...spots.map((q) => q.clone().sub(heart).dot(ahead)))
      eye = { c: heart.addScaledVector(ahead, lift - R).toArray(), R, n: ahead.toArray(), a: a.toArray(), b: new THREE.Vector3().crossVectors(ahead, a).toArray() }
      view = looked(eye, 0.3)
    }
    if (!view) return undefined
    // O anel escuro em volta do olho do réptil entra na pintura, e a pálpebra cobria meia cara. Raio da pintura pelo do
    // globo: 0,85 a 1,10 nos olhos certos; 2,14 no erro. E pela distância entre os olhos, que não depende do globo
    // estimado: 0,15 a 0,20 nos certos; de 0,41 para cima nos erros.
    if (!socket && eye.R / 1.5 > Math.min(1.6 * ball.R, 0.38 * eyeSpan)) return undefined
    let { whole, far, tone, hue, dirs } = view
    let slid = 0 // quanto o oval andou para o lado até o que mais se destaca
    const { round } = view
    // A íris achada pela cor vira um oval com folga: fecha também o contorno escuro, sem copiar os recortes da mancha.
    if (vivid && !socket) {
      const [xs, ys] = [[...whole].map((k) => k % SIDE), [...whole].map((k) => Math.floor(k / SIDE))]
      const [x, low, rx, flat] = [xs, ys].flatMap((q) => [(Math.min(...q) + Math.max(...q)) / 2]).concat([xs, ys].map((q) => (owl || !texel ? 1.25 : 1.4) * (Math.max(...q) - Math.min(...q) + 1) / 2))
      // Olho castanho em pelo castanho (minotauro): a cor da íris continua em volta, e o oval pegava a testa. Fora dela, até 0,27
      // da pele tem essa cor nos olhos certos; 0,41 no erro.
      const ring = tone.flatMap((q, k) => { const d = Math.hypot(((k % SIDE) - x) / rx, (Math.floor(k / SIDE) - low) / flat); return q && d > 1.3 && d < 2.2 ? [view!.dark[k]] : [] })
      if (ring.filter(Boolean).length > ring.length / 3) return undefined
      // A íris é redonda: mancha mais larga que alta é a metade de baixo dela, com a pupila e o brilho em cima (hiena).
      const up = low - flat + 2 * rx < SIDE - 4 ? Math.max(0, rx - flat) : 0
      const [y, ry] = [low + up, flat + up]
      whole.clear()
      for (let k = 0; k < SIDE * SIDE; k++) if (far[k] && Math.hypot(((k % SIDE) - x) / rx, (Math.floor(k / SIDE) - y) / ry) < 1) whole.add(k)
    }
    // A mancha é a íris, e a pupila em fenda ainda a parte ao meio. Globo esculpido maior que ela: a abertura é a dele, o olho inteiro (draconato).
    if (ball.disc) {
      ;({ far, tone, hue, dirs } = view)
      whole = new Set([...far.keys()].filter((k) => far[k] && Math.hypot(dirs[k].dot(new THREE.Vector3(...ball.a)), dirs[k].dot(new THREE.Vector3(...ball.b))) * far[k] < ball.disc!))
    } else if (socket || (vivid && texel && ball.score > 0.6)) {
      const real = !ball.oval ? centred(ball) : ball // sem globo não há esfera onde recentrar
      const mid = [(real.az[1] + real.az[0]) / 2, (real.top + real.bottom) / 2]
      const half = [(real.az[1] - real.az[0]) / 2 + 0.16, (real.top - real.bottom) / 2 + 0.12]
        .map((q, i) => Math.min(q, (HALF - 4) * STEP - Math.abs(mid[i]))) // cabe na grade
      const again = half[0] * half[1] * Math.PI * ball.R ** 2 > whole.size * (STEP * eye.R) ** 2 ? looked(real, 0, true) : undefined
      if (again) {
        eye = real
        ;({ far, tone, hue, dirs } = again)
        const from = mid[0]
        if (ball.oval && !ball.still) [mid[0], mid[1], half[0], half[1]] = standout(tone, [mid[0], mid[1], half[0], half[1]])
        slid = mid[0] - from
        whole = new Set([...far.keys()].filter((k) => far[k] && Math.hypot((((k % SIDE) - HALF) * STEP - mid[0]) / half[0], ((Math.floor(k / SIDE) - HALF) * STEP - mid[1]) / half[1]) < 1))
      }
    }
    // Réptil: o oval deixava de fora o canto da pintura que foge dele, e com o olho fechado sobrava uma nesga de íris (kobold).
    if (vivid && opts.eyeOptions?.lowerLid !== undefined) {
      const box = [[...whole].map((k) => k % SIDE), [...whole].map((k) => Math.floor(k / SIDE))].map((q) => [(Math.min(...q) + Math.max(...q)) / 2, (Math.max(...q) - Math.min(...q) + 1) / 2])
      // A cor mais viva do miolo: a leitura do globo esculpido não traz a da íris.
      const lively = [...whole].filter((k) => tone[k] && Math.hypot(((k % SIDE) - box[0][0]) / box[0][1], (Math.floor(k / SIDE) - box[1][0]) / box[1][1]) < 0.6).map((k) => tone[k]!).sort((p, q) => Math.hypot(q[1], q[2]) - Math.hypot(p[1], p[2]))
      const [, ia, ib] = lively[Math.floor(0.1 * lively.length)] ?? [0, 0, 0]
      const iris = (k: number) => { const q = tone[k]; const own = q ? Math.hypot(q[1], q[2]) : 0; return own > 0.4 * Math.hypot(ia, ib) && q![1] * ia + q![2] * ib > 0.95 * own * Math.hypot(ia, ib) }
      // Só da metade para baixo: em cima, o que passa do oval é a pálpebra esculpida.
      const close = (k: number) => Math.floor(k / SIDE) < box[1][0] && Math.hypot(((k % SIDE) - box[0][0]) / box[0][1], (Math.floor(k / SIDE) - box[1][0]) / box[1][1]) < 1.35
      // Íris apagada tem a cor da pele em volta (lagarto): ali a cor não diz onde o olho acaba.
      if (Math.hypot(ia, ib) > 30) for (const k of whole) for (const i of [k - 1, k + 1, k - SIDE, k + SIDE]) if (far[i] && close(i) && iris(i) && i % SIDE > 3 && i % SIDE < SIDE - 4 && i > 4 * SIDE && i < SIDE * (SIDE - 4)) whole.add(i)
      // O brilho pintado no alto do olho não tem a cor da íris e ficava à mostra, como uma nesga clara sobre o olho fechado (dragão dourado).
      // Só vale o claro sem cor que encosta na íris e acaba logo, na sombra da pálpebra: pele cinza não acaba.
      if (Math.hypot(ia, ib) > 30) for (const x of new Set([...whole].map((k) => k % SIDE))) {
        const top = Math.max(...[...whole].filter((k) => k % SIDE === x).map((k) => Math.floor(k / SIDE)))
        const at = (d: number) => (top + d < SIDE - 4 && far[(top + d) * SIDE + x] ? tone[(top + d) * SIDE + x] : null)
        const glare = (d: number) => { const q = at(d); return !!q && q[0] > 28 && Math.hypot(q[1], q[2]) < 0.4 * Math.hypot(ia, ib) }
        let end = 0
        while (glare(end + 1)) end++
        const beyond = at(end + 2)
        if (end && end < 1.2 * box[1][1] && beyond && beyond[0] < 0.6 * Math.max(...Array.from({ length: end }, (_, d) => at(d + 1)![0]))) for (let d = 1; d <= end + 1; d++) whole.add((top + d) * SIDE + x)
      }
    }
    const cols = [...whole].map((k) => k % SIDE)
    const rows = [...whole].map((k) => Math.floor(k / SIDE))
    const [x0, x1] = [Math.min(...cols), Math.max(...cols)]
    if (x0 < 3 || x1 > SIDE - 4 || Math.min(...rows) < 3 || Math.max(...rows) > SIDE - 4) return undefined // vazou: não é só o olho
    // Quanto da pintura a casca redonda deixaria à mostra.
    const Rl = ball.R * Math.min(1.16, 1.04 / Math.cos((ball.top - ball.bottom) / 2))
    const bare = [...whole].filter((k) => {
      const d = [0, 1, 2].map((x) => eye.c[x] + dirs[k].getComponent(x) * far[k] - ball.c[x])
      const len = Math.hypot(...d)
      const dot = (q: V3) => (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / len
      const [az, el] = [Math.atan2(dot(ball.a), dot(ball.n)), Math.asin(dot(ball.b))]
      return len > Rl || az < ball.az[0] - 0.4 || az > ball.az[1] + 0.4 || el > ball.top + 0.06 || el < ball.bottom - 0.06
    }).length
    if (!vivid && !socket && bare < 0.05 * whole.size) return undefined
    // Cor da pálpebra: a mais comum na faixa de pele logo abaixo do olho. Acima é sobrancelha, que pode ter outra cor.
    const rim = Array.from({ length: x1 - x0 + 1 }, (_, i) => i).filter((i) => i > 0.2 * (x1 - x0) && i < 0.8 * (x1 - x0)).flatMap((i) => {
      const low = Math.min(...rows.filter((_y, k) => cols[k] === x0 + i))
      return [1, 2, 3].map((d) => Math.max(0, low - d) * SIDE + x0 + i)
    }).filter((k) => tone[k] && tone[k]![0] > 25)
    /** Cor de um ponto da pálpebra (só com `vivid`): a pele do outro lado da beira, espelhada, como uma dobra dela. */
    let fold: Paint['fold']
    if (vivid) {
      // A beira ainda tem o dourado da íris na sombra: a cor vem da pele a toda a volta, um pouco além dela.
      const [x, y] = [(x0 + x1) / 2, (Math.min(...rows) + Math.max(...rows)) / 2]
      const [rx, ry] = [(x1 - x0 + 1) / 2, (Math.max(...rows) - Math.min(...rows) + 1) / 2]
      const golden = Math.hypot(view.eyeTone[1], view.eyeTone[2])
      const skinAt = (k: number) => {
        const q = tone[k]
        if (!q || whole.has(k) || q[0] < 12) return false
        const own = Math.hypot(q[1], q[2])
        return !(own > 0.3 * golden && q[1] * view.eyeTone[1] + q[2] * view.eyeTone[2] > 0.95 * own * golden)
      }
      rim.splice(0, rim.length, ...tone.flatMap((_q, k) => (skinAt(k) && Math.hypot(((k % SIDE) - x) / rx, (Math.floor(k / SIDE) - y) / ry) < 1.7 ? [k] : [])))
      fold = (az, el) => {
        const [dx, dy] = [(az / STEP + HALF - x) / rx, (el / STEP + HALF - y) / ry]
        const [len, turn] = [Math.min(1, Math.hypot(dx, dy)), Math.atan2(dy, dx)]
        const spots: number[] = []
        for (let q = 0; q < 6; q++) for (let w = -3; w <= 3; w++) {
          const [out, way] = [2.1 - len + 0.1 * q, turn + 0.12 * w]
          const [a, b] = [Math.round(x + Math.cos(way) * out * rx), Math.round(y + Math.sin(way) * out * ry)]
          if (a >= 0 && b >= 0 && a < SIDE && b < SIDE && skinAt(b * SIDE + a)) spots.push(b * SIDE + a)
        }
        // Puxada para a cor comum: a pálpebra lê como uma peça só, sem degrau onde a pele em volta é outra coisa.
        return spots.reduce((sum, k) => sum.add(hue[k]!), new THREE.Color(0, 0, 0)).multiplyScalar(0.8 / (spots.length || 1)).lerp(color, 1 - (0.6 * spots.length) / 42)
      }
    }
    if (rim.length < 9) return undefined
    const alike = (k: number) => rim.filter((i) => Math.hypot(...[0, 1, 2].map((c) => tone[k]![c] - tone[i]![c])) < 15).length
    // Com `vivid`, a média: num pelo de várias cores a mais comum era a branca, e o olho fechado parecia cego (lobo).
    const color = vivid
      ? rim.reduce((sum, k) => sum.add(hue[k]!), new THREE.Color(0, 0, 0)).multiplyScalar(0.7 / rim.length)
      : hue[rim.map((k) => [alike(k), k]).reduce((x, y) => (y[0] > x[0] ? y : x))[1]]!
    const [lid, iris] = [toLab(color), view.eyeTone]
    const [dye, bright] = [Math.hypot(lid[1], lid[2]), Math.hypot(iris[1], iris[2])]
    const gilt = bright > 25 && dye > 0.3 * bright && (lid[1] * iris[1] + lid[2] * iris[2]) / (dye * bright) > 0.97
    // Contorno por coluna, com uma folga além da pintura.
    let line = Array.from({ length: x1 - x0 + 1 }, (_, k): [number, number] => {
      const ys = rows.filter((_y, i) => cols[i] === x0 + k)
      return [(Math.min(...ys) - HALF - 0.5) * STEP, (Math.max(...ys) - HALF + 0.5) * STEP]
    })
    for (let pass = 0; pass < 6; pass++) line = line.map((q, k) => q.map((_v, i) => ((line[k - 1] ?? q)[i] + q[i] + (line[k + 1] ?? q)[i]) / 3) as [number, number])
    line = line.map(([low, high]) => [low - 0.01, high + 0.01])
    // Pele alisada por fora: a pálpebra passa por cima de cada relevo em vez de copiar todos.
    const blurred = (list: Float32Array, f: (q: number[]) => number) => list.map((_v, k) => f(round(k).map((i) => list[i]).filter((q) => q > 0)))
    let skinFar = blurred(far, (q) => Math.max(0, ...q))
    for (let pass = 0; pass < 4; pass++) skinFar = blurred(skinFar, (q) => (q.length ? q.reduce((x, y) => x + y, 0) / q.length : 0))
    const ends: [number, number] = [(x0 - HALF - 0.5) * STEP, (x1 - HALF + 0.5) * STEP]
    return {
      c: eye.c, R: eye.R, n: eye.n, a: eye.a, b: eye.b, color, gilt, socket, slid, fold, az: ends,
      edge: (az) => {
        const f = clamp01((az - ends[0]) / (ends[1] - ends[0])) * (line.length - 1)
        const k = Math.min(line.length - 2, Math.floor(f))
        return [0, 1].map((i) => line[k][i] + (line[k + 1][i] - line[k][i]) * (f - k)) as [number, number]
      },
      skin: (az, el) => {
        const [x, y] = [az, el].map((q) => Math.max(0, Math.min(SIDE - 1.001, q / STEP + HALF)))
        const k = Math.floor(y) * SIDE + Math.floor(x)
        const [f, g] = [x % 1, y % 1]
        const at = (i: number) => Math.min(skinFar[i] || eye.R, (ball.oval || ball.disc ? 1.7 : 1.2) * eye.R)
        return (at(k) * (1 - f) + at(k + 1) * f) * (1 - g) + (at(k + SIDE) * (1 - f) + at(k + SIDE + 1) * f) * g
      },
    }
  }
  const facing = (p: V3, q: V3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2] > 0.85
  let [eyeL, eyeR] = [findEye(0, 'Left'), findEye(1, 'Right')]
  // Um olho confere o outro: virados para lados diferentes, um deles assentou na sobrancelha. O de encaixe pior
  // é procurado de novo no lugar espelhado do melhor; sem nada redondo ali, vale o próprio espelhado.
  const flip = (eye: Eye): Eye => ({ ...eye, c: [-eye.c[0], eye.c[1], eye.c[2]], n: [-eye.n[0], eye.n[1], eye.n[2]],
    a: [eye.a[0], 0, -eye.a[2]], b: [-eye.b[0], eye.b[1], eye.b[2]], az: [-eye.az[1], -eye.az[0]], name: eye.name === 'Left' ? 'Right' : 'Left' })
  if (eyeL && !eyeR) eyeR = findEye(1, 'Right', eyeL.R, eyeL.score ? undefined : flip(eyeL))
  if (eyeR && !eyeL) eyeL = findEye(0, 'Left', eyeR.R, eyeR.score ? undefined : flip(eyeR))
  if (eyeL && eyeR && !facing(flip(eyeL).n, eyeR.n)) {
    if (eyeL.score < eyeR.score) eyeL = findEye(0, 'Left', eyeR.R, flip(eyeR)) ?? flip(eyeR)
    else eyeR = findEye(1, 'Right', eyeL.R, flip(eyeL)) ?? flip(eyeL)
  }
  // Um globo certo e, do outro lado, só uma fenda (draconato): vale o espelho do certo.
  if (eyeL && eyeR && !eyeR.score && eyeL.score > 0.9) eyeR = findEye(1, 'Right', eyeL.R, flip(eyeL)) ?? flip(eyeL)
  if (eyeL && eyeR && !eyeL.score && eyeR.score > 0.9) eyeL = findEye(0, 'Left', eyeR.R, flip(eyeR)) ?? flip(eyeR)
  // Focinho comprido sem nada redondo de lado nenhum nunca piscaria: os dois viram fenda, na pele virada para a frente e para o
  // lado. O curto não entra: com zero olhos, face-rig.ts leva o gato para a cabeça de referência.
  if (!eyeL && !eyeR && m.length > BLIND_LENGTH) [eyeL, eyeR] = ([[0, 'Left'], [1, 'Right']] as const).map(([e, name]) =>
    findEye(e, name, undefined, { c: toFace(...eyePoints[e]), R: 0, n: [e ? 0.7 : -0.7, 0, 0.7], score: 0 } as Eye))
  for (const eye of [eyeL, eyeR]) if (eye) eyes.push(eye)
  if (opts.eyes) for (const eye of eyes) eye.paint = paintOf(eye)
  // Pupila em fenda corta a mancha, e a pálpebra cobria só a metade de fora (kobold). Do ponto do olho ao meio da mancha, em
  // raios dela: até 0,59 nos olhos certos; em todo par errado, um deles a 0,83 ou mais. Errou um, a casca redonda serve aos dois.
  const strayed = ({ paint: q, name }: Eye) => (q ? (1.5 * Math.hypot(...toFace(...eyePoints[name === 'Left' ? 0 : 1]).map((x, k) => x - q.c[k] - q.R * q.n[k]))) / q.R : 0)
  const astray = (eye: Eye, limit = 0.7) => strayed(eye) > limit
  if (eyes.every((eye) => eye.score) && eyes.some((eye) => astray(eye))) for (const eye of eyes) eye.paint = undefined
  // Olho só pintado (lobo) ou pupila em fenda que corta a mancha (draconato: a pálpebra fechava dourada e em metade do olho):
  // procura-se a íris pela cor viva. Vale nos dois olhos ou em nenhum.
  // Um olho lido e o outro não (papagaio) também; e a coruja, de pupila enorme, que a leitura simples não vê.
  else if (opts.eyes && eyes.some((eye) => !eye.score || !eye.paint || eye.paint.gilt)) {
    const plain = eyes.map((eye) => eye.paint)
    for (const eye of eyes) eye.paint = paintOf(eye, true)
    const bad = () => eyes.some((eye) => !eye.paint || eye.paint.gilt || astray(eye, 1.1))
    if (bad()) eyes.forEach((eye, i) => { eye.paint = plain[i] })
    // A leitura simples de um olho só continua valendo, se ela é do tamanho do globo (1,02 no certo; 1,49 no papagaio, que pegava a cara).
    if (eyes.some((eye) => !eye.score || eye.paint?.gilt || (eye.paint && eye.paint.R / 1.5 > 1.25 * eye.R)) && bad()) for (const eye of eyes) eye.paint = undefined
  }
  // Globo esculpido, sem pintura que sirva: a pálpebra também nasce da pele em volta dele. Um par só, para as duas saírem iguais.
  // Pintura que serve num olho só também não basta: cada um fechava de um jeito, e nenhum com a pele em volta (raposa).
  if (opts.eyes && eyes.length === 2 && (material as THREE.MeshStandardMaterial).map && eyes.some((eye) => !eye.paint) && eyes.every((eye) => eye.score > 0.6)) {
    const both = eyes.map((eye) => paintOf(eye, true, true))
    if (both.every((q) => q)) eyes.forEach((eye, i) => { eye.paint = both[i] })
  }
  // Íris apagada, da cor do pelo (leão, siamês, leopardo): a cor não diz onde o olho acaba, e a pálpebra ficava enterrada na pele.
  // Ou os dois globos assentados fora do olho (tigre); com um deles certo (lagarto de lado), fica como está. Vale um oval em volta do ponto do olho, do tamanho do olho de bicho: 0,2 da distância entre eles.
  if (opts.eyes && eyes.length === 2 && (material as THREE.MeshStandardMaterial).map
    && (eyes.every((eye) => !eye.paint && !eye.score) || globesMissed(eyes.map(strayed), eyes.map((eye) => eye.R)))) {
    const oval = (still: boolean) => ([[0, 'Left'], [1, 'Right']] as const).map(([e, name]) => {
      const at = toFace(...eyePoints[e])
      const flat = findEye(e, name, undefined, { c: at, R: 0, n: [e ? 0.7 : -0.7, 0, 0.7], score: 0 } as Eye)
      if (!flat) return undefined
      const R = 0.25 * eyeSpan
      const ball: Eye = { ...flat, R, c: at.map((q, k) => q - R * flat.n[k]) as V3, az: [-0.36, 0.36], top: 0.26, bottom: -0.26, oval: true, still }
      const paint = paintOf(ball, true, true)
      return paint && { ...ball, paint }
    })
    let ovals = oval(false)
    // Na escama, a sombra e a testa em volta do olho encovado se destacam mais que ele. Os olhos são espelhados: ovais que andaram os dois
    // para o mesmo lado seguiram a sombra, e ficam no ponto do olho (crocodilo).
    if (opts.eyeOptions?.lowerLid !== undefined && !mirrored(ovals[0]?.paint?.slid ?? 0, ovals[1]?.paint?.slid ?? 0)) ovals = oval(true)
    if (ovals.every((q) => q)) eyes.splice(0, 2, ...(ovals as Eye[]))
  }
  // Ave: o olho é redondo, e a íris pintada passa do globo esculpido (coruja, aarakocra: sobrava um aro dela com o olho fechado).
  // Olhão de desenho (dragão): sem globo achado, o oval de bicho cobria só um pedaço dele.
  const huge = eyes.every((eye) => eye.oval)
  /** Desenho é de cor lisa: a pele em volta traria a sobrancelha e o contorno para a pálpebra. */
  let plain = false
  if (opts.eyes && eyes.length === 2 && (uvs || source.getAttribute('color')) && (huge || (opts.mouthOptions?.beak && eyes.every((eye) => eye.score > 0.6)))) {
    const wide = (huge ? 0.45 : 0.32) * eyeSpan
    const [uv, tint] = [source.getAttribute('uv'), source.getAttribute('color')]
    const texel = uv ? readTexels(material as THREE.MeshStandardMaterial, 1024) : null
    const first = source.getAttribute('position').count
    /** A pele vista de frente para o olho, ponto a ponto: a mais de fora em cada casa. */
    const spotsOf = (eye: Eye) => {
      const cell = 0.012 * eyeSpan
      const seen = new Map<string, Spot & { z: number; slope: THREE.Vector3; hue: THREE.Color }>()
      const [ahead, aside, above, from] = [eye.n, eye.a, eye.b, eye.c].map((q) => new THREE.Vector3(...q))
      for (let t = 0; t < edit.tri.length; t += 3) {
        const ids = [edit.tri[t], edit.tri[t + 1], edit.tri[t + 2]]
        if (ids.some((i) => i >= first)) continue
        const at = ids.map((i) => new THREE.Vector3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).sub(from))
        const flat = at.map((q) => [q.dot(aside), q.dot(above), q.dot(ahead)])
        if (flat.every(([x, y, z]) => Math.hypot(x, y) > wide || z < 0)) continue
        const slope = new THREE.Triangle(at[0], at[1], at[2]).getNormal(new THREE.Vector3())
        slope.multiplyScalar(Math.sign(slope.dot(ahead)))
        const cuts = Math.ceil(Math.max(...[0, 1, 2].map((k) => at[k].distanceTo(at[(k + 1) % 3]))) / cell)
        for (let i = 0; i <= cuts; i++) for (let j = 0; i + j <= cuts; j++) {
          const w = [i / cuts, j / cuts, (cuts - i - j) / cuts]
          const mix = (f: (k: number) => number) => w[0] * f(0) + w[1] * f(1) + w[2] * f(2)
          const [x, y, z] = [0, 1, 2].map((c) => mix((k) => flat[k][c]))
          if (z < 0 || Math.hypot(x, y) > wide) continue
          const key = `${Math.round(x / cell)},${Math.round(y / cell)}`
          if ((seen.get(key)?.z ?? -1) >= z) continue
          const hue = texel ? new THREE.Color().setRGB(...[...texel(mix((k) => uv.getX(ids[k])), mix((k) => uv.getY(ids[k])))].slice(0, 3).map((q) => q / 255) as V3, THREE.SRGBColorSpace)
            : new THREE.Color(mix((k) => tint.getX(ids[k])), mix((k) => tint.getY(ids[k])), mix((k) => tint.getZ(ids[k])))
          seen.set(key, { x, y, z, tone: lab(hue.clone().convertLinearToSRGB().toArray().map((q) => 255 * q) as V3), slope, hue })
        }
      }
      return [...seen.values()]
    }
    const seen = eyes.map((eye) => {
      const at = toFace(...eyePoints[eye.name === 'Left' ? 0 : 1])
      const from: Eye = { ...eye, R: wide, c: at.map((q, k) => q - wide * eye.n[k]) as V3 }
      return { from, view: spotsOf(from) }
    })
    const cartoon = roundEyes(seen.map((q) => q.view), eyeSpan, huge)
    const rim = cartoon ?? (huge ? blackEyes(seen.map((q) => q.view), eyeSpan) : null)
    if (rim) {
      const r = 1.15 * rim.r // folga: o aro claro da íris e o contorno escuro passam um pouco do círculo
      const discs = seen.map(({ from, view }, i) => {
        const [x, y] = rim.at[i]
        const inside = view.filter((q) => Math.hypot(q.x - x, q.y - y) < rim.r)
        const n = new THREE.Vector3()
        for (const q of inside) n.add(q.slope)
        n.normalize()
        const a = new THREE.Vector3(n.z, 0, -n.x).normalize()
        const deep = inside.reduce((sum, q) => sum + q.z, 0) / inside.length
        const R = 1.25 * r
        const c = [0, 1, 2].map((k) => from.c[k] + x * from.a[k] + y * from.b[k] + deep * from.n[k] - R * n.getComponent(k)) as V3
        const half = Math.atan(r / R)
        const ball: Eye = { ...from, c, R, n: n.toArray(), a: a.toArray(), b: new THREE.Vector3().crossVectors(n, a).toArray(), az: [-half, half], top: half, bottom: -half, disc: r, oval: false }
        const paint = paintOf(ball, true, true)
        if (!paint || (huge && cartoon)) return paint && { ...ball, paint: { ...paint, fold: () => paint.color.clone().multiplyScalar(1.4) } }
        if (huge) {
          // Olho todo preto: a cor do meio da pele logo abaixo dele, sem o contorno. Acima é sobrancelha, de outra cor.
          const under = view.filter((q) => { const far = Math.hypot(q.x - x, q.y - y) / r; return far > 1 && far < 1.6 && q.y < y - 0.5 * r && q.tone[0] > 30 }).sort((p, q) => p.tone[0] - q.tone[0])
          return { ...ball, paint: under.length ? { ...paint, fold: () => under[under.length >> 1].hue.clone() } : paint }
        }
        // Ave: a pálpebra é lisa, da cor da pele que ela encosta. A pena copiada de outro lugar saía manchada (coruja) ou com o contorno
        // do olho repetido em riscos (águia de desenho).
        const ring = ringTones(view.map((q) => ({ x: q.x - x, y: q.y - y, tone: q.tone, hue: q.hue })), r)
        return { ...ball, paint: ring ? { ...paint, fold: (az: number, el: number) => ring(Math.atan2(el, az), Math.hypot(el, az) / half) } : paint }
      })
      if (discs.every((q) => q)) { eyes.splice(0, 2, ...(discs as Eye[])); plain = huge || discs.every((q) => q!.paint.fold) }
    }
  }
  // Sobrancelha: a pele acima do olho sobe ou desce (deformação, complemento das pálpebras).
  const brow = (eye: Eye, amount: number, where: -1 | 0 | 1): Delta => (x, y, z) => {
    const d: V3 = [x - eye.c[0], y - eye.c[1], z - eye.c[2]]
    const len = Math.hypot(...d)
    if (len > 3 * eye.R) return null
    const el = Math.asin(clamp01((d[0] * eye.b[0] + d[1] * eye.b[1] + d[2] * eye.b[2]) / len))
    const az = (d[0] * eye.a[0] + d[1] * eye.a[1] + d[2] * eye.a[2]) / len
    // `where`: -1 só a ponta de dentro (perto do focinho), 1 só a de fora, 0 inteira.
    const inner = eye.a[2] > 0 ? az : -az
    const part = where === 0 ? 1 : smooth(0.5 + where * -inner * 1.5)
    const k = smooth((el - eye.top) / 0.25) * (1 - smooth((len / eye.R - 1.6) / 1.2)) * part
    return k > 1e-3 ? [eye.b[0] * amount * k * eye.R, eye.b[1] * amount * k * eye.R, eye.b[2] * amount * k * eye.R] : null
  }
  for (const eye of eyes) {
    moves.push([`browDown${eye.name}`, brow(eye, -0.35 * g, 0)], [`browOuterUp${eye.name}`, brow(eye, 0.3 * g, 1)])
  }
  if (eyes.length) moves.push(['browInnerUp', sum(...eyes.map((eye) => brow(eye, 0.3 * g, -1)))])

  /**
   * Olhar: o globo é esculpido na pele, não dá para girá-lo inteiro. Gira a superfície do globo
   * em torno do centro, inteira no meio da abertura e nada na borda das pálpebras, onde ela está
   * presa. A pupila anda; perto da borda a textura estica.
   * ponytail: morph linear de uma rotação, bom até uns 20°; globo separado se precisar de mais.
   */
  const GAZE = (20 * Math.PI) / 180
  const gaze = (eye: Eye, t: V3): Delta => (x, y, z) => {
    const d: V3 = [x - eye.c[0], y - eye.c[1], z - eye.c[2]]
    const len = Math.hypot(...d)
    const dot = (q: V3) => (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / len
    if (Math.abs(len - eye.R) > 0.08 * eye.R || dot(eye.n) < 0.3) return null
    const el = Math.asin(dot(eye.b))
    const az = Math.atan2(dot(eye.a), dot(eye.n))
    const edge = Math.min(el - eye.bottom, eye.top - el, az - eye.az[0], eye.az[1] - az)
    const w = smooth(edge / (0.35 * Math.min(eye.top - eye.bottom, eye.az[1] - eye.az[0])))
    if (w < 1e-3) return null
    // Eixo n × t: leva o ponto da frente do globo na direção t.
    const k: V3 = [eye.n[1] * t[2] - eye.n[2] * t[1], eye.n[2] * t[0] - eye.n[0] * t[2], eye.n[0] * t[1] - eye.n[1] * t[0]]
    const [cos, sin] = [Math.cos(GAZE * w * g), Math.sin(GAZE * w * g)]
    const kd = k[0] * d[0] + k[1] * d[1] + k[2] * d[2]
    const cr: V3 = [k[1] * d[2] - k[2] * d[1], k[2] * d[0] - k[0] * d[2], k[0] * d[1] - k[1] * d[0]]
    return [0, 1, 2].map((c) => d[c] * (cos - 1) + cr[c] * sin + k[c] * kd * (1 - cos)) as V3
  }
  for (const eye of eyes) {
    // "Para dentro" num olho de lado é para a ponta do focinho.
    const s = eye.a[2] > 0 ? 1 : -1
    const inward: V3 = [eye.a[0] * s, eye.a[1] * s, eye.a[2] * s]
    const neg = (q: V3): V3 => [-q[0], -q[1], -q[2]]
    moves.push([`eyeLookIn${eye.name}`, gaze(eye, inward)], [`eyeLookOut${eye.name}`, gaze(eye, neg(inward))],
      [`eyeLookUp${eye.name}`, gaze(eye, eye.b)], [`eyeLookDown${eye.name}`, gaze(eye, neg(eye.b))])
  }

  /** Cor da pele mais de fora na direção (az, el) do olho; `null` sem textura nem cor por vértice. */
  /** Com `ring`, a pele vista de frente a `ring` raios do meio do olho, na direção `az`: em cara chata (coruja) o raio que sai do meio não a acha. */
  function skinAround(): ((eye: Eye, az: number, el: number, ring?: number) => THREE.Color | null) | null {
    const [uv, tint] = [source.getAttribute('uv'), source.getAttribute('color')]
    const texel = uv ? readTexels(material as THREE.MeshStandardMaterial, 2048) : null
    if (!texel && !tint) return null
    const own = (material as THREE.MeshStandardMaterial).color ?? new THREE.Color(1, 1, 1)
    const first = source.getAttribute('position').count
    const near = new Map(eyes.map((eye) => {
      const c = new THREE.Vector3(...(eye.paint ?? eye).c)
      const list: { ids: number[]; tri: THREE.Triangle; ball: THREE.Sphere }[] = []
      for (let t = 0; t < edit.tri.length; t += 3) {
        const ids = [edit.tri[t], edit.tri[t + 1], edit.tri[t + 2]]
        if (ids.some((i) => i >= first)) continue
        const at = ids.map((i) => new THREE.Vector3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]))
        if (at.every((q) => q.distanceTo(c) > 2.2 * Math.max(eye.R, eye.paint?.R ?? 0))) continue
        list.push({ ids, tri: new THREE.Triangle(at[0], at[1], at[2]), ball: new THREE.Sphere().setFromPoints(at) })
      }
      return [eye.name, list]
    }))
    return (eye, az, el, ring) => {
      const ray = ring
        ? new THREE.Ray(new THREE.Vector3(...[0, 1, 2].map((k) => eye.c[k] + eye.R * (2 * eye.n[k] + ring * (Math.cos(az) * eye.a[k] + Math.sin(az) * eye.b[k]))) as V3), new THREE.Vector3(...eye.n).negate())
        : new THREE.Ray(new THREE.Vector3(...eye.c), new THREE.Vector3(...[0, 1, 2].map((k) =>
          Math.cos(el) * (Math.cos(az) * eye.n[k] + Math.sin(az) * eye.a[k]) + Math.sin(el) * eye.b[k]) as V3))
      let [far, best]: [number, THREE.Color | null] = [0, null]
      const hit = new THREE.Vector3()
      for (const { ids, tri, ball } of near.get(eye.name)!) {
        if (!ray.intersectsSphere(ball) || !ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit)) continue
        const len = hit.distanceTo(ray.origin)
        if (ring ? far && len >= far : len > 2.2 * eye.R || len <= far) continue
        far = len
        const w = tri.getBarycoord(hit, new THREE.Vector3())!.toArray()
        const mix = (f: (i: number) => number) => ids.reduce((sum, i, k) => sum + f(i) * w[k], 0)
        best = texel
          ? new THREE.Color().setRGB(...texel(mix((i) => uv.getX(i)), mix((i) => uv.getY(i))).map((t) => t / 255) as V3, THREE.SRGBColorSpace)
          : new THREE.Color(mix((i) => tint.getX(i)), mix((i) => tint.getY(i)), mix((i) => tint.getZ(i)))
        best.multiply(own)
      }
      return best
    }
  }

  const toLab = (q: THREE.Color): V3 => { const h = q.clone().convertLinearToSRGB(); return lab([h.r * 255, h.g * 255, h.b * 255]) }
  const off = (x: V3, y: V3) => Math.hypot(x[1] - y[1], x[2] - y[2])
  /** A cor mais perto de todas as outras. */
  const midmost = (tones: V3[]) => tones.map((q, k) => [tones.reduce((sum, t) => sum + Math.hypot(q[0] - t[0], off(q, t)), 0), k]).reduce((x, y) => (y[0] < x[0] ? y : x))[1]
  const rimOf = (hide: NonNullable<ReturnType<typeof skinAround>>, eye: Eye) => Array.from({ length: 27 }, (_, k) =>
    hide(eye, eye.az[0] + ((eye.az[1] - eye.az[0]) * (k % 9)) / 8, eye.bottom - 0.05 - 0.05 * Math.floor(k / 9))).filter((q): q is THREE.Color => !!q)

  /** A pele além da beira, quando a beira é de outra cor nos olhos (média deles): aro escuro (ave) ou o próprio globo (kobold).
   *  A pálpebra só com a cor da beira parecia um buraco, ou um olho sem íris. Só claridade diferente é sombra: `null`. */
  function skinBeyond(hide: NonNullable<ReturnType<typeof skinAround>>): THREE.Color | null {
    const reads = eyes.filter((eye) => !eye.paint).map((eye) => {
      const rim = rimOf(hide, eye)
      const out = [0.3, 0.45, 0.6, 0.75, 0.9].flatMap((away) => Array.from({ length: 9 }, (_, k) => [eye.bottom - away, eye.top + away]
        .map((el) => hide(eye, eye.az[0] + ((eye.az[1] - eye.az[0]) * k) / 8, el))).flat()).filter((q): q is THREE.Color => !!q)
      if (out.length < 12) out.push(...Array.from({ length: 36 }, (_, k) => hide(eye, (k * Math.PI) / 6, 0, 1.3 + 0.2 * Math.floor(k / 12))).filter((q): q is THREE.Color => !!q))
      if (!rim.length || out.length < 12) return null
      const [a, b] = [rim, out].map((list) => list[midmost(list.map(toLab))])
      // Beira mais viva que a pele em volta é pele nua de verdade (o amarelo da águia): fica.
      const [rimTone, skinTone] = [toLab(a), toLab(b)]
      return { skin: b, rim: rimTone, gap: off(skinTone, [0, 0, 0]) > off(rimTone, [0, 0, 0]) ? off(rimTone, skinTone) : 0 }
    }).filter((q) => !!q)
    if (!reads.length) return null
    // Beira clara num olho e escura no outro é o globo ou a sombra, e não a pele: as pálpebras sairiam uma de cada cor (coruja).
    const odd = reads.length > 1 && Math.hypot(reads[0].rim[0] - reads[1].rim[0], off(reads[0].rim, reads[1].rim)) > 30
    if (!odd && reads.reduce((sum, q) => sum + q.gap, 0) / reads.length < 12) return null
    return reads.reduce((sum, q) => sum.add(q.skin), new THREE.Color(0, 0, 0)).multiplyScalar(1 / reads.length)
  }

  /** A pele a `away` da beira de baixo do olho. Onde ela já é outra coisa (pena branca além da pele amarela da águia), vale a cor da beira;
   *  se nem a beira parece a pele em volta (`flat`), é o próprio globo, saltado: `null`. */
  function rimSkin(hide: NonNullable<ReturnType<typeof skinAround>>, eye: Eye, flat: THREE.Color, skin: THREE.Color | null): (az: number, away: number, inner: number) => THREE.Color | null {
    const edge = rimOf(hide, eye)
    if (!edge.length) return () => null
    const tones = edge.map(toLab)
    const typical = midmost(tones)
    if (off(tones[typical], toLab(flat)) > 35) return () => null
    if (skin) return (az, away, inner) => {
      const q = hide(eye, az, eye.top + 0.25 + 2 * away)
      const own = q && Math.hypot(toLab(q)[0] - toLab(skin)[0], off(toLab(q), toLab(skin))) < 20 ? q.lerp(skin, 0.4) : skin
      return own.clone().multiplyScalar(0.25 + 0.75 * inner)
    }
    return (az, away) => {
      const q = hide(eye, az, eye.bottom - away)
      if (!q || off(toLab(q), tones[typical]) >= 18) return edge[typical]
      // Um brilho pintado na escama virava um risco solto no meio da pálpebra: a claridade varia, mas pouco.
      const far = Math.abs(toLab(q)[0] - tones[typical][0])
      return far > 9 ? q.lerp(edge[typical], 1 - 9 / far) : q
    }
  }

  /** A pele de verdade logo abaixo do olho, vista de frente, que cobre as duas pálpebras: numa cor só elas pareciam de plástico, e a
   *  média de um pelo malhado é cinza. Um quadro por olho, lado a lado. `null` se quase não há pele ali. */
  function lidHide(look: NonNullable<ReturnType<typeof skinAround>>): { map: THREE.DataTexture; brink: number[] } | null {
    const [W, H] = [64, 48]
    const px = new Uint8Array(W * eyes.length * H * 4).fill(255)
    let seen = 1
    const brink: number[] = []
    eyes.forEach((ball, e) => {
      const eye = { ...ball, ...ball.paint }
      const read = Array.from({ length: W * H }, (_, i) => {
        const [x, y] = [(1.8 * (i % W)) / (W - 1) - 0.9, -1.15 - (0.8 * Math.floor(i / W)) / (H - 1)]
        return look(eye, Math.atan2(y, x), 0, Math.hypot(x, y))
      })
      seen = Math.min(seen, read.filter(Boolean).length / read.length)
      // Onde não havia pele, a do outro lado do olho; se nem lá, a do ponto lido mais perto.
      const spots = read.map((q, i) => q ?? read[Math.floor(i / W) * W + W - 1 - (i % W)])
      const found = spots.flatMap((q, i) => (q ? [i] : []))
      for (const i of found) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [x, y] = [(i % W) + dx, Math.floor(i / W) + dy]
        if (x < 0 || y < 0 || x >= W || y >= H || spots[y * W + x]) continue
        spots[y * W + x] = spots[i]
        found.push(y * W + x)
      }
      // Pelo claro logo abaixo de um olho de contorno escuro (lobo): fechado, parecia cego. Fica no meio do caminho até a média em volta.
      const light = (q: THREE.Color) => 0.21 * q.r + 0.72 * q.g + 0.07 * q.b
      const own = found.reduce((sum, i) => sum + light(spots[i]!), 0) / (found.length || 1)
      const dim = ball.paint ? Math.min(1, Math.sqrt(light(ball.paint.color) / (own || 1))) : 1
      // O contorno escuro do olho continua na pálpebra: sem isso ela era um disco claro recortado (lobo). A que já é escura fica como está (bronze).
      const ring = Array.from({ length: 24 }, (_, k) => look(eye, (k * Math.PI) / 12, 0, 1.04)).filter((q): q is THREE.Color => !!q).map(light).sort((x, y) => x - y)
      brink.push(ball.paint && ring.length ? Math.min(1, Math.max(0.04, ring[ring.length >> 1]) / (own * dim || 1)) : 1)
      spots.forEach((_, i) => {
        const sum = new THREE.Color(0, 0, 0)
        for (const y of [-1, 0, 1]) for (const x of [-1, 0, 1]) {
          const [a, b] = [Math.min(W - 1, Math.max(0, (i % W) + x)), Math.min(H - 1, Math.max(0, Math.floor(i / W) + y))]
          if (spots[b * W + a]) sum.add(spots[b * W + a]!.clone().multiplyScalar(dim / 9))
        }
        const at = (Math.floor(i / W) * W * eyes.length + e * W + (i % W)) * 4
        sum.convertLinearToSRGB().toArray().forEach((q, k) => { px[at + k] = 255 * Math.min(1, q) })
      })
    })
    if (seen < 0.6) return null
    const map = new THREE.DataTexture(px, W * eyes.length, H)
    map.colorSpace = THREE.SRGBColorSpace
    map.magFilter = THREE.LinearFilter
    map.minFilter = THREE.LinearMipmapLinearFilter
    map.generateMipmaps = true
    map.needsUpdate = true
    return { map, brink }
  }

  /** A pele em volta de cada olho pintado, com o olho tapado por ela: a pele de cima e a de baixo dobram para dentro da abertura, como numa
   *  pálpebra de verdade. A pálpebra lê o ponto onde ela para, então na beira a cor é a da pele ali, sem recorte. `null` sem textura ou com pouca pele. */
  function lidSkin(): { map: THREE.DataTexture; at: (e: number, az: number, el: number) => [number, number] } | null {
    // Escama tem o seu jeito (`tautSkin`). No pelo a beira escura é do próprio bicho: clareada, a pálpebra do lobo parecia um olho aberto.
    const scaly = opts.eyeOptions?.lowerLid !== undefined
    const AROUND_EYE = [0.05, 0.1, 0.2, 0.3]
    const uv = source.getAttribute('uv')
    const texel = uv ? readTexels(material as THREE.MeshStandardMaterial, 2048) : null
    if (!texel || !eyes.every((eye) => eye.paint)) return null
    const [N, WIDE] = [192, 1.9] // pontos de lado, e até quantos raios do meio do olho, vistos de frente
    const own = ((material as THREE.MeshStandardMaterial).color ?? new THREE.Color(1, 1, 1)).clone().convertLinearToSRGB().toArray()
    const px = new Uint8Array(N * eyes.length * N * 4).fill(255)
    const first = source.getAttribute('position').count
    const spotOf = (k: number) => ((k + 0.5) / N) * 2 * WIDE - WIDE
    const cellOf = (q: number) => ((q + WIDE) / (2 * WIDE)) * N - 0.5
    /** Um ponto da pele, em ângulos do olho, visto de frente e em raios dele. */
    const facing = (p: Paint, az: number, el: number): [number, number] => {
      const r = p.skin(az, el) / p.R
      return [r * Math.cos(el) * Math.sin(az), r * Math.sin(el)]
    }
    /** Claridade da pele rente a cada olho; vale a menor, senão um olho fechado fica claro e o outro escuro (lobo). */
    const calms: number[] = []
    const fills: (() => void)[] = []
    for (const [e, eye] of eyes.entries()) {
      const p = eye.paint!
      const far = new Float32Array(N * N).fill(-Infinity)
      const hue = new Float32Array(N * N * 3)
      for (let t = 0; t < edit.tri.length; t += 3) {
        const ids = [edit.tri[t], edit.tri[t + 1], edit.tri[t + 2]]
        if (ids.some((i) => i >= first)) continue
        const at = ids.map((i) => {
          const d = [0, 1, 2].map((k) => P[i * 3 + k] - p.c[k])
          const dot = (q: V3) => d[0] * q[0] + d[1] * q[1] + d[2] * q[2]
          return [cellOf(dot(p.a) / p.R), cellOf(dot(p.b) / p.R), dot(p.n), Math.hypot(...d)]
        })
        if (at.some((q) => q[3] > 3 * p.R || q[2] <= -p.R)) continue
        const [A, B, C] = at
        const area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0])
        if (Math.abs(area) < 1e-9) continue
        const [x0, x1, y0, y1] = [0, 1].flatMap((k) => [Math.max(0, Math.ceil(Math.min(A[k], B[k], C[k]))), Math.min(N - 1, Math.floor(Math.max(A[k], B[k], C[k])))])
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const v = ((x - A[0]) * (C[1] - A[1]) - (y - A[1]) * (C[0] - A[0])) / area
          const w = ((B[0] - A[0]) * (y - A[1]) - (B[1] - A[1]) * (x - A[0])) / area
          const u = 1 - v - w
          if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue
          const len = u * A[2] + v * B[2] + w * C[2]
          if (len <= far[y * N + x]) continue
          far[y * N + x] = len
          hue.set(texel(...([0, 1].map((k) => u * uv.getComponent(ids[0], k) + v * uv.getComponent(ids[1], k) + w * uv.getComponent(ids[2], k)) as [number, number])), (y * N + x) * 3)
        }
      }
      /** Beira da abertura naquela coluna; fora do olho, `null`. */
      const line = Array.from({ length: 65 }, (_, k) => {
        const az = p.az[0] + ((p.az[1] - p.az[0]) * k) / 64
        const [low, high] = p.edge(az).map((el) => facing(p, az, el))
        // Em volta do globo esculpido há um aro da cor do olho (kobold): a pele começa depois dele.
        const ring = p.socket ? 0.25 : 0.03
        return [(low[0] + high[0]) / 2, low[1] - ring, high[1] + ring]
      })
      const rim = Array.from({ length: N }, (_, x) => {
        const k = line.findIndex((q) => q[0] > spotOf(x))
        return k > 0 ? line[k].slice(1) : null
      })
      const skin: number[] = []
      const from = new Int32Array(N * N).fill(-1)
      // O aro da cor do olho passa da folga de um lado só (kobold de D&D): ali a pálpebra saía com uma meia-lua verde. Perto da
      // abertura, o que tem a cor do globo não é pele; se a pele mais longe também tem (dragão dourado), a cor não separa nada.
      const mid = line[32]
      const [cx, cy, ry] = [mid[0], (mid[1] + mid[2]) / 2, (mid[2] - mid[1]) / 2]
      const rx = (line[64][0] - line[0][0]) / 2
      const away = (k: number) => Math.hypot((spotOf(k % N) - cx) / rx, (spotOf(Math.floor(k / N)) - cy) / ry)
      const shade = (k: number) => lab([hue[k * 3], hue[k * 3 + 1], hue[k * 3 + 2]])
      const seen = p.socket ? [...far.keys()].filter((k) => far[k] > -Infinity) : []
      const ball = seen.filter((k) => away(k) < 0.6).map(shade)
      const iris = [1, 2].map((c) => ball.map((q) => q[c]).sort((a, b) => a - b)[ball.length >> 1] ?? 0)
      const vivid = Math.hypot(...iris)
      const like = (k: number) => { const q = shade(k); const own = Math.hypot(q[1], q[2]); return own > 0.3 * vivid && q[1] * iris[0] + q[2] * iris[1] > 0.9 * own * vivid }
      const outer = seen.filter((k) => away(k) > 1.6)
      const ringed = vivid > 15 && outer.filter(like).length < 0.2 * outer.length
      for (let k = 0; k < N * N; k++) {
        const [q, el] = [rim[k % N], spotOf(Math.floor(k / N))]
        if (far[k] > -Infinity && !(q && el > q[0] && el < q[1]) && !(ringed && away(k) < 1.6 && like(k))) { from[k] = k; skin.push(k) }
      }
      if (skin.length < 0.12 * N * N) return null
      const [left, right] = [line[0][0], line[64][0]]
      /** Quanto o ponto está para dentro da beira da abertura, por cima, por baixo ou pelos cantos. */
      const under = (x: number, el: number) => {
        const q = rim[x] ?? rim[Math.round(cellOf(spotOf(x) < left ? left : right)) + (spotOf(x) < left ? 1 : -1)]
        return q ? Math.min(el - q[0], q[1] - el, spotOf(x) - left, right - spotOf(x)) : -9
      }
      const cover = scaly ? tautSkin(skin, hue, (k) => under(k % N, spotOf(Math.floor(k / N))) > -3.5 * SHADE, N) : null
      const base = Math.min(...line.map((q) => q[1])) - SHADE
      const band = Math.min(1, base + WIDE - 0.1)
      // Buraco na pele em volta: vale o ponto lido mais perto.
      for (const k of skin) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [x, y] = [(k % N) + dx, Math.floor(k / N) + dy]
        if (x < 0 || y < 0 || x >= N || y >= N || from[y * N + x] >= 0) continue
        from[y * N + x] = from[k]
        skin.push(y * N + x)
      }
      const read = (x: number, el: number, c: number) => {
        const y = Math.max(0, Math.min(N - 1.001, cellOf(el)))
        const [k, f] = [Math.floor(y) * N + x, y % 1]
        return hue[from[k] * 3 + c] * (1 - f) + hue[from[k + N] * 3 + c] * f
      }
      // Grão da pele (escama, pelo): a claridade de cada ponto sobre a média em volta. Esticada para cobrir o olho, a pele perdia o grão e a pálpebra parecia um ovo liso.
      const bright = Float32Array.from({ length: N * N }, (_, k) => hue[from[k] * 3] * 0.3 + hue[from[k] * 3 + 1] * 0.59 + hue[from[k] * 3 + 2] * 0.11)
      const total = new Float64Array((N + 1) * (N + 1))
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) total[(y + 1) * (N + 1) + x + 1] = bright[y * N + x] + total[y * (N + 1) + x + 1] + total[(y + 1) * (N + 1) + x] - total[y * (N + 1) + x]
      const grain = (x: number, el: number) => {
        const y = Math.max(0, Math.min(N - 1, Math.round(cellOf(el))))
        const [x0, x1, y0, y1] = [Math.max(0, x - 6), Math.min(N, x + 7), Math.max(0, y - 6), Math.min(N, y + 7)]
        const mean = (total[y1 * (N + 1) + x1] - total[y0 * (N + 1) + x1] - total[y1 * (N + 1) + x0] + total[y0 * (N + 1) + x0]) / ((x1 - x0) * (y1 - y0))
        return Math.min(scaly ? 1.7 : 1.35, Math.max(scaly ? 0.5 : 0.72, (bright[y * N + x] + 4) / (mean + 4)))
      }
      const brink = rim.flatMap((q, x) => (q ? AROUND_EYE.flatMap((d) => [q[0] - d, q[1] + d]).map((el) => read(x, el, 0) * 0.3 + read(x, el, 1) * 0.59 + read(x, el, 2) * 0.11) : [])).sort((a, b) => a - b)
      // Cor comum da pele rente ao olho: mediana de cada canal nas mesmas linhas do `brink`.
      const near = rim.flatMap((q, x) => (q ? AROUND_EYE.flatMap((d) => [q[0] - d, q[1] + d]).map((el) => [0, 1, 2].map((c) => read(x, el, c))) : []))
      const typical = [0, 1, 2].map((c) => near.map((q) => q[c]).sort((a, b) => a - b)[near.length >> 1] ?? 128)
      // Pelo listrado (tigre): canal por canal, a mediana de laranja, branco e preto dá um verde que o bicho não tem. No oval vale um ponto de verdade.
      const gap = (q: number[]) => Math.hypot(...q.map((c, k) => c - typical[k]))
      const common = !eye.oval || !near.length ? typical : near.reduce((x, y) => (gap(y) < gap(x) ? y : x))
      const commonLight = Math.max(1, common[0] * 0.3 + common[1] * 0.59 + common[2] * 0.11)
      calms.push(brink[brink.length >> 1] ?? 255)
      // Pele escura só em volta de um dos olhos (lagarto, 28 contra 88) não vale para o outro: nos demais o menor é 0,64 do maior.
      fills.push(() => { const low = Math.min(...calms); const calm = low < 0.5 * calms[e] ? calms[e] : low; for (let k = 0; k < N * N; k++) {
        const [x, el] = [k % N, spotOf(Math.floor(k / N))]
        const q = rim[x]
        const inside = q && el > q[0] && el < q[1]
        const w = inside ? smooth(((el - q[0]) / (q[1] - q[0]) - 0.15) / 0.4) : 0
        const deepIn = cover ? under(x, el) + SHADE : -1
        if (cover && deepIn > 0) {
          const [mix, skinTone] = [smooth(deepIn / SHADE), cover(x, cellOf(el))]
          // Escamas copiadas sem entortar, da faixa logo abaixo do olho, indo e voltando.
          const scale = grain(x, base - band + Math.abs(band - (Math.max(0, el - base) % (2 * band))))
          // Dobra em volta do globo: sem sombra na beira e claridade no meio, a pálpebra parecia um disco colado na órbita.
          const inward = deepIn - SHADE
          const fold = (1 - 0.3 * Math.exp(-(((inward + 0.02) / 0.13) ** 2))) * (1 + 0.15 * smooth(inward / 0.5))
          for (let c = 0; c < 3; c++) px[((k - x) * eyes.length + e * N + x) * 4 + c] = Math.min(255, fold * own[c] * ((1 - mix) * read(x, el, c) + mix * skinTone[c] * scale))
          continue
        }
        // Metade do caminho: o reflexo inteiro trazia a crista da sobrancelha para o meio da pálpebra.
        const tone = [0, 1, 2].map((c) => (inside ? (1 - w) * read(x, q[0] - 0.5 * (el - q[0]), c) + w * read(x, q[1] + 0.5 * (q[1] - el), c) : read(x, el, c)))
        const light = tone[0] * 0.3 + tone[1] * 0.59 + tone[2] * 0.11
        const dim = !inside ? 1 : light > calm ? (calm + 0.3 * (light - calm)) / light : 1
        // Espinho azul da sobrancelha riscava a pálpebra (dragão vermelho): longe da beira, matiz estranho cede à cor comum, na mesma claridade.
        if (inside) {
          const plain = common.map((c) => (c * light) / commonLight)
          const odd = Math.hypot(...tone.map((c, k) => c - plain[k])) / Math.max(20, light)
          const pull = smooth((odd - 0.1) / 0.3) * smooth(Math.min(el - q[0], q[1] - el) / (0.2 * (q[1] - q[0])))
          for (let c = 0; c < 3; c++) tone[c] += pull * (plain[c] - tone[c])
          // Em tamanho natural, indo e voltando na faixa logo abaixo do olho.
          const deep = (el - q[0]) % (2 * GRAIN_BAND)
          const scale = 1 + smooth(Math.min(el - q[0], q[1] - el) / 0.15) * (grain(x, q[0] - 0.04 - (deep < GRAIN_BAND ? deep : 2 * GRAIN_BAND - deep)) - 1)
          for (let c = 0; c < 3; c++) tone[c] = Math.min(255, tone[c] * scale)
        }
        for (let c = 0; c < 3; c++) px[((k - x) * eyes.length + e * N + x) * 4 + c] = own[c] * dim * tone[c]
      } })
    }
    fills.forEach((fill) => fill())
    const map = new THREE.DataTexture(px, N * eyes.length, N)
    map.colorSpace = THREE.SRGBColorSpace
    map.magFilter = THREE.LinearFilter
    map.minFilter = THREE.LinearMipmapLinearFilter
    map.generateMipmaps = true
    map.needsUpdate = true
    return { map, at: (e, az, el) => { const [x, y] = facing(eyes[e].paint!, az, el); return [(e + (x + WIDE) / (2 * WIDE)) / eyes.length, (y + WIDE) / (2 * WIDE)] } }
  }

  /** Para onde a pele em volta da abertura aponta, junto de um ponto da pálpebra, e quanto ela manda ali: tudo na beira, nada no miolo. */
  function skinTilt(p: Paint): (d: V3) => { tilt: THREE.Vector3; share: number } | null {
    const facing = source.getAttribute('normal')
    if (!facing) return () => null
    const angles = (d: V3) => {
      const [x, y, z] = [p.a, p.b, p.n].map((q) => d[0] * q[0] + d[1] * q[1] + d[2] * q[2])
      return [Math.atan2(x, z), Math.asin(Math.max(-1, Math.min(1, y / (Math.hypot(...d) || 1))))]
    }
    /** Quanto o ponto está para dentro da abertura, em ângulo. */
    const under = (az: number, el: number) => {
      const [low, high] = p.edge(Math.max(p.az[0], Math.min(p.az[1], az)))
      return Math.min(el - low, high - el, az - p.az[0], p.az[1] - az)
    }
    const skin: number[][] = []
    for (let i = 0; i < facing.count; i++) {
      const d = [0, 1, 2].map((k) => P[i * 3 + k] - p.c[k]) as V3
      if (Math.hypot(...d) > 2 * p.R) continue
      const [az, el] = angles(d)
      const deep = under(az, el)
      // Só o que se vê: a parte do globo escondida dentro da cabeça não é pele.
      if (deep < -0.05 && deep > -0.5 && Math.hypot(...d) > 0.97 * p.skin(az, el)) skin.push([az, el, facing.getX(i), facing.getY(i), facing.getZ(i)])
    }
    return (d) => {
      const [az, el] = angles(d)
      const share = 0.8 * (1 - smooth(under(az, el) / 0.45)) // inteira, a luz rasante no relevo soltava pontinhos brancos na beira
      if (share <= 0) return null
      const tilt = new THREE.Vector3()
      for (const q of skin) tilt.addScaledVector(new THREE.Vector3(q[2], q[3], q[4]), Math.exp(-((q[0] - az) ** 2 + (q[1] - el) ** 2) / 0.03))
      return tilt.length() > 1e-9 ? { tilt: tilt.normalize(), share } : null
    }
  }

  /** Membrana do olho: rente à pintura, por baixo das pálpebras, com a borda enterrada na pele. */
  function buildFilm(paints: Paint[]): Film {
    const [ROWS, COLS, OVER] = [14, 20, 0.15]
    const [position, normal, film, index]: number[][] = [[], [], [], []]
    paints.forEach((p, e) => {
      const from = (az: number, el: number) => [0, 1, 2].map((k) => Math.cos(el) * (Math.cos(az) * p.n[k] + Math.sin(az) * p.a[k]) + Math.sin(el) * p.b[k])
      const inner = Math.abs(p.c[0] + p.R * from(p.az[0], 0)[0]) < Math.abs(p.c[0] + p.R * from(p.az[1], 0)[0])
      const base = position.length / 3
      for (let j = 0; j <= ROWS; j++) for (let k = 0; k <= COLS; k++) {
        const az = p.az[0] - OVER + ((p.az[1] - p.az[0] + 2 * OVER) * k) / COLS
        const [low, high] = p.edge(Math.max(p.az[0], Math.min(p.az[1], az)))
        const el = low - OVER + ((high - low + 2 * OVER) * j) / ROWS
        const out = Math.max(0, low - el, el - high, p.az[0] - az, az - p.az[1])
        const d = from(az, el)
        const r = p.skin(az, el) + (0.024 - 0.5 * out) * p.R
        position.push(...toMesh(p.c[0] + r * d[0], p.c[1] + r * d[1], p.c[2] + r * d[2]))
        normal.push(...new THREE.Vector3(...turn(d[0], d[1], d[2])).normalize().toArray())
        const f = (az - p.az[0]) / (p.az[1] - p.az[0])
        film.push(inner ? f : 1 - f, (2 * (el - low)) / (high - low || 1) - 1, e)
        if (j < ROWS && k < COLS) { const q = base + j * (COLS + 1) + k; index.push(q, q + 1, q + COLS + 1, q + 1, q + COLS + 2, q + COLS + 1) }
      }
    })
    const color = skinColor(material as THREE.MeshStandardMaterial, source, around).clone().lerp(new THREE.Color(0.4, 0.42, 0.38), 0.5)
    return { position: Float32Array.from(position), normal: Float32Array.from(normal), film: Float32Array.from(film), index: Uint16Array.from(index), color: color.toArray(), rise: opts.eyeOptions?.lowerLid ?? 0.2 }
  }

  /** Pálpebras: duas cascas sobre o globo; a de cima desce a maior parte, a de baixo sobe o resto. */
  function buildLids(): THREE.Mesh {
    /** Quanto do olho a pálpebra de baixo sobe: no réptil é ela que fecha a maior parte. */
    const rise = opts.eyeOptions?.lowerLid ?? 0.2
    const [ROWS, COLS] = eyes.some((eye) => eye.paint) ? [10, 24] : [16, 32]
    const look = skinAround()
    const hide = eyes.some((eye) => !eye.paint) ? look : null
    const uvs: number[] = []
    const flat = eyes.find((eye) => eye.paint)?.paint!.color ?? skinColor(material as THREE.MeshStandardMaterial, source, around)
    const beyond = hide && skinBeyond(hide)
    const strips = new Map(eyes.map((eye) => [eye, hide && !eye.paint ? rimSkin(hide, eye, flat, beyond) : null]))
    // Olho redondo com beira de cor boa fica com ela: a pele mais abaixo é pena branca na águia, e de uma cor em cada olho no kobold.
    // Se um precisa da pele, os dois usam: um de cada jeito chama mais atenção que os dois lisos.
    const bare = eyes.some((eye) => eye.paint || !strips.get(eye)?.((eye.az[0] + eye.az[1]) / 2, 0.1, 1))
    const fit = plain ? null : lidSkin()
    const pelt = !fit && !plain && look && bare ? lidHide(look) : null
    /** Cor de cada vértice: a pele rente ao olho, dobrada para dentro como uma pálpebra de verdade. */
    const tint: (THREE.Color | null)[] = []
    const at: number[] = []
    const index: number[] = []
    const shut = new Map<string, number[]>()
    for (const ball of eyes) {
      const eye = { ...ball, ...ball.paint }
      const gap = eye.top - eye.bottom
      // Um vértice vai em linha reta da margem até o lugar: o raio folgado evita que o caminho
      // corte o globo no meio do piscar.
      const Rl = eye.R * Math.min(1.16, 1.04 / Math.cos(gap / 2))
      const spot = (az: number, el: number, r = Rl): V3 => [0, 1, 2].map((k) =>
        eye.c[k] + r * (Math.cos(el) * (Math.cos(az) * eye.n[k] + Math.sin(az) * eye.a[k]) + Math.sin(el) * eye.b[k])) as V3
      const base0 = at.length / 3
      /** Vai e volta na faixa lida, sem emenda. */
      const grainAt = (f: number, deep: number) => [(eyes.indexOf(ball) + 0.02 + 0.96 * f) / eyes.length, 1 - Math.abs(1 - ((deep / PELT_BAND) % 2))]
      const move: number[] = []
      /** Folha que sai da beira da pintura e desce (ou sobe) rente à pele. */
      const drawnSheet = (paint: Paint, upper: boolean) => {
        const [from, to]: V3[][] = [[], []]
        const dye: THREE.Color[] = []
        for (let j = 0; j <= ROWS; j++) for (let k = 0; k <= COLS; k++) {
          const over = fit ? 0.15 : 0 // passa da beira, por baixo da pele: quem recorta a pálpebra é a própria pele
          const az = paint.az[0] - over + ((paint.az[1] - paint.az[0] + 2 * over) * k) / COLS
          const [low, high] = paint.edge(az).map((q, i) => q + (i ? over : -over))
          // As duas se encontram perto da beira de baixo, uma um pouco por cima da outra.
          const [start, end] = upper ? [high, low + (rise - 0.04) * (high - low)] : [low, low + rise * (high - low)]
          const el = start + ((end - start) * j) / ROWS
          from.push(spot(az, start, paint.skin(az, start) + 0.02 * eye.R))
          const sunk = fit ? smooth(Math.min(j / 2, k / 2, (COLS - k) / 2) / 1) : 1
          to.push(spot(az, el, paint.skin(az, el) + ((upper ? 0.04 : 0.03) * sunk - 0.06 * (1 - sunk)) * eye.R))
          // Linha escura onde a de cima encontra a de baixo.
          uvs.push(...fit?.at(eyes.indexOf(ball), az, el) ?? grainAt((az - paint.az[0]) / (paint.az[1] - paint.az[0]), Math.abs(el - start)))
          const inside = smooth((1 - Math.abs((2 * k) / COLS - 1)) / 0.6) * smooth(Math.abs(el - start) / (0.45 * (high - low)))
          dye.push(fit ? new THREE.Color(1, 1, 1).multiplyScalar(upper && j === ROWS ? 0.15 : j === ROWS - (upper ? 1 : 0) ? 0.75 : 1) : ((pelt && new THREE.Color(1, 1, 1).multiplyScalar(pelt.brink[eyes.indexOf(ball)] ** (1 - 0.25 * inside))) ?? paint.fold?.(az, el) ?? paint.color.clone()).multiplyScalar(upper && j > ROWS - 2 && (pelt || paint.fold) ? 0.35 : 1))
        }
        // O morph anda em reta e a pele é redonda: a partida, uma linha sem área, sobe o que faltar no caminho.
        for (let k = 0; k <= COLS; k++) {
          let lack = 0
          for (let j = 1; j <= ROWS; j++) for (const t of [0.2, 0.4, 0.6, 0.8]) {
            const i = j * (COLS + 1) + k
            const d = [0, 1, 2].map((x) => from[i][x] + (to[i][x] - from[i][x]) * t - eye.c[x])
            const dot = (q: V3) => d[0] * q[0] + d[1] * q[1] + d[2] * q[2]
            const len = Math.hypot(...d)
            lack = Math.max(lack, Math.min(0.4 * eye.R, (paint.skin(Math.atan2(dot(eye.a), dot(eye.n)), Math.asin(dot(eye.b) / len)) + 0.02 * eye.R - len) / (1 - t)))
          }
          for (let j = 0; j <= ROWS; j++) {
            const i = j * (COLS + 1) + k
            const d = from[i].map((q, x) => q - eye.c[x])
            const len = Math.hypot(...d)
            from[i] = from[i].map((q, x) => q + (d[x] / len) * lack) as V3
          }
        }
        from.forEach((q, i) => { at.push(...q); tint.push(dye[i]); const end = i <= COLS && !fit ? q : to[i]; move.push(end[0] - q[0], end[1] - q[1], end[2] - q[2]) })
      }
      const strip = pelt ? null : strips.get(ball) ?? null
      // [margem de onde sai, fração do caminho que percorre (negativa: sobe)]
      for (const [edge, share] of [[eye.top + 0.06, 0.92 - rise], [eye.bottom - 0.06, -0.13 - rise]]) {
      const base = at.length / 3
      if (eye.paint) drawnSheet(eye.paint, share > 0)
      else for (let j = 0; j <= ROWS; j++) {
        for (let k = 0; k <= COLS; k++) {
          const f = k / COLS
          const az = eye.az[0] - 0.4 + (eye.az[1] - eye.az[0] + 0.8) * f
          // Lente: nos cantos do olho a pálpebra quase não anda.
          const travel = (gap + 0.25) * (1 - 0.9 * (2 * f - 1) ** 10)
          const r = share < 0 ? 1.02 * Rl : Rl // a de baixo por cima: na mesma altura as duas se misturavam no encontro
          const open = spot(az, edge, r)
          const closed = spot(az, edge - (share * travel * j) / ROWS, r)
          at.push(...open)
          move.push(closed[0] - open[0], closed[1] - open[1], closed[2] - open[2])
          // As duas usam a pele de baixo (acima é sobrancelha ou crista, de outra cor), indo e voltando na faixa rente ao olho.
          const deep = (Math.abs(share) * travel * j) / ROWS
          // Miolo da folha: longe dos cantos, da margem e da linha do encontro (a folha de baixo fica por cima).
          const inner = smooth((1 - Math.abs(2 * f - 1)) / 0.45) * smooth(deep / 0.25) * (share < 0 ? smooth((ROWS - j) / 2.5) : 1)
          uvs.push(...grainAt(f, deep))
          tint.push(pelt ? new THREE.Color(1, 1, 1) : strip && strip(az, 0.05 + 0.3 - Math.abs((deep % 0.6) - 0.3), inner))
        }
      }
      for (let j = 0; j < ROWS; j++) for (let k = 0; k < COLS; k++) {
        const q = base + j * (COLS + 1) + k
        index.push(q, q + COLS + 1, q + 1, q + 1, q + COLS + 1, q + COLS + 2)
      }
      // A frente dos triângulos tem de ficar para fora do globo (a pele costuma ter uma face só).
      const mid = COLS + 1 + (COLS >> 1)
      const [p0, p1, p2] = [mid, mid + COLS + 1, mid + 1].map((q) => [0, 1, 2].map((k) => at[(base + q) * 3 + k] + move[(base - base0 + q) * 3 + k]))
      const e1 = [0, 1, 2].map((k) => p1[k] - p0[k])
      const e2 = [0, 1, 2].map((k) => p2[k] - p0[k])
      const face = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
      const outward = face[0] * eye.n[0] + face[1] * eye.n[1] + face[2] * eye.n[2] > 0
      if (outward === m.mirrored) for (let t = index.length - ROWS * COLS * 6; t < index.length; t += 3) [index[t + 1], index[t + 2]] = [index[t + 2], index[t + 1]]
      }
      const full = new Array<number>(0)
      full.length = base0 * 3
      full.fill(0)
      shut.set(eye.name, [...full, ...move])
    }
    const count = at.length / 3
    const geo = new THREE.BufferGeometry()
    const out = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) out.set(toMesh(at[i * 3], at[i * 3 + 1], at[i * 3 + 2]), i * 3)
    geo.setAttribute('position', new THREE.BufferAttribute(out, 3))
    geo.setIndex(index)
    // A normal vale para a pálpebra fechada (aberta ela não tem área): aponta para fora do globo.
    const normal = new Float32Array(count * 3)
    eyes.forEach((ball, e) => {
      const eye = { ...ball, ...ball.paint }
      const per = 2 * (ROWS + 1) * (COLS + 1)
      const skin = fit && ball.paint ? skinTilt(ball.paint) : null
      for (let i = e * per; i < (e + 1) * per; i++) {
        const d = [0, 1, 2].map((k) => at[i * 3 + k] + shut.get(eye.name)![i * 3 + k] - eye.c[k])
        const out = new THREE.Vector3(...turn(d[0], d[1], d[2])).normalize()
        // Na beira a luz é a da pele vizinha: com a de uma bola, a claridade quebrava no contorno e a pálpebra parecia um ovo encaixado.
        const near = skin?.(d as V3)
        if (near) out.lerp(near.tilt, near.share).normalize()
        normal.set(out.toArray(), i * 3)
      }
    })
    geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3))
    geo.morphTargetsRelative = true
    geo.morphAttributes.position = eyes.flatMap((eye) => [['eyeBlink', 1, 1], ['eyeSquint', 0, 0.5]].map(([name, above, below]) => {
      const d = shut.get(eye.name)!
      const attr = new THREE.BufferAttribute(new Float32Array(count * 3), 3)
      // Olho apertado (riso): só a de baixo sobe, empurrada pela bochecha. Um pedaço da de cima aparecia como um arco solto sobre o olho;
      // no olho pintado a de baixo também não, que a bochecha do sorriso a atravessa e sobrava um risco.
      const sheet = (ROWS + 1) * (COLS + 1)
      for (let i = 0; i < count; i++) {
        const amount = +(Math.floor(i / sheet) % 2 ? (eye.paint ? above : below) : above)
        if (d[i * 3] !== undefined) attr.setXYZ(i, ...turn(d[i * 3] * amount, d[i * 3 + 1] * amount, d[i * 3 + 2] * amount))
      }
      attr.name = `${name}${eye.name}`
      return attr
    }))
    const varied = !!fit || !!pelt || !!hide || eyes.some((eye) => eye.paint?.fold)
    if (varied) geo.setAttribute('color', new THREE.BufferAttribute(Float32Array.from(tint.flatMap((q) => (q ?? flat).toArray())), 3))
    if (fit || pelt) geo.setAttribute('uv', new THREE.BufferAttribute(Float32Array.from(uvs), 2))
    const lidMesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: varied ? 0xffffff : flat, map: fit?.map ?? pelt?.map ?? null, bumpMap: fit?.map ?? null, bumpScale: opts.eyeOptions?.lowerLid ? 2 : 1.5, vertexColors: varied, roughness: opts.eyeOptions?.lowerLid ? 0.55 : 0.8, metalness: 0 }))
    lidMesh.name = lidName
    lidMesh.updateMorphTargets()
    return lidMesh
  }

  /** O abrir da boca que já veio aberta, depois de fechada em repouso. */
  let reopen: Float32Array | null = null
  const shade = gap && throatDark(gap, P, n)
  if (gap) {
    const angle = (y: number) => Math.atan2(y, gap.front(0) + HINGE_BACK)
    const shut = angle(gap.upper(0)) - angle(gap.lower(0))
    const lift = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      const d = lower[i] > 0 ? open(-shut)(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], true) : null
      if (d) lift.set(d.map((q) => q * lower[i]), i * 3)
    }
    reopen = shutMouth(gap, P, lift, lower, shut / (gape * g))
  }
  const morphs = moves.map(([name, move]) => {
    const position = new Float32Array(n * 3)
    if (name === 'jawOpen' && reopen) {
      for (let i = 0; i < n; i++) position.set(turn(reopen[i * 3], reopen[i * 3 + 1], reopen[i * 3 + 2]), i * 3)
      return { name, position }
    }
    for (let i = 0; i < n; i++) {
      const at: V3 = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]
      const k = lower[i]
      const [up, down] = [k < 1 ? move(...at, false) : null, k > 0 ? move(...at, true) : null]
      if (!up && !down) continue
      const d = [0, 1, 2].map((c) => (up?.[c] ?? 0) * (1 - k) + (down?.[c] ?? 0) * k)
      position.set(turn(d[0], d[1], d[2]), i * 3)
    }
    return { name, position }
  })
  morphs.push({ name: 'tongueOut', position: new Float32Array(n * 3) })
  const lids = eyes.length && opts.eyes ? buildLids() : null
  // Só no réptil: num gato sadio a terceira pálpebra não aparece.
  if (lids && opts.eyeOptions?.lowerLid !== undefined && eyes.length === 2 && eyes.every((eye) => eye.paint)) filmOf.set(lids.geometry, buildFilm(eyes.map((eye) => eye.paint!)))
  const names = [...morphs.map((q) => q.name), ...(lids ? eyes : []).flatMap((eye) => [`eyeBlink${eye.name}`, `eyeSquint${eye.name}`])]
  const geometry = edit.toGeometry(toMesh, morphs, new Float32Array(n * 3), n)
  if (!source.getAttribute('normal')) geometry.computeVertexNormals()
  // Escama nítida de um lado e borrada do outro: o lado bom empresta o grão. No pelo não: lá quem cobre a pintura são os fios.
  const texelFine = opts.eyeOptions?.lowerLid !== undefined && source.getAttribute('uv') ? readTexels(material as THREE.MeshStandardMaterial, 1024) : null
  // Nuca, pescoço e roupa ficam de fora: a câmera quase não os vê, e eram a maior parte da conta.
  const back = Math.min(...eyes.map((eye) => eye.c[2])) - 0.8 * eyeSpan
  const lent = texelFine && twinSkin(geometry, toFace, (p) => p[2] < back || p[1] < -0.9 || eyes.some((eye) => Math.hypot(...p.map((q, k) => q - (eye.paint?.c ?? eye.c)[k])) < 1.35 * (eye.paint?.R ?? eye.R)), texelFine)
  if (lent) grainOf.set(geometry, lent)

  // ── Interior da boca ──────────────────────────────────────────────────────
  if (!opts.mouth || twin.size < 8) return { geometry, mouth: shade && throatFilm(geometry, edit.tri, shade, `${groupName}_throat`), lids, names, eyes: eyes.length }
  const o2 = opts.mouthOptions ?? {}
  const wish = opts.look?.teeth ?? {}
  const pos: number[] = []
  const col: number[] = []
  const low: boolean[] = []
  const tri: number[] = []
  const add = (x: number, y: number, z: number, c: THREE.Color, isLower: boolean) => {
    pos.push(x, y, z); col.push(c.r, c.g, c.b); low.push(isLower)
    return low.length - 1
  }
  const gum = new THREE.Color(o2.gumColor ?? 0x9c4450)
  const dark = new THREE.Color(0x2a0a0c)
  const enamel = new THREE.Color(wish.color ?? o2.teethColor ?? 0xeee6d2)
  const tongue = new THREE.Color(o2.tongueColor ?? 0x9e4b52)
  /** Sombra do fundo da boca: sem ela, o canto aparecia de lado como um risco vermelho no pelo preto (minotauro). */
  const gloom = (z: number) => 0.15 + 0.85 * smooth(z / (0.6 * Lz))
  /** Mais escuro no fundo da boca e logo atrás do beiço (sombra dele): claro ali, aparecia como um risco vermelho no sorriso. */
  // Perto da beirada quase preto: a luz de frente bate ali em cheio e o vinho-escuro virava vermelho vivo no /obs.
  const depth = (rho: number, z: number) => dark.clone().lerp(gum, (0.15 + 0.5 * rho * rho) * (1 - 0.8 * smooth((rho - 0.3) / 0.4)) * (0.3 + 0.7 * smooth(z / (0.7 * Lz))))
    .multiplyScalar((1 - 0.85 * smooth((rho - 0.55) / 0.3)) * gloom(z))

  // Contorno da boca: a borda do corte, do canto esquerdo à ponta e ao canto direito.
  // A ordem é a das próprias arestas da borda: ordenar por ângulo erra onde o contorno dobra.
  const place = (i: number) => `${Math.round(P[i * 3] * 1e4)},${Math.round(P[i * 3 + 1] * 1e4)},${Math.round(P[i * 3 + 2] * 1e4)}`
  const node = new Map<string, number>()
  const links = new Map<number, Set<number>>()
  for (let t = 0; t < nt; t++) {
    if (sideOf[t] <= 0) continue
    for (let k = 0; k < 3; k++) {
      const [e0, e1] = [edit.tri[t * 3 + k], edit.tri[t * 3 + ((k + 1) % 3)]]
      if (!twin.has(e0) || !twin.has(e1)) continue
      const [n0a, n1a] = [e0, e1].map((i) => { const key = place(i); if (!node.has(key)) node.set(key, i); return node.get(key)! })
      if (n0a === n1a) continue
      if (!links.has(n0a)) links.set(n0a, new Set())
      if (!links.has(n1a)) links.set(n1a, new Set())
      links.get(n0a)!.add(n1a)
      links.get(n1a)!.add(n0a)
    }
  }
  const chain: number[] = []
  {
    // De um canto da boca ao outro, pelo caminho mais curto
    // ao longo da borda. Seguir aresta por aresta até acabar parava no primeiro ramo sem saída, e
    // o interior cobria só um pedaço da boca (visto no kobold: meio milímetro de diferença no
    // clique do canto mudava a boca inteira).
    // O canto é o ponto marcado, não o mais à esquerda: num focinho mais largo que a boca (minotauro) o de trás ficava sem interior.
    const corner = (x: number) => [...links.keys()].reduce((q, i) => (Math.hypot(P[i * 3] - x, P[i * 3 + 1], P[i * 3 + 2]) < Math.hypot(P[q * 3] - x, P[q * 3 + 1], P[q * 3 + 2]) ? i : q))
    const [start, end] = [corner(-0.5), corner(0.5)]
    const from = new Map<number, number>()
    for (;;) {
      from.clear()
      from.set(start, -1)
      const queue = [start]
      for (let k = 0; k < queue.length && !from.has(end); k++) {
        for (const q of links.get(queue[k])!) if (!from.has(q)) { from.set(q, queue[k]); queue.push(q) }
      }
      if (from.has(end)) break
      // Borda em pedaços: emenda no pedaço mais perto e tenta de novo. Parar no primeiro deixava a boca
      // quase sem interior (visto na onça e na ave de fábrica).
      let [near, a, b] = [Infinity, start, end]
      for (const q of links.keys()) if (!from.has(q)) for (const i of queue) {
        const d = Math.hypot(P[i * 3] - P[q * 3], P[i * 3 + 1] - P[q * 3 + 1], P[i * 3 + 2] - P[q * 3 + 2])
        if (d < near) [near, a, b] = [d, i, q]
      }
      links.get(a)!.add(b)
      links.get(b)!.add(a)
    }
    for (let at = end; at >= 0; at = from.get(at)!) chain.push(at)
    chain.reverse()
  }
  // Trecho longo da borda ganha pontos no meio: a mandíbula dobra na bochecha, e reto o assoalho saía por baixo do queixo.
  const rim = chain.flatMap((i, k) => {
    const j = chain[k + 1] ?? i
    const [p, q] = [i, j].map((v) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]])
    const parts = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) / 0.08))
    return Array.from({ length: parts }, (_, t) => {
      const [x, y, z] = p.map((c, axis) => c + ((q[axis] - c) * t) / parts)
      return { x, y, z, a: Math.atan2(z, x) }
    })
  })
  const radius = new Array<number>(BINS + 1).fill(NaN)
  const count = new Array<number>(BINS + 1).fill(0)
  for (const p of rim) {
    const b = Math.round((p.a / Math.PI) * BINS)
    radius[b] = (Number.isNaN(radius[b]) ? 0 : radius[b]) + Math.hypot(p.x, p.z)
    count[b]++
  }
  for (let b = 0; b <= BINS; b++) radius[b] = count[b] ? radius[b] / count[b] : NaN
  radius[0] = radius[BINS] = 0.5
  for (let b = 1; b < BINS; b++) {
    if (!Number.isNaN(radius[b])) continue
    let [lo, hi] = [b - 1, b + 1]
    while (Number.isNaN(radius[hi])) hi++
    while (Number.isNaN(radius[lo])) lo--
    radius[b] = radius[lo] + ((radius[hi] - radius[lo]) * (b - lo)) / (hi - lo)
  }
  const outline = (a: number): number => {
    const f = clamp01(a / Math.PI) * BINS
    const b = Math.min(BINS - 1, Math.floor(f))
    return radius[b] + (radius[b + 1] - radius[b]) * (f - b)
  }
  /**
   * Um ponto da borda levado para dentro da boca: `rho` = 1 na borda, 0 na linha do meio. Encolhe
   * em direção a um ponto da linha do meio logo atrás dele, e não ao meio dos cantos: num focinho
   * comprido isso andaria ao longo da parede, e onde a bochecha alarga sairia pela pele.
   */
  // A altura da cavidade acompanha a largura da boca ali: num bico fino, uma cúpula de altura
  // fixa saía por baixo da mandíbula (visto na ave de teste, de boca fechada).
  const dome = (z: number) => 0.11 * Math.min(1, widthAt(z) / 0.35)
  const inset = (x: number, y: number, z: number, rho: number, isLower: boolean): V3 => {
    const back = Math.max(0, z - Math.max(Math.abs(x), 0.25))
    const deep = back + (z - back) * rho
    return [x * rho, y * rho * rho + (isLower ? -0.8 : 1) * dome(deep) * (1 - rho * rho), deep]
  }
  const shell = (a: number, rho: number, isLower: boolean): V3 =>
    inset(outline(a) * Math.cos(a), seamAt(Math.cos(a), Math.sin(a)), outline(a) * Math.sin(a), rho, isLower)
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (flip !== m.mirrored) tri.push(a, c, b, a, d, c)
    else tri.push(a, b, c, a, c, d)
  }
  const RINGS = [0.92, 0.83, 0.75, 0.62, 0.5, 0.37, 0.25, 0.12, 0]
  const ends: number[][][] = [] // [céu, assoalho] → [canto esquerdo, direito] → vértices da borda ao meio
  for (const isLower of [false, true]) {
    // O primeiro anel é a própria borda do corte: não sobra fresta entre a pele e o interior.
    // A beirada é escura: em cor de gengiva ela aparecia como um risco vermelho quando o beiço sobe.
    let prev = rim.map((p) => add(p.x, p.y, p.z, depth(1, p.z), isLower))
    const cols = [[prev[0]], [prev[rim.length - 1]]]
    for (const rho of RINGS) {
      const ring = rim.map((p) => { const q = inset(p.x, p.y, p.z, rho, isLower); return add(q[0], q[1], q[2], depth(rho, q[2]), isLower) })
      for (let i = 0; i + 1 < rim.length; i++) quad(prev[i], prev[i + 1], ring[i + 1], ring[i], isLower)
      prev = ring
      cols[0].push(ring[0])
      cols[1].push(ring[rim.length - 1])
    }
    ends.push(cols)
  }
  // Fundo da garganta: sem ele, de boca aberta se via o cenário através da cabeça.
  for (const e of [0, 1]) for (let k = 0; k < RINGS.length; k++) {
    const [up, down] = [ends[0][e], ends[1][e]]
    quad(up[k], up[k + 1], down[k + 1], down[k], e === 0)
  }
  // Dentes: cones ao longo do contorno, os de baixo entre os de cima.
  const TEETH = 30
  const [ROOT, WHITE, PALE] = [new THREE.Color(0.72, 0.6, 0.42), new THREE.Color(1, 1, 1), new THREE.Color(0x8a6a66)]
  /** Primeiro vértice dos dentes e da gengiva: acompanham o beiço só em parte. */
  const bone = low.length
  /** Quanto do forro é beirada (1) e não fundo da boca (0): são as fileiras da casca, da borda para o meio. */
  const wetness = Array.from({ length: bone }, (_, i) => {
    const rho = [1, ...RINGS][Math.floor(i / rim.length) % (RINGS.length + 1)]
    return smooth((rho - 0.4) / 0.35) * (1 - 0.45 * smooth((rho - 0.8) / 0.2)) // a sombra do beiço, na borda
  })
  /** Dente: cone que curva um pouco para trás, amarelado na raiz. */
  const cone = (base: V3, height: number, rad: number, isLower: boolean, tone: number) => {
    const way = isLower ? 1 : -1
    const ring = (t: number, wide: number) => Array.from({ length: 8 }, (_, k) => {
      const a = (k / 8) * 2 * Math.PI
      return add(base[0] + wide * rad * Math.cos(a), base[1] + way * t * height, base[2] + wide * rad * Math.sin(a) - 0.2 * height * t * t, enamel.clone().multiply(ROOT.clone().lerp(WHITE, smooth(t / 0.45))).multiplyScalar(Math.min(1, tone)), isLower)
    })
    const rings = [ring(0, 1), ring(0.3, 0.9), ring(0.65, 0.58)]
    const tip = ring(1, 0)[0]
    const face = (a: number, b: number, c: number) => (isLower !== m.mirrored ? tri.push(a, c, b) : tri.push(a, b, c))
    for (let k = 0; k < 8; k++) {
      const n = (k + 1) % 8
      for (const [low, high] of [[rings[0], rings[1]], [rings[1], rings[2]]]) { face(high[k], low[k], low[n]); face(high[k], low[n], high[n]) }
      face(tip, rings[2][k], rings[2][n])
    }
  }
  /** Dente reto e largo, de herbívoro: um bloco que acompanha o contorno, com um vão fino até o vizinho. */
  const slab = (a: number, step: number, rho: number, base: number, height: number, isLower: boolean, tone: number) => {
    const tooth = enamel.clone().multiplyScalar(Math.min(1, tone))
    const feet = ([[-1, rho], [1, rho], [1, rho - 0.07], [-1, rho - 0.07]] as const).map(([s, r]) => shell(a + s * 0.44 * step, r, isLower))
    const [gum, edge] = [0, isLower ? height : -height].map((dy) => feet.map((p) => add(p[0], base + dy, p[2], tooth, isLower)))
    const face = (p: number, q: number, r: number) => (isLower !== m.mirrored ? tri.push(p, r, q) : tri.push(p, q, r))
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4
      face(edge[k], gum[k], gum[n])
      face(edge[k], gum[n], edge[n])
    }
    face(edge[0], edge[1], edge[2])
    face(edge[0], edge[2], edge[3])
  }
  // De boca fechada o dente comprido furava o beiço onde o focinho afina (pontinhas brancas): ele encurta até caber.
  const near = Array.from({ length: P.length / 3 }, (_, i) => i).filter((i) => Math.abs(P[i * 3 + 1]) < 0.4 && Math.hypot(P[i * 3], P[i * 3 + 2]) < 1.2 * Lz)
  // Focinho curto e largo: a fila vai mais perto do canto, que de frente fica à mostra e aparecia como uma ponta preta (kobold).
  const FIRST = 8 + 16 * smooth((Lz - 0.45) / 0.15)
  const SPAN = 180 - 2 * FIRST
  const PITCH = (SPAN * Math.PI) / 180 / TEETH
  const fits = ([x, , z]: V3, y: number) => {
    const far = Math.hypot(x, z)
    // Faixa estreita, que só alarga onde a malha é rala: larga de saída, ela contava o beiço de cima.
    for (const band of [0.008, 0.016, 0.03]) {
      let [skin, n] = [0, 0]
      for (const i of near) {
        if (Math.abs(P[i * 3 + 1] - y) > band || Math.abs(P[i * 3] * z - P[i * 3 + 2] * x) > 0.05 * far) continue
        const out = (P[i * 3] * x + P[i * 3 + 2] * z) / far
        if (out < 0.4 * far) continue
        skin += out
        n++
      }
      if (n > 2) return skin / n > far + 0.02
    }
    return true
  }
  /** Grossura de cada dente, de baixo e de cima alternados do canto direito ao esquerdo: a gengiva passa por fora dele. */
  const girth: number[] = []
  /** Altura no rosto em pé, e não na linha da boca: é por ela que o beiço tapa o dente para quem olha de frente. */
  const height = (y: number, z: number) => y * u.y + z * w.y
  /** Quanto falta ao dente de cima para aparecer: num focinho que aponta para baixo o beiço pende na frente dele (dragão vermelho). */
  const behind = ([x, y, z]: V3, size: number) => {
    let [lip, chin] = [Infinity, -Infinity]
    for (const i of near) {
      const [dx, h, dz] = [Math.abs(P[i * 3] - x), P[i * 3 + 1], P[i * 3 + 2] - z]
      if (lower[i] < 0.5) { if (dx < 0.05 && dz > -0.02) lip = Math.min(lip, height(h, P[i * 3 + 2])) }
      // Queixo fino: de boca fechada a ponta saía por baixo dele (lagarto arqueiro). O beiço na frente do dente não conta.
      else if (h < y - 0.03 && Math.hypot(dx, dz) < 0.08 && Math.hypot(P[i * 3], P[i * 3 + 2]) < Math.hypot(x, z)) chin = Math.max(chin, h)
    }
    return lip === Infinity ? 0 : Math.max(0, Math.min(0.06, y - size - chin - 0.03, height(y - size, z) - lip + 0.7 * size))
  }
  for (const isLower of [false, true]) {
    if (o2.beak || wish.kind === 'none') break
    const rho = isLower ? 0.78 : 0.84
    const row = Array.from({ length: TEETH }, (_, k) => {
      const a = ((FIRST + ((k + (isLower ? 0.5 : 0)) * SPAN) / TEETH) * Math.PI) / 180
      // Presas: os dentes a um terço do caminho entre a ponta e o canto, de cada lado.
      // Orc: só as de baixo crescem, e bem mais. Serrilhado: todos largos na base e encostados.
      const fang = (wish.kind ? wish.kind === 'vampire' || (wish.kind === 'orc' && isLower) : o2.fangs) ? Math.exp(-((Math.abs(a - Math.PI / 2) - 0.6) ** 2) / 0.008) : 0
      // Réptil não tem dente todo igual: uns crescem mais que os vizinhos, sempre os mesmos dos dois lados.
      const uneven = wish.kind ? 1 : 0.9 + 0.22 * Math.sin(5.3 * Math.abs(k + (isLower ? 0.5 : 0) - TEETH / 2) + (isLower ? 1 : 0))
      let size = uneven * (0.065 + (wish.kind === 'orc' ? 0.16 : 0.06) * fang) * TOOTH_SIZE[wish.size ?? 'medium'] * (o2.toothScale ?? 1) * Math.min(1, outline(a) / 0.5 + 0.4)
      // A base fica na altura da linha da boca: mais alta, furaria a pele inclinada do focinho.
      const base = shell(a, rho, isLower)
      base[1] = seamAt(Math.cos(a), Math.sin(a)) * rho * rho + (isLower ? -0.004 : 0.004)
      if (!isLower && wish.kind !== 'flat') size += behind(base, size) * smooth((Math.sin(a) - 0.6) / 0.3)
      let room = size
      while (!fang && room > 0.3 * size && !fits(base, base[1] + (isLower ? room : -room))) room -= 0.1 * size
      return { a, base, size, room: room / size }
    })
    // Reto encosta no vizinho, e fila de altura desigual aparece: vale para todos o mais curto que ainda se vê.
    const even = wish.kind === 'flat' ? Math.min(1, ...row.map((q) => q.room).filter((q) => q > 0.45)) : 1
    const front = 0.85 * Math.max(...row.map((q) => q.base[2]))
    row.forEach(({ a, base, size }, k) => {
      const room = Math.min(even, ...row.slice(Math.max(0, k - 1), k + 2).map((q) => q.room))
      if (room <= 0.3) return
      // Herbívoro só tem dente na frente: os do lado saíam pela bochecha onde a boca é torta (minotauro).
      if (wish.kind === 'flat' && base[2] < front) return
      const tone = 1 - 0.9 * Math.max(0, 2 * (wish.shade ?? 0.5) - 1) * (1 - Math.sin(a))
      if (wish.kind === 'flat') slab(a, PITCH, rho, base[1], room * size, isLower, tone)
      else {
        const wide = size * (wish.kind === 'serrated' ? 0.42 : 0.22)
        cone(base, room * size, wide, isLower, tone)
        girth[2 * k + (isLower ? 1 : 0)] = wide
      }
    })
  }
  // Gengiva: um cordão em volta da raiz dos dentes. Sem ela eles nasciam do escuro, soltos; e o beiço que sobe no rosnado mostra é ela.
  const gums = low.length
  if (!o2.beak && wish.kind !== 'none') for (const isLower of [false, true]) {
    const [rho, way] = [isLower ? 0.78 : 0.84, isLower ? 1 : -1]
    const N = 2 * TEETH
    const rows = Array.from({ length: N + 1 }, (_, k) => {
      const a = ((FIRST + (k * SPAN) / N) * Math.PI) / 180
      const y = seamAt(Math.cos(a), Math.sin(a)) * rho * rho
      // Papila: a gengiva sobe um pouco entre um dente e outro.
      const crest = (0.008 + 0.006 * (k % 2 === (isLower ? 0 : 1) ? 1 : 0)) * way
      const foot = shell(a, rho, isLower)
      let deep = 0.07
      while (deep > 0.011 && !fits([shell(a, rho + 0.03, isLower)[0], 0, shell(a, rho + 0.03, isLower)[2]], y - way * deep)) deep -= 0.01
      // Medida em distância, e não em fração da boca: na ponta do focinho a fração quase não sai do lugar, e a raiz ficava à mostra.
      const [lip, back] = [shell(a, 1, isLower), shell(a, rho - 0.1, isLower)]
      const run = Math.hypot(lip[0] - back[0], lip[2] - back[2]) || 1
      const wide = Math.min((k % 2 === (isLower ? 1 : 0) ? girth[k] ?? 0.014 : 0.8 * Math.max(girth[k - 1] ?? 0.014, girth[k + 1] ?? 0.014)) + 0.008, 0.85 * Math.hypot(lip[0] - foot[0], lip[2] - foot[2]))
      // De fora para dentro: pé, barriga, crista e o lado da língua.
      return ([[0.8 * wide, -deep], [wide, -0.4 * deep], [wide, 0], [0.8 * wide, crest], [-wide, 0], [-1.3 * wide, -0.02]] as const).map(([d, h], j) => {
        const at = [foot[0] + (d * (lip[0] - back[0])) / run, 0, foot[2] + (d * (lip[2] - back[2])) / run]
        const wet = gum.clone().lerp(PALE, 0.45).multiplyScalar([0.36, 0.5, 0.56, 0.6, 0.35, 0.15][j] * gloom(foot[2]))
        return add(at[0], y + (j === 3 ? h : way * h), at[2], wet, isLower)
      })
    })
    for (let k = 0; k < N; k++) for (let j = 0; j < 5; j++) quad(rows[k][j], rows[k][j + 1], rows[k + 1][j + 1], rows[k + 1][j], !isLower)
  }
  const flesh = low.length
  /** Quanto cada vértice acompanha o beiço: o pé da gengiva tudo, e o dente metade. Parado, ele ficava
   * escondido atrás do beiço de baixo no rosnado; indo junto, a gengiva não aparecia. */
  // O céu da boca sobe menos: em focinho chato ele furava a pele por cima.
  const slack = (i: number) => (i >= flesh ? 1 : i < bone ? (low[i] || i < rim.length ? 1 : 0.7) : i < gums ? 0.5 : [1, 0.75, 0.5, 0.5, 0.5, 0.5][(i - gums) % 6])
  // Língua: uma folha grossa sobre o assoalho, com sulco no meio e ponta redonda (cortada reta, de frente parecia um bloco).
  const tongueAt: number[] = []
  const [LONG, AROUND] = [22, 20]
  // Com gancho, Lz vai até a ponta dele; a mandíbula acaba antes, e a língua passava dela.
  const tip = healed.size ? Math.min(Lz, Math.max(...rim.map((p) => p.z))) : Lz
  const grid: number[][] = []
  for (let i = 0; i <= LONG && opts.look?.tongue !== false; i++) {
    const t = Math.sin(((i / LONG) * Math.PI) / 2) // mais fileiras na ponta, onde ela arredonda
    const z = (0.08 + 0.68 * t) * tip
    const round = Math.sqrt(Math.max(0.0004, 1 - Math.pow(t, 5)))
    const half = 0.42 * widthAt(z) * round
    let floor = -0.8 * dome(z)
    const top = (c: number) => 0.02 + (0.034 * Math.sqrt(1 - c * c) * (1 - 0.4 * t) - 0.014 * Math.exp(-((c / 0.3) ** 2))) * round
    // Focinho de frente larga: ali o assoalho sobe para os lados e atravessava a língua em riscos escuros (minotauro).
    let rise = 0
    for (let v = 0; v < bone; v++) {
      const c = pos[v * 3] / half
      if (low[v] && Math.abs(c) < 1 && Math.abs(pos[v * 3 + 2] - z) < 0.06 * tip) rise = Math.max(rise, pos[v * 3 + 1] + 0.004 - floor - top(c))
    }
    floor += Math.min(rise, 0.4 * dome(z) * smooth((widthAt(z) - 0.2) / 0.15)) // bico fino não tem altura para isso
    const row: number[] = []
    for (let k = 0; k < AROUND; k++) {
      const a = (k / AROUND) * 2 * Math.PI
      const groove = Math.sin(a) > 0 ? Math.exp(-((Math.cos(a) / 0.3) ** 2)) : 0
      const id = add(half * Math.cos(a), floor + 0.02 + (0.034 * Math.sin(a) * (1 - 0.4 * t) - 0.014 * groove) * round, z, tongue.clone().multiplyScalar(gloom(z) * (1 - 0.35 * groove) * (0.62 + 0.38 * Math.max(0, Math.sin(a))) * (0.55 + 0.45 * smooth(t / 0.8))), true)
      tongueAt.push(id)
      row.push(id)
    }
    grid.push(row)
  }
  if (grid.length) for (let i = 0; i < LONG; i++) for (let k = 0; k < AROUND; k++) quad(grid[i][k], grid[i][(k + 1) % AROUND], grid[i + 1][(k + 1) % AROUND], grid[i + 1][k], false)
  if (grid.length) for (let k = 1; k + 1 < AROUND; k++) {
    if (m.mirrored) tri.push(grid[LONG][0], grid[LONG][k + 1], grid[LONG][k])
    else tri.push(grid[LONG][0], grid[LONG][k], grid[LONG][k + 1])
  }
  /** Meia largura da boca na altura z (o contorno visto de cima). */
  function widthAt(z: number): number {
    let best = 0
    for (let b = 0; b <= BINS; b++) {
      const a = (b / BINS) * Math.PI
      if (Math.abs(radius[b] * Math.sin(a) - z) < 0.08 * Lz) best = Math.max(best, Math.abs(radius[b] * Math.cos(a)))
    }
    return best || 0.2
  }

  const count3 = low.length
  const geo = new THREE.BufferGeometry()
  const out = new Float32Array(count3 * 3)
  for (let i = 0; i < count3; i++) out.set(toMesh(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]), i * 3)
  geo.setAttribute('position', new THREE.BufferAttribute(out, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(Float32Array.from(col), 3))
  geo.setIndex(tri)
  geo.computeVertexNormals()
  // Dente de cima olha para baixo, onde não há luz: saía cinza-esverdeado ao lado dos de baixo, brancos. Pega a mesma luz deles.
  const normal = geo.getAttribute('normal')
  for (let i = bone; i < flesh; i++) {
    const q = new THREE.Vector3().fromBufferAttribute(normal, i)
    const rise = q.dot(u)
    if (!low[i] && rise < 0) normal.setXYZ(i, ...q.addScaledVector(u, -2 * rise).toArray())
  }
  geo.morphTargetsRelative = true
  const isTongue = new Uint8Array(count3)
  for (const i of tongueAt) isTongue[i] = 1
  const inner: [string, Delta][] = [
    // O interior acompanha todo movimento da boca, não só a mandíbula: com ele parado, o beiço
    // que sobe e o canto que recua descolavam e mostravam a casca por fora (visto no kobold
    // sorrindo de boca fechada).
    ...moves.filter(([name]) => /^(jaw|mouth|noseSneer)/.test(name)),
    ['tongueOut', () => null],
  ]
  /** O interior desce com a pele do beiço ao lado dele: na bochecha redonda ela cede até o canto, e solto ele a atravessava. */
  const inside = (move: Delta, x: number, y: number, z: number, i: number): V3 | null => {
    if (!plump || !low[i]) return move(x, y, z, low[i])
    const lip = Math.min(1.15 * Math.abs(x), i < bone ? Math.abs(rim[i % rim.length].x) : END)
    const k = held(lip) * smooth((END - lip) / 0.18)
    const [up, down] = [move(x, y, z, false), move(x, y, z, true)]
    return up || down ? [0, 1, 2].map((c) => (up?.[c] ?? 0) * (1 - k) + (down?.[c] ?? 0) * k) as V3 : null
  }
  geo.morphAttributes.position = inner.map(([name, move]) => {
    const a = new THREE.BufferAttribute(new Float32Array(count3 * 3), 3)
    for (let i = 0; i < count3; i++) {
      const [x, y, z] = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]
      const d = name === 'tongueOut'
        ? (isTongue[i] ? ([0, 0.03 * smooth(z / Lz), 0.3 * Lz * smooth(z / (0.8 * Lz))] as V3) : null)
        : inside(move, x, y, z, i)
      const k = /^(noseSneer|mouthUpperUp|mouthLowerDown)/.test(name) ? slack(i) : 1
      if (d) a.setXYZ(i, ...turn(d[0] * k, d[1] * k, d[2] * k))
    }
    a.name = name
    return a
  })
  const hide = texelFine && lipSkin(texelFine)
  // Réptil: a boca é larga e de frente mostra o forro até o canto; quase preto, ele parecia um rasgo na cara. Clareia para carne
  // conforme ela abre, e fechada continua escuro (claro, aparecia como um risco vermelho no sorriso).
  if (opts.eyeOptions?.lowerLid !== undefined) geo.morphAttributes.color = inner.map(([name]) => {
    const a = new THREE.BufferAttribute(new Float32Array(count3 * 3), 3)
    if (name === 'jawOpen') for (let i = 0; i < bone; i++) {
      const lit = gum.clone().multiplyScalar(FLESH * wetness[i])
      // O beiço de baixo dobra para dentro com a pele dele, e só depois vira gengiva: vinho até a borda, a boca parecia ter uma faixa pintada em volta.
      const fold = low[i] ? [1, 0.88, 0.08][Math.floor(i / rim.length) - RINGS.length - 1] ?? 0 : 0
      if (fold && hide) lit.lerp(hide[i % rim.length], fold)
      for (let k = 0; k < 3; k++) a.setComponent(i, k, Math.max(0, lit.toArray()[k] - col[i * 3 + k]))
    }
    a.name = name
    return a
  })
  if (!gap) sinkThroat()
  // Fosco: liso, o interior quase preto refletia a luz e virava cinza de plástico.
  const mouth = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }))
  mouth.name = `${groupName}_muzzle`
  mouth.updateMorphTargets()
  return { geometry, mouth, lids, names, eyes: eyes.length }

  /** Cor da pele do beiço de baixo em cada ponto da borda, um pouco à sombra: a média das escamas logo abaixo dela. */
  function lipSkin(texel: (u: number, v: number) => V3): THREE.Color[] {
    const uv = geometry.getAttribute('uv')
    const near: number[] = []
    for (let i = 0; i < edit.count; i++) {
      const drop = -above(i)
      if (P[i * 3 + 2] > -0.1 && Math.abs(P[i * 3]) < 1 && drop > 0.02 && drop < 0.12) near.push(i)
    }
    return rim.map((p) => {
      const sum = [0, 0, 0, 0]
      for (const i of near) {
        const w = Math.exp(-(((P[i * 3] - p.x) ** 2 + (P[i * 3 + 2] - p.z) ** 2) / 0.09 ** 2))
        if (w < 0.01) continue
        const c = texel(uv.getX(i), uv.getY(i))
        for (let k = 0; k < 3; k++) sum[k] += w * c[k]
        sum[3] += w
      }
      return sum[3] ? new THREE.Color().setRGB(sum[0] / sum[3] / 255, sum[1] / sum[3] / 255, sum[2] / sum[3] / 255, THREE.SRGBColorSpace).multiplyScalar(0.55) : gum.clone().multiplyScalar(FLESH)
    })
  }

  /**
   * Pescoço logo abaixo do queixo: ele fica parado, e o assoalho da boca aberta desce através dele. A pele aparecia
   * atravessando a língua (lagarto arqueiro). O que fica embaixo do assoalho desce o bastante para continuar embaixo.
   */
  function sinkThroat() {
    const CELL = 0.02
    const jawDrop = open(gape * g * (hooked ? 1.5 : 1))
    // Até onde a câmera leva a mandíbula: medido só em 1, o pescoço atravessava a língua no grito (dragão vermelho).
    const drop = (...p: [...V3, boolean]) => jawDrop(...p)?.map((q) => q * JAW_MAX) as V3 | undefined
    const at = Array.from({ length: bone }, (_, i): V3 => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]])
    const down = at.map((p, i): V3 => { const d = low[i] ? inside(jawDrop, ...p, i)?.map((q) => q * JAW_MAX) : null; return d ? [p[0] + d[0], p[1] + d[1], p[2] + d[2]] : p })
    /** Altura mais baixa do assoalho em cada casa (x, z). */
    const floor = (q: V3[]) => {
      const map = new Map<string, number>()
      for (let t = 0; t < tri.length; t += 3) {
        if (!(tri[t] < bone && tri[t + 1] < bone && tri[t + 2] < bone && low[tri[t]] && low[tri[t + 1]] && low[tri[t + 2]])) continue
        const [a, b, c] = [q[tri[t]], q[tri[t + 1]], q[tri[t + 2]]]
        const steps = Math.ceil(Math.max(...[[a, b], [b, c], [c, a]].map(([e, f]) => Math.hypot(e[0] - f[0], e[2] - f[2]))) / (0.7 * CELL)) || 1
        for (let i = 0; i <= steps; i++) for (let j = 0; i + j <= steps; j++) {
          const [u, v] = [i / steps, j / steps]
          const y = a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1])
          const key = `${Math.round((a[0] + u * (b[0] - a[0]) + v * (c[0] - a[0])) / CELL)},${Math.round((a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2])) / CELL)}`
          if (!(map.get(key)! <= y)) map.set(key, y)
        }
      }
      return map
    }
    const [shutAt, openAt] = [floor(at), floor(down)]
    const jaw = geometry.morphAttributes.position!.find((q) => q.name === 'jawOpen')!
    for (let i = 0; i < n; i++) {
      const [x, y, z] = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]
      if (!(z > 0) || lower[i] > 0.95 || healed.has(i) || twin.has(i)) continue
      const d = drop(x, y, z, true)?.map((q) => q * lower[i]) ?? [0, 0, 0]
      const key = `${Math.round((x + d[0]) / CELL)},${Math.round((z + d[2]) / CELL)}`
      const [rest, end] = [shutAt.get(`${Math.round(x / CELL)},${Math.round(z / CELL)}`), openAt.get(key)]
      if (rest === undefined || end === undefined || y > Math.min(rest + 0.08, seamAt(x, z) - 0.06) || y + d[1] < end - 0.06) continue
      jaw.setXYZ(i, ...turn(d[0] / JAW_MAX, (end - 0.06 - y) / JAW_MAX, d[2] / JAW_MAX))
    }
  }
}

/**
 * Leitor da textura do material: cor sRGB (0–255) em (u, v), com a imagem reduzida a S×S.
 * `null` sem textura, sem canvas (Worker antigo) ou com imagem de outra origem (canvas "sujo").
 */
export function readTexels(material: THREE.MeshStandardMaterial, S: number): ((u: number, v: number) => V3) | null {
  const image = material.map?.image as CanvasImageSource | undefined
  const inWorker = typeof document === 'undefined'
  if (!image || (inWorker && typeof OffscreenCanvas === 'undefined')) return null
  try {
    const canvas = inWorker ? new OffscreenCanvas(S, S) : document.createElement('canvas')
    canvas.width = canvas.height = S
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
    ctx.drawImage(image, 0, 0, S, S)
    const px = ctx.getImageData(0, 0, S, S).data
    const wrap = (t: number) => Math.min(S - 1, Math.floor((t - Math.floor(t)) * S))
    const flip = material.map!.flipY
    return (u, v) => {
      const at = (wrap(flip ? 1 - v : v) * S + wrap(u)) * 4
      return [px[at], px[at + 1], px[at + 2]]
    }
  } catch {
    return null
  }
}

/** Cor média da pele nos vértices `ids`: textura (ou cor por vértice) vezes a cor do material. */
export function skinColor(material: THREE.MeshStandardMaterial, geo: THREE.BufferGeometry, ids: number[], S = 256): THREE.Color {
  const out = material.color?.clone() ?? new THREE.Color(0x888888)
  const uv = geo.getAttribute('uv')
  const tint = geo.getAttribute('color')
  const sum = [0, 0, 0]
  let count = 0
  const texel = uv && readTexels(material, S)
  if (texel) {
    for (const i of ids) {
      const [r, g, b] = texel(uv.getX(i), uv.getY(i))
      const c = new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace)
      sum[0] += c.r; sum[1] += c.g; sum[2] += c.b
      count++
    }
  } else if (tint) {
    for (const i of ids) { sum[0] += tint.getX(i); sum[1] += tint.getY(i); sum[2] += tint.getZ(i); count++ }
  }
  return count ? out.multiply(new THREE.Color(sum[0] / count, sum[1] / count, sum[2] / count)) : out
}
