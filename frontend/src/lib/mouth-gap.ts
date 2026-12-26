/**
 * Acha a boca que o modelo já traz ABERTA: um vão de ar entre o céu da boca e o assoalho, esculpido
 * na forma. Nesse caso o rig não corta nada: usa a abertura que existe e só diz, para cada ponto,
 * quanto ele acompanha a mandíbula.
 *
 * Mede com raios verticais no referencial do rosto (x direita, y cima, z frente): onde uma face
 * virada para cima (assoalho) tem logo acima uma face virada para baixo (céu), há ar no meio.
 * Os lábios encostados de uma boca fechada dão uma fresta fina, que não passa no tamanho mínimo.
 */
import * as THREE from 'three'
import type { V3 } from './face-template'

export interface MouthGap {
  /** Largura da boca marcada (canto a canto). */
  width: number
  /** Extremos do vão em x. */
  x0: number
  x1: number
  /** Beira do lábio de baixo e do de cima, na frente do vão. */
  lower: (x: number) => number
  upper: (x: number) => number
  /** Onde o vão começa (lábios) e termina (garganta), em z. */
  front: (x: number) => number
  back: (x: number) => number
  /** Altura do meio do vão; fora dele, a do ponto mais próximo que tem vão. */
  middle: (x: number, z: number) => number
  /** O ponto está na parede do vão (céu, assoalho, dentes esculpidos), não na pele de fora? */
  inside: (x: number, y: number, z: number) => boolean
  /**
   * Por vértice: 0 = parado com o crânio, 1 = vai inteiro com a mandíbula. Contínuo pela MALHA: a
   * garganta e os cantos esticam, e um dente de cima segue o céu da boca mesmo pendendo até embaixo.
   */
  jaw: (p: ArrayLike<number>, tri: ArrayLike<number>, count: number) => Float32Array
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
const smooth = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t) }

/** Vão mínimo para contar como boca aberta, em larguras de boca: altura, fundura e extensão. */
const MIN_HEIGHT = 0.08
const MIN_DEPTH = 0.1
const MIN_SPAN = 0.35

export function findMouthGap(
  p: ArrayLike<number>, tri: ArrayLike<number>,
  at: { left: V3; right: V3; upper: V3; lower: V3 }, mirrored = false,
): MouthGap | null {
  const { left, right, upper, lower } = at
  const W = Math.hypot(right[0] - left[0], right[1] - left[1], right[2] - left[2])
  if (!(W > 0)) return null
  const step = W / 64
  const X0 = Math.min(left[0], right[0]) - 0.3 * W
  const Z0 = Math.min(left[2], right[2], upper[2], lower[2]) - 0.6 * W
  const nx = Math.ceil((Math.abs(right[0] - left[0]) + 0.6 * W) / step) + 1
  const nz = Math.min(400, Math.ceil((Math.max(left[2], right[2], upper[2], lower[2]) + 0.2 * W - Z0) / step) + 1)
  const top = Math.max(left[1], right[1], upper[1]) + 0.3 * W
  const bottom = lower[1] - 0.25 * W

  // ── Raios: alturas em que cada um cruza a superfície, e para onde ela olha ──
  const hits: [y: number, up: boolean][][] = Array.from({ length: nx * nz }, () => [])
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, c] = [tri[t] * 3, tri[t + 1] * 3, tri[t + 2] * 3]
    const [ax, az, bx, bz, cx, cz] = [p[a], p[a + 2], p[b], p[b + 2], p[c], p[c + 2]]
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - X0) / step))
    const i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - X0) / step))
    const j0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - Z0) / step))
    const j1 = Math.min(nz - 1, Math.floor((Math.max(az, bz, cz) - Z0) / step))
    if (i0 > i1 || j0 > j1) continue
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
    if (Math.abs(den) < 1e-12) continue
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const [x, z] = [X0 + i * step, Z0 + j * step]
        const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den
        const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den
        if (u < 0 || v < 0 || u + v > 1) continue
        // Normal em y = −den (x, z trocados em relação ao plano xy).
        hits[j * nx + i].push([u * p[a + 1] + v * p[b + 1] + (1 - u - v) * p[c + 1], den < 0 !== mirrored])
      }
    }
  }
  const air = hits.map((h) => {
    h.sort((q, r) => q[0] - r[0])
    const out: [number, number][] = []
    for (let k = 0; k + 1 < h.length; k++) {
      const [lo, hi] = [h[k], h[k + 1]]
      if (lo[1] && !hi[1] && lo[0] > bottom && hi[0] < top && hi[0] - lo[0] > 0.02 * W) out.push([lo[0], hi[0]])
    }
    return out
  })

  // ── O vão da boca: o mais alto entre os lábios marcados, e tudo o que se liga a ele ──
  let seed = -1
  let tallest = 0
  air.forEach((list, k) => {
    const x = X0 + (k % nx) * step
    if (Math.abs(x - (left[0] + right[0]) / 2) > 0.3 * W) return
    for (const [lo, hi] of list) {
      const m = (lo + hi) / 2
      if (hi - lo > tallest && m > lower[1] - 0.05 * W && m < upper[1] + 0.05 * W) { tallest = hi - lo; seed = k }
    }
  })
  if (seed < 0) return null
  const gap = new Map<number, [number, number]>([[seed, air[seed].reduce((m, q) => (q[1] - q[0] > m[1] - m[0] ? q : m))]])
  const queue = [seed]
  for (let k = 0; k < queue.length; k++) {
    const c = queue[k]
    const [lo, hi] = gap.get(c)!
    const i = c % nx
    for (const n of [i > 0 ? c - 1 : -1, i + 1 < nx ? c + 1 : -1, c - nx, c + nx]) {
      if (n < 0 || n >= air.length || gap.has(n)) continue
      const next = air[n].find(([a, b]) => Math.min(b, hi) - Math.max(a, lo) > 0.01 * W)
      if (next) { gap.set(n, next); queue.push(n) }
    }
  }

  // ── Por coluna: beira dos lábios, frente e fundo ──
  const cols: { i: number; lo: number; hi: number; front: number; back: number }[] = []
  for (let i = 0; i < nx; i++) {
    let [f, b] = [-1, -1]
    for (let j = 0; j < nz; j++) if (gap.has(j * nx + i)) { if (b < 0) b = j; f = j }
    if (f < 0) continue
    const [lo, hi] = gap.get(f * nx + i)!
    cols.push({ i, lo, hi, front: Z0 + f * step, back: Z0 + b * step })
  }
  const mid = cols.filter((c) => Math.abs(X0 + c.i * step - (left[0] + right[0]) / 2) < 0.2 * W)
  const median = (a: number[]) => [...a].sort((q, r) => q - r)[a.length >> 1] ?? 0
  if (cols.length * step < MIN_SPAN * W || median(mid.map((c) => c.hi - c.lo)) < MIN_HEIGHT * W
    || median(mid.map((c) => c.front - c.back)) < MIN_DEPTH * W) return null

  const line = (key: 'lo' | 'hi' | 'front' | 'back') => {
    let y = cols.map((c) => c[key])
    for (let pass = 0; pass < 3; pass++) y = y.map((q, k) => (y[Math.max(0, k - 1)] + 2 * q + y[Math.min(y.length - 1, k + 1)]) / 4)
    return (x: number) => {
      const f = clamp((x - X0) / step, cols[0].i, cols[cols.length - 1].i)
      let k = cols.findIndex((c) => c.i >= f)
      if (k <= 0) k = Math.min(1, cols.length - 1)
      const [a, b] = [cols[k - 1] ?? cols[k], cols[k]]
      const t = b.i === a.i ? 0 : clamp((f - a.i) / (b.i - a.i), 0, 1)
      return y[Math.max(0, k - 1)] * (1 - t) + y[k] * t
    }
  }
  const [lowerAt, upperAt, front, back] = [line('lo'), line('hi'), line('front'), line('back')]
  const [x0, x1] = [X0 + cols[0].i * step, X0 + cols[cols.length - 1].i * step]
  const cell = (x: number, z: number): [number, number] | undefined => {
    const i = Math.round((clamp(x, x0, x1) - X0) / step)
    const j = Math.round((clamp(z, back(x), front(x)) - Z0) / step)
    for (const d of [0, -1, 1, -2, 2, -3, 3]) { const g = gap.get((j + d) * nx + i); if (g) return g }
    return undefined
  }
  const middle = (x: number, z: number) => {
    const g = cell(x, z)
    return g ? (g[0] + g[1]) / 2 : (lowerAt(x) + upperAt(x)) / 2
  }
  const inside = (x: number, y: number, z: number) => {
    if (x < x0 - 2 * step || x > x1 + 2 * step || z < back(x) - 0.06 * W || z > front(x)) return false
    const g = cell(x, z)
    return !!g && y > g[0] - 0.05 * W && y < g[1] + 0.05 * W
  }
  const jaw = (q: ArrayLike<number>, faces: ArrayLike<number>, count: number) => {
    // Vértices no mesmo lugar (costura de UV) contam como um só.
    const id = new Int32Array(count)
    const seen = new Map<string, number>()
    for (let v = 0; v < count; v++) {
      const key = `${Math.round((q[v * 3] / W) * 1e5)},${Math.round((q[v * 3 + 1] / W) * 1e5)},${Math.round((q[v * 3 + 2] / W) * 1e5)}`
      id[v] = seen.get(key) ?? v
      if (id[v] === v) seen.set(key, v)
    }
    const w = new Float32Array(count)
    const normal = new Float32Array(count * 3)
    const near = new Map<number, Set<number>>()
    for (let v = 0; v < count; v++) {
      const [x, y, z] = [q[v * 3], q[v * 3 + 1], q[v * 3 + 2]]
      const off = middle(x, z) - y
      const deep = x < x0 || x > x1 ? 0 : smooth((z - back(x)) / (0.15 * W))
      w[v] = 0.5 + 0.5 * Math.sign(off) * Math.max(deep, smooth(Math.abs(off) / (0.12 * W)))
      if (id[v] === v && inside(x, y, z)) near.set(v, new Set())
    }
    if (!near.size) return w
    for (let t = 0; t < faces.length; t += 3) {
      const f = [id[faces[t]], id[faces[t + 1]], id[faces[t + 2]]]
      if (!f.some((v) => near.has(v))) continue
      const [a, b, c] = f.map((v) => [q[v * 3], q[v * 3 + 1], q[v * 3 + 2]])
      const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]]
      const s = mirrored ? -1 : 1
      const n = [s * (uy * vz - uz * vy), s * (uz * vx - ux * vz), s * (ux * vy - uy * vx)]
      for (const v of f) {
        for (let k = 0; k < 3; k++) normal[v * 3 + k] += n[k]
        const ring = near.get(v)
        if (ring) for (const o of f) if (o !== v) ring.add(o)
      }
    }
    // Certeza só onde a parede é claramente assoalho ou céu; o resto recebe dos vizinhos na malha.
    const free: [number, number[]][] = []
    for (const [v, ring] of near) {
      const [x, y, z] = [q[v * 3], q[v * 3 + 1], q[v * 3 + 2]]
      const g = cell(x, z)!
      const ny = normal[v * 3 + 1] / (Math.hypot(normal[v * 3], normal[v * 3 + 1], normal[v * 3 + 2]) || 1)
      const [floor, roof] = [ny > 0.5 && Math.abs(y - g[0]) < 0.04 * W, ny < -0.5 && Math.abs(y - g[1]) < 0.04 * W]
      if ((floor || roof) && z > back(x) + 0.15 * W) w[v] = floor ? 1 : 0
      else free.push([v, [...ring]])
    }
    for (let pass = 0; pass < 120; pass++) for (const [v, ring] of free) if (ring.length) w[v] = ring.reduce((s, o) => s + w[o], 0) / ring.length
    for (let v = 0; v < count; v++) w[v] = w[id[v]]
    return w
  }
  return {
    width: W, x0, x1, lower: lowerAt, upper: upperAt, front, back, middle,
    inside, jaw,
  }
}

/**
 * Fecha uma boca que o modelo trouxe aberta: em repouso os lábios se encostam, e `jawOpen` passa a devolver a
 * abertura original. `lift` é a mandíbula subindo inteira (por vértice); aqui cada ponto da beira de baixo recebe
 * o que falta para chegar à de cima. Escreve em `p` e devolve o movimento de abrir, que refaz a abertura do modelo
 * com peso `amount` (ou 1, se passar disso). `null`, sem mexer em nada: risada de canto a canto, em que a beira de
 * baixo teria de subir muito mais num lugar que no outro e o rosto dobraria.
 */
export function shutMouth(g: MouthGap, p: number[] | Float32Array, lift: Float32Array, jaw: ArrayLike<number>, amount: number): Float32Array | null {
  const N = 32
  const n = lift.length / 3
  const at = (k: number) => g.x0 + ((g.x1 - g.x0) * k) / N
  let lack = Array.from({ length: N + 1 }, (_, k) => {
    const x = at(k)
    let [best, near] = [Infinity, -1]
    for (let v = 0; v < n; v++) {
      if (!(jaw[v] > 0.5)) continue
      const d = Math.hypot(p[v * 3] - x, p[v * 3 + 1] - g.lower(x), p[v * 3 + 2] - g.front(x))
      if (d < best) [best, near] = [d, v]
    }
    return near < 0 ? 0 : g.upper(x) - g.lower(x) - lift[near * 3 + 1]
  })
  for (let pass = 0; pass < 3; pass++) lack = lack.map((q, k) => (lack[Math.max(0, k - 1)] + 2 * q + lack[Math.min(N, k + 1)]) / 4)
  if (lack.some((q) => Math.abs(q) > 0.3 * g.width)) return null
  const open = new Float32Array(n * 3)
  for (let v = 0; v < n; v++) {
    const [x, y] = [p[v * 3], p[v * 3 + 1]]
    const f = clamp((x - g.x0) / (g.x1 - g.x0), 0, 1) * N
    const k = Math.min(N - 1, Math.floor(f))
    const beside = Math.max(0, g.x0 - x, x - g.x1)
    const near = Math.exp(-(((y - g.lower(x)) / (0.3 * g.width)) ** 2) - (beside / (0.15 * g.width)) ** 2)
    const c = [lift[v * 3], lift[v * 3 + 1] + (lack[k] + (lack[k + 1] - lack[k]) * (f - k)) * near * jaw[v], lift[v * 3 + 2]]
    for (let i = 0; i < 3; i++) { p[v * 3 + i] += c[i]; open[v * 3 + i] = -c[i] / Math.min(1, amount) }
  }
  return open
}

/**
 * O mesmo vão com as beiras onde quem olha de frente as vê: num rosto inclinado o lábio de cima desce à frente do de
 * baixo, e a altura medida por dentro passa da beira. `depth` é a superfície vista de frente.
 */
export function seenGap(g: MouthGap, depth: (x: number, y: number) => number): MouthGap {
  const N = 48
  const edge = (side: 1 | -1) => {
    let line = Array.from({ length: N + 1 }, (_, k) => {
      const x = g.x0 + ((g.x1 - g.x0) * k) / N
      const lips = g.front(x) - 0.2 * (g.front(x) - g.back(x))
      const middle = (g.lower(x) + g.upper(x)) / 2
      const reach = (g.upper(x) - g.lower(x)) / 2 + 0.1 * g.width
      for (let d = 0; d < reach; d += 0.005 * g.width) if (depth(x, middle + side * d) > lips) return middle + side * d
      return side > 0 ? g.upper(x) : g.lower(x)
    })
    for (let pass = 0; pass < 2; pass++) line = line.map((q, k) => (line[Math.max(0, k - 1)] + 2 * q + line[Math.min(N, k + 1)]) / 4)
    return (x: number) => {
      const f = clamp((x - g.x0) / (g.x1 - g.x0), 0, 1) * N
      const k = Math.min(N - 1, Math.floor(f))
      return line[k] + (line[k + 1] - line[k]) * (f - k)
    }
  }
  return { ...g, lower: edge(-1), upper: edge(1) }
}

/**
 * O quanto um ponto do lábio de baixo sobe para encostar no de cima, numa boca que é só um sulco. Alcança o dobro
 * da altura do vão: mais curto, a pele de baixo passaria por cima de si mesma.
 */
export function dentLift(g: MouthGap, x: number, y: number): number {
  const tall = g.upper(x) - g.lower(x)
  const beside = Math.max(0, g.x0 - x, x - g.x1)
  return tall * Math.exp(-(((y - g.lower(x)) / Math.max(0.25 * g.width, 2 * tall)) ** 2) - (beside / (0.15 * g.width)) ** 2)
}

/** Quanto escurecer cada ponto da boca que o modelo trouxe aberta: nada nos lábios e dentes da frente, quase tudo na garganta. */
export function throatDark(g: MouthGap, p: ArrayLike<number>, count: number): Float32Array {
  return Float32Array.from({ length: count }, (_, v) => {
    const [x, y, z] = [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]
    return g.inside(x, y, z) ? 0.92 * smooth((g.front(x) - z - 0.12 * g.width) / (0.4 * g.width)) : 0
  })
}

/** Película escura sobre o fundo da boca, que o gerador pinta com pedaços da pele de fora. Anda com os mesmos movimentos. */
export function throatFilm(skin: THREE.BufferGeometry, tri: ArrayLike<number>, dark: Float32Array, name: string): THREE.Mesh | null {
  const from: number[] = []
  const at = new Map<number, number>()
  const index: number[] = []
  for (let t = 0; t < tri.length; t += 3) {
    const f = [tri[t], tri[t + 1], tri[t + 2]]
    if (!f.some((v) => dark[v] > 0.02)) continue
    for (const v of f) {
      if (!at.has(v)) { at.set(v, from.length); from.push(v) }
      index.push(at.get(v)!)
    }
  }
  if (!index.length) return null
  const pick = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
    const b = new THREE.BufferAttribute(Float32Array.from({ length: from.length * 3 }, (_, i) => a.getComponent(from[Math.floor(i / 3)], i % 3)), 3)
    b.name = a.name
    return b
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', pick(skin.getAttribute('position')))
  geo.setAttribute('color', new THREE.BufferAttribute(Float32Array.from({ length: from.length * 4 }, (_, i) => (i % 4 === 3 ? dark[from[i >> 2]] ?? 0 : [0.02, 0.004, 0.005][i % 4])), 4))
  geo.setIndex(index)
  geo.morphTargetsRelative = true
  geo.morphAttributes.position = (skin.morphAttributes.position ?? []).map(pick)
  // Sem luz, e à frente da pele por deslocamento de profundidade: é a mesma superfície.
  const film = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }))
  film.name = name
  film.updateMorphTargets()
  return film
}
