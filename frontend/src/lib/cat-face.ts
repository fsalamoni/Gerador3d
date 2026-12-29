type V3 = [number, number, number]
/** Olhos no referencial do rosto (cm da referência; a boca fica na origem). */
export type Eyes = [V3, V3]

const apartOf = ([a, b]: Eyes) => Math.hypot(b[0] - a[0], b[1] - a[1])
const smooth = (t: number) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x) }

/** Vértices no mesmo lugar contam como um só; vizinhos pela superfície. */
function surface(P: ArrayLike<number>, tri: ArrayLike<number>, unit: number): { twin: Int32Array; next: Map<number, Set<number>>; normal: Float32Array; area: Float32Array } {
  const same = new Map<string, number>()
  const twin = Int32Array.from({ length: P.length / 3 }, (_, i) => {
    const k = [0, 1, 2].map((c) => Math.round((P[i * 3 + c] / unit) * 1e5)).join()
    return same.get(k) ?? (same.set(k, i), i)
  })
  const next = new Map<number, Set<number>>()
  const normal = new Float32Array(P.length)
  const area = new Float32Array(P.length / 3)
  for (let t = 0; t + 2 < tri.length; t += 3) {
    const [a, b, c] = [twin[tri[t]], twin[tri[t + 1]], twin[tri[t + 2]]]
    const [u, w] = [b, c].map((q) => [0, 1, 2].map((k) => P[q * 3 + k] - P[a * 3 + k]))
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    for (const i of [a, b, c]) { area[i] += Math.hypot(...n) / 6; for (let k = 0; k < 3; k++) normal[i * 3 + k] += n[k] }
    for (const i of [a, b, c]) for (const j of [a, b, c]) if (i !== j) (next.get(i) ?? next.set(i, new Set()).get(i)!).add(j)
  }
  for (let i = 0; i < normal.length; i += 3) { const l = Math.hypot(normal[i], normal[i + 1], normal[i + 2]) || 1; for (let k = 0; k < 3; k++) normal[i + k] /= l }
  return { twin, next, normal, area }
}

/**
 * Raspa os bigodes esculpidos: a geração faz deles galhos grossos e colados (tabaxis do dono). Onde a pele do focinho é
 * fina como uma folha, ela recolhe para a bochecha, esticada entre as beiras. Muda `P` no lugar; devolve quantos vértices recolheu.
 */
export function shave(P: number[], tri: ArrayLike<number>, eyes: Eyes, mirrored: boolean): number {
  const apart = apartOf(eyes)
  const [cx, top] = [(eyes[0][0] + eyes[1][0]) / 2, (eyes[0][1] + eyes[1][1]) / 2]
  const { twin, next, normal, area } = surface(P, tri, apart)
  const flip = mirrored ? -1 : 1
  const reach = 0.16 * apart
  const at = (i: number) => [Math.abs(P[i * 3] - cx) / apart, P[i * 3 + 1] / apart, P[i * 3 + 2] / apart]
  const thin = (i: number): boolean => {
    const seen = new Set([i])
    let [size, back] = [area[i], false]
    const [nx, ny, nz] = [0, 1, 2].map((k) => normal[i * 3 + k] * flip)
    for (const j of seen) for (const k of next.get(j) ?? []) {
      if (seen.has(k)) continue
      const d = [0, 1, 2].map((c) => P[k * 3 + c] - P[i * 3 + c])
      if (Math.hypot(...d) > reach) continue
      seen.add(k)
      size += area[k]
      // Do outro lado da folha, e não na parede oposta de um vinco (a boca fechada).
      if (nx * normal[k * 3] * flip + ny * normal[k * 3 + 1] * flip + nz * normal[k * 3 + 2] * flip < -0.4 && d[0] * nx + d[1] * ny + d[2] * nz < 0) back = true
    }
    // Longe do focinho, folha larga é lenço ou ombreira: só fio estreito é bigode.
    const [x, y] = at(i)
    return back && ((x < 0.7 && y > -0.12) || size < 0.7 * Math.PI * reach * reach)
  }
  const known = new Map<number, boolean>()
  const slim = (i: number) => known.get(i) ?? (known.set(i, thin(i)), known.get(i)!)
  const cut = new Set<number>()
  for (let i = 0; i < twin.length; i++) {
    if (twin[i] !== i || !next.has(i)) continue
    const [x, y, z] = at(i)
    if (x > 0.42 && x < 1.1 && y > -0.35 && P[i * 3 + 1] < top - 0.3 * apart && z > -0.9 && slim(i)) cut.add(i)
  }
  for (const i of cut) for (const j of next.get(i)!) {
    const [x, y] = at(j)
    if (!cut.has(j) && x > 0.42 && y > -0.9 && P[j * 3 + 1] < top && slim(j)) cut.add(j)
  }
  if (!cut.size) return 0
  // A raiz do bigode, ainda meio levantada, vai junto.
  let rim = [...cut]
  for (let r = 0; r < 2; r++) { rim = [...new Set(rim.flatMap((i) => [...next.get(i)!]))].filter((j) => !cut.has(j) && at(j)[0] > 0.4); for (const j of rim) cut.add(j) }
  // Cada um começa na beira mais próxima; sem beira, é fio solto e some num ponto.
  const home = new Map<number, number>()
  for (const i of cut) for (const j of next.get(i)!) if (!cut.has(j)) home.set(j, j)
  for (const [i, h] of home) for (const j of next.get(i)!) if (cut.has(j) && !home.has(j)) home.set(j, h)
  const loose = [...cut].find((i) => !home.has(i)) ?? -1
  const old = Float32Array.from(P)
  for (const i of cut) for (let k = 0; k < 3; k++) P[i * 3 + k] = old[(home.get(i) ?? loose) * 3 + k]
  const held = [...cut].filter((i) => home.has(i))
  for (let pass = 0; pass < 120; pass++) for (const i of held) {
    const l = [...next.get(i)!]
    for (let k = 0; k < 3; k++) P[i * 3 + k] = l.reduce((s, j) => s + P[j * 3 + k], 0) / l.length
  }
  for (let i = 0; i < twin.length; i++) if (twin[i] !== i && cut.has(twin[i])) for (let k = 0; k < 3; k++) P[i * 3 + k] = P[twin[i] * 3 + k]
  return cut.size
}

export interface Whiskers { pos: number[]; tri: number[]; deltas: Map<string, Float32Array> }

/**
 * Bigodes finos, presos à almofada do focinho: vão com a pele em toda expressão, armam para a frente na surpresa e colam
 * para trás no rosnado, como no gato.
 */
export function growWhiskers(front: (x: number, y: number) => number, skin: ArrayLike<number>, moves: Map<string, Float32Array>, eyes: Eyes): Whiskers {
  const apart = apartOf(eyes)
  const cx = 0
  const leftSign = Math.sign(eyes[0][0] - eyes[1][0]) || -1
  const pos: number[] = []
  const tri: number[] = []
  const hairs: { root: V3; from: number; to: number; side: number; near: number }[] = []
  const [RINGS, SIDES] = [12, 4]
  for (const side of [-1, 1]) for (let row = 0; row < 4; row++) for (let col = 0; col < 3; col++) {
    // Sem dois fios iguais, e sempre os mesmos a cada montagem.
    const dice = (k: number) => { const s = Math.sin((side + 2) * 37.7 + row * 12.99 + col * 78.23 + k * 4.1) * 43758.5; return s - Math.floor(s) - 0.5 }
    const x = cx + side * (0.25 + 0.075 * col + 0.02 * dice(1)) * apart
    const y = (0.3 - 0.06 * row - 0.02 * col + 0.015 * dice(2)) * apart
    const z = front(x, y)
    if (!Number.isFinite(z)) continue
    const root: V3 = [x, y, z - 0.02 * apart]
    const long = (1.05 + 0.18 * col - 0.09 * Math.abs(row - 1) + 0.25 * dice(3)) * apart
    const rise = ((16 - 13 * row + 9 * dice(4)) * Math.PI) / 180
    const dir: V3 = [side * Math.cos(rise) * 0.92, Math.sin(rise), 0.42 - 0.1 * col]
    const from = pos.length / 3
    const line = (t: number): V3 => [root[0] + long * t * dir[0], root[1] + long * (t * dir[1] - 0.16 * t * t), root[2] + long * (t * dir[2] - 0.5 * t * t)]
    for (let i = 0; i <= RINGS; i++) {
      const t = i / RINGS
      const [a, b] = [line(Math.max(0, t - 0.02)), line(Math.min(1, t + 0.02))]
      const along = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      const l = Math.hypot(...along)
      // Dois lados perpendiculares ao fio: um para cima e o outro para a frente dele.
      const up = [-along[0] * along[1], along[0] * along[0] + along[2] * along[2], -along[1] * along[2]].map((q) => q / (l * Math.hypot(along[0], along[2]) || 1))
      const out = [along[1] * up[2] - along[2] * up[1], along[2] * up[0] - along[0] * up[2], along[0] * up[1] - along[1] * up[0]].map((q) => q / l)
      const c = line(t)
      const r = (0.0078 * Math.pow(1 - t, 0.8) + 0.0012) * apart
      for (let s = 0; s < SIDES; s++) {
        const [h, k] = [Math.cos((s / SIDES) * 2 * Math.PI) * r, Math.sin((s / SIDES) * 2 * Math.PI) * r]
        pos.push(c[0] + up[0] * h + out[0] * k, c[1] + up[1] * h + out[1] * k, c[2] + up[2] * h + out[2] * k)
        if (i < RINGS) { const [p, q] = [from + i * SIDES + s, from + i * SIDES + ((s + 1) % SIDES)]; tri.push(p, q, q + SIDES, p, q + SIDES, p + SIDES) }
      }
    }
    let [best, near] = [Infinity, 0]
    for (let v = 0; v < skin.length / 3; v++) { const d = Math.hypot(skin[v * 3] - root[0], skin[v * 3 + 1] - root[1], skin[v * 3 + 2] - z); if (d < best) [best, near] = [d, v] }
    hairs.push({ root, from, to: pos.length / 3, side, near })
  }
  /** Giro em torno da raiz, em graus: para a frente e para cima. */
  const swing: [RegExp, number, number][] = [[/^eyeWide/, 16, 3], [/^jawOpen$/, 9, 0], [/^noseSneer/, -16, 10], [/^mouthSmile/, -4, 9], [/^cheekPuff$/, 16, 0], [/^mouthPucker$/, 14, 0]]
  const deltas = new Map<string, Float32Array>()
  for (const [name, m] of moves) {
    const d = new Float32Array(pos.length)
    const turn = swing.find(([r]) => r.test(name))
    let any = false
    for (const h of hairs) {
      const own = !/(Left|Right)$/.test(name) || h.side === (name.endsWith('Left') ? leftSign : -leftSign)
      const [ahead, lift] = turn && own ? [(turn[1] * Math.PI) / 180, (turn[2] * Math.PI) / 180] : [0, 0]
      for (let v = h.from; v < h.to; v++) {
        const q = [0, 1, 2].map((k) => pos[v * 3 + k] - h.root[k])
        const wide = Math.abs(q[0])
        const [x1, z1] = [wide * Math.cos(ahead) - q[2] * Math.sin(ahead), q[2] * Math.cos(ahead) + wide * Math.sin(ahead)]
        const [x2, y2] = [x1 * Math.cos(lift) - q[1] * Math.sin(lift), q[1] * Math.cos(lift) + x1 * Math.sin(lift)]
        const to = [h.side * x2, y2, z1]
        for (let k = 0; k < 3; k++) { d[v * 3 + k] = m[h.near * 3 + k] + to[k] - q[k]; if (d[v * 3 + k]) any = true }
      }
    }
    if (any) deltas.set(name, d)
  }
  return { pos, tri, deltas }
}

/**
 * Orelhas de gato: em pé e para dentro na surpresa, deitadas para fora e para trás na raiva, um pouco abertas no sorriso.
 * Soma aos movimentos da pele; sem orelha acima da cabeça, não faz nada. Devolve quantas orelhas achou.
 */
export function moveEars(P: ArrayLike<number>, n: number, moves: Map<string, Float32Array>, eyes: Eyes): number {
  const apart = apartOf(eyes)
  const [cx, top, cz] = [0, 1, 2].map((k) => (eyes[0][k] + eyes[1][k]) / 2)
  const leftSign = Math.sign(eyes[0][0] - eyes[1][0]) || -1
  const near = (v: number) => P[v * 3 + 2] > cz - 1.6 * apart
  let crown = -Infinity
  for (let v = 0; v < n; v++) if (near(v) && Math.abs(P[v * 3] - cx) < 0.2 * apart) crown = Math.max(crown, P[v * 3 + 1])
  let found = 0
  for (const side of [-1, 1]) {
    let tip = -1
    for (let v = 0; v < n; v++) if (near(v) && (P[v * 3] - cx) * side > 0.45 * apart && (P[v * 3] - cx) * side < 1.9 * apart && (tip < 0 || P[v * 3 + 1] > P[tip * 3 + 1])) tip = v
    if (tip < 0 || P[tip * 3 + 1] < crown + 0.2 * apart || crown < top + 0.4 * apart) continue
    found++
    const t = [0, 1, 2].map((k) => P[tip * 3 + k])
    const long = 0.72 * (t[1] - top)
    const toEye = [cx + side * 0.5 * apart - t[0], top - t[1]]
    const l = Math.hypot(...toEye)
    const root = [t[0] + (toEye[0] / l) * long, t[1] + (toEye[1] / l) * long, t[2]]
    const word = side === leftSign ? 'Left' : 'Right'
    // Graus: abrir para fora e deitar para trás.
    for (const [name, open, back] of [[`eyeWide${word}`, -7, -7], [`browDown${word}`, 9, 12], [`noseSneer${word}`, 7, 9], [`mouthSmile${word}`, 6, 0]] as const) {
      const m = moves.get(name)
      if (!m) continue
      const [a, b] = [(-side * open * Math.PI) / 180, (back * Math.PI) / 180]
      for (let v = 0; v < n; v++) {
        const q = [0, 1, 2].map((k) => P[v * 3 + k] - root[k])
        const k = near(v) || q[2] > -long ? 1 - smooth((Math.hypot(P[v * 3] - t[0], P[v * 3 + 1] - t[1], 0.5 * (P[v * 3 + 2] - t[2])) / long - 0.35) / 0.65) : 0
        if (!k) continue
        const [x, y] = [q[0] * Math.cos(a * k) - q[1] * Math.sin(a * k), q[1] * Math.cos(a * k) + q[0] * Math.sin(a * k)]
        const [y2, z] = [y * Math.cos(b * k) + q[2] * Math.sin(b * k), q[2] * Math.cos(b * k) - y * Math.sin(b * k)]
        m[v * 3] += x - q[0]; m[v * 3 + 1] += y2 - q[1]; m[v * 3 + 2] += z - q[2]
      }
    }
  }
  return found
}
