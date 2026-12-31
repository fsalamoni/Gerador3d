import { lab } from './painted-eye'

type V3 = [number, number, number]

/** Barba comprida: até onde ela vai e quanto cada ponto é barba. Tudo no referencial do rosto (cm, boca na origem). */
export interface Beard {
  /** Altura da ponta. */
  end: number
  /** Quanto o ponto é barba: 1 é barba (ou rosto), 0 é roupa, ombro ou pescoço. */
  at: (x: number, y: number, z: number) => number
}

const C = 0.15
const X0 = -16.05
const Y0 = -17
const W = 215
const H = 174
const N = W * H
const row = (y: number) => Math.max(0, Math.min(H - 1, Math.round((y - Y0) / C)))
const col = (x: number) => Math.max(0, Math.min(W - 1, Math.round((x - X0) / C)))
/** Quadro em que a barba é procurada: `new DepthMap(p, tri, ...BEARD_VIEW)`. */
export const BEARD_VIEW = [X0, Y0, W, H, C] as const

/** Cor com a sombra descontada: a mesma mecha no claro e no escuro fica parecida. */
function tone(c: V3): V3 {
  const [l, a, b] = lab(c)
  const k = 45 / (Math.max(l, 0) + 15)
  return [0.35 * l, k * a, k * b]
}
const gap = (a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number) => Math.hypot(a[i] - b[j], a[i + 1] - b[j + 1], a[i + 2] - b[j + 2])

/**
 * Separa a barba comprida da roupa pela pintura e pelo relevo, vistos de frente. Num rosto sem barba, logo abaixo do queixo
 * a superfície recua para o pescoço; na barba ela continua, com outra cor que não a da pele. Daí a barba se espalha pelo que
 * tem a cor dela e não muda de degrau; ombros e gola puxam para o outro lado. Barba curta devolve nulo: já segue o queixo.
 */
export function findBeard(depth: (x: number, y: number) => number, see: (x: number, y: number) => V3 | null, eyeY: number, low: number): Beard | null {
  // Rosto achatado de brinquedo ou focinho: o queixo não está onde as contas abaixo o procuram.
  if (eyeY < 4.6) return null
  const dep = new Float32Array(N).fill(-Infinity)
  const raw = new Float32Array(N * 3)
  const ok = new Uint8Array(N)
  for (let i = 0; i < N; i++) {
    const [x, y] = [X0 + (i % W) * C, Y0 + Math.floor(i / W) * C]
    const z = depth(x, y)
    const c = z > -50 ? see(x, y) : null
    if (!c) continue
    dep[i] = z
    raw.set(tone(c), i * 3)
    ok[i] = 1
  }
  const box = (x0: number, x1: number, y0: number, y1: number) => {
    const out: number[] = []
    for (let r = row(y0); r <= row(y1); r++) for (let c = col(x0); c <= col(x1); c++) if (ok[r * W + c]) out.push(r * W + c)
    return out
  }
  const median = (l: number[]) => (l.length > 5 ? l.sort((a, b) => a - b)[l.length >> 1] : NaN)
  const colour = (l: number[]) => [0, 1, 2].map((k) => median(l.map((i) => raw[i * 3 + k])))
  const level = (y0: number, y1: number) => median(box(-1, 1, y0, y1).map((i) => dep[i]))

  // Pele: o meio do nariz e as duas maçãs; vale a cor do meio entre as três.
  const cheeks = [colour(box(-0.6, 0.6, 0.45 * eyeY, 0.9 * eyeY)), colour(box(-3.4, -2, 0.45 * eyeY, 0.7 * eyeY)), colour(box(2, 3.4, 0.45 * eyeY, 0.7 * eyeY))]
  const skin = [0, 1, 2].map((k) => cheeks.map((c) => c[k]).sort((a, b) => a - b)[1])
  const hair = colour(box(-1.2, 1.2, low - 4.2, low - 2.4))
  // Quem manda é o volume; a cor só tira o rosto liso. No focinho (lábio bem abaixo dos cantos) o pelo do peito também continua o rosto, quase da mesma cor.
  if (!(gap(hair, 0, skin, 0) >= (low < -2 ? 9 : 4))) return null

  // Desce pelo meio enquanto o volume e a cor continuam.
  const z0 = level(low - 1.6, low - 0.8)
  let end = low - 1
  // Mais fundo que isto já não é barba, em cada altura.
  const behind = new Float32Array(H).fill(z0 - 7)
  const zs: number[] = []
  const tones = [hair]
  for (let y = low - 1; y > Y0 + 0.6; y -= 0.4) {
    const z = level(y - 0.2, y + 0.2)
    zs.push(z)
    // Trança fina que acompanha a curva do peito: recua depressa, mas continua à frente da roupa dos dois lados.
    if (!(z >= z0 - 6) || (zs.length > 4 && zs[zs.length - 5] - z > (y + 1.6 < low - 2 ? 1.4 : 2.2))) {
      const beside = (x: number) => median(box(x - 0.6, x + 0.6, y - 0.2, y + 0.2).map((i) => dep[i]))
      if (!(y < low - 8 && z > beside(-4) + 1 && z > beside(4) + 1 && zs.slice(-5).every((q, i, l) => !i || l[i - 1] - q < 0.7))) break
      for (let j = row(y - 0.4); j <= row(y); j++) behind[j] = z - 2
    }
    if (y < low - 2.4) {
      const c = colour(box(-1, 1, y - 0.4, y + 0.4))
      if (!(Math.min(...tones.map((t) => gap(c, 0, t, 0))) <= 14)) break
      tones.push(c)
    }
    end = y
  }
  if (low - end < 5) return null

  // Fio claro e fio escuro lado a lado são a mesma barba: compara a cor já borrada.
  const S = blur(raw, ok, 3, 1.6)
  const top = row(low - 0.5)
  const strip = new Uint8Array(N)
  for (const i of box(-1, 1, end + 0.3, low - 0.5)) if (i < top * W) strip[i] = 1
  const sample = (is: (i: number) => boolean) => {
    const l: number[] = []
    for (let i = 0; i < top * W; i++) if (ok[i] && is(i)) l.push(i)
    return l.length < 20 ? null : Array.from({ length: Math.min(l.length, 200) }, (_, k) => l[Math.floor((k * l.length) / Math.min(l.length, 200))] * 3)
  }
  const near = (l: number[] | null) => {
    const out = new Float32Array(N).fill(30)
    if (!l) return out
    const d = new Float32Array(l.length)
    for (let i = 0; i < top * W; i++) if (ok[i]) { for (let k = 0; k < l.length; k++) d[k] = gap(S, i * 3, S, l[k]); out[i] = d.sort()[Math.max(1, Math.floor(l.length / 20))] }
    return out
  }
  const mine = near(sample((i) => !!strip[i]))
  const other = near(sample((i) => mine[i] > 6 && (Math.abs(X0 + (i % W) * C) > 8.5 || Y0 + Math.floor(i / W) * C < end - 1.5 || dep[i] < z0 - 8)))

  // Cada ponto é a média dos vizinhos, com pouco peso através de degrau ou troca de cor: 1 é barba, 0 é corpo.
  const u = new Float32Array(N)
  const [right, up, pull, sum] = [new Float32Array(N), new Float32Array(N), new Float32Array(N), new Float32Array(N)]
  const bond = (i: number, j: number) => Math.exp(-(((dep[i] - dep[j]) / C / 2.2) ** 2) - (gap(S, i * 3, S, j * 3) / 3) ** 2) + 1e-4
  for (let i = 0; i < top * W; i++) {
    if (!ok[i]) continue
    const [x, y] = [Math.abs(X0 + (i % W) * C), Y0 + Math.floor(i / W) * C]
    if ((i + 1) % W && ok[i + 1]) { right[i] = bond(i, i + 1); sum[i] += right[i]; sum[i + 1] += right[i] }
    if (i + W < top * W && ok[i + W]) { up[i] = bond(i, i + W); sum[i] += up[i]; sum[i + W] += up[i] }
    const p = (mine[i] > 14 ? 0.2 : 1) / (1 + Math.exp((mine[i] - other[i]) / 2.5))
    const held = strip[i] || (y > low - 1.2 && x < 5)
    pull[i] = held ? 50 : dep[i] > behind[Math.floor(i / W)] ? 0.03 * p : 0
    sum[i] += pull[i] + 0.003 + 0.03 * (1 - p) + 0.02 * (1 - p) * clamp((x - 8) / 3) + 0.03 * clamp((end - 0.8 - y) / 1.2)
    u[i] = held ? 1 : 0
  }
  for (let round = 0; round < 400; round++) {
    for (let k = 0; k < top * W; k++) {
      const i = round % 2 ? top * W - 1 - k : k
      if (!ok[i]) continue
      const s = pull[i] + right[i] * u[i + 1] + up[i] * u[i + W] + (i % W ? right[i - 1] * u[i - 1] : 0) + (i >= W ? up[i - W] * u[i - W] : 0)
      u[i] += 1.8 * (s / sum[i] - u[i])
    }
  }

  // Só o que a superfície liga ao queixo sem degrau; vão entre mechas é barba também.
  const on = new Uint8Array(N)
  const queue: number[] = []
  // Começa no queixo e também na altura da boca: a mecha que desce da bochecha pode ter um vão escuro até o meio (anão ruivo antigo).
  for (let i = 0; i < top * W; i++) if ((strip[i] || (i >= (top - 4) * W && dep[i] > z0 - 7)) && u[i] > 0.5) { on[i] = 1; queue.push(i) }
  for (const i of queue) for (const j of [i % W ? i - 1 : -1, (i + 1) % W ? i + 1 : -1, i - W, i + W]) {
    if (j < 0 || j >= top * W || on[j] || !ok[j] || !(u[j] > 0.5) || Math.abs(dep[i] - dep[j]) > 0.45) continue
    on[j] = 1
    queue.push(j)
  }
  for (let i = top * W; i < (top + 2) * W; i++) on[i] = ok[i]
  const whole = fill(on)
  const mask = new Float32Array(N)
  for (let i = 0; i < N; i++) mask[i] = i < top * W ? Number(whole[i] && dep[i] > behind[Math.floor(i / W)]) : 0
  // Na silhueta a barba faz a volta, e ao lado dela já é o fundo ou a roupa mais atrás: a volta vai junto.
  // `front` é a frente da barba também em volta dela: quem fica bem atrás é corpo, mesmo na borda macia.
  const front = Float32Array.from(dep)
  const rim: number[] = []
  for (let i = 0; i < top * W; i++) {
    let [best, from] = [mask[i] ? 0 : 82, -1]
    for (let q = -9; q <= 9 && best; q++) for (let p = -9; p <= 9; p++) {
      const [x, j, d] = [(i % W) + p, i + q * W + p, p * p + q * q]
      if (d < best && x >= 0 && x < W && j >= 0 && j < top * W && mask[j]) [best, from] = [d, j]
    }
    if (from < 0) continue
    if (best < 17 && !(ok[i] && dep[i] > dep[from] - 1.5)) rim.push(i)
    front[i] = Math.max(dep[i], dep[from] + 1)
  }
  // Vão entre a frente da barba e o que está atrás dela, na borda. A lateral dá a volta até perto do meio dele, e a passagem para o
  // corpo cabe no resto: com a mesma fundura em todo lugar, a lateral da barba grossa ficava presa e a pintura esticava (Papai Noel).
  const room = new Float32Array(N).fill(5)
  for (let i = 0; i < top * W; i++) {
    if (front[i] === -Infinity) continue
    let [beside, seen] = [-Infinity, false]
    for (let q = -9; q <= 9; q += 3) for (let p = -9; p <= 9; p += 3) {
      const [x, j] = [(i % W) + p, i + q * W + p]
      if (x >= 0 && x < W && j >= 0 && j < top * W && !mask[j] && dep[j] < front[i] - 1) [beside, seen] = [Math.max(beside, dep[j]), true]
    }
    if (seen) room[i] = Math.min(10, front[i] - beside)
  }
  const back = blur(room, null, 1, 5)
  for (const i of rim) mask[i] = 1
  for (let i = top * W; i < (top + 14) * W; i++) mask[i] = mask[(top - 1) * W + (i % W)]
  // ponytail: borda de 3 mm; mais estreita rasga onde a malha é grossa, mais larga arrasta a gola.
  const soft = blur(mask, null, 1, 2)
  return {
    end,
    at: (x, y, z) => {
      const [fx, fy] = [(x - X0) / C, (Math.min(y, low - 0.6) - Y0) / C]
      if (!(fx >= 0 && fy >= 0 && fx < W - 1 && fy < H - 1)) return 0
      const [i, j] = [Math.floor(fx), Math.floor(fy)]
      const [a, b, k] = [fx - i, fy - j, j * W + i]
      const m = (soft[k] * (1 - a) + soft[k + 1] * a) * (1 - b) + (soft[k + W] * (1 - a) + soft[k + W + 1] * a) * b
      // Nuca, costas e gola alta ficam atrás da barba, na mesma direção.
      const near = Math.round(fy) * W + Math.round(fx)
      return smooth((m - 0.15) / 0.7) * (1 - smooth((Math.max(depth(x, y), front[near]) - z - 0.3 * back[near]) / (0.6 * back[near])))
    },
  }
}

const clamp = (x: number) => Math.min(1, Math.max(0, x))
const smooth = (x: number) => { const t = clamp(x); return t * t * (3 - 2 * t) }

/** Borrão de Gauss de `n` canais, só com os pontos que valem. */
function blur(src: Float32Array, ok: Uint8Array | null, n: number, sigma: number): Float32Array {
  const R = Math.ceil(3 * sigma)
  const kernel = Array.from({ length: 2 * R + 1 }, (_, i) => Math.exp(-((i - R) ** 2) / (2 * sigma * sigma)))
  const pass = (from: Float32Array, mass: Float32Array, step: number): [Float32Array, Float32Array] => {
    const [out, m] = [new Float32Array(N * n), new Float32Array(N)]
    for (let i = 0; i < N; i++) for (let o = -R; o <= R; o++) {
      const j = i + o * step
      if (step === 1 ? Math.floor(j / W) !== Math.floor(i / W) : j < 0 || j >= N) continue
      const w = kernel[o + R]
      m[i] += w * mass[j]
      for (let k = 0; k < n; k++) out[i * n + k] += w * from[j * n + k]
    }
    return [out, m]
  }
  const [a, b] = pass(...pass(ok ? src.map((v, i) => v * ok[Math.floor(i / n)]) : src, ok ? Float32Array.from(ok) : new Float32Array(N).fill(1), 1), W)
  return a.map((v, i) => v / Math.max(b[Math.floor(i / n)], 1e-3))
}

/** Fecha frestas de até 2,4 cm e buracos cercados. */
function fill(on: Uint8Array): Uint8Array {
  const [P, w, h] = [9, W + 18, H + 18]
  let m = new Uint8Array(w * h)
  for (let i = 0; i < N; i++) if (on[i]) m[(Math.floor(i / W) + P) * w + (i % W) + P] = 1
  const grow = (value: number) => {
    const next = m.slice()
    for (let i = w; i < m.length - w; i++) if (m[i] !== value && (m[i - 1] === value || m[i + 1] === value || m[i - w] === value || m[i + w] === value)) next[i] = value
    m = next
  }
  for (let k = 0; k < 8; k++) grow(1)
  for (let k = 0; k < 8; k++) grow(0)
  const out = new Uint8Array(m.length)
  const queue = [0]
  out[0] = 1
  for (const i of queue) for (const j of [i - 1, i + 1, i - w, i + w]) if (j >= 0 && j < m.length && !out[j] && !m[j]) { out[j] = 1; queue.push(j) }
  return on.map((_, i) => 1 - out[(Math.floor(i / W) + P) * w + (i % W) + P])
}
