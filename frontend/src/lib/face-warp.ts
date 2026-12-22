/**
 * Encaixa o rosto de referência no rosto do personagem: escala por eixo + correção
 * suave (RBF) que leva cada ponto facial exatamente ao seu lugar.
 */
import type { V3 } from './face-template'

/** Matérn 3/2: suave e bem condicionado; longe dos pontos a correção some. */
const kernel = (r: number, s: number) => (1 + r / s) * Math.exp(-r / s)

/** Resolve A·X = B (várias colunas) por eliminação com pivô. Destrói A e B. */
function solve(A: Float64Array[], B: Float64Array[]): void {
  const n = A.length
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r
    ;[A[c], A[p]] = [A[p], A[c]]
    ;[B[c], B[p]] = [B[p], B[c]]
    const piv = A[c][c] || 1e-12
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / piv
      if (!f) continue
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k]
      for (let k = 0; k < B[r].length; k++) B[r][k] -= f * B[c][k]
    }
  }
  for (let c = n - 1; c >= 0; c--) {
    for (let k = 0; k < B[c].length; k++) {
      let s = B[c][k]
      for (let j = c + 1; j < n; j++) s -= A[c][j] * B[j][k]
      B[c][k] = s / (A[c][c] || 1e-12)
    }
  }
}

/** Campo suave que vale `val[i]` em `at[i]`. */
export function rbfField(at: V3[], val: number[][], sigma: number, ridge = 1e-3): (p: V3) => number[] {
  const dim = val[0]?.length ?? 0
  const A = at.map((a, i) => Float64Array.from(at, (b, j) => kernel(dist(a, b), sigma) + (i === j ? ridge : 0)))
  const W = val.map((v) => Float64Array.from(v))
  solve(A, W)
  return (p) => {
    const out = new Array<number>(dim).fill(0)
    for (let i = 0; i < at.length; i++) {
      const k = kernel(dist(p, at[i]), sigma)
      for (let c = 0; c < dim; c++) out[c] += k * W[i][c]
    }
    return out
  }
}

export interface Warp {
  /** Escala por eixo (serve também para os movimentos). */
  scale: V3
  apply: (p: V3) => V3
}

export function fitWarp(from: V3[], to: V3[], ridge: number): Warp {
  const mean = (a: V3[], k: number) => a.reduce((s, p) => s + p[k], 0) / a.length
  const scale: V3 = [1, 1, 1]
  for (const k of [0, 1]) {
    const mf = mean(from, k)
    const mt = mean(to, k)
    let num = 0
    let den = 0
    from.forEach((f, i) => {
      num += (f[k] - mf) * (to[i][k] - mt)
      den += (f[k] - mf) ** 2
    })
    scale[k] = Math.min(2.5, Math.max(0.4, num / (den || 1)))
  }
  // A profundidade não é confiável com poucos pontos: usa a média das outras duas.
  scale[2] = (scale[0] + scale[1]) / 2
  const shift = [0, 1, 2].map((k) => mean(to, k) - mean(from, k) * scale[k])
  const base = (p: V3): V3 => [p[0] * scale[0] + shift[0], p[1] * scale[1] + shift[1], p[2] * scale[2] + shift[2]]
  const at = from.map(base)
  const field = rbfField(at, to.map((t, i) => t.map((x, k) => x - at[i][k])), 4, ridge)
  return {
    scale,
    apply: (p) => {
      const b = base(p)
      const d = field(b)
      return [b[0] + d[0], b[1] + d[1], b[2] + d[2]]
    },
  }
}

export function dist(a: V3, b: V3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}
