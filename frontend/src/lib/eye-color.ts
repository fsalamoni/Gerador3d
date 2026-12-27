import { gapOf, lab } from './painted-eye'

type Rgb = [number, number, number]
type P2 = { x: number; y: number }
/** Os dois cantos, o meio da pálpebra de cima e o da de baixo. */
export type EyeCorners = [P2, P2, P2, P2]

const median = (list: Rgb[]) => [0, 1, 2].map((k) => list.map((c) => c[k]).sort((a, b) => a - b)[list.length >> 1]) as Rgb
const hex = (c: Rgb) => `#${c.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`

/**
 * Olho pintado FECHADO que o detector leu como aberto: onde haveria íris e branco só há pele, e logo abaixo
 * corre o traço do cílio de lado a lado. Devolve quanto descer os pontos, em função da posição ao longo do
 * olho (−0,5 a 0,5), para a pálpebra de baixo cair no cílio; `null` quando o olho não é assim.
 */
export function closedLash([a, b, top, low]: EyeCorners, texel: (p: P2) => Rgb | null): ((u: number) => number) | null {
  const [wx, wy] = [b.x - a.x, b.y - a.y]
  const [mx, my] = [(a.x + b.x) / 2, (a.y + b.y) / 2]
  const wide = Math.hypot(wx, wy)
  /** u ao longo do olho e v para baixo, em larguras de olho. */
  const tone = (u: number, v: number) => { const c = texel({ x: mx + u * wx - v * wy, y: my + u * wy + v * wx }); return c && lab(c) }
  const down = (p: P2) => ((p.y - my) * wx - (p.x - mx) * wy) / wide ** 2
  const [up, under] = [down(top), down(low)]
  const inside: Rgb[] = []
  for (let i = -8; i <= 8; i++) for (let j = 1; j < 8; j++) { const c = tone(i * 0.035, up + ((under - up) * j) / 8); if (c) inside.push(c) }
  if (inside.length < 80) return null
  const skin = median(inside)
  if (inside.filter((c) => gapOf(c, skin) < 16).length < 0.85 * inside.length) return null
  // Pálpebra tem o claro da bochecha; bem mais escura que ela é olho aberto na sombra da testa (hobgoblin: 3 contra 42).
  const cheek = Math.max(...[0.5, 0.7, 0.9].map((v) => tone(0, under + v)?.[0] ?? 0))
  if (skin[0] < 0.5 * cheek) return null
  const lash: [number, number][] = []
  for (let i = -8; i <= 8; i++) {
    for (let v = (up + under) / 2; v < under + 0.45; v += 0.01) {
      const c = tone(i * 0.05, v)
      if (c && c[0] < 0.55 * skin[0]) { lash.push([i * 0.05, v]); break }
    }
  }
  if (lash.length < 12) return null
  const mean = (k: 0 | 1) => lash.reduce((s, p) => s + p[k], 0) / lash.length
  const [u0, v0] = [mean(0), mean(1)]
  const slope = lash.reduce((s, p) => s + (p[0] - u0) * (p[1] - v0), 0) / lash.reduce((s, p) => s + (p[0] - u0) ** 2, 0)
  // Traço de verdade é uma linha só: sombra ou mancha dá alturas soltas.
  if (lash.some(([u, v]) => Math.abs(v - v0 - slope * (u - u0)) > 0.15)) return null
  return (u) => (v0 + slope * (u - u0) - under) * wide
}

/** `texel` = cor pintada (sRGB 0–255) no ponto. */
export function readEyes(eyes: EyeCorners[], texel: (p: P2) => Rgb | null): { iris?: string; sclera?: string } {
  const seen = eyes.flatMap(([a, b, top, low]) => {
    const wide = Math.hypot(b.x - a.x, b.y - a.y)
    if (Math.hypot(top.x - low.x, top.y - low.y) < 0.12 * wide) return [] // fechado
    const cells: { c: Rgb; light: number; x: number; y: number }[] = []
    // Forma de amêndoa, sem os cantos (sombra) nem a beira das pálpebras (cílios).
    for (let i = -14; i <= 14; i++) for (let j = -9; j <= 9; j++) {
      const [u, v] = [(i / 14) * 0.38, (j / 9) * 0.8]
      const bend = (1 - 4 * u * u) * Math.abs(v)
      const lid = v < 0 ? top : low
      const [mx, my] = [(a.x + b.x) / 2, (a.y + b.y) / 2]
      const [x, y] = [mx + u * (b.x - a.x) + (lid.x - mx) * bend, my + u * (b.y - a.y) + (lid.y - my) * bend]
      const c = texel({ x, y })
      if (c) cells.push({ c, light: lab(c)[0], x, y })
    }
    if (cells.length < 200) return []
    cells.sort((p, q) => p.light - q.light)
    // Pupila: o ponto com mais escuro em volta (não a média do escuro, que a sombra de cima puxaria).
    const dark = cells.slice(0, Math.ceil(0.15 * cells.length))
    const crowd = (p: P2) => dark.filter((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.1 * wide)
    const heart = dark.map(crowd).reduce((m, l) => (l.length > m.length ? l : m))
    const [cx, cy] = [heart.reduce((s, p) => s + p.x, 0) / heart.length, heart.reduce((s, p) => s + p.y, 0) / heart.length]
    // No canto, o mais escuro é sombra da órbita (estátua, lente de óculos): não há íris pintada.
    if (Math.abs((cx - (a.x + b.x) / 2) * (b.x - a.x) + (cy - (a.y + b.y) / 2) * (b.y - a.y)) > 0.27 * wide * wide) {
      const only = median(cells.map((p) => p.c))
      return [{ iris: only, white: only }]
    }
    const far = (p: P2) => Math.hypot(p.x - cx, p.y - cy) / wide
    const tone = (list: typeof cells) => median(list.map((p) => p.c))
    // Do branco, a metade mais clara: a outra é sombra da pálpebra.
    const rest = cells.filter((p) => far(p) > 0.3)
    if (rest.length < 12) return []
    const white = tone(rest.slice(rest.length >> 1))
    // Beira da íris: onde a cor já está mais perto do branco que do miolo.
    let size = 0.08
    for (; size < 0.3; size += 0.02) {
      const ring = cells.filter((p) => far(p) >= size && far(p) < size + 0.02)
      if (ring.length > 3 && gapOf(lab(tone(ring)), lab(white)) < 0.5 * gapOf(lab(tone(heart)), lab(white))) break
    }
    // Sem a pupila (o mais escuro) nem o brilho (o mais claro).
    const disc = cells.filter((p) => far(p) < size)
    return [{ iris: tone(disc.slice(Math.floor(0.45 * disc.length), Math.ceil(0.85 * disc.length))), white }]
  })
  if (!seen.length) return {}
  const mean = (k: 'iris' | 'white') => [0, 1, 2].map((i) => seen.reduce((s, e) => s + e[k][i], 0) / seen.length) as Rgb
  const [iris, white] = [mean('iris'), mean('white')]
  // Uma cor só: a íris fica um tom mais fundo dela, senão o olhar some.
  if (gapOf(lab(iris), lab(white)) < 14) return { iris: hex(white.map((x) => x * 0.7) as Rgb), sclera: hex(white) }
  // Branco de verdade sai do padrão do rig, mais limpo que o pintado; só cor forte (monstro) fica.
  const [, p, q] = lab(white)
  return { iris: hex(iris), sclera: Math.hypot(p, q) > 38 ? hex(white) : undefined }
}
