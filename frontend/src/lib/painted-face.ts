/**
 * Acha olhos e boca PINTADOS numa vista de frente, pela textura. Serve ao personagem de desenho,
 * que o detector de rosto humano não reconhece (ou "reconhece" no cabelo e na mão).
 */
import { paintedEye, lab, gapOf, type PaintedEye } from './painted-eye'

type Rgb = [number, number, number]
type P2 = [number, number]
export interface PaintedFace {
  eyes: [PaintedEye, PaintedEye]
  mouth: { left: P2; right: P2; upper: P2; lower: P2 } | null
}
/** Cor da superfície em (x, y), em pixels de uma vista S×S com y para baixo; `null` = fundo. */
export type View = (x: number, y: number) => Rgb | null

/** Cada beirada vota no centro do disco escuro de raio R a que pertenceria: íris somam muitos votos. [x, y, votos]. */
function darkDiscs(light: Float32Array, S: number, R: number, edge: number, q: number, most: number, least: number): [number, number, number][] {
  const votes = new Float32Array(S * S)
  const count = new Int32Array(S * S)
  for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
    const i = y * S + x
    const [gx, gy] = [light[i + 1] - light[i - 1], light[i + S] - light[i - S]]
    const steep = Math.hypot(gx, gy)
    if (!(steep > edge)) continue
    const [cx, cy] = [Math.round(x - (gx / steep) * R), Math.round(y - (gy / steep) * R)]
    if (cx > 1 && cy > 1 && cx < S - 2 && cy < S - 2) { votes[cy * S + cx] += 1 / R; count[cy * S + cx]++ }
  }
  // Soma do quadrado de lado 2q + 1 em volta de cada ponto. A tabela acumulada diz antes quem não chega ao mínimo:
  // era quase tudo, e somar isso à toa levava a maior parte do tempo da busca.
  const W = S + 1
  const table = new Int32Array(W * W)
  for (let y = 0; y < S; y++) for (let x = 0, line = 0; x < S; x++) {
    line += count[y * S + x]
    table[(y + 1) * W + x + 1] = table[y * W + x + 1] + line
  }
  const sum = new Float32Array(S * S)
  for (let y = q; y < S - q; y++) for (let x = q; x < S - q; x++) {
    const [up, low] = [(y - q) * W + x, (y + q + 1) * W + x]
    if (table[low + q + 1] - table[low - q] - table[up + q + 1] + table[up - q] < least * R - 1) continue
    for (let b = -q; b <= q; b++) for (let a = -q; a <= q; a++) sum[y * S + x] += votes[(y + b) * S + x + a]
  }
  const out: [number, number, number][] = []
  for (let n = 0; n < most; n++) {
    let top = 0
    for (let i = 1; i < sum.length; i++) if (sum[i] > sum[top]) top = i
    if (sum[top] < least) break
    const [x0, y0] = [top % S, Math.floor(top / S)]
    out.push([x0, y0, sum[top]])
    for (let y = Math.max(0, Math.floor(y0 - R)); y < Math.min(S, y0 + R); y++) {
      for (let x = Math.max(0, Math.floor(x0 - R)); x < Math.min(S, x0 + R); x++) sum[y * S + x] = 0
    }
  }
  return out
}

/** `depth` (opcional): relevo na mesma vista, em pixels, maior = mais perto. */
export function paintedFace(view: View, S: number, depth?: (x: number, y: number) => number, near?: [P2, P2]): PaintedFace | null {
  const light = new Float32Array(S * S)
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const c = view(x, y)
    light[y * S + x] = c ? 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2] : NaN
  }
  const seen: { eye: PaintedEye; votes: number }[] = []
  for (const R of [8, 12, 17, 24, 34].map((r) => (r * S) / 512)) {
    for (const [x0, y0, votes] of darkDiscs(light, S, R, 24, Math.max(2, Math.round(R / 5)), 10, 1.5)) {
      // `paintedEye` mede com y para cima.
      const eye = paintedEye((x, y) => view(Math.round(x), Math.round(-y)), [x0, -y0], R / 0.38)
      if (eye?.iris) seen.push({ eye, votes })
    }
  }
  // O par: mesmo tamanho, nivelado, a uma distância de rosto, com a mesma pele em volta e um espelho
  // do outro. Manchas de onça e placas de casco de tartaruga também dão pares, mas não esses.
  let best: { eyes: [PaintedEye, PaintedEye]; score: number; wide: boolean } | null = null
  const uneven = (a: number, b: number) => Math.max(a, b) / Math.min(a, b)
  for (const a of seen) for (const b of seen) {
    const [dx, dy] = [b.eye.look[0] - a.eye.look[0], b.eye.look[1] - a.eye.look[1]]
    const apart = Math.hypot(dx, dy)
    const [w, r] = [uneven(a.eye.width, b.eye.width), uneven(a.eye.iris!.radius, b.eye.iris!.radius)]
    const spread = (2 * apart) / (a.eye.width + b.eye.width)
    if (dx < 0.95 * apart || w > 1.8 || r > 1.7 || spread < 1 || spread > 7 || gapOf(lab(a.eye.skin), lab(b.eye.skin)) > 9) continue
    if (near && [a, b].some((q, k) => Math.hypot(q.eye.look[0] - near[k][0], -q.eye.look[1] - near[k][1]) > 0.35 * Math.hypot(near[1][0] - near[0][0], near[1][1] - near[0][1]))) continue
    // Olhos afastados demais para gente (ave) só valem se não houver outro par.
    const score = (a.votes + b.votes) / (w * r) / (spread > 4 ? 1e3 : 1)
    const wide = spread > 4
    if ((!best || score > best.score) && mirrored(view, a.eye, b.eye) > 0.5) best = { eyes: [a.eye, b.eye], score, wide }
  }
  return best && { eyes: best.eyes, mouth: best.wide ? null : paintedMouth(view, best.eyes, depth) }
}

/** Régua do rosto em centésimos da distância entre os olhos, e a ponta do que mais avança entre eles. */
function snout(depth: (x: number, y: number) => number, [a, b]: PaintedFace['eyes']) {
  const N = 100
  const [dx, dy] = [b.look[0] - a.look[0], b.look[1] - a.look[1]]
  const [ox, oy] = [(a.look[0] + b.look[0]) / 2, (a.look[1] + b.look[1]) / 2]
  const at = (u: number, v: number): P2 => [ox + (u * dx + v * dy) / N, -(oy + (u * dy - v * dx) / N)]
  const cell = Math.hypot(dx, dy) / N
  const z = (u: number, v: number) => depth(...at(u, v)) / cell
  let tip = [0, 0, -Infinity]
  for (let v = 0; v <= 0.9 * N; v++) for (let u = -15; u <= 15; u++) { const q = z(u, v); if (q > tip[2]) tip = [u, v, q] }
  return { N, at, cell, z, tip }
}

/**
 * Bico que cobre a própria boca: a "boca" pintada que sobra embaixo é o pescoço, muito atrás da ponta.
 * Medido em 0,76 da distância entre os olhos na águia de corpo inteiro; nos rostos certos, até 0,52.
 */
export function behindBeak(depth: (x: number, y: number) => number, { eyes, mouth }: PaintedFace): boolean {
  const { N, cell, tip } = snout(depth, eyes)
  return !!mouth && tip[2] - Math.max(depth(...mouth.upper), depth(...mouth.lower)) / cell > 0.65 * N
}

/**
 * Bico ou focinho esculpido de boca ABERTA, pela forma: a peça que mais avança entre os olhos, com um
 * degrau para dentro logo abaixo dela (o vão) e outra peça depois (a mandíbula). `depth` = quanto a
 * superfície avança em (x, y), em pixels, y para baixo; -Infinity no fundo.
 */
export function openBeak(depth: (x: number, y: number) => number, eyes: PaintedFace['eyes']): PaintedFace['mouth'] {
  const { N, at, z, tip } = snout(depth, eyes)
  if (!(tip[2] > (z(-N / 2, 0) + z(N / 2, 0)) / 2 + 0.35 * N)) return null
  /** Onde a coluna cai para dentro da boca, de `v0` a `v1`: a última linha antes do maior degrau. */
  const drop = (u: number, v0: number, v1: number): [number, number] => {
    let best: [number, number] = [0, 0]
    for (let v = v0; v < v1; v++) { const step = z(u, v) - z(u, v + 2); if (step > best[1] && step < N) best = [v, step] }
    return best
  }
  const [top, step] = drop(tip[0], tip[1] - 2, tip[1] + 0.3 * N)
  // O bico cai de uma vez (0,39 da distância entre os olhos); o narigão de um desenho, sobre o bigode, desce 0,14.
  if (step < 0.25 * N) return null
  // A mandíbula: depois do fundo do vão a superfície volta a avançar.
  let [low, floor, rise] = [0, Infinity, 0]
  for (let v = top + 2; v < top + 0.5 * N; v++) {
    const q = z(tip[0], v)
    if (q < floor && !low) floor = q
    if (q - floor > Math.max(rise, 0.04 * N)) { rise = q - floor; low = v } else if (low && q < floor + rise - 0.04 * N) break
  }
  if (!low) return null
  // Os cantos: até onde o degrau segue para cada lado.
  const end = (side: number): P2 => {
    let [u, v] = [tip[0], top]
    for (let miss = 0, q = tip[0] + side; miss < 4 && Math.abs(q) < 0.8 * N; q += side) {
      const [w, deep] = drop(q, v - 8, v + 8)
      if (deep > 0.02 * N) { [u, v, miss] = [q, w, 0] } else miss++
    }
    return [u, v]
  }
  const [l, r] = [end(-1), end(1)]
  const [wl, wr] = [tip[0] - l[0], r[0] - tip[0]]
  // Bigode e barba também fazem degrau, mas ele não termina num canto (Noel: segue até o fim da busca).
  if (Math.min(wl, wr) < 0.12 * N || Math.max(wl, wr) > Math.min(0.7 * N, 2 * Math.min(wl, wr)) || Math.abs(l[1] - r[1]) > 0.15 * N) return null
  return { left: at(l[0], l[1] - 1), right: at(r[0], r[1] - 1), upper: at(tip[0], top - 1), lower: at(tip[0], low) }
}

/** `alike`: quanto um lado do rosto repete o outro (−1 a 1). */
export interface BeastFace { eyes: [P2, P2]; mouth: NonNullable<PaintedFace['mouth']>; alike: number }

/** Simetria que dispensa outras provas: cachorro de olhos de botão, 0,83; o melhor engano, 0,46. */
export const SURE = 0.7

/**
 * Bicho de frente (vaca, burro, onça): pupila pequena e escura em volta clara, que `paintedFace` não
 * procura. Mancha de onça, narina, botão e janela também dão discos assim; quem separa é a FORMA: entre
 * os olhos o focinho avança, e para fora deles a cabeça recua. `rows` = primeira e última linha do modelo.
 * Medido em 62 modelos: vaca (2) e burro certos, nenhum engano nos outros.
 */
export function beastFace(view: View, depth: (x: number, y: number) => number, S: number, rows: [number, number]): BeastFace | null {
  const light = new Float32Array(S * S)
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const c = view(x, y); light[y * S + x] = c ? lab(c)[0] : NaN }
  const at = ([x, y]: P2) => { const [i, j] = [Math.round(x), Math.round(y)]; return i < 0 || j < 0 || i >= S || j >= S ? NaN : light[j * S + i] }
  const eyes: { p: P2; R: number; votes: number; ring: number }[] = []
  for (const R of [4, 5.5, 7.5, 10, 13, 17, 23, 30].map((r) => (r * S) / 512)) {
    for (const [x, y, votes] of darkDiscs(light, S, R, 10, Math.max(1, Math.round(R / 4)), 60, 3)) {
      const round = (r: number, none: number) => Array.from({ length: 24 }, (_, k) => at([x + r * Math.cos((k * Math.PI) / 12), y + r * Math.sin((k * Math.PI) / 12)]))
        .map((q) => (Number.isNaN(q) ? none : q)).sort((p, q) => p - q)
      const [dark, ring] = [round(0.5 * R, 100)[12], round(1.6 * R, 0)]
      if (dark < 35 && ring[8] > dark + 25 && ring[12] > 50) eyes.push({ p: [x, y], R, votes, ring: ring[12] })
    }
  }
  /** Ponto do rosto em distâncias entre os olhos: u para a direita, v para baixo, do meio deles. */
  const on = (a: P2, b: P2, u: number, v: number): P2 => [(a[0] + b[0]) / 2 + u * (b[0] - a[0]) - v * (b[1] - a[1]), (a[1] + b[1]) / 2 + u * (b[1] - a[1]) + v * (b[0] - a[0])]
  let best: { a: P2; b: P2; votes: number; alike: number } | null = null
  for (const a of eyes) for (const b of eyes) {
    const [dx, apart, votes] = [b.p[0] - a.p[0], Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]), a.votes + b.votes]
    const [small, big] = [Math.min(a.R, b.R), Math.max(a.R, b.R)]
    if (votes < 18 || (best && votes <= best.votes) || dx < 0.95 * apart || apart < 4 * big || apart > 28 * small || big > 1.5 * small || Math.abs(a.ring - b.ring) > 35) continue
    if ((a.p[1] + b.p[1]) / 2 > (rows[0] + rows[1]) / 2) continue // olhos na metade de cima
    const z = (u: number, v: number) => depth(...on(a.p, b.p, u, v)) / apart
    const [l, r] = [z(-0.5, 0), z(0.5, 0)]
    const nose = Math.max(...Array.from({ length: 23 }, (_, k) => z(0, 0.2 + 0.05 * k))) - (l + r) / 2
    const side = Math.max(z(-1, 0) - l, z(1, 0) - r)
    if (!(nose > 0.15 && nose < 1.8 && Math.abs(l - r) < 0.45 && side < -0.08 && side > -Infinity)) continue
    // Olho de botão grande e oval soma menos votos: vale se os dois lados forem quase iguais.
    const alike = likeness(at, (u, v) => on(a.p, b.p, u, v))
    if (alike > (votes < 24 ? SURE : 0.2)) best = { a: a.p, b: b.p, votes, alike }
  }
  if (!best) return null
  const mouth = beastMouth(at, depth, (u, v) => on(best!.a, best!.b, u, v), (depth(...best.a) + depth(...best.b)) / 2, Math.hypot(best.b[0] - best.a[0], best.b[1] - best.a[1]))
  // Onça gerada sem mandíbula: o focinho acaba no ar e o "queixo" é tinta no pescoço. Não há boca para abrir.
  if (!mouth || depth(...mouth.upper) - depth(...mouth.lower) > 0.5 * Math.hypot(best.b[0] - best.a[0], best.b[1] - best.a[1])) return null
  return { eyes: [best.a, best.b], mouth, alike: best.alike }
}

/** Quanto uma metade do rosto repete a outra (correlação do claro-escuro). */
function likeness(at: (p: P2) => number, on: (u: number, v: number) => P2): number {
  let top = -1
  for (const shift of [-0.06, -0.03, 0, 0.03, 0.06]) {
    const pairs: P2[] = []
    let all = 0
    for (let v = -0.4; v <= 1.2; v += 0.05) for (let u = 0.05; u <= 1; u += 0.05) {
      const [p, q] = [at(on(shift + u, v)), at(on(shift - u, v))]
      all++
      if (p >= 0 && q >= 0) pairs.push([p, q])
    }
    if (pairs.length < 0.65 * all) continue
    const [mp, mq] = [0, 1].map((k) => pairs.reduce((s, x) => s + x[k], 0) / pairs.length)
    let [pq, pp, qq] = [0, 0, 0]
    for (const [p, q] of pairs) { pq += (p - mp) * (q - mq); pp += (p - mp) ** 2; qq += (q - mq) ** 2 }
    top = Math.max(top, pq / Math.sqrt(pp * qq))
  }
  return top
}

/** Boca de focinho: a marca escura larga no meio, acima de onde o queixo recua; com o nariz logo em cima, a de baixo. */
function beastMouth(at: (p: P2) => number, depth: (x: number, y: number) => number, face: (u: number, v: number) => P2, eye: number, apart: number): PaintedFace['mouth'] {
  const K = 40 // células por distância entre os olhos
  const on = (i: number, j: number) => face(i / K, j / K)
  let chin = 0
  for (let j = 0; j <= 3.6 * K; j++) if (depth(...on(0, j)) > eye - 0.15 * apart) { if (j - chin > 1.3 * K) break; chin = j }
  const U = Math.round(1.6 * K)
  const [W, H, R] = [2 * U + 1, chin + 1, Math.round(0.5 * K)]
  const tone = Array.from({ length: W * H }, (_, k) => at(on((k % W) - U, Math.floor(k / W))))
  const found: { u: P2; v: P2 }[] = []
  // Boca clarinha (a do cachorro de desenho, laranja no branco) só se nada bem escuro serviu.
  for (const cut of [22, 12]) if (!found.length) {
    const mark = tone.map((q, k) => {
      if (!(q >= 0)) return false
      const near: number[] = []
      for (let y = -R; y <= R; y += 4) for (let x = -R; x <= R; x += 4) {
        const [i, j] = [(k % W) + x, Math.floor(k / W) + y]
        if (i >= 0 && j >= 0 && i < W && j < H && tone[j * W + i] >= 0) near.push(tone[j * W + i])
      }
      return near.length > 20 && q < near.sort((p, r) => p - r)[Math.floor(0.6 * near.length)] - cut
    })
    for (let s = 0; s < W * H; s++) {
      if (!mark[s]) continue
      mark[s] = false
      const list = [s]
      let [u0, u1, v0, v1] = [U, -U, H, 0]
      for (let q = 0; q < list.length; q++) {
        const [i, j] = [list[q] % W, Math.floor(list[q] / W)]
        ;[u0, u1, v0, v1] = [Math.min(u0, i - U), Math.max(u1, i - U), Math.min(v0, j), Math.max(v1, j)]
        for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
          const k = (j + y) * W + i + x
          if (i + x >= 0 && i + x < W && j + y >= 0 && j + y < H && mark[k]) { mark[k] = false; list.push(k) }
        }
      }
      if (u1 - u0 >= 0.2 * K && Math.abs(u0 + u1) / 2 <= 0.3 * K && v0 >= 0.35 * K) found.push({ u: [u0, u1], v: [v0, v1] })
    }
  }
  const wide = (f: { u: P2 }) => f.u[1] - f.u[0]
  let m = found.reduce<(typeof found)[0] | null>((a, f) => (!a || wide(f) > wide(a) ? f : a), null)
  if (!m) return null
  for (const f of found.sort((p, q) => p.v[0] - q.v[0])) if (f !== m && f.v[0] > m.v[1] - 0.05 * K && f.v[0] < m.v[1] + 0.3 * K && wide(f) > 0.4 * wide(m)) m = f
  // O recuo do queixo cortou a linha de um lado: vale o lado inteiro, espelhado.
  const half = Math.max(-m.u[0], m.u[1])
  const [u0, u1] = m.v[1] > chin - 0.05 * K ? [-half, half] : m.u
  const [u, v] = [(u0 + u1) / 2, (m.v[0] + m.v[1]) / 2]
  return { left: on(u0, v), right: on(u1, v), upper: on(u, m.v[0] - 1), lower: on(u, m.v[1] + 1) }
}

/** Nota mínima da linha da boca (0 a 2). Medido em 13 bichos: as certas dão de 1,48 para cima; focinho sem linha, até 1,17. */
const SEAM = 1.4

/**
 * Boca de bicho de cara chata (gato, lagarto, macaco) com os olhos já achados: a linha, de um lado ao outro, em que a
 * sombra coincide com o degrau do beiço de cima sobre o queixo. Em pelo preto a sombra sozinha não basta. Acaba no
 * queixo, onde o rosto cai para trás dos olhos, e assim não desce para o lenço ou a armadura.
 * `flat`: a boca é só um traço pintado, sem degrau (focinho de lagarto). `near`: só perto deste ponto.
 */
export function seamMouth(view: View, depth: (x: number, y: number) => number, [a, b]: [P2, P2], flat = false, near?: P2): PaintedFace['mouth'] {
  const K = 40 // células por distância entre os olhos
  const R = Math.round(0.4 * K)
  const N = 2 * R + 1
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  const apart = Math.hypot(dx, dy)
  const on = (i: number, j: number): P2 => [(a[0] + b[0]) / 2 + (i * dx - j * dy) / K, (a[1] + b[1]) / 2 + (i * dy + j * dx) / K]
  const median = (q: number[]) => q.sort((x, y) => x - y)[q.length >> 1]
  // Fora do modelo não há relevo: conta como muito atrás.
  const deep = (i: number, j: number) => { const z = depth(...on(i, j)) / apart; return Number.isFinite(z) ? z : -9 }
  const row = (i: number, j: number) => median([-1, 0, 1].map((k) => deep(i + k, j)))
  const light = (i: number, j: number) => {
    const c = view(...(on(i, j).map(Math.round) as P2))
    return c ? 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2] : NaN
  }
  const eye = Math.min(...[-K / 2, K / 2].map((i) => median([-2, -1, 0, 1, 2].map((j) => row(i, j)))))
  const middle = Array.from({ length: Math.round(1.6 * K) }, (_, j) => median([-3, -2, -1, 0, 1, 2, 3].map((i) => deep(i, j))))
  let chin = Math.round(0.45 * K)
  for (; chin < 1.4 * K; chin++) {
    const low = Math.min(...middle.slice(chin + 1, chin + 6))
    if (middle[chin] - low > 0.22 && low < eye) break
  }
  const level = near && (K * ((near[1] - (a[1] + b[1]) / 2) * dx - (near[0] - (a[0] + b[0]) / 2) * dy)) / apart ** 2
  const top = Math.round(level === undefined ? 0.4 * K : Math.max(level - 0.25 * K, 0.15 * K))
  const H = (level === undefined ? chin - 1 : Math.min(chin - 1, Math.round(level + 0.25 * K))) - top
  if (H < 2) return null
  const mean = (q: number[]) => q.reduce((s, x) => s + x, 0) / q.length
  const score = (i: number, j: number) => {
    const tone = (from: number, to: number) => Array.from({ length: to - from }, (_, k) => mean([-1, 0, 1].map((n) => light(i + n, j + from + k))))
    const shade = Math.min(Math.max(...tone(-5, -1)), Math.max(...tone(2, 6))) - tone(0, 1)[0]
    const step = mean([-4, -3, -2].map((k) => row(i, j + k))) - mean([2, 3, 4].map((k) => row(i, j + k)))
    const dark = Math.min(Math.max(shade, 0) / 25, 1)
    return Number.isNaN(shade) ? -1e3 : dark + (flat ? dark : Math.min(Math.max(step, 0) / 0.08, 1))
  }
  // O melhor caminho da esquerda para a direita, que sobe ou desce no máximo uma célula por coluna.
  let sum = Array.from({ length: H }, (_, j) => score(-R, top + j))
  const from: number[][] = []
  for (let i = -R + 1; i <= R; i++) {
    const back = sum.map((_, j) => [j, j - 1, j + 1].reduce((m, k) => (k >= 0 && k < H && sum[k] - 0.15 * Math.abs(k - j) > sum[m] - 0.15 * Math.abs(m - j) ? k : m), j))
    from.push(back)
    sum = back.map((k, j) => sum[k] - 0.15 * Math.abs(k - j) + score(i, top + j))
  }
  let j = sum.indexOf(Math.max(...sum))
  if (!(sum[j] / N > SEAM)) return null
  const path = [j]
  for (const back of from.reverse()) path.push((j = back[j]))
  const [left, mid, right] = [path[N - 1], path[R], path[0]].map((k) => top + k)
  return { left: on(-R, left), right: on(R, right), upper: on(0, mid - 1), lower: on(0, mid + 1) }
}

/**
 * "Boca" lida na beira de baixo de um focinho: logo depois dela o relevo cai para o pescoço. Num rosto ainda há o queixo.
 * Boca pintada já aberta (0,33 da distância entre os olhos; a do lagarto, 0,15) é boca mesmo.
 */
export function onJaw(depth: (x: number, y: number) => number, [a, b]: [P2, P2], mouth: NonNullable<PaintedFace['mouth']>): boolean {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  const at = (v: number) => depth(mouth.lower[0] - v * dy, mouth.lower[1] + v * dx)
  const apart = Math.hypot(dx, dy)
  if (Math.hypot(mouth.lower[0] - mouth.upper[0], mouth.lower[1] - mouth.upper[1]) > 0.24 * apart) return false
  return depth(...mouth.upper) - Math.max(at(0.15), at(0.2)) > 0.3 * apart
}

/** Os 68 pontos iBUG de um gato lido certo, em distâncias entre os olhos a partir do meio deles (v para baixo), com os dois lados iguais. */
const CAT: P2[] = [
  [-1.05, -0.26], [-1.04, -0.08], [-1.04, 0.12], [-1.02, 0.35], [-0.98, 0.61], [-0.78, 1.03], [-0.63, 1.16],
  [-0.34, 1.34], [0, 1.42], [0.34, 1.34], [0.63, 1.16], [0.78, 1.03], [0.98, 0.61], [1.02, 0.35], [1.04, 0.12],
  [1.04, -0.08], [1.05, -0.26], [-0.92, -0.26], [-0.83, -0.3], [-0.69, -0.29], [-0.49, -0.24], [-0.26, -0.18],
  [0.26, -0.18], [0.49, -0.24], [0.69, -0.29], [0.83, -0.3], [0.92, -0.26], [0, 0.1], [0, 0.35], [0, 0.55], [0,
  0.65], [-0.2, 0.66], [-0.13, 0.72], [0, 0.73], [0.13, 0.72], [0.2, 0.66], [-0.72, -0.04], [-0.62, -0.11],
  [-0.43, -0.1], [-0.26, 0.07], [-0.4, 0.09], [-0.58, 0.08], [0.26, 0.07], [0.43, -0.1], [0.62, -0.11], [0.72,
  -0.04], [0.58, 0.08], [0.4, 0.09], [-0.34, 0.94], [-0.19, 0.88], [-0.1, 0.87], [0, 0.89], [0.1, 0.87], [0.19,
  0.88], [0.34, 0.94], [0.18, 1.04], [0.1, 1.07], [0, 1.07], [-0.1, 1.07], [-0.18, 1.04], [-0.3, 0.95], [-0.08,
  0.93], [0, 0.93], [0.08, 0.93], [0.3, 0.95], [0.08, 0.99], [0, 0.99], [-0.08, 0.99],
]

/**
 * Contorno do olho de um bicho pela cor: a mancha que destoa do pelo em volta, junto do ponto `c` já achado. Seis pontos na
 * ordem iBUG (canto, dois de cima, canto, dois de baixo) ou `null` quando ela não se separa. `apart` = distância entre os olhos.
 */
export function eyeRim(view: View, c: P2, apart: number): P2[] | null {
  const n = 32 // células do centro à beira da janela, de um terço da distância entre os olhos
  const N = 2 * n + 1
  const cell = (0.34 * apart) / n
  const far = (k: number) => (Math.hypot((k % N) - n, Math.floor(k / N) - n) * cell) / apart
  const tone = Array.from({ length: N * N }, (_, k) => {
    const q = view(Math.round(c[0] + ((k % N) - n) * cell), Math.round(c[1] + (Math.floor(k / N) - n) * cell))
    return q && lab(q)
  })
  const at = (q: number[], part: number) => q.sort((x, y) => x - y)[Math.floor(part * (q.length - 1))]
  const ring = tone.filter((q, k): q is Rgb => !!q && far(k) > 0.24 && far(k) < 0.33)
  if (ring.length < 100) return null
  const fur = [1, 2].map((i) => at(ring.map((q) => q[i]), 0.5))
  // Só a cor, sem o claro-escuro: sombra e brilho do pelo não contam.
  const gap = tone.map((q) => (q ? Math.hypot(q[1] - fur[0], q[2] - fur[1]) : 0))
  const high = at(gap.filter((_, k) => far(k) < 0.12), 0.8)
  const vivid = high >= Math.max(14, 2 * at(gap.filter((_, k) => tone[k] && far(k) > 0.24 && far(k) < 0.33), 0.75))
  // Olho claro no pelo malhado (onça): a cor não separa, mas o traço preto em volta dele sim.
  const shine = at(tone.filter((q, k): q is Rgb => !!q && far(k) < 0.12).map((q) => q[0]), 0.8)
  if (!vivid && !(shine > 40)) return null
  /** Engorda (ou, com `on` falso, emagrece) a mancha em `r` células. */
  const grow = (m: boolean[], r: number, on: boolean) => m.map((x, k) => {
    if (x === on) return x
    const [i, j] = [k % N, Math.floor(k / N)]
    for (let v = -r; v <= r; v++) for (let u = -r; u <= r; u++) if (u * u + v * v <= r * r && i + u >= 0 && i + u < N && j + v >= 0 && j + v < N && m[k + v * N + u] === on) return on
    return x
  })
  /** A maior mancha com alguma célula a menos de `reach` do centro. */
  const blob = (mark: boolean[], reach: number, ok = (_: number[]) => true) => {
    let top: number[] = []
    for (let s = 0; s < N * N; s++) {
      if (!mark[s]) continue
      mark[s] = false
      const list = [s]
      for (let q = 0; q < list.length; q++) {
        const [i, j] = [list[q] % N, Math.floor(list[q] / N)]
        for (const [k, inside] of [[list[q] - 1, i > 0], [list[q] + 1, i < N - 1], [list[q] - N, j > 0], [list[q] + N, j < N - 1]] as const) if (inside && mark[k]) { mark[k] = false; list.push(k) }
      }
      if (list.length > top.length && list.some((k) => far(k) < reach) && ok(list)) top = list
    }
    return top
  }
  const edge = (k: number) => k % N === 0 || k % N === N - 1 || k < N || k >= N * (N - 1)
  // Fecha a pupila e o brilho; solta fio de pelo encostado.
  let mark = gap.map((g) => g > 0.45 * high)
  if (!vivid) {
    // A parte clara que o traço preto cerca, mais o que ela cerca: a pupila. O traço fino falha num ponto e a parte clara vaza
    // para o pelo branco: engrossa-se o traço e vale o corte mais baixo que o fecha em volta de algo do tamanho de um olho.
    let inside: number[] = []
    for (let part = 0.4; part < 0.9 && !inside.length; part += 0.05) inside = blob(grow(tone.map((q) => !!q && q[0] > part * shine), 1, false), 0.12, (l) => !l.some(edge) && l.length > 90)
    const core = new Set(inside)
    const light = new Set(grow(tone.map((_, k) => core.has(k)), 1, true).flatMap((m, k) => (m ? [k] : [])))
    if (!light.size) return null
    mark = tone.map((_, k) => light.has(k))
    for (;;) {
      const hole = blob(mark.map((m, k) => !m && !light.has(k)), 1, (l) => !l.some(edge))
      if (!hole.length) break
      for (const k of hole) { mark[k] = true; light.add(k) }
    }
  }
  for (const [r, on] of [[vivid ? 3 : 5, true], [vivid ? 3 : 5, false], [2, false], [2, true]] as const) mark = grow(mark, r, on)
  const eye = blob(mark, 0.05)
  const [xs, ys] = [eye.map((k) => k % N), eye.map((k) => Math.floor(k / N))]
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  // Encostou na beira da janela: emendou no pelo claro em volta do olho.
  if (eye.length < 60 || !x0 || !y0 || x1 === N - 1 || y1 === N - 1) return null
  const put = (x: number, y: number): P2 => [c[0] + (x - n) * cell, c[1] + (y - n) * cell]
  const column = (x: number) => ys.filter((_, k) => xs[k] === x)
  const tip = (x: number) => put(x, at(ys.filter((_, k) => Math.abs(xs[k] - x) < 2), 0.5))
  const [a, b] = [1, 2].map((t) => Math.round(x0 + (t * (x1 - x0)) / 3))
  return [tip(x0), put(a, Math.min(...column(a))), put(b, Math.min(...column(b))), tip(x1), put(b, Math.max(...column(b))), put(a, Math.max(...column(a)))]
}

/** Os 68 pontos de um bicho a partir do contorno dos dois olhos e da boca: os do molde, levados pelo melhor encaixe linear. */
export function beastPoints(rims: [P2[], P2[]], mouth: NonNullable<PaintedFace['mouth']>): P2[] {
  const mid = (l: P2[]): P2 => [0, 1].map((k) => l.reduce((s, p) => s + p[k], 0) / l.length) as P2
  const marks = [[36, 37, 38, 39, 40, 41], [42, 43, 44, 45, 46, 47], [48], [54], [51, 62], [57, 66]].map((ids) => mid(ids.map((i) => CAT[i])))
  const seen = [mid(rims[0]), mid(rims[1]), mouth.left, mouth.right, mouth.upper, mouth.lower]
  const [m, s] = [mid(marks), mid(seen)]
  const sum = (f: (k: number) => number) => marks.reduce((t, _, k) => t + f(k), 0)
  const d = (k: number, c: number) => marks[k][c] - m[c]
  const [uu, uv, vv] = [sum((k) => d(k, 0) ** 2), sum((k) => d(k, 0) * d(k, 1)), sum((k) => d(k, 1) ** 2)]
  const slope = [0, 1].map((c) => {
    const [u, v] = [0, 1].map((e) => sum((k) => d(k, e) * (seen[k][c] - s[c])))
    return [(u * vv - v * uv) / (uu * vv - uv * uv), (v * uu - u * uv) / (uu * vv - uv * uv)]
  })
  const out = CAT.map((p) => slope.map(([a, b], c) => s[c] + a * (p[0] - m[0]) + b * (p[1] - m[1])) as P2)
  return [...out.slice(0, 36), ...rims[0], ...rims[1], ...out.slice(48)]
}

/** Correlação do claro-escuro de um olho com o outro espelhado, no melhor encaixe. */
function mirrored(view: View, a: PaintedEye, b: PaintedEye): number {
  const cell = (0.35 * (a.width + b.width)) / 12
  let top = -1
  for (let v = -3; v <= 3; v++) for (let u = -3; u <= 3; u++) {
    const pairs: P2[] = []
    for (let j = -12; j <= 12; j++) for (let i = -12; i <= 12; i++) {
      const p = view(Math.round(a.look[0] + i * cell), Math.round(-a.look[1] + j * cell))
      const q = view(Math.round(b.look[0] - (i + u) * cell), Math.round(-b.look[1] + (j + v) * cell))
      if (p && q) pairs.push([lab(p)[0], lab(q)[0]])
    }
    const [mp, mq] = [0, 1].map((k) => pairs.reduce((s, x) => s + x[k], 0) / pairs.length)
    let [pq, pp, qq] = [0, 0, 0]
    for (const [p, q] of pairs) { pq += (p - mp) * (q - mq); pp += (p - mp) ** 2; qq += (q - mq) ** 2 }
    top = Math.max(top, pq / Math.sqrt(pp * qq))
  }
  return top
}

/** Quanto a boca pode ficar atrás dos olhos, em distâncias entre eles. */
const BEHIND = 0.3

/** A boca: abaixo dos olhos e no meio deles, a mancha larga mais vermelha ou escura que a pele em volta. */
function paintedMouth(view: View, [a, b]: [PaintedEye, PaintedEye], depth?: (x: number, y: number) => number): PaintedFace['mouth'] {
  const N = 60 // células por distância entre os olhos
  const [dx, dy] = [b.look[0] - a.look[0], b.look[1] - a.look[1]]
  const [ox, oy] = [(a.look[0] + b.look[0]) / 2, (a.look[1] + b.look[1]) / 2]
  // (u, v) em células: u ao longo dos olhos, v para baixo.
  const at = (u: number, v: number): P2 => [ox + (u * dx + v * dy) / N, -(oy + (u * dy - v * dx) / N)]
  const face = depth ? Math.min(depth(...at(-N / 2, 0)), depth(...at(N / 2, 0))) : 0
  const [U, V0, V1] = [N, Math.round(0.15 * N), Math.round(1.25 * N)]
  const W = 2 * U + 1
  const H = V1 - V0 + 1
  const tone = Array.from({ length: W * H }, (_, k) => {
    const [x, y] = at((k % W) - U, Math.floor(k / W) + V0)
    const c = view(Math.round(x), Math.round(y))
    return c && lab(c)
  })
  const median = (q: number[]) => q.sort((x, y) => x - y)[q.length >> 1]
  // Pele de comparação: a de perto (mediana numa janela larga), que acompanha sombra e focinho de outra cor.
  const R = Math.round(0.35 * N)
  const local = (i: number, j: number): Rgb | null => {
    const near: Rgb[] = []
    for (let y = -R; y <= R; y += 4) for (let x = -R; x <= R; x += 4) {
      const [p, q] = [i + x, j + y]
      const t = p >= 0 && q >= 0 && p < W && q < H ? tone[q * W + p] : null
      if (t) near.push(t)
    }
    return near.length > 20 ? [0, 1, 2].map((c) => median(near.map((t) => t[c]))) as Rgb : null
  }
  const coarse = new Map<number, Rgb | null>()
  const skinAt = (i: number, j: number) => {
    const key = (j >> 2) * W + (i >> 2)
    if (!coarse.has(key)) coarse.set(key, local(i, j))
    return coarse.get(key)!
  }
  const skin = tone.map((t, k) => t && skinAt(k % W, Math.floor(k / W)))
  // Boca embaixo de bigode se emenda na sombra dele: sem achar no corte comum, só o que é bem escuro.
  const common = tone.map((t, k) => !!skin[k] && gapOf(t!, skin[k]!) > 14 && (t![0] < skin[k]![0] - 8 || t![1] > skin[k]![1] + 10))
  // A janela larga fica por último: nela entram a sombra do pescoço e a orelha.
  // Mas se só sobrou mancha na altura do peito, a boca pode ser larga e ter encostado na borda: aí vale olhar nela.
  const near = widestMark(common, 0.25, 0.8)
  const plain = near && Math.min(...near) / W + V0 > 0.9 * N ? widestMark(common, 0.25, 1) : near
  const hidden = plain ? null : widestMark(tone.map((t, k) => !!skin[k] && t![0] < skin[k]![0] - 60), 0.5, 0.8)
  // Risquinho fino e claro, a boca fechada de muito desenho: só abaixo do nariz e se nada mais serviu.
  const faint = () => widestMark(tone.map((t, k) => !!skin[k] && t![0] < skin[k]![0] - 5), 0.5, 0.8)
  const found = plain ?? hidden ?? widestMark(common, 0.25, 1) ?? faint()
  if (!found) return null
  const cells = found.map((k): P2 => [(k % W) - U, Math.floor(k / W) + V0])
  const pick = (f: (c: P2) => number) => cells.reduce((m, c) => (f(c) < f(m) ? c : m))
  const [l, r] = [pick((c) => c[0]), pick((c) => -c[0])]
  const middle = cells.filter((c) => Math.abs(c[0] - (l[0] + r[0]) / 2) < 0.1 * (r[0] - l[0]) + 1)
  if (!middle.length) return null
  const u = Math.round((l[0] + r[0]) / 2)
  const [top, low] = [Math.min(...middle.map((c) => c[1])), Math.max(...middle.map((c) => c[1]))]
  if (hidden) {
    // O bigode esconde os cantos: ficam nivelados com os olhos, na largura de uma boca pequena.
    const [v, half] = [(top + low) / 2, Math.max((r[0] - l[0]) / 2, 0.2 * N)]
    return { left: at(u - half, v), right: at(u + half, v), upper: at(u, top - 1), lower: at(u, low + 1) }
  }
  // Boca em pé: os pontos mais à esquerda e à direita caem em alturas quaisquer e entortavam a cabeça.
  // Ficam nivelados, na largura de uma boca redonda (mais estreita, o interior dela vazava).
  if (low - top > r[0] - l[0]) {
    const [v, half] = [(top + low) / 2, (low - top) / 2]
    return { left: at(u - half, v), right: at(u + half, v), upper: at(u, top - 1), lower: at(u, low + 1) }
  }
  return { left: at(...l), right: at(...r), upper: at(u, top - 1), lower: at(u, low + 1) }

  /** A mancha solta mais larga e vermelha no meio do rosto, de `high` para baixo. */
  function widestMark(mark: boolean[], high: number, reach: number): number[] | null {
    const done = new Uint8Array(W * H)
    let best: { list: number[]; score: number } | null = null
    for (let s = 0; s < W * H; s++) {
      if (!mark[s] || done[s]) continue
      done[s] = 1
      const list = [s]
      let edge = false
      for (let q = 0; q < list.length; q++) {
        const [i, j] = [list[q] % W, Math.floor(list[q] / W)]
        if (Math.abs(i - U) >= Math.round(reach * N) || !j || j === H - 1) edge = true
        for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
          const k = (j + y) * W + i + x
          if (i + x >= 0 && i + x < W && j + y >= 0 && j + y < H && mark[k] && !done[k]) { done[k] = 1; list.push(k) }
        }
      }
      if (edge) continue
      const us = list.map((k) => (k % W) - U)
      const vs = list.map((k) => Math.floor(k / W) + V0)
      const [u0, u1] = [Math.min(...us), Math.max(...us)]
      const wide = u1 - u0 + 1
      const v = vs.reduce((x, y) => x + y, 0) / vs.length
      if (wide < (high > 0.3 ? 0.08 : 0.12) * N || Math.abs(u0 + u1) / 2 > 0.22 * N || v < high * N) continue
      // A sombra do pescoço e a gola ficam atrás do rosto: em desenho de boca miúda elas ganhavam da boca.
      if (depth && median(list.map((k) => depth(...at((k % W) - U, Math.floor(k / W) + V0)))) < face - BEHIND * Math.hypot(dx, dy)) continue
      // Sombra embaixo do queixo: ali a pele já dobra para dentro. Recuo por altura: 1,00 nela; nas bocas certas, até 0,36.
      const [y0, y1, x] = [Math.min(...vs), Math.max(...vs), Math.round((u0 + u1) / 2)]
      if (depth && y1 - y0 >= 0.06 * N && depth(...at(x, y0)) - depth(...at(x, y1)) > (0.7 * (y1 - y0) * Math.hypot(dx, dy)) / N) continue
      const red = median(list.map((k) => tone[k]![1] - skin[k]![1]))
      // Mais alta que larga só a boca em "o", bem vermelha e cheia (macaco de desenho: 39 e 0,75).
      const tall = Math.max(...vs) - Math.min(...vs) + 1
      if (wide < (red > 30 && list.length > 0.6 * wide * tall ? 0.5 : 0.8) * tall) continue
      // Boca de desenho fica entre 0,4 e 0,7 da distância entre os olhos; de 0,9 para baixo já é gola ou camisa.
      const score = wide * (1 + Math.max(0, red) / 15) * (1 - Math.abs(u0 + u1) / N) * (v > 0.85 * N ? 0.5 : 1)
      if (!best || score > best.score) best = { list, score }
    }
    return best && best.list
  }
}

/**
 * O detector de gente põe a boca em cima do bigode, e a fenda está logo abaixo dele. Quanto descer, em distâncias
 * entre os olhos (0 = os lábios lidos já servem). `row(v)` é a cor (Lab) na altura v abaixo da linha lida.
 * Só vale com as três coisas: pelo sem cor de pele na linha lida, uma linha bem escura e pele depois dela.
 */
export function underMoustache(row: (v: number) => Rgb | null): number {
  const color = (q: Rgb) => Math.hypot(q[1], q[2])
  const hair = [-0.16, -0.12, -0.08, -0.04, 0].map(row)
  if (hair.some((q) => !q || color(q) > 12 || q[0] < 30)) return 0
  const pale = hair.map((q) => q![0]).sort((a, b) => a - b)[2]
  let slit = [0, 0.5 * pale]
  for (let v = 0.04; v < 0.29; v += 0.02) { const q = row(v); if (q && q[0] < slit[1]) slit = [v, q[0]] }
  const skin = [0.06, 0.1, 0.14].map((d) => row(slit[0] + d)).filter((q) => q && color(q) > 15).length
  return slit[0] && skin > 1 ? slit[0] : 0
}

/**
 * Boca lida no contorno claro do lábio de cima (anão de lábio escuro): quanto descer até o traço entre os lábios, ou 0.
 * O ponto certo cai num traço escuro; ali ele é mais claro que a pele logo acima, e o traço, bem mais escuro que os dois
 * lábios, vem depois. Mesma medida de `underMoustache`; só para boca fechada.
 */
export function underLip(row: (v: number) => Rgb | null): number {
  const light = (v: number) => row(v)?.[0] ?? NaN
  const here = Math.min(...[-0.02, 0, 0.02].map(light))
  const above = [-0.12, -0.1, -0.08, -0.06].map(light).sort((a, b) => a - b)[2]
  if (!(here > 1.1 * above)) return 0
  let slit = [0, 0.5 * here]
  for (let v = 0.04; v < 0.29; v += 0.02) { const q = light(v); if (q < slit[1]) slit = [v, q] }
  return slit[0] && Math.max(...[0.02, 0.04, 0.06, 0.08].map((d) => light(slit[0] + d))) > here ? slit[0] : 0
}

/**
 * Até onde a linha da boca segue além de um canto. O detector é de gente: em boca larga (macaco,
 * palhaço) ele para no meio da linha. Segue o traço mais escuro que a pele de cima e de baixo,
 * enquanto sobe: a que desce é barba ou ruga, e a reta costuma ser sombra. Em pixels, y para baixo;
 * `eye` = distância entre os olhos. Devolve o próprio canto quando não há o que seguir.
 */
export function mouthEnd(view: View, corner: P2, other: P2, along: P2, eye: number): P2 {
  const side = Math.sign((corner[0] - other[0]) * along[0] + (corner[1] - other[1]) * along[1])
  const at = (u: number, v: number): P2 => [corner[0] + eye * (side * u * along[0] - v * along[1]), corner[1] + eye * (side * u * along[1] + v * along[0])]
  const light = (u: number, v: number) => {
    const [x, y] = at(u, v).map(Math.round)
    let [sum, n] = [0, 0]
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const c = view(x + a, y + b)
      if (c) { sum += lab(c)[0]; n++ }
    }
    return n ? sum / n : 100
  }
  /** O ponto mais marcado da linha nesta coluna, perto de `v`: [altura, quanto é mais escuro que os dois lados]. */
  const line = (u: number, v: number, reach: number): [number, number] => {
    const column = Array.from({ length: Math.round((2 * (reach + 0.12)) / 0.01) + 1 }, (_, i) => light(u, v - reach - 0.12 + i * 0.01))
    let best: [number, number] = [v, -1]
    for (let i = 12; i < column.length - 12; i++) {
      const deep = Math.min(Math.max(...column.slice(i - 12, i - 2)), Math.max(...column.slice(i + 3, i + 13))) - column[i]
      if (deep > best[1]) best = [v - reach - 0.12 + i * 0.01, deep]
    }
    return best
  }
  const step = 0.02
  let [v] = line(-0.3, 0, 0.15)
  const inside: number[] = []
  let u = -0.3
  for (; u < 0; u += step) {
    const [w, deep] = line(u, v, 0.03)
    v = w
    inside.push(deep)
  }
  const need = Math.max(12, 0.4 * inside.sort((a, b) => a - b)[inside.length >> 1])
  let [end, top, gap] = [[0, 0], Infinity, 0]
  for (u = 0; u < 0.5 && gap < 3; u += step) {
    const [w, deep] = line(u, v, 0.03)
    v = w
    top = Math.min(top, v)
    if (v > top + 0.02) break
    gap = deep < need ? gap + 1 : 0
    if (!gap) end = [u, v]
  }
  return end[1] > -0.06 ? corner : at(end[0], end[1])
}
