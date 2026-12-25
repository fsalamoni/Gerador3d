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

export function paintedFace(view: View, S: number): PaintedFace | null {
  const light = new Float32Array(S * S)
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const c = view(x, y)
    light[y * S + x] = c ? 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2] : NaN
  }
  // Cada beirada vota no centro do disco escuro de raio R a que pertenceria: íris somam muitos votos.
  const seen: { eye: PaintedEye; votes: number }[] = []
  for (const R of [8, 12, 17, 24, 34].map((r) => (r * S) / 512)) {
    const votes = new Float32Array(S * S)
    for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
      const i = y * S + x
      const [gx, gy] = [light[i + 1] - light[i - 1], light[i + S] - light[i - S]]
      const steep = Math.hypot(gx, gy)
      if (!(steep > 24)) continue
      const [cx, cy] = [Math.round(x - (gx / steep) * R), Math.round(y - (gy / steep) * R)]
      if (cx > 1 && cy > 1 && cx < S - 2 && cy < S - 2) votes[cy * S + cx] += 1 / R
    }
    const q = Math.max(2, Math.round(R / 5))
    const sum = new Float32Array(S * S)
    for (let y = q; y < S - q; y++) for (let x = q; x < S - q; x++) {
      for (let b = -q; b <= q; b++) for (let a = -q; a <= q; a++) sum[y * S + x] += votes[(y + b) * S + x + a]
    }
    for (let n = 0; n < 10; n++) {
      let top = 0
      for (let i = 1; i < sum.length; i++) if (sum[i] > sum[top]) top = i
      if (sum[top] < 1.5) break
      const [x0, y0] = [top % S, Math.floor(top / S)]
      // `paintedEye` mede com y para cima.
      const eye = paintedEye((x, y) => view(Math.round(x), Math.round(-y)), [x0, -y0], R / 0.38)
      if (eye?.iris) seen.push({ eye, votes: sum[top] })
      for (let y = Math.max(0, Math.floor(y0 - R)); y < Math.min(S, y0 + R); y++) {
        for (let x = Math.max(0, Math.floor(x0 - R)); x < Math.min(S, x0 + R); x++) sum[y * S + x] = 0
      }
    }
  }
  // O par: mesmo tamanho, lado a lado, a uma distância de rosto.
  let best: { eyes: [PaintedEye, PaintedEye]; score: number } | null = null
  const uneven = (a: number, b: number) => Math.max(a, b) / Math.min(a, b)
  for (const a of seen) for (const b of seen) {
    const [dx, dy] = [b.eye.look[0] - a.eye.look[0], b.eye.look[1] - a.eye.look[1]]
    const apart = Math.hypot(dx, dy)
    const [w, r] = [uneven(a.eye.width, b.eye.width), uneven(a.eye.iris!.radius, b.eye.iris!.radius)]
    const spread = (2 * apart) / (a.eye.width + b.eye.width)
    if (dx < 0.8 * apart || w > 1.8 || r > 1.7 || spread < 1 || spread > 4) continue
    const score = (a.votes + b.votes) / (w * r)
    if (!best || score > best.score) best = { eyes: [a.eye, b.eye], score }
  }
  return best && { eyes: best.eyes, mouth: paintedMouth(view, best.eyes) }
}

/** A boca: abaixo dos olhos e no meio deles, a mancha larga mais vermelha ou escura que a pele em volta. */
function paintedMouth(view: View, [a, b]: [PaintedEye, PaintedEye]): PaintedFace['mouth'] {
  const N = 60 // células por distância entre os olhos
  const [dx, dy] = [b.look[0] - a.look[0], b.look[1] - a.look[1]]
  const [ox, oy] = [(a.look[0] + b.look[0]) / 2, (a.look[1] + b.look[1]) / 2]
  // (u, v) em células: u ao longo dos olhos, v para baixo.
  const at = (u: number, v: number): P2 => [ox + (u * dx + v * dy) / N, -(oy + (u * dy - v * dx) / N)]
  const [U, V0, V1] = [Math.round(0.8 * N), Math.round(0.15 * N), Math.round(1.25 * N)]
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
  const mark = tone.map((t, k) => {
    const s = t && skinAt(k % W, Math.floor(k / W))
    return !!s && gapOf(t!, s) > 14 && (t![0] < s[0] - 8 || t![1] > s[1] + 10)
  })
  const done = new Uint8Array(W * H)
  let best: { list: number[]; score: number } | null = null
  for (let s = 0; s < W * H; s++) {
    if (!mark[s] || done[s]) continue
    done[s] = 1
    const list = [s]
    let edge = false
    for (let q = 0; q < list.length; q++) {
      const [i, j] = [list[q] % W, Math.floor(list[q] / W)]
      if (!i || !j || i === W - 1 || j === H - 1) edge = true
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
    if (wide < 0.12 * N || Math.abs(u0 + u1) / 2 > 0.22 * N || v < 0.25 * N || wide < 0.8 * (Math.max(...vs) - Math.min(...vs) + 1)) continue
    const red = median(list.map((k) => tone[k]![1] - skinAt(k % W, Math.floor(k / W))![1]))
    const score = wide * (1 + Math.max(0, red) / 15) * (1 - Math.abs(u0 + u1) / N)
    if (!best || score > best.score) best = { list, score }
  }
  if (!best) return null
  const cells = best.list.map((k): P2 => [(k % W) - U, Math.floor(k / W) + V0])
  const pick = (f: (c: P2) => number) => cells.reduce((m, c) => (f(c) < f(m) ? c : m))
  const [l, r] = [pick((c) => c[0]), pick((c) => -c[0])]
  const middle = cells.filter((c) => Math.abs(c[0] - (l[0] + r[0]) / 2) < 0.1 * (r[0] - l[0]) + 1)
  if (!middle.length) return null
  const u = Math.round((l[0] + r[0]) / 2)
  const [top, low] = [Math.min(...middle.map((c) => c[1])), Math.max(...middle.map((c) => c[1]))]
  return { left: at(...l), right: at(...r), upper: at(u, top - 1), lower: at(u, low + 1) }
}
