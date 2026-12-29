import * as THREE from 'three'

type V3 = [number, number, number]
const smooth = (t: number) => { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x) }

/** Mapa de grão: por quanto se multiplica a claridade em cada ponto da pintura, de 0 a `GRAIN_TOP`. */
export interface Grain { side: number; data: Uint8Array<ArrayBuffer> }
export const GRAIN_TOP = 2.2
/** O mapa de cada malha montada. À parte dela: em `userData` ele iria parar no arquivo exportado. */
export const grainOf = new WeakMap<THREE.BufferGeometry, Grain>()

/** Em quantas partes se divide o lado de um triângulo para ler o grão da pintura. */
const PARTS = 4
const SIDE = 1024

/**
 * A pintura gerada costuma sair nítida de um lado do rosto e borrada do outro (draconato vermelho, entre a narina e o olho). Onde está
 * borrada, o claro e escuro fino vem do mesmo ponto do outro lado; a cor fica a daqui. Quem desenha é `finishHide`.
 * `toFace`: x = 0 é o meio do rosto. `skip`: onde não se copia (olhos). `null` se nenhum lado precisa do outro.
 */
export function twinSkin(geo: THREE.BufferGeometry, toFace: (x: number, y: number, z: number) => V3, skip: (p: V3) => boolean, texel: (u: number, v: number) => V3): Grain | null {
  const [pos, uv, index] = [geo.getAttribute('position'), geo.getAttribute('uv'), geo.getIndex()]
  if (!uv || !index) return null
  const n = pos.count
  const at = Array.from({ length: n }, (_, i) => toFace(pos.getX(i), pos.getY(i), pos.getZ(i)))
  const tri = index.array
  const fans = new Uint16Array(n)
  for (const i of tri) fans[i]++
  /** Claridade como o olho vê e como a luz soma, em (x, y) do triângulo `t`. */
  const read = (t: number, x: number, y: number) => {
    const z = 1 - x - y
    const [a, b, c] = [tri[t], tri[t + 1], tri[t + 2]]
    const q = texel(uv.getX(a) * x + uv.getX(b) * y + uv.getX(c) * z, uv.getY(a) * x + uv.getY(b) * y + uv.getY(c) * z)
    return [q[0] * 0.3 + q[1] * 0.59 + q[2] * 0.11, 0.3 * (q[0] / 255) ** 2.2 + 0.59 * (q[1] / 255) ** 2.2 + 0.11 * (q[2] / 255) ** 2.2]
  }
  // Grão: quanto a claridade muda dentro de cada triângulo, sobre a claridade dali. Uma janela quadrada na pintura cruzava a borda dos
  // retalhos em que ela é guardada, e o borrão passava por escama.
  const [grain, glow] = [new Float32Array(n), new Float32Array(n)]
  for (let t = 0; t < tri.length; t += 3) {
    const dots: number[][] = []
    let [sum, mean, change] = [0, 0, 0]
    for (let i = 0; i <= PARTS; i++) {
      dots.push([])
      for (let j = 0; j <= PARTS - i; j++) {
        const [l, light] = read(t, 0.1 + (0.7 * i) / PARTS, 0.1 + (0.7 * j) / PARTS)
        dots[i].push(l)
        sum += l
        mean += light
        if (j) change += Math.abs(l - dots[i][j - 1])
        if (i) change += Math.abs(l - dots[i - 1][j])
      }
    }
    const count = ((PARTS + 1) * (PARTS + 2)) / 2
    for (let k = 0; k < 3; k++) { grain[tri[t + k]] += change / (sum + 12 * count) / fans[tri[t + k]]; glow[tri[t + k]] += mean / count / fans[tri[t + k]] }
  }
  // A pintura em retalhos repete o vértice em cada um: aqui ele é um só.
  const first = new Map<string, number>()
  const weld = at.map((p, i) => { const k = p.map((q) => Math.round(q * 1e5)).join(); const j = first.get(k) ?? i; first.set(k, j); return j })
  /** Média com os vértices vizinhos: um triângulo só não decide. */
  const calm = (f: Float32Array) => {
    const [sum, count] = [new Float32Array(n), new Float32Array(n)]
    for (let t = 0; t < tri.length; t += 3) for (let k = 0; k < 3; k++) for (let q = 0; q < 3; q++) { sum[weld[tri[t + k]]] += f[tri[t + q]]; count[weld[tri[t + k]]]++ }
    return f.map((_, i) => sum[weld[i]] / (count[weld[i]] || 1))
  }
  const own = calm(grain)
  const wide = calm(glow)
  // Escama de verdade fica como está: a do outro lado por cima dela saía dobrada (lagarto).
  const blank = own.map((q) => smooth((0.16 - q) / 0.06))
  // Triângulos por casa, para achar o ponto espelhado sem olhar a malha toda.
  let cell = 0
  for (let t = 0; t < tri.length; t += 3) cell += (2 * Math.hypot(...at[tri[t]].map((q, k) => q - at[tri[t + 1]][k]))) / (tri.length / 3)
  const cells = new Map<number, number[]>()
  const key = (x: number, y: number, z: number) => ((x + 512) * 1024 + y + 512) * 1024 + z + 512
  const span = (ids: V3[], pad: number) => [0, 1, 2].map((k) => [Math.floor((Math.min(...ids.map((p) => p[k])) - pad) / cell), Math.floor((Math.max(...ids.map((p) => p[k])) + pad) / cell)])
  const each = (box: number[][], f: (k: number) => void) => { for (let x = box[0][0]; x <= box[0][1]; x++) for (let y = box[1][0]; y <= box[1][1]; y++) for (let z = box[2][0]; z <= box[2][1]; z++) f(key(x, y, z)) }
  const corners = (t: number) => [at[tri[t]], at[tri[t + 1]], at[tri[t + 2]]]
  for (let t = 0; t < tri.length; t += 3) each(span(corners(t), 0), (k) => { const l = cells.get(k); if (l) l.push(t); else cells.set(k, [t]) })
  const flip = (p: V3): V3 => [-p[0], p[1], p[2]]
  const face = new THREE.Triangle()
  const [P, Q, K] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  /** Esfera em volta de cada triângulo: descarta o que está longe sem a conta cara. */
  const ball = new Float32Array((tri.length / 3) * 4)
  for (let t = 0; t < tri.length; t += 3) {
    const q = corners(t)
    const c = [0, 1, 2].map((k) => (q[0][k] + q[1][k] + q[2][k]) / 3)
    ball.set([...c, 1e-6 + Math.max(...q.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2])))], (t / 3) * 4)
  }
  /** A que distância caiu o último ponto achado. */
  let miss = 0
  /** O ponto da malha mais perto de `p`, entre os triângulos `among`; `start`: por onde começar. */
  const land = (p: V3, among: Iterable<number>, start?: number): [number, number, number] | null => {
    P.set(...p)
    let best = Infinity
    let from: [number, number, number] | null = null
    const near = (t: number) => {
      const s = (t / 3) * 4
      const gap = Math.sqrt((ball[s] - p[0]) ** 2 + (ball[s + 1] - p[1]) ** 2 + (ball[s + 2] - p[2]) ** 2) - ball[s + 3]
      if (gap > 0 && gap * gap >= best) return
      face.a.set(...at[tri[t]]); face.b.set(...at[tri[t + 1]]); face.c.set(...at[tri[t + 2]])
      const d = face.closestPointToPoint(P, Q).distanceToSquared(P)
      if (d < best && face.getBarycoord(Q, K)) { best = d; from = [t, K.x, K.y] }
    }
    if (start !== undefined) near(start)
    for (const t of among) near(t)
    miss = Math.sqrt(best)
    return from
  }
  const around = (ids: V3[]) => { const out = new Set<number>(); each(span(ids, 0.5 * cell), (k) => cells.get(k)?.forEach((t) => out.add(t))); return out }
  const mix = (f: Float32Array, t: number, x: number, y: number) => f[tri[t]] * x + f[tri[t + 1]] * y + f[tri[t + 2]] * (1 - x - y)
  const lack = new Float32Array(n)
  const apart: number[] = []
  for (let i = 0; i < n; i++) {
    if (!fans[i] || !blank[i] || skip(at[i]) || skip(flip(at[i]))) continue
    const from = land(flip(at[i]), around([flip(at[i])]))
    if (from) lack[i] = blank[i] * smooth((mix(own, ...from) - 0.1) / 0.08)
    if (lack[i] > 0.3) apart.push(miss)
  }
  // Os dois lados têm de ser espelho um do outro: no lagarto, torto (0,030 contra 0,011 do draconato), as escamas saíam como riscos.
  if (apart.sort((a, b) => a - b)[apart.length >> 1] > 0.02) return null
  const share = calm(lack)
  if (!share.some((q) => q > 0.2)) return null
  const data = new Uint8Array(SIDE * SIDE).fill(Math.round(255 / GRAIN_TOP))
  for (let t = 0; t < tri.length; t += 3) {
    if (mix(share, t, 1 / 3, 1 / 3) < 0.02) continue
    const [A, B, C] = [0, 1, 2].map((k) => [uv.getX(tri[t + k]) * SIDE - 0.5, uv.getY(tri[t + k]) * SIDE - 0.5])
    const area = (A[0] - C[0]) * (B[1] - C[1]) - (B[0] - C[0]) * (A[1] - C[1])
    if (Math.abs(area) < 1e-6) continue
    const among = [...around(corners(t).map(flip))]
    let last: number | undefined
    // Um ponto além da borda: a placa de vídeo mistura os vizinhos, e a emenda dos retalhos apareceria.
    for (let y = Math.floor(Math.min(A[1], B[1], C[1])) - 1; y <= Math.max(A[1], B[1], C[1]) + 1; y++) for (let x = Math.floor(Math.min(A[0], B[0], C[0])) - 1; x <= Math.max(A[0], B[0], C[0]) + 1; x++) {
      const a = ((x - C[0]) * (B[1] - C[1]) - (B[0] - C[0]) * (y - C[1])) / area
      const b = ((A[0] - C[0]) * (y - C[1]) - (x - C[0]) * (A[1] - C[1])) / area
      const slack = 1.5 * Math.max(Math.hypot(A[0] - B[0], A[1] - B[1]), Math.hypot(B[0] - C[0], B[1] - C[1]), Math.hypot(C[0] - A[0], C[1] - A[1])) / Math.abs(area)
      const out = Math.min(a, b, 1 - a - b)
      if (out < -slack) continue
      const spot = ((((y % SIDE) + SIDE) % SIDE) * SIDE) + (((x % SIDE) + SIDE) % SIDE)
      if (out < 0 && data[spot] !== Math.round(255 / GRAIN_TOP)) continue
      const p = corners(t).reduce((s, q, k) => s.map((v, c) => v + q[c] * [a, b, 1 - a - b][k]) as V3, [0, 0, 0] as V3)
      const from = land(flip(p), among, last)
      if (!from) continue
      last = from[0]
      const w = Math.max(0, Math.min(1, mix(share, t, a, b)))
      const rate = (read(...from)[1] + 0.004) / (mix(wide, ...from) + 0.004)
      data[spot] = Math.round((255 * (1 - w + w * Math.max(0.3, Math.min(GRAIN_TOP, rate)))) / GRAIN_TOP)
    }
  }
  return { side: SIDE, data }
}
