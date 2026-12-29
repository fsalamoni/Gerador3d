import type { EditMesh } from './face-mesh-cut'

type V3 = [number, number, number]
/** Mapa de frente: profundidade e triângulo de cada ponto. */
interface Front { at(x: number, y: number): number; hit(x: number, y: number): { v: V3; k: V3 } | null }

const STEP = 0.07
/** Mais fundo que isto (cm da referência) não é ruga, narina nem sulco: é a parede de trás da cabeça oca. */
const PIT = 2
/** Até onde, em cada direção, tem de haver pele. */
const REACH = 2.2
const AROUND = Array.from({ length: 16 }, (_, i): [number, number] => [Math.cos((i * Math.PI) / 8), Math.sin((i * Math.PI) / 8)])

/**
 * A geração às vezes fura a pele fina junto da sobrancelha, e quem olha de frente vê o fundo da cabeça oca — e, com o olho
 * fechado, o globo passando atrás (tabaxi do dono). Tapa cada furo da faixa dos olhos com um remendo que segue a pele em
 * volta e repete a pintura dela. `wide` procura também na bochecha, cada furo por si. O remendo entra na malha antes do encaixe: pisca e franze como o resto. Devolve quantos triângulos pôs.
 */
export function closeHoles(edit: EditMesh, map: (x0: number, y0: number, w: number, h: number, step: number) => Front, eyes: V3[], mirrored: boolean, wide = false): number {
  const apart = Math.hypot(eyes[1][0] - eyes[0][0], eyes[1][1] - eyes[0][1])
  const mid = [(eyes[0][0] + eyes[1][0]) / 2, (eyes[0][1] + eyes[1][1]) / 2]
  // Mais embaixo, o vão entre os bigodes passaria por furo.
  const floor = wide ? -0.1 * apart : mid[1] - 0.35 * apart
  const half = (wide ? 1.2 : 1) * apart
  const [x0, y0] = [mid[0] - half, floor]
  const [w, h] = [Math.ceil((2 * half) / STEP) + 1, Math.ceil((mid[1] + 0.7 * apart - floor) / STEP) + 1]
  if (!(w > 8 && h > 8 && w * h < 4e5)) return 0
  const pad = Math.ceil(REACH / STEP) + 1
  const front = map(x0 - pad * STEP, y0 - pad * STEP, w + 2 * pad, h + 2 * pad, STEP)
  const x = (c: number) => x0 + (c % w) * STEP
  const y = (c: number) => y0 + Math.floor(c / w) * STEP
  const z = Float32Array.from({ length: w * h }, (_, c) => front.at(x(c), y(c)))
  const inEye = (c: number) => eyes.some((e) => Math.hypot(x(c) - e[0], y(c) - e[1]) < 0.16 * apart)
  const pit = new Set<number>()
  for (let c = 0; c < w * h; c++) {
    if (!Number.isFinite(z[c]) || inEye(c)) continue
    if (AROUND.every(([dx, dy]) => { for (let d = STEP; d < REACH; d += STEP) if (front.at(x(c) + dx * d, y(c) + dy * d) > z[c] + PIT) return true; return false })) pit.add(c)
  }
  const near = (c: number) => { const i = c % w; return [i ? c - 1 : -1, i < w - 1 ? c + 1 : -1, c - w, c + w].filter((o) => o >= 0 && o < w * h) }
  // Pontinho é fresta entre mecha e capuz, não furo.
  if (!wide) return pit.size < 40 ? 0 : cover(pit)
  let total = 0
  const left = new Set(pit)
  for (const c of pit) {
    if (!left.delete(c)) continue
    const one = new Set([c])
    for (const q of one) for (const o of near(q)) if (left.delete(o)) one.add(o)
    if (one.size >= 12) total += cover(one)
  }
  return total

  function cover(pit: Set<number>): number {
    // A beira é rasgada e enrolada: o remendo passa por cima dela e só encosta na pele uns passos adiante.
    const patch = new Set(pit)
    let edge = [...pit]
    for (let k = 0; k < 4; k++) {
      edge = [...new Set(edge.flatMap(near).filter((o) => !patch.has(o) && Number.isFinite(z[o])))]
      for (const o of edge) patch.add(o)
    }
    if (!edge.length) return 0
    // Pele esticada como um tambor entre as beiras.
    const tuck = new Set(edge)
    const mean = edge.reduce((s, c) => s + z[c], 0) / edge.length
    const level = new Map([...patch].map((c): [number, number] => [c, tuck.has(c) ? z[c] - 0.04 : mean]))
    const free = [...patch].filter((c) => !tuck.has(c))
    for (let pass = 0; pass < 400; pass++) for (const c of free) { const l = near(c).filter((o) => level.has(o)); level.set(c, l.reduce((s, o) => s + level.get(o)!, 0) / l.length) }
    for (const c of free) if (!pit.has(c)) level.set(c, Math.max(level.get(c)!, z[c] + 0.03))
    // Pintura: a da pele além da beira mais próxima, espelhada para continuar o pelo. Embaixo fica a sombra da pálpebra:
    // de lá vale só a cor da própria beira, e a testa tem preferência.
    const skinAt = (c: number) => {
      const far = (o: number) => Math.hypot(x(o) - x(c), y(o) - y(c)) * (y(o) < y(c) ? 3 : 1)
      const b = edge.reduce((m, o) => (far(o) < far(m) ? o : m))
      // Na bochecha a beira traz a sombra do bigode que saiu: a cor vem de um pouco adiante.
      const off = wide ? 0.4 / (Math.hypot(x(b) - x(c), y(b) - y(c)) || 1) : 0
      for (const t of [...(wide ? [off, off / 2] : []), ...(y(b) < y(c) ? [0] : [1, 0.5, 0])]) {
        const q: [number, number] = [x(b) + (x(b) - x(c)) * t, y(b) + (y(b) - y(c)) * t]
        if (Math.abs(front.at(...q) - z[b]) < 1) return front.hit(...q)
      }
      return front.hit(x(b), y(b))
    }
    let made = 0
    for (const c of patch) {
      const quad = [c, c + 1, c + 1 + w, c + w]
      if (c % w === w - 1 || !quad.every((q) => level.has(q))) continue
      const from = skinAt(c)
      if (!from) continue
      const [a, b, d] = from.v
      const tone = edit.lerp(edit.lerp(a, b, from.k[1] / (from.k[0] + from.k[1] || 1)), d, from.k[2])
      const v = quad.map((q) => { const n = edit.clone(tone); edit.p[n * 3] = x(q); edit.p[n * 3 + 1] = y(q); edit.p[n * 3 + 2] = level.get(q)!; return n })
      for (const t of [[v[0], v[1], v[2]], [v[0], v[2], v[3]]]) {
        edit.tri.push(...(mirrored ? [t[0], t[2], t[1]] : t))
        edit.group.push(0)
        made++
      }
    }
    return made
  }
}
