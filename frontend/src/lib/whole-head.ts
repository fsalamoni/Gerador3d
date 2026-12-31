import * as THREE from 'three'
import type { FaceLandmarks, V3 } from './face-frame'

/**
 * Cabeça inteira a partir de um lado só. De uma imagem quase de perfil, o gerador inventa o lado que não vê: sai um lado de escamas com
 * olho e o outro liso, sem nada (Lagarto arqueiro). Aqui o lado bom é copiado para o outro, forma e pintura, e cabeça e corpo ficam de
 * frente. Guardado na receita; o arquivo do personagem não muda.
 */
export interface Whole {
  /** O plano do meio da cabeça: normal, virada para o lado refeito, e distância. */
  n: V3
  d: number
  /** Altura, no pescoço, acima da qual o lado liso sai. */
  cut: number
  /** Pouco acima da boca: entre `cut` e ela, gola e ombreira que só existem do lado refeito ficam. */
  top: number
  /** Distância da pele espelhada a partir da qual uma peça é roupa, e não o lado liso do rosto. */
  loose: number
  /** Altura dos ombros: dali para baixo só o corpo gira. */
  low: number
  /** Quanto a cabeça e o corpo giram em volta de `pivot` (x, z), em radianos. */
  turn: [head: number, body: number]
  pivot: [number, number]
  /** Quanto tudo anda para o lado, para a cabeça ficar no meio do quadro. */
  shift: number
}

const smooth = (t: number) => { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x) }
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const flip = (p: V3, w: Pick<Whole, 'n' | 'd'>): V3 => { const s = 2 * (dot(p, w.n) - w.d); return [p[0] - s * w.n[0], p[1] - s * w.n[1], p[2] - s * w.n[2]] }

/** Pontos em casas, para achar o mais perto sem olhar todos. */
function nearest(points: V3[], cell: number) {
  const cells = new Map<number, number[]>()
  const key = (x: number, y: number, z: number) => ((x + 512) * 1024 + y + 512) * 1024 + z + 512
  const at = (p: V3) => p.map((q) => Math.floor(q / cell))
  points.forEach((p, i) => { const [x, y, z] = at(p); const k = key(x, y, z); const l = cells.get(k); if (l) l.push(i); else cells.set(k, [i]) })
  /** O mais perto entre as casas vizinhas, ou −1; e a distância. */
  return (p: V3): [number, number] => {
    const [x, y, z] = at(p)
    let [who, best] = [-1, Infinity]
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) for (const i of cells.get(key(x + a, y + b, z + c)) ?? []) {
      const q = points[i]
      const e = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2
      if (e < best) { best = e; who = i }
    }
    return [who, Math.sqrt(best)]
  }
}

/** Parte de um lado com pintura lisa onde o outro tem detalhe; medido nos 50 com rosto da biblioteca: o lagarto 0,45, o seguinte 0,31. */
const BLANK = 0.38
/** Grão a partir do qual a pele tem detalhe pintado. */
const ROUGH = 0.04
/** Pontos espalhados na cabeça para medir. */
const SPREAD = 12000

/** Medidas do rosto em pé; `null` com o arquivo deitado ou de cabeça para baixo: não se arrisca. */
function measures(lm: FaceLandmarks) {
  const mid = (a: V3, b: V3) => a.map((q, k) => (q + b[k]) / 2) as V3
  const [eyes, mouth] = [mid(lm.eyeLeft, lm.eyeRight), mid(lm.mouthLeft, lm.mouthRight)]
  // Em focinho o detector põe os cantos da boca ora altos, ora baixos: a altura que não muda é a do lábio de baixo.
  mouth[1] = Math.min(mouth[1], lm.lowerLip[1])
  const face = eyes[1] - mouth[1]
  const wide = Math.hypot(lm.eyeRight[0] - lm.eyeLeft[0], lm.eyeRight[2] - lm.eyeLeft[2])
  return face > 0.15 * wide && wide > 0 ? { eyes, mouth, face, wide } : null
}
type Measures = NonNullable<ReturnType<typeof measures>>

/** A cabeça em pontos espalhados por igual na pele: o lado liso tem triângulos maiores, e pelo meio deles o plano puxava para lá. */
function scatter(geo: THREE.BufferGeometry, { eyes, mouth, face, wide }: Measures) {
  const [pos, index] = [geo.getAttribute('position'), geo.getIndex()]
  const vert = (i: number): V3 => { const k = index ? index.getX(i) : i; return [pos.getX(k), pos.getY(k), pos.getZ(k)] }
  const [P, N, T]: [V3[], V3[], number[]] = [[], [], []]
  const reach = Math.max(2.2 * wide, 1.6 * face)
  const head: [number, V3, number][] = []
  let skin = 0
  for (let t = 0; t + 2 < (index ?? pos).count; t += 3) {
    const [a, b, c] = [vert(t), vert(t + 1), vert(t + 2)]
    const m: V3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]
    if (m[1] < mouth[1] || Math.hypot(m[0] - eyes[0], m[1] - eyes[1], m[2] - eyes[2]) > reach) continue
    const [u, v] = [b.map((q, k) => q - a[k]), c.map((q, k) => q - a[k])]
    const x: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    const l = Math.hypot(...x)
    if (!l) continue
    skin += l
    head.push([t, x.map((q) => q / l) as V3, l])
  }
  if (head.length < 500) return null
  const edge = Math.sqrt(skin / 2 / SPREAD)
  let [due, turnOf] = [0, 0]
  for (const [t, n, l] of head) for (due += (l / skin) * SPREAD; due >= 1; due--) {
    // Sequência que enche o triângulo por igual, sem sorteio: o mesmo arquivo dá sempre o mesmo resultado.
    let [u, v] = [(++turnOf * 0.7548776662) % 1, (turnOf * 0.5698402909) % 1]
    if (u + v > 1) [u, v] = [1 - u, 1 - v]
    const w = [1 - u - v, u, v]
    const corner = [0, 1, 2].map((j) => vert(t + j))
    P.push([0, 1, 2].map((c) => w.reduce((q, k, j) => q + k * corner[j][c], 0)) as V3)
    N.push(n)
    T.push(t)
  }
  return { P, N, T, edge, near: nearest(P, Math.max(2 * edge, 0.07 * wide)) }
}

const planeAt = (eyes: V3, [yaw, roll, off]: number[]): Pick<Whole, 'n' | 'd'> => {
  const n: V3 = [Math.cos(yaw) * Math.cos(roll), Math.sin(roll), -Math.sin(yaw) * Math.cos(roll)]
  return { n, d: dot(n, eyes) + off }
}
const eyeYaw = (lm: FaceLandmarks) => Math.atan2(-(lm.eyeRight[2] - lm.eyeLeft[2]), lm.eyeRight[0] - lm.eyeLeft[0])

/** O plano que melhor põe um lado da cabeça em cima do outro ([giro, tombo, distância]) e quanto sobrou. */
function mirror({ P, near }: NonNullable<ReturnType<typeof scatter>>, { eyes, wide }: Measures, from: number): [number[], number] {
  const some = P.filter((_, i) => i % Math.ceil(P.length / 1500) === 0)
  const cap = 0.13 * wide
  const cost = (x: number[]) => { const w = planeAt(eyes, x); return some.reduce((s, p) => s + Math.min(cap, near(flip(p, w))[1]), 0) / some.length }
  let [best, least] = [[from, 0, 0], Infinity]
  for (let a = -4; a <= 4; a++) for (let o = -1; o <= 1; o++) { const x = [from + a * 0.17, 0, o * 0.15 * wide]; const c = cost(x); if (c < least) { least = c; best = x } }
  for (let step = [0.1, 0.06, 0.08 * wide]; step[0] > 0.004;) {
    let moved = false
    for (let k = 0; k < 3; k++) for (const s of [-1, 1]) { const x = best.map((q, i) => (i === k ? q + s * step[k] : q)); const c = cost(x); if (c < least) { least = c; best = x; moved = true } }
    if (!moved) step = step.map((q) => q / 2)
  }
  return [best, least]
}

/**
 * De que lado a que lado a cabeça vai, da esquerda para a direita da tela, medido na forma dela: os pontos marcados erram até 12° em
 * quem está reto. `null` quando os dois lados não são espelho um do outro.
 */
export function headAcross(geo: THREE.BufferGeometry, lm: FaceLandmarks): V3 | null {
  const size = measures(lm)
  const skin = size && scatter(geo, size)
  if (!skin) return null
  const [best, least] = mirror(skin, size, eyeYaw(lm))
  if (!(least < 0.08 * size.wide)) return null
  // Um quepe torto tomba a forma: o tombo só vale até onde os olhos e a boca concordam.
  const slope = (l: V3, r: V3) => Math.atan2(r[1] - l[1], Math.hypot(r[0] - l[0], r[2] - l[2]))
  const rolls = [best[1], slope(lm.eyeLeft, lm.eyeRight), slope(lm.mouthLeft, lm.mouthRight)]
  const side = Math.sign(best[1])
  const roll = rolls.every((q) => Math.sign(q) === side) ? side * Math.min(...rolls.map(Math.abs)) : 0
  return planeAt(size.eyes, [best[0], roll, 0]).n
}

/** Acha o lado liso e o plano do meio da cabeça; `null` quando os dois lados têm pintura, ou quando não são espelho um do outro. */
export function findWhole(geo: THREE.BufferGeometry, lm: FaceLandmarks, texel: (u: number, v: number) => V3, log?: (x: unknown) => void): Whole | null {
  const [pos, uv, index] = [geo.getAttribute('position'), geo.getAttribute('uv'), geo.getIndex()]
  // Modelo com ossos ou expressões próprias não é busto gerado de imagem: fica como veio.
  if (!uv || !index || geo.getAttribute('skinIndex') || geo.groups.length > 1 || Object.keys(geo.morphAttributes).length) return null
  const size = measures(lm)
  if (!size) return null
  const { eyes, mouth, face, wide } = size
  const tri = index.array
  const vert = (i: number): V3 => [pos.getX(i), pos.getY(i), pos.getZ(i)]
  /** Quanto a claridade muda dentro do triângulo `t`: escama e poro dão valor alto, borrão dá quase zero. */
  const grain = (t: number) => {
    const l = [[1, 0], [0, 1], [0, 0], [0.5, 0.5], [0.5, 0], [0, 0.5]].map(([x, y]) => {
      const w = [1 - x - y, x, y].map((q) => 0.1 + 0.7 * q)
      const [a, b] = [uv.getX.bind(uv), uv.getY.bind(uv)].map((f) => w.reduce((s, q, k) => s + q * f(tri[t + k]), 0))
      const q = texel(a, b)
      return q[0] * 0.3 + q[1] * 0.59 + q[2] * 0.11
    })
    const mean = l.reduce((s, q) => s + q, 0) / l.length
    return l.reduce((s, q) => s + Math.abs(q - mean), 0) / l.length / (mean + 12)
  }
  const skin = scatter(geo, size)
  if (!skin) return null
  const { P, N, T, edge, near } = skin
  const own = T.map(grain)
  // Um triângulo só diz pouco: vale a média dos pontos do mesmo pedacinho de pele.
  const patch = P.map((p) => p.map((q) => Math.floor(q / (3 * edge))).join())
  const mean = new Map<string, [number, number]>()
  patch.forEach((k, i) => { const m = mean.get(k) ?? [0, 0]; mean.set(k, [m[0] + own[i], m[1] + 1]) })
  const G = patch.map((k) => mean.get(k)![0] / mean.get(k)![1])
  const from = eyeYaw(lm)
  const plane = (x: number[]) => planeAt(eyes, x)
  /** Parte lisa de cada lado: [normal negativa, normal positiva]. */
  const blank = (w: Pick<Whole, 'n' | 'd'>): [number, number] => {
    const ahead = [-w.n[2], 0, w.n[0]] // horizontal, no plano do meio
    const sum = [[0, 0], [0, 0]]
    P.forEach((p, i) => {
      const s = dot(p, w.n) - w.d
      if (Math.abs(s) < 0.12 * wide || dot(N[i], ahead) < -0.3 || dot(p, ahead) - dot(eyes, ahead) < -0.9 * wide) return
      const [k, miss] = near(flip(p, w))
      if (k < 0 || miss > 0.15 * wide) return
      const side = sum[s < 0 ? 0 : 1]
      side[1]++
      if (G[k] > ROUGH && G[i] < 0.45 * G[k]) side[0]++
    })
    return [sum[0][0] / (sum[0][1] || 1), sum[1][0] / (sum[1][1] || 1)]
  }
  // Barato primeiro: pelo plano dos pontos marcados quase todo personagem já mostra que tem os dois lados.
  const first = blank(plane([from, 0, 0]))
  log?.({ first })
  if (Math.max(...first) < 0.7 * BLANK) return null
  const [best, least] = mirror(skin, size, from)
  const base = plane(best)
  const share = blank(base)
  log?.({ yaw: (best[0] * 180) / Math.PI, roll: (best[1] * 180) / Math.PI, off: best[2], least: least / wide, share })
  const side = share[1] > share[0] ? 1 : 0
  if (share[side] < BLANK || share[1 - side] > 0.15 || least > 0.08 * wide) return null
  const w = side ? base : { n: base.n.map((q) => -q) as V3, d: -base.d }

  // Onde emendar: a altura do pescoço em que o lado bom espelhado mais se parece com o que já está lá, em forma e cor.
  const tone = (t: number): V3 => texel((uv.getX(tri[t]) + uv.getX(tri[t + 1]) + uv.getX(tri[t + 2])) / 3, (uv.getY(tri[t]) + uv.getY(tri[t + 1]) + uv.getY(tri[t + 2])) / 3)
  // Um ponto por triângulo; em malha enorme, um a cada tantos.
  const every = Math.ceil(tri.length / 3 / 60000)
  const ids = Array.from({ length: Math.ceil(tri.length / 3 / every) }, (_, i) => 3 * i * every)
  const all = ids.map((t) => { const l = [0, 1, 2].map((k) => vert(tri[t + k])); return [0, 1, 2].map((c) => (l[0][c] + l[1][c] + l[2][c]) / 3) as V3 })
  const where = nearest(all, 0.12 * wide + edge)
  let [cut, worst] = [NaN, Infinity]
  for (let h = mouth[1] - 0.1 * face; h > mouth[1] - face; h -= 0.05 * face) {
    let [sum, count] = [0, 0]
    all.forEach((p, i) => {
      if (Math.abs(p[1] - h) > 0.04 * face || dot(p, w.n) - w.d > 0) return
      const [k, miss] = where(flip(p, w))
      const [a, b] = [tone(ids[i]), k < 0 ? [0, 0, 0] : tone(ids[k])]
      count++
      sum += k < 0 ? 2 : miss / (0.12 * wide) + Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 60
    })
    log?.({ h: +h.toFixed(3), m: +(sum / count).toFixed(3), count })
    if (count > 8 && sum / count < worst) { worst = sum / count; cut = h }
  }
  if (!(worst < 1.2)) return null

  // Os ombros: onde a largura passa de vez e meia a do pescoço. O corpo olha para onde a linha mais larga dele manda.
  const slab = (h: number) => all.filter((p) => Math.abs(p[1] - h) < 0.05 * face)
  const span = (l: V3[]) => { const x = l.map((p) => p[0]).sort((a, b) => a - b); return x.length ? x[Math.floor(0.98 * x.length)] - x[Math.floor(0.02 * x.length)] : 0 }
  const throat = slab(cut)
  const neck = span(throat)
  const floor = all.reduce((m, p) => Math.min(m, p[1]), Infinity)
  let low = cut - 0.2 * face
  while (low > floor + 0.1 * face && span(slab(low)) < 1.5 * neck) low -= 0.05 * face
  const torso = all.filter((p) => p[1] < low)
  const c = torso.reduce((s, p) => [s[0] + p[0] / torso.length, s[1] + p[2] / torso.length], [0, 0])
  const [xx, xz, zz] = torso.reduce((s, p) => [s[0] + (p[0] - c[0]) ** 2, s[1] + (p[0] - c[0]) * (p[2] - c[1]), s[2] + (p[2] - c[1]) ** 2], [0, 0, 0])
  const [tilt, spread] = [0.5 * Math.atan2(2 * xz, xx - zz), Math.hypot(xx - zz, 2 * xz) / (xx + zz)]
  // O plano dá a linha do rosto; frente é o lado em que estão os lábios.
  let look = Math.atan2(-w.n[2], w.n[0])
  const lips = [lm.upperLip[0] - eyes[0], lm.upperLip[2] - eyes[2]]
  const middle = throat.reduce((s, p) => [s[0] + p[0] / throat.length, s[1] + p[2] / throat.length], [0, 0])
  if (Math.sin(look) * (lips[0] || 0) + Math.cos(look) * (lips[1] || 0) < 0) look += Math.PI
  look = Math.atan2(Math.sin(look), Math.cos(look))
  // Tronco quase redondo não diz para onde olha: vai junto com a cabeça.
  const body = spread > 0.25 ? -tilt : look
  const apart = Math.abs(Math.atan2(Math.sin(look - body), Math.cos(look - body)))
  log?.({ cut, worst, low, neck, head: (look * 180) / Math.PI, body: (body * 180) / Math.PI, spread, middle })
  const box = new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute)
  return { ...w, cut, top: mouth[1] + 0.3 * face, loose: 0.1 * wide, low, turn: [-look, apart < 1.3 ? -body : -look], pivot: middle as [number, number], shift: (box.min.x + box.max.x) / 2 - middle[0] }
}

/** Um ponto (ou direção) do arquivo no personagem já de frente; `h`: a altura que decide se é cabeça ou corpo. */
function turned(p: V3, w: Whole, h: number, way = false): V3 {
  const a = w.turn[1] + (w.turn[0] - w.turn[1]) * smooth((h - w.low) / (w.cut - w.low || 1))
  const [x, z] = way ? [p[0], p[2]] : [p[0] - w.pivot[0], p[2] - w.pivot[1]]
  const [u, v] = [Math.cos(a) * x + Math.sin(a) * z, Math.cos(a) * z - Math.sin(a) * x]
  return way ? [u, p[1], v] : [u + w.pivot[0] + w.shift, p[1], v + w.pivot[1]]
}

/** Os pontos do rosto na cabeça inteira: os do lado bom valem, os do outro são o espelho deles. */
export function wholeLandmarks(lm: FaceLandmarks, w: Whole): FaceLandmarks {
  const put = (p: V3) => turned(p, w, p[1])
  const bad = (p: V3) => dot(p, w.n) - w.d
  const pair = (l: V3, r: V3): [V3, V3] => (bad(l) > bad(r) ? [put(flip(r, w)), put(r)] : [put(l), put(flip(l, w))])
  const mid = (p: V3): V3 => { const s = bad(p); return put([p[0] - s * w.n[0], p[1] - s * w.n[1], p[2] - s * w.n[2]]) }
  const [eyeLeft, eyeRight] = pair(lm.eyeLeft, lm.eyeRight)
  const [mouthLeft, mouthRight] = pair(lm.mouthLeft, lm.mouthRight)
  return { eyeLeft, eyeRight, mouthLeft, mouthRight, upperLip: mid(lm.upperLip), lowerLip: mid(lm.lowerLip) }
}

/** A malha com a cabeça inteira e de frente. A pintura é a mesma: o lado refeito lê os mesmos pontos dela. */
export function makeWhole(geo: THREE.BufferGeometry, w: Whole): THREE.BufferGeometry {
  const names = Object.keys(geo.attributes)
  const size = names.map((k) => geo.getAttribute(k).itemSize)
  const data: number[][] = names.map((k, j) => { const a = geo.getAttribute(k); const out: number[] = []; for (let i = 0; i < a.count; i++) for (let c = 0; c < size[j]; c++) out.push(a.getComponent(i, c)); return out })
  const [ip, inn] = [names.indexOf('position'), names.indexOf('normal')]
  const P = data[ip]
  const at = (i: number): V3 => [P[3 * i], P[3 * i + 1], P[3 * i + 2]]
  const above = (i: number) => P[3 * i + 1] - w.cut
  const side = (i: number) => dot(at(i), w.n) - w.d
  const tri = geo.getIndex()!.array
  const box = new THREE.Box3().setFromBufferAttribute(geo.getAttribute('position') as THREE.BufferAttribute)
  const count = geo.getAttribute('position').count
  const tall = box.max.y - box.min.y
  const tiny = 1e-5 * tall
  /** Faixa da emenda: nela o lado refeito vai encostando no que já estava lá. */
  const band = 0.25 * (w.cut - w.low)
  const cache = new Map<string, number>()
  /** Vértice novo no ponto em que a aresta cruza o corte `f`. */
  const cross = (a: number, b: number, f: (i: number) => number, tag: string): number => {
    const [lo, hi] = a < b ? [a, b] : [b, a]
    const k = `${tag}${lo},${hi}`
    const old = cache.get(k)
    if (old !== undefined) return old
    const t = f(lo) / (f(lo) - f(hi))
    data.forEach((l, j) => { for (let c = 0; c < size[j]; c++) l.push(l[lo * size[j] + c] * (1 - t) + l[hi * size[j] + c] * t) })
    const made = P.length / 3 - 1
    cache.set(k, made)
    return made
  }
  /** A parte do polígono em que `f` ≤ 0. */
  const clip = (poly: number[], f: (i: number) => number, tag: string): number[] => poly.flatMap((a, k) => {
    const b = poly[(k + 1) % poly.length]
    const [x, y] = [f(a), f(b)]
    return [...(x <= tiny ? [a] : []), ...((x < -tiny && y > tiny) || (x > tiny && y < -tiny) ? [cross(a, b, f, tag)] : [])]
  })
  // Roupa só do lado refeito (gola, ombreira) que passa do corte: longe da pele espelhada e presa ao que fica embaixo.
  const near = nearest(Array.from({ length: count }, (_, i) => i).filter((i) => side(i) <= 0).map((i) => flip(at(i), w)), w.loose)
  const spot = (i: number) => at(i).map((q) => Math.round(q / tiny / 10)).join()
  const cloth = new Set<number>()
  const rim: number[] = []
  const joins = new Map<string, number[]>()
  for (let t = 0; t < tri.length; t += 3) {
    const all = [tri[t], tri[t + 1], tri[t + 2]]
    if (all.some((i) => side(i) < 0 || P[3 * i + 1] > w.top) || !all.some((i) => above(i) > 0) || !all.some((i) => near(at(i))[1] > w.loose)) continue
    if (all.some((i) => above(i) <= 0)) rim.push(t)
    for (const i of all) { const k = spot(i); joins.set(k, [...(joins.get(k) ?? []), t]) }
  }
  while (rim.length) {
    const t = rim.pop()!
    if (cloth.has(t)) continue
    cloth.add(t)
    for (let k = 0; k < 3; k++) rim.push(...(joins.get(spot(tri[t + k])) ?? []))
  }
  const out: number[] = []
  const fan = (poly: number[], to = out) => { for (let k = 2; k < poly.length; k++) to.push(poly[0], poly[k - 1], poly[k]) }
  const copy: number[] = []
  for (let t = 0; t < tri.length; t += 3) {
    const all = [tri[t], tri[t + 1], tri[t + 2]]
    const s = all.map(side)
    const good = s.every((q) => q <= tiny)
    if (good || cloth.has(t) || all.every((i) => above(i) <= 0)) out.push(...all)
    else { fan(clip(all, side, 's')); fan(clip(clip(all, (i) => -side(i), 's'), above, 'h')) }
    if (s.some((q) => q < -tiny) && all.some((i) => above(i) > -band)) fan(clip(good ? all : clip(all, side, 's'), (i) => -(above(i) + band), 'b'), copy)
  }
  // O que já estava do lado refeito, em volta da emenda.
  const there: number[] = []
  for (let t = 0; t < tri.length; t += 3) if ([0, 1, 2].some((k) => side(tri[t + k]) > 0 && Math.abs(above(tri[t + k])) < 3 * band)) there.push(t)
  const [face, V, Q] = [new THREE.Triangle(), new THREE.Vector3(), new THREE.Vector3()]
  const land = (p: V3): V3 => {
    V.set(...p)
    let [best, hit] = [Infinity, p]
    for (const t of there) {
      face.a.set(...at(tri[t])); face.b.set(...at(tri[t + 1])); face.c.set(...at(tri[t + 2]))
      const d = face.closestPointToPoint(V, Q).distanceToSquared(V)
      if (d < best) { best = d; hit = [Q.x, Q.y, Q.z] }
    }
    return hit
  }
  const twin = new Map<number, number>()
  const mirrored = (i: number): number => {
    const h = above(i)
    if (Math.abs(side(i)) <= tiny && h > 0) return i
    let k = twin.get(i)
    if (k !== undefined) return k
    k = P.length / 3
    twin.set(i, k)
    data.forEach((l, j) => { for (let c = 0; c < size[j]; c++) l.push(l[i * size[j] + c]) })
    let p = flip(at(i), w)
    const pull = 1 - smooth(h / (0.3 * band))
    if (pull > 0) {
      const q = land(p)
      // Abaixo do corte o lado refeito passa por dentro do que já estava lá: não sobra fresta na emenda.
      const sink = 1 - 0.04 * smooth(-h / band)
      p = [w.pivot[0] + (p[0] + (q[0] - p[0]) * pull - w.pivot[0]) * sink, p[1] + (q[1] - p[1]) * pull, w.pivot[1] + (p[2] + (q[2] - p[2]) * pull - w.pivot[1]) * sink]
    }
    P.splice(3 * k, 3, ...p)
    if (inn >= 0) { const n = data[inn]; const m: V3 = [n[3 * k], n[3 * k + 1], n[3 * k + 2]]; const s = 2 * dot(m, w.n); for (let c = 0; c < 3; c++) n[3 * k + c] -= s * w.n[c] }
    return k
  }
  for (let t = 0; t < copy.length; t += 3) out.push(mirrored(copy[t]), mirrored(copy[t + 2]), mirrored(copy[t + 1]))
  const n = P.length / 3
  for (let i = 0; i < n; i++) {
    const p = at(i)
    if (inn >= 0) {
      const l = data[inn]
      let m: V3 = [l[3 * i], l[3 * i + 1], l[3 * i + 2]]
      // No meio, a pele dos dois lados se encontra sem quina.
      if (Math.abs(side(i)) <= tiny && above(i) > 0) { const s = dot(m, w.n); m = m.map((q, c) => q - s * w.n[c]) as V3; const e = Math.hypot(...m) || 1; m = m.map((q) => q / e) as V3 }
      l.splice(3 * i, 3, ...turned(m, w, p[1], true))
    }
  }
  for (let i = 0; i < n; i++) { const p = at(i); P.splice(3 * i, 3, ...turned(p, w, p[1])) }
  // Só os vértices usados: o lado liso não pode contar no enquadramento.
  const seat = new Int32Array(n).fill(-1)
  let used = 0
  for (const i of out) if (seat[i] < 0) seat[i] = used++
  const made = new THREE.BufferGeometry()
  names.forEach((k, j) => {
    const list = new Float32Array(used * size[j])
    for (let i = 0; i < n; i++) if (seat[i] >= 0) for (let c = 0; c < size[j]; c++) list[seat[i] * size[j] + c] = data[j][i * size[j] + c]
    made.setAttribute(k, new THREE.BufferAttribute(list, size[j]))
  })
  made.setIndex(out.map((i) => seat[i]))
  return made
}

// ── Vestir ────────────────────────────────────────────────────────────────────

const worn = new WeakMap<THREE.Mesh, { raw: THREE.BufferGeometry; whole: Whole | false | undefined }>()

/** Em que cabeça estão os pontos desta malha: a refeita, a do arquivo por escolha da pessoa (`false`) ou a do arquivo. */
export const wholeOf = (mesh: THREE.Mesh): Whole | false | undefined => worn.get(mesh)?.whole

/** Põe a cabeça inteira (ou de volta a do arquivo) em `source`, a malha de origem de `mesh`; devolve a que vale. */
export function wearWhole(mesh: THREE.Mesh, source: THREE.BufferGeometry, whole: Whole | false | undefined): THREE.BufferGeometry {
  const now = worn.get(mesh)
  if (!now && !whole) { if (whole === false) worn.set(mesh, { raw: source, whole }); return source }
  if (now && JSON.stringify(now.whole) === JSON.stringify(whole)) return source
  const raw = now?.raw ?? source
  worn.set(mesh, { raw, whole })
  return whole ? makeWhole(raw, whole) : raw
}

/** Os pontos já na cabeça inteira, ou `null` se este rosto não precisa dela. */
export function wholeFace(geo: THREE.BufferGeometry, lm: FaceLandmarks, texel: ((u: number, v: number) => V3) | null): FaceLandmarks | null {
  const whole = texel && lm.whole === undefined && findWhole(geo, lm, texel)
  return whole ? { ...wholeLandmarks(lm, whole), whole } : null
}

/** Confere o que veio de um link ou do disco. */
export function parseWhole(raw: unknown): Whole | false | undefined {
  if (raw === false) return false
  if (!raw || typeof raw !== 'object') return undefined
  const o = raw as Record<string, unknown>
  const list = (x: unknown, n: number) => Array.isArray(x) && x.length === n && x.every((q) => typeof q === 'number' && Number.isFinite(q))
  const one = ['d', 'cut', 'top', 'loose', 'low', 'shift']
  if (!list(o.n, 3) || !list(o.turn, 2) || !list(o.pivot, 2) || !list(one.map((k) => o[k]), one.length)) return undefined
  if (Math.abs(Math.hypot(...(o.n as V3)) - 1) > 1e-3 || !((o.loose as number) > 0)) return undefined
  return Object.fromEntries(['n', 'turn', 'pivot', ...one].map((k) => [k, o[k]])) as unknown as Whole
}
