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
    // Olhos afastados demais para gente (ave) só valem se não houver outro par.
    const score = (a.votes + b.votes) / (w * r) / (spread > 4 ? 1e3 : 1)
    const wide = spread > 4
    if ((!best || score > best.score) && mirrored(view, a.eye, b.eye) > 0.5) best = { eyes: [a.eye, b.eye], score, wide }
  }
  return best && { eyes: best.eyes, mouth: best.wide ? null : paintedMouth(view, best.eyes) }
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
  if (step < 0.08 * N) return null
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

/** A boca: abaixo dos olhos e no meio deles, a mancha larga mais vermelha ou escura que a pele em volta. */
function paintedMouth(view: View, [a, b]: [PaintedEye, PaintedEye]): PaintedFace['mouth'] {
  const N = 60 // células por distância entre os olhos
  const [dx, dy] = [b.look[0] - a.look[0], b.look[1] - a.look[1]]
  const [ox, oy] = [(a.look[0] + b.look[0]) / 2, (a.look[1] + b.look[1]) / 2]
  // (u, v) em células: u ao longo dos olhos, v para baixo.
  const at = (u: number, v: number): P2 => [ox + (u * dx + v * dy) / N, -(oy + (u * dy - v * dx) / N)]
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
  const plain = widestMark(common, 0.25, 0.8)
  const hidden = plain ? null : widestMark(tone.map((t, k) => !!skin[k] && t![0] < skin[k]![0] - 60), 0.5, 0.8)
  const found = plain ?? hidden ?? widestMark(common, 0.25, 1)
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
      if (wide < (high > 0.3 ? 0.08 : 0.12) * N || Math.abs(u0 + u1) / 2 > 0.22 * N || v < high * N || wide < 0.8 * (Math.max(...vs) - Math.min(...vs) + 1)) continue
      const red = median(list.map((k) => tone[k]![1] - skin[k]![1]))
      const score = wide * (1 + Math.max(0, red) / 15) * (1 - Math.abs(u0 + u1) / N)
      if (!best || score > best.score) best = { list, score }
    }
    return best && best.list
  }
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
