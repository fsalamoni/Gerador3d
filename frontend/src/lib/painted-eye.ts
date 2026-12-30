/**
 * Mede o olho PINTADO na textura do personagem: o contorno do que é branco do olho e íris, e o
 * tamanho e a cor da íris. O rig usa isso quando o olho pintado é maior que o humano encaixado
 * (desenho, anime): sem medir, o globo fabricado cobria um pedaço e a íris pintada seguia à vista
 * de olho fechado.
 */
export interface PaintedEye {
  /** Contorno convexo, em ordem anti-horária. */
  outline: [number, number][]
  width: number
  height: number
  center: [number, number]
  /** Cor da pele em volta (sRGB 0–255). */
  skin: [number, number, number]
  /** Cor do branco do olho (sRGB 0–255); pode ser colorido, como num monstro. */
  white: [number, number, number]
  /** Raio da íris e cor dela (sRGB 0–255), quando dá para separar do branco. */
  iris?: { radius: number; color: [number, number, number] }
  /** Centro da íris. */
  look: [number, number]
  /** Lados da íris (−1, 1 em x) em que o branco saiu pintado da cor da pele. */
  blank: number[]
}

type Rgb = [number, number, number]

/** sRGB 0–255 → CIE Lab (D65). */
export function lab([r, g, b]: Rgb): Rgb {
  const lin = (x: number) => { x /= 255; return x > 0.04045 ? ((x + 0.055) / 1.055) ** 2.4 : x / 12.92 }
  const [R, G, B] = [lin(r), lin(g), lin(b)]
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047)
  const y = f(0.2126 * R + 0.7152 * G + 0.0722 * B)
  const z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}
export const gapOf = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]
const medianRgb = (a: Rgb[]): Rgb => [0, 1, 2].map((k) => median(a.map((c) => c[k]))) as Rgb

/** Casca convexa (cadeia monótona de Andrew). */
export function hull(pts: [number, number][]): [number, number][] {
  const s = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (list: [number, number][]) => {
    const out: [number, number][] = []
    for (const q of list) {
      while (out.length > 1) {
        const [a, b] = [out[out.length - 2], out[out.length - 1]]
        if ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) > 0) break
        out.pop()
      }
      out.push(q)
    }
    return out.slice(0, -1)
  }
  return [...half(s), ...half(s.reverse())]
}

export interface OwnIris { look: [number, number]; radius: number; color: Rgb; white: Rgb }

/**
 * Íris pintada num rosto realista, dentro do contorno que os pontos das pálpebras já deram (`rims`, de
 * frente). Os dois olhos se medem juntos: mesmo raio e mesma altura, que é como se olha. Vale o disco com
 * o salto mais forte de claro para escuro dos DOIS lados e a pupila mais escura no meio.
 */
export function ownIrises(at: ((x: number, y: number) => Rgb | null)[], rims: [number, number][][]): [OwnIris, OwnIris] | null {
  const K = 70 // células do centro à beira da janela, de 0,8 da largura do olho
  const turn = Array.from({ length: 48 }, (_, k) => [Math.cos((k * Math.PI) / 24), Math.sin((k * Math.PI) / 24)])
  const sizes = Array.from({ length: 10 }, (_, k) => 0.14 + 0.02 * k)
  const rows = Array.from({ length: 17 }, (_, k) => 0.03 * (k - 8))
  const cols = Array.from({ length: 25 }, (_, k) => 0.03 * (k - 12))
  const mean = (l: number[]) => l.reduce((s, x) => s + x, 0) / l.length
  const clip = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
  const views = rims.map((rim, e) => {
    const [xs, ys] = [0, 1].map((k) => rim.map((p) => p[k]))
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    const [w, cx, cy] = [x1 - x0, (x0 + x1) / 2, (y0 + y1) / 2]
    // Claridade em volta do centro, em larguras do olho; NaN fora do contorno em `within`.
    const N = 2 * K + 1
    const all = new Float32Array(N * N)
    const within = new Float32Array(N * N)
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const [x, y] = [cx + ((i - K) / K) * 0.8 * w, cy + ((j - K) / K) * 0.8 * w]
      const q = at[e](x, y)
      all[j * N + i] = q ? lab(q)[0] : NaN
      within[j * N + i] = polygonHas(rim, x, y) ? all[j * N + i] : NaN
    }
    const see = (m: Float32Array, x: number, y: number) => { const [i, j] = [Math.round((x / 0.8) * K) + K, Math.round((y / 0.8) * K) + K]; return i < 0 || j < 0 || i >= N || j >= N ? NaN : m[j * N + i] }
    const edge = (r: number, dy: number, dx: number) => {
      const [left, right, half]: number[][] = [[], [], []]
      const core: number[] = []
      turn.forEach(([x, y], k) => {
        const jump = see(within, dx + 1.1 * r * x, dy + 1.1 * r * y) - see(all, dx + 0.9 * r * x, dy + 0.9 * r * y)
        if (!Number.isNaN(jump) && Math.abs(x) > 0.3) (x < 0 ? left : right).push(clip(jump, -20, 40))
        const [m, q] = [see(within, dx + 0.62 * r * x, dy + 0.62 * r * y), see(all, dx + 0.3 * r * x, dy + 0.3 * r * y)]
        if (k % 2 === 0 && !Number.isNaN(m)) half.push(m)
        if (k % 4 === 0 && !Number.isNaN(q)) core.push(q)
      })
      if (left.length < 4 || right.length < 4 || !core.length) return -99
      // O brilho pintado cai em parte da beira e do meio: fica de fora o terço que mais destoa.
      const [l, q] = [left, right].map((side) => mean(side.sort((a, b) => a - b).slice(Math.floor(side.length / 3))))
      return Math.min(l, q) + 0.3 * Math.max(l, q) + (half.length > 5 ? clip(median(half) - core.sort((a, b) => a - b)[Math.floor(0.4 * core.length)], -20, 20) : -10)
    }
    // Só a beira se perde num brilho ou num cílio; a área inteira segura o disco no lugar. O brilho vale o branco do olho.
    const tones = Array.from(within).filter((q) => !Number.isNaN(q)).sort((a, b) => a - b)
    const pale = tones[Math.floor(0.9 * tones.length)]
    const dots: [number, number, number][] = []
    for (let j = 0; j < N; j += 3) for (let i = 0; i < N; i += 3) if (!Number.isNaN(within[j * N + i])) dots.push([((i - K) / K) * 0.8, ((j - K) / K) * 0.8, Math.min(within[j * N + i], pale)])
    /** Quanto o disco separa o escuro de dentro do claro de fora. */
    const area = (r: number, dy: number, dx: number) => {
      let [n, dark, m, light] = [0, 0, 0, 0]
      for (const [x, y, q] of dots) if ((x - dx) ** 2 + (y - dy) ** 2 > r * r) { m++; light += q } else { n++; dark += q }
      return n < 8 || m < 10 ? -1 : ((light / m - dark / n) * 2 * Math.sqrt(n * m)) / (n + m)
    }
    const score = (r: number, dy: number, dx: number) => { const q = area(r, dy, dx); return q < 0 ? -99 : q + edge(r, dy, dx) }
    return { rim, w, cx, cy, score }
  })
  let best = -Infinity
  let pick: { r: number; dy: number[]; dx: number[]; s: number[] } | null = null
  for (const r of sizes) {
    const each = views.map((v) => rows.map((dy) => cols.reduce<[number, number]>((m, dx) => { const s = v.score(r, dy, dx); return s > m[0] ? [s, dx] : m }, [-Infinity, 0])))
    // O contorno de cada olho erra um pouco: a altura pode diferir em até 0,03 da largura.
    for (let i = 0; i < rows.length; i++) for (let k = Math.max(0, i - 1); k <= Math.min(rows.length - 1, i + 1); k++) {
      const pair = [each[0][i], each[1][k]]
      if (pair[0][0] + pair[1][0] > best) { best = pair[0][0] + pair[1][0]; pick = { r, dy: [rows[i], rows[k]], dx: pair.map((q) => q[1]), s: pair.map((q) => q[0]) } }
    }
  }
  if (!pick || Math.min(...pick.s) < 10) return null
  const out = views.map((v, e): OwnIris | null => {
    const look: [number, number] = [v.cx + pick!.dx[e] * v.w, v.cy + pick!.dy[e] * v.w]
    let radius = pick!.r * v.w
    const colors = (f: (d: number) => boolean) => {
      const l: Rgb[] = []
      for (let j = -40; j <= 40; j++) for (let i = -40; i <= 40; i++) {
        const [x, y] = [v.cx + (i / 80) * v.w, v.cy + (j / 80) * v.w]
        const q = f(Math.hypot(x - look[0], y - look[1]) / radius) && polygonHas(v.rim, x, y) ? at[e](x, y) : null
        if (q) l.push(q)
      }
      return l
    }
    const [pupil, iris] = [colors((d) => d < 0.4), colors((d) => d > 0.5 && d < 0.9)]
    // Olho de estátua e lente escura: sem pupila escura ou sem branco em volta não há o que preservar.
    if (!polygonHas(v.rim, ...look) || pupil.length < 5 || iris.length < 5 || pupil.map((q) => lab(q)[0]).sort((p, q) => p - q)[pupil.length >> 2] > 45) return null
    const color = medianRgb(iris)
    // O salto às vezes é o do anel de dentro da íris: cresce enquanto a volta tem mais a cor dela que a do branco.
    const white = () => { const rest = colors((d) => d > 1.25); return rest.length < 20 ? null : medianRgb(rest.sort((p, q) => lab(q)[0] - lab(p)[0]).slice(0, Math.ceil(0.4 * rest.length))) }
    for (let n = 0; n < 8 && radius < 0.34 * v.w; n++) {
      const [ring, rest] = [colors((d) => d > 1.05 && d < 1.15), white()]
      if (ring.length < 5 || !rest) break
      const q = lab(medianRgb(ring))
      if (gapOf(q, lab(color)) > 0.8 * gapOf(q, lab(rest))) break
      radius *= 1.07
    }
    const rest = white()
    return rest && { look, radius, color, white: rest }
  })
  const [one, two] = out
  if (!one || !two) return null
  // Um lado na sombra ou quase todo de íris: o branco dos dois é o do olho mais claro.
  one.white = two.white = lab(one.white)[0] > lab(two.white)[0] ? one.white : two.white
  return [one, two]
}

function polygonHas(rim: [number, number][], x: number, y: number): boolean {
  let has = false
  for (let i = 0, j = rim.length - 1; i < rim.length; j = i++) {
    const [[x1, y1], [x2, y2]] = [rim[i], rim[j]]
    if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) has = !has
  }
  return has
}

/**
 * Olho de botão: uma mancha escura cercada direto pela pele, sem branco (cachorro de desenho, bicho de pelúcia).
 * `paintedEye` tomava por branco do olho o focinho claro ao lado dela. `apart` = distância entre os dois olhos.
 * `lens` = olho de robô: em volta há um aro de outra cor, então o que se exige é a mancha ser grande e bem redonda.
 * `pale` = a pele (Lab), quando é quase tão clara quanto o branco do olho (dragão branco): o olho inteiro é a mancha que não é pele.
 */
export function buttonEye(at: (x: number, y: number) => Rgb | null, c: [number, number], apart: number, lens = false, pale?: Rgb): PaintedEye | null {
  const step = apart / 200
  const tone = (x: number, y: number) => { const q = at(x, y); return q && lab(q) }
  const core = tone(...c)
  if (!core || (!pale && core[0] > 35)) return null
  // Em pele branca, claro e avermelhado é o rubor da bochecha, não o olho.
  const part = (q: Rgb) => (pale ? gapOf(q, pale) > 20 && !(q[0] > pale[0] - 40 && q[1] > pale[1] + 6) : q[0] < core[0] + 25)
  const rays = Array.from({ length: 48 }, (_, k) => [Math.cos((k * Math.PI) / 24), Math.sin((k * Math.PI) / 24)])
  /** Até onde vai o escuro em cada raio; `skip` = quanto de brilho pintado se pode saltar. O brilho que ainda corta uns poucos raios some na mediana dos vizinhos. */
  const reach = (from: [number, number], skip: number, size = Infinity) => rays.map(([x, y]) => {
    let last = 0
    for (let r = 0; r < 0.4 * apart && r - last <= (last > 0.7 * size ? 0.3 * size : skip) + step; r += step) { const q = tone(from[0] + r * x, from[1] + r * y); if (q && part(q)) last = r }
    return last
  }).map((_, i, all) => median(Array.from({ length: 15 }, (_, k) => all[(i + k + 41) % 48])))
  let look = c
  // Na mancha pálida o brilho e o branco do olho têm a cor da pele: salta-se mais.
  const leap = pale ? 0.7 : 0.4
  for (let n = 0, skip = pale ? 0.15 * apart : 0; n < 5; n++) {
    const r = reach(look, skip)
    skip = leap * median(r)
    look = [0, 1].map((k) => look[k] + (2 * rays.reduce((s, q, i) => s + q[k] * r[i], 0)) / rays.length) as [number, number]
  }
  const size = median(reach(look, pale ? 0.15 * apart : 0))
  // Já perto da beira, o salto é curto: passava por cima da pele e chegava à narina e ao canto da boca.
  const edge = reach(look, leap * size, pale ? size : Infinity)
  const R = median(edge)
  if (R < 0.09 * apart || Math.min(...edge) < 0.55 * R || Math.max(...edge) > 1.6 * R) return null
  if (lens && (R < 0.1 * apart || Math.max(...edge) > 1.4 * Math.min(...edge))) return null
  // Com branco ou íris em volta, a cor muda de novo antes de três raios; o pelo continua em boa parte da volta
  // (medido: 21 e 32 dos 48 raios no cachorro, nenhum em olhos com branco).
  const around = rays.map(([x, y], i) => [1.35, 3].map((k) => tone(look[0] + k * edge[i] * x, look[1] + k * edge[i] * y)))
  if (pale && around.filter(([p]) => p && gapOf(p, pale) < 20).length < 34) return null
  if (!lens && !pale && around.filter(([p, q]) => p && q && p[0] > core[0] + 25 && gapOf(p, q) < 16).length < 18) return null
  const outline = hull(rays.map(([x, y], i): [number, number] => [look[0] + 1.06 * edge[i] * x, look[1] + 1.06 * edge[i] * y]))
  const [xs, ys] = [0, 1].map((k) => outline.map((p) => p[k]))
  const [width, height] = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]
  const above = rays.flatMap(([x, y], i) => { const q = y > 0.5 ? at(look[0] + 1.5 * edge[i] * x, look[1] + 1.5 * edge[i] * y) : null; return q ? [q] : [] })
  const color = at(...look) ?? at(...c)!
  return {
    outline, width, height, center: [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2],
    skin: medianRgb(above.length ? above : [color]), white: color, iris: { radius: Math.min(width, height) / 2, color }, look, blank: [],
  }
}

/** A pele em volta do olho, se for branca; `null` se tiver cor, for escura ou variar demais. */
export function paleSkin(at: (x: number, y: number) => Rgb | null, c: [number, number], apart: number): Rgb | null {
  const ring = Array.from({ length: 48 }, (_, k) => at(c[0] + 0.45 * apart * Math.cos((k * Math.PI) / 24), c[1] + 0.45 * apart * Math.sin((k * Math.PI) / 24))).filter((q): q is Rgb => !!q).map(lab)
  if (ring.length < 24) return null
  const skin = medianRgb(ring)
  return skin[0] > 80 && Math.hypot(skin[1], skin[2]) < 12 && ring.filter((q) => gapOf(q, skin) < 15).length > 0.5 * ring.length ? skin : null
}

/**
 * Até onde o amarelo do olho segue para baixo da borda, ou nulo se o olho não é âmbar. `yellow(d)`: quanto o ponto `d`
 * abaixo é mais amarelo que a pele. Fio escuro no meio da íris não a encerra: vale o mais amarelo de três pontos.
 */
export function amberEdge(yellow: (d: number) => number): number | null {
  const gold = (d: number) => Math.max(yellow(d), yellow(d + 0.015), yellow(d + 0.03))
  const full = gold(0.03)
  if (!(full > 11)) return null
  let d = 0
  while (d < 0.3 && gold(d) > 0.45 * full) d += 0.01
  return d
}

/** Um ponto da pele em volta do olho, no plano dele e a partir do ponto do olho, com a cor em Lab. */
export type Spot = { x: number; y: number; tone: [number, number, number] }

/**
 * Cor da pele em volta de um olho de raio `r`, por direção: a do meio da claridade em cada um dos 12 setores do anel, que ignora risco e
 * mancha. Devolve a cor num ponto da pálpebra (`turn` = direção, `out` = 0 no meio e 1 na beira), ou `null` se falta pele à vista.
 */
export function ringTones<C extends { clone(): C; lerp(to: C, k: number): C }>(spots: (Spot & { hue: C })[], r: number): ((turn: number, out: number) => C) | null {
  const around: (Spot & { hue: C })[][] = Array.from({ length: 12 }, () => [])
  for (const q of spots) {
    const far = Math.hypot(q.x, q.y) / r
    if (far > 1.05 && far < 1.6) around[Math.floor(((Math.atan2(q.y, q.x) / (2 * Math.PI) + 1) % 1) * 12)].push(q)
  }
  /** Média da metade do meio, da mais escura à mais clara: um ponto só trazia a cor de um fio de pena. */
  const middle = (all: (Spot & { hue: C })[]) => {
    const sorted = [...all].sort((p, q) => p.tone[0] - q.tone[0])
    const half = sorted.slice(sorted.length >> 2, sorted.length - (sorted.length >> 2))
    const hue = half[0].hue.clone()
    half.forEach((q, i) => hue.lerp(q.hue, 1 / (i + 1)))
    return { ...half[half.length >> 1], hue, tone: [0, 1, 2].map((k) => half.reduce((sum, q) => sum + q.tone[k], 0) / half.length) as Spot['tone'] }
  }
  const each = around.map((all) => (all.length > 4 ? middle(all) : null))
  const kept = each.filter((q) => q) as (Spot & { hue: C })[]
  if (kept.length < 6) return null
  const whole = middle(kept)
  // Um setor muito diferente do todo é sombra ou contorno, não pele: vale o todo.
  const side = each.map((q) => (q && Math.hypot(...[0, 1, 2].map((k) => q.tone[k] - whole.tone[k])) < 25 ? q.hue : whole.hue))
  return (turn, out) => {
    const at = ((turn / (2 * Math.PI) + 1) % 1) * 12 - 0.5
    const k = Math.floor(at)
    const near = side[(k + 12) % 12].clone().lerp(side[(k + 13) % 12], at - k)
    return whole.hue.clone().lerp(near, Math.min(1, out) ** 2)
  }
}

/**
 * Os dois globos foram achados fora do olho? `off`: do ponto do olho à pintura de cada um, em raios dela; `size`: raio de cada globo.
 * Os olhos de um rosto têm o mesmo tamanho: globos desiguais não são os olhos, e aí basta estarem um pouco fora (crocodilo).
 */
export const globesMissed = (off: number[], size: number[]) =>
  off.every((q) => q > 0.7) && Math.max(...off) > (Math.max(...size) > 1.25 * Math.min(...size) ? 1 : 1.1)

/** Os dois ovais andaram para lados opostos, como um par de olhos? Para o mesmo lado, os dois seguiram a sombra (crocodilo). */
export const mirrored = (left: number, right: number) => Math.abs(left + right) <= 0.2

/**
 * Olho redondo de ave: o círculo em que a cor muda de uma vez, com o mesmo raio nos dois olhos (como nos leitores de íris).
 * Cada um dos 12 setores tem de ver a mudança (vale o quarto mais fraco): na média, mancha de pena num lado só passava por olho.
 * `span` = distância entre os olhos. Sem círculo claro (corvo preto, olho miúdo do papagaio): `null`.
 * `huge`: só o olhão de desenho, maior que o de qualquer ave. Medido: dragão de desenho 30,7; leão, siamês e leopardo, até 19.
 */
export function roundEyes(eyes: Spot[][], span: number, huge = false): { r: number; at: [number, number][] } | null {
  const shifts = Array.from({ length: 11 }, (_, i) => (0.02 * i - 0.1) * span)
  const jumpAt = (spots: Spot[], cx: number, cy: number, r: number) => {
    const sums = new Float64Array(24 * 4)
    for (const { x, y, tone } of spots) {
      const d = Math.hypot(x - cx, y - cy) / r
      if (d < 0.75 || d >= 1.3) continue
      const at = 4 * (2 * (Math.floor((Math.atan2(y - cy, x - cx) / (2 * Math.PI) + 0.5) * 12) % 12) + +(d >= 1))
      for (let k = 0; k < 3; k++) sums[at + k] += tone[k]
      sums[at + 3]++
    }
    return Array.from({ length: 12 }, (_, i) => {
      const [a, b] = [8 * i, 8 * i + 4]
      return sums[a + 3] && sums[b + 3] ? Math.hypot(...[0, 1, 2].map((k) => sums[a + k] / sums[a + 3] - sums[b + k] / sums[b + 3])) : 0
    }).sort((p, q) => p - q)[3]
  }
  const rings = Array.from({ length: huge ? 24 : 20 }, (_, i) => {
    const r = 0.01 * (i + 4) * span
    const tops = eyes.map((spots) => {
      let top = [0, 0, 0]
      for (const x of shifts) for (const y of shifts) { const q = jumpAt(spots, x, y, r); if (q > top[0]) top = [q, x, y] }
      return top
    })
    return { r, at: tops.map(([, x, y]) => [x, y] as [number, number]), jump: Math.min(...tops.map((q) => q[0])) }
  })
  const top = rings.reduce((p, q) => (q.jump > p.jump ? q : p))
  if (huge) return top.jump > 25 && top.r > 0.195 * span ? { r: top.r, at: top.at } : null
  if (top.jump < 16 || top.r > 0.195 * span) return null // maior que isso já é o desenho da cara
  // Quase empate (íris com contorno escuro): o de fora, que cobre os dois. Círculo miúdo é a pupila: vale o pico de mais fora com metade da
  // força dela. Num olho já do tamanho certo, não: o de fora é o risco preto em volta (águia de desenho).
  const peak = (q: number, i: number) => top.r < 0.105 * span && q >= Math.max(16, 0.5 * top.jump) && q >= (rings[i - 1]?.jump ?? 0) && q >= (rings[i + 1]?.jump ?? 0)
  const rim = rings.filter((q, i) => q.r < 0.195 * span && (q.jump > 0.9 * top.jump || peak(q.jump, i))).pop()!
  return { r: rim.r, at: rim.at }
}

/**
 * Olho todo preto, sem íris nem branco (raposa facetada): a mancha preta mais perto do ponto do olho, inteira, com o mesmo
 * tamanho nos dois lados. Risco (contorno, sobrancelha) é comprido, e pelo preto não acaba: nenhum dos dois serve. Nem a
 * sombra em volta do olho de um bicho realista: em distâncias entre os olhos, ela deu 0,16 numa hiena; os olhos, 0,07 e 0,12.
 */
export function blackEyes(eyes: Spot[][], span: number): { r: number; at: [number, number][] } | null {
  const cell = 0.012 * span
  const found = eyes.map((spots) => {
    const dark = new Map(spots.filter((q) => q.tone[0] < 20 && Math.hypot(q.tone[1], q.tone[2]) < 20).map((q) => [`${Math.round(q.x / cell)},${Math.round(q.y / cell)}`, q]))
    const start = [...dark.values()].reduce<Spot | null>((a, b) => (a && Math.hypot(a.x, a.y) <= Math.hypot(b.x, b.y) ? a : b), null)
    if (!start || Math.hypot(start.x, start.y) > 0.12 * span) return null
    const blob = new Set([start])
    for (const q of blob) for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const next = dark.get(`${Math.round(q.x / cell) + i},${Math.round(q.y / cell) + j}`)
      if (next) blob.add(next)
    }
    const [xs, ys] = [[...blob].map((q) => q.x), [...blob].map((q) => q.y)]
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    const [w, h] = [x1 - x0 + cell, y1 - y0 + cell]
    if (Math.max(w, h) > 2.2 * Math.min(w, h) || blob.size * cell * cell < 0.5 * w * h) return null
    // Pela área e pelo meio dela: o risco do canto do olho emenda na mancha, e a caixa dela era bem maior que o olho.
    return { r: Math.sqrt((blob.size * cell * cell) / Math.PI), at: [xs, ys].map((q) => q.reduce((a, b) => a + b, 0) / q.length) as [number, number] }
  })
  if (!found.every((q) => q)) return null
  const sizes = found.map((q) => q!.r)
  const r = Math.max(...sizes)
  return r > 1.5 * Math.min(...sizes) || r < 0.06 * span || r > 0.14 * span ? null : { r, at: found.map((q) => q!.at) }
}

/**
 * Olhão de desenho: globo branco e redondo com uma pupila escura miúda (vaca, burro), que `paintedEye`
 * não mede porque a janela dele cabe inteira no branco. Raios a partir da pupila acham a beira dela e a do branco.
 */
export function goggleEye(at: (x: number, y: number) => Rgb | null, c: [number, number], human: number, pupil = 0.5): PaintedEye | null {
  const step = human / 40
  const tone = (x: number, y: number) => { const q = at(x, y); return q && lab(q) }
  const core = tone(...c)
  if (!core || core[0] > 35) return null
  const rays = Array.from({ length: 48 }, (_, k) => [Math.cos((k * Math.PI) / 24), Math.sin((k * Math.PI) / 24)])
  /** Até onde `okay` vale a partir de `from`, em cada raio. */
  const reach = (from: [number, number], start: number, okay: (q: Rgb) => boolean) => rays.map(([x, y]) => {
    let r = start
    for (; r < 2.2 * human; r += step) { const q = tone(from[0] + r * x, from[1] + r * y); if (!q || !okay(q)) break }
    return r
  })
  const middle = (from: [number, number], r: number[]): [number, number] => [0, 1].map((k) => from[k] + (2 * rays.reduce((s, q, i) => s + q[k] * r[i], 0)) / rays.length) as [number, number]
  const dark = (q: Rgb) => q[0] < core[0] + 25
  let look = c
  for (let n = 0; n < 3; n++) look = middle(look, reach(look, 0, dark))
  const radius = median(reach(look, 0, dark))
  const near = rays.map(([x, y]) => tone(look[0] + 1.5 * radius * x, look[1] + 1.5 * radius * y)).filter((q): q is Rgb => !!q)
  if (near.length < 40) return null
  const white = medianRgb(near)
  if (white[0] < 70 || Math.hypot(white[1], white[2]) > 15) return null
  const pale = (q: Rgb) => gapOf(q, white) < 20
  // O centro do branco não é a pupila: mede de novo a partir dele, saltando a pupila.
  let center = look
  let edge = reach(look, 1.4 * radius, pale)
  for (let n = 0; n < 4; n++) {
    center = middle(center, edge)
    edge = rays.map(([x, y]) => {
      let r = 0
      for (; r < 2.2 * human; r += step) {
        const p: [number, number] = [center[0] + r * x, center[1] + r * y]
        const q = tone(...p)
        if (Math.hypot(p[0] - look[0], p[1] - look[1]) > 1.4 * radius && !(q && pale(q))) break
      }
      return r
    })
  }
  // Branco que não acaba até o fim da busca é pele clara, não olho.
  // Brilho e sombra encurtam um raio ou outro: vale a mediana dos vizinhos.
  const round = edge.map((_, i) => median([-3, -2, -1, 0, 1, 2, 3].map((k) => edge[(i + k + 48) % 48])))
  const size = median(round)
  if (!(radius > 0.08 * size && radius < pupil * size) || size < 0.6 * human || size > 2 * human || Math.max(...round) > 1.6 * size || Math.min(...round) < 0.5 * size) return null
  // A pupila cabe inteira no branco. Em pele clara a medida escorrega do olho para a bochecha (menina).
  if (Math.hypot(look[0] - c[0], look[1] - c[1]) > radius || Math.hypot(look[0] - center[0], look[1] - center[1]) + radius > size) return null
  const outline = hull(rays.map(([x, y], i): [number, number] => [center[0] + round[i] * x, center[1] + round[i] * y]))
  // A pálpebra desce de cima: vale a cor de lá, não a do focinho nem a do outro olho encostado.
  const skin = rays.slice(6, 19).map(([x, y], i) => at(center[0] + 1.25 * round[i + 6] * x, center[1] + 1.25 * round[i + 6] * y)).filter((q): q is Rgb => !!q)
  if (!skin.length) return null
  const [xs, ys] = [0, 1].map((k) => outline.map((q) => q[k]))
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  return {
    outline, width: x1 - x0, height: y1 - y0, center: [(x0 + x1) / 2, (y0 + y1) / 2], look, blank: [],
    skin: medianRgb(skin), white: medianRgb(rays.map(([x, y]) => at(look[0] + 1.5 * radius * x, look[1] + 1.5 * radius * y)).filter((q): q is Rgb => !!q)),
    iris: { radius, color: at(...look) ?? [20, 20, 20] },
  }
}

/**
 * `at` = cor da superfície da frente em (x, y), `c` = ponto marcado no olho, `human` = largura do
 * olho humano encaixado. Devolve `null` quando não há olho pintado que se destaque da pele.
 */
export function paintedEye(at: (x: number, y: number) => Rgb | null, c: [number, number], human: number): PaintedEye | null {
  const H = 42 // células do centro à beira da janela
  const N = 2 * H + 1
  const step = (1.45 * human) / H
  const cells: (Rgb | null)[] = []
  for (let j = -H; j <= H; j++) for (let i = -H; i <= H; i++) cells.push(at(c[0] + i * step, c[1] + j * step))
  const tone = cells.map((q) => q && lab(q))
  const each = (f: (k: number, i: number, j: number) => void) => { for (let k = 0; k < N * N; k++) f(k, (k % N) - H, Math.floor(k / N) - H) }

  // Pele: a cor mais comum num arco por baixo e pelos lados do olho (mediana misturava cabelo e nariz).
  const ring: Rgb[] = []
  each((k, i, j) => { const r = Math.hypot(i, j) * step / human; if (tone[k] && j < 0.3 * H && r > 1 && r < 1.4) ring.push(tone[k]!) })
  if (ring.length < 40) return null
  // ponytail: amostra de 200 para o voto; O(n²) no anel inteiro custaria à toa.
  const some = ring.filter((_, k) => k % Math.ceil(ring.length / 200) === 0)
  const alike = (q: Rgb) => ring.filter((r) => gapOf(q, r) < 9)
  const skins = some.map(alike).reduce((m, l) => (l.length > m.length ? l : m))
  const skin = medianRgb(skins)
  const skinRgb: Rgb[] = []
  each((k, i, j) => { if (tone[k] && gapOf(tone[k]!, skin) < 9 && Math.hypot(i, j) * step < 1.4 * human) skinRgb.push(cells[k]!) })
  const spread = median(ring.map((q) => gapOf(q, skin)).filter((q) => q < 18))

  // Branco do olho: o mais claro e menos saturado perto do ponto. Parecido demais com a pele
  // (rosto pintado de branco, estátua) não serve de referência: aí só a íris conta.
  const near: Rgb[] = []
  each((k, i, j) => { if (tone[k] && Math.hypot(i, j) * step < 0.8 * human) near.push(tone[k]!) })
  const pale = (q: Rgb) => q[0] - 1.5 * Math.hypot(q[1], q[2])
  const white = medianRgb(near.sort((q, r) => pale(r) - pale(q)).slice(0, Math.max(1, Math.ceil(0.12 * near.length))))
  const contrast = gapOf(white, skin)
  const hasWhite = white[0] > 45 && contrast > 6

  type Mask = Uint8Array
  const mask = (f: (k: number) => boolean): Mask => { const m = new Uint8Array(N * N); each((k) => { if (f(k)) m[k] = 1 }); return m }
  /** Distância de cada célula acesa até a apagada mais próxima (varredura 3-4 em duas passadas). */
  const depthOf = (m: Mask): Float32Array => {
    const d = Float32Array.from(m, (x) => (x ? 1e6 : 0))
    const sweep = (k: number, i: number, j: number, s: 1 | -1) => {
      if (!d[k]) return
      if (Math.abs(i) === H || Math.abs(j) === H) { d[k] = 1; return }
      d[k] = Math.min(d[k], d[k - s] + 1, d[k - s * N] + 1, d[k - s * (N + 1)] + 1.4, d[k - s * (N - 1)] + 1.4)
    }
    each((k, i, j) => sweep(k, i, j, 1))
    for (let k = N * N - 1; k >= 0; k--) sweep(k, (k % N) - H, Math.floor(k / N) - H, -1)
    return d
  }
  /** Tudo o que um disco de raio r alcança sem sair da máscara (abertura): solta cílio e cabelo encostado. */
  const open = (m: Mask, r: number): Mask => {
    const d = depthOf(m)
    const out = new Uint8Array(N * N)
    const q = Math.floor(r)
    each((k, i, j) => {
      if (d[k] < r) return
      for (let b = -q; b <= q; b++) for (let e = -q; e <= q; e++) {
        if (e * e + b * b < r * r && Math.abs(i + e) <= H && Math.abs(j + b) <= H && m[k + b * N + e]) out[k + b * N + e] = 1
      }
    })
    return out
  }
  const pieces = (m: Mask): number[][] => {
    const seen = new Uint8Array(N * N)
    const out: number[][] = []
    each((s) => {
      if (!m[s] || seen[s]) return
      seen[s] = 1
      const list = [s]
      for (let q = 0; q < list.length; q++) {
        const k = list[q]
        const [i, j] = [(k % N) - H, Math.floor(k / N) - H]
        for (const [d, okay] of [[-1, i > -H], [1, i < H], [-N, j > -H], [N, j < H]] as const) {
          if (okay && m[k + d] && !seen[k + d]) { seen[k + d] = 1; list.push(k + d) }
        }
      }
      out.push(list)
    })
    return out
  }

  const isWhite = mask((k) => hasWhite && !!tone[k] && gapOf(tone[k]!, white) < Math.min(30, gapOf(tone[k]!, skin)))
  const far = Math.max(16, Math.min(22, 3 * spread))
  // Pele na sombra (dobra da pálpebra): mesma matiz, saturação parecida, só mais escura.
  const [tint0, full] = [Math.atan2(skin[2], skin[1]), Math.hypot(skin[1], skin[2])]
  const shaded = (q: Rgb) => {
    const turn = Math.abs(Math.atan2(q[2], q[1]) - tint0)
    return full > 8 && q[0] > 0.45 * skin[0] && Math.min(turn, 2 * Math.PI - turn) < 0.5 && Math.hypot(q[1], q[2]) < 1.5 * full
  }
  const isDark = mask((k) => {
    const q = tone[k]
    if (!q || isWhite[k] || shaded(q)) return false
    // Sem branco para comparar, sombra não basta: a íris tem de ter outra cor ou ser quase preta.
    return gapOf(q, skin) > far && (hasWhite || Math.hypot(q[1] - skin[1], q[2] - skin[2]) > 12 || q[0] < 0.4 * skin[0])
  })
  // Brilho pintado (claro ou cor de pele): mancha pequena cercada de íris faz parte dela.
  for (const m of [isWhite, mask((k) => !isDark[k])]) {
    for (const list of pieces(m)) if (list.length * step * step < 0.035 * human * human) for (const k of list) { isWhite[k] = 0; isDark[k] = 1 }
  }

  // ── Íris: o maior disco que cabe no escuro perto do ponto marcado ──
  const widest = (): [number, Float32Array] => {
    const room = depthOf(isDark)
    let core = -1
    each((k, i, j) => { if (Math.hypot(i, j) * step < 0.45 * human && room[k] > (core < 0 ? 0 : room[core])) core = k })
    return [core, room]
  }
  let [core, room] = widest()
  if (core >= 0) {
    // Íris castanha em pele morena também parece pele na sombra: da altura da íris para baixo não há dobra, então conta.
    const cut = Math.floor(core / N) - H + 0.6 * room[core]
    each((k, _i, j) => { if (j < cut && cells[k] && !isWhite[k] && shaded(tone[k]!) && gapOf(tone[k]!, skin) > far) isDark[k] = 1 });
    [core, room] = widest()
  }
  // Íris de gente tem uns 0,2 da largura do olho; só interessa a de desenho, bem maior, e com o
  // branco em volta para confirmar (sombra de órbita e cílio também dão discos escuros).
  if (!hasWhite || core < 0 || room[core] * step < 0.27 * human) return null
  const r0 = room[core]
  if (r0 * step > 0.6 * human) return null // íris emendada no cabelo
  const [ci, cj] = [(core % N) - H, Math.floor(core / N) - H]
  // Íris de desenho é mais alta que larga: soma os discos quase do mesmo tamanho logo acima e abaixo.
  const blob = open(isDark, 0.72 * r0)
  const iris = mask((k) => {
    const [i, j] = [(k % N) - H - ci, Math.floor(k / N) - H - cj]
    // Para cima só o que é quase preto: a sombra da sobrancelha também destoa da pele.
    return !!blob[k] && Math.hypot(i / 1.15, j / 1.7) < r0 && (j < 1.05 * r0 || (j < 1.4 * r0 && !!tone[k] && tone[k]![0] < 0.45 * skin[0]))
  })
  let foot = N
  each((k, _i, j) => { if (iris[k]) foot = Math.min(foot, j) })
  const inner: Rgb[] = []
  each((k, i, j) => { if (tone[k] && Math.hypot(i - ci, j - cj) < 0.8 * r0) inner.push(tone[k]!) }) // íris na beira da figura pega fundo
  inner.sort((q, r) => q[0] - r[0])
  // Toda íris desenhada tem pupila ou contorno quase preto, ou é uma cor escura e lisa que não é a da pele.
  // Sombra (órbita de estátua, axila) guarda a cor da pele ou é um degradê.
  const [low, dim, lit, high] = [0.1, 0.25, 0.75, 0.9].map((q) => inner[Math.floor(inner.length * q)][0])
  const hue = medianRgb(inner)
  const tinge = Math.hypot(hue[1] - skin[1], hue[2] - skin[2])
  const plain = low < 0.3 * skin[0] && high - low < 15 && tinge > 12
  // Íris azul ou roxa em pele quente não se confunde com sombra: basta ser escura e pouco variada, com brilho
  // pintado e tudo, e só com ela a pele quase tão clara quanto o branco do olho é aceita.
  const cool = hue[2] < -8 && skin[2] > 0 && tinge > 18 && low < 0.5 * skin[0] && lit - dim < 18
  if (!cool && (contrast <= 12 || (low > 0.15 * skin[0] && !plain))) return null
  // ── Branco: só as manchas encostadas na íris ──
  const sclera = new Uint8Array(N * N)
  for (const list of pieces(open(isWhite, 1.5))) {
    const touches = list.filter((k) => Math.hypot((k % N) - H - ci, Math.floor(k / N) - H - cj) < 1.35 * r0 + 2).length
    if (touches > 0.04 * list.length + 3) for (const k of list) {
      const j = Math.floor(k / N) - H
      // Acima da íris só um branco que não se confunde com pele clara iluminada.
      if (tone[k] && j > foot - 0.35 * r0 && (j < cj + 1.05 * r0 || gapOf(tone[k]!, white) < 0.4 * gapOf(tone[k]!, skin)) && Math.hypot((k % N) - H - ci, j - cj) < 3 * r0) sclera[k] = 1
    }
  }
  if (!sclera.some((x) => x)) return null
  // Branco pintado da cor da pele: daquele lado o que resta do olho é o risco escuro da beira.
  const edge = new Uint8Array(N * N)
  const blank: number[] = []
  for (const s of [-1, 1]) {
    let bare = true
    each((k, i, j) => { if (sclera[k] && (i - ci) * s > 0.9 * r0 && Math.abs(j - cj) < 0.6 * r0) bare = false })
    if (!bare) continue
    for (const list of pieces(open(isDark, 1.5))) {
      const at = list.map((k) => [((k % N) - H - ci) * s, Math.floor(k / N) - H - cj])
      const [js, tall] = [at.map((q) => q[1]), 0.6 * r0]
      if (at.some(([i, j]) => i < 0.9 * r0 || Math.hypot(i, j) > 2.1 * r0) || Math.max(...js) - Math.min(...js) < tall || Math.min(...js) > 0 || Math.max(...js) < 0) continue
      for (const k of list) edge[k] = 1
      blank.push(s)
    }
  }
  const pts: [number, number][] = []
  each((k, i, j) => { if (sclera[k] || iris[k] || edge[k]) pts.push([c[0] + i * step, c[1] + j * step]) })
  const outline = hull(pts)
  const [xs, ys] = [0, 1].map((k) => outline.map((q) => q[k]))
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  // Encostou na beira da janela: não é um olho, é a cor da pele que foi mal lida (cabelo, óculos).
  if (Math.max(c[0] - x0, x1 - c[0], c[1] - y0, y1 - c[1]) > (H - 1.5) * step) return null

  // Cor: metade de baixo da íris, longe da pupila, do brilho e da sombra da pálpebra.
  const tint: Rgb[] = []
  each((k, i, j) => { const d = Math.hypot(i - ci, j - cj); if (iris[k] && tone[k] && j < cj - 0.2 * r0 && d > 0.5 * r0 && gapOf(tone[k]!, white) > 20) tint.push(cells[k]!) })
  // A mais viva das cores dali: a mediana de todas caía no preto da pupila grande.
  const vivid = (q: Rgb) => { const t = lab(q); return Math.hypot(t[1], t[2]) + 0.3 * t[0] }
  tint.sort((q, r) => vivid(r) - vivid(q))
  const clear = cells.filter((q, k): q is Rgb => !!q && !!isWhite[k] && gapOf(tone[k]!, white) < 30)
  return {
    white: clear.length ? medianRgb(clear) : [235, 232, 228], skin: medianRgb(skinRgb), blank, look: [c[0] + ci * step, c[1] + cj * step], outline, width: x1 - x0, height: y1 - y0, center: [(x0 + x1) / 2, (y0 + y1) / 2],
    iris: tint.length > 8 ? { radius: r0 * step, color: medianRgb(tint.slice(0, Math.ceil(0.4 * tint.length))) } : undefined,
  }
}
