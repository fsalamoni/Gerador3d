// Confere o rig do rosto em casos que já falharam: olho de desenho maior que o humano e boca que já vem aberta.
// Rodar em frontend/:  npx esbuild tests/rosto.ts --bundle --platform=node --define:import.meta.env={} --loader:.bin=file --outfile=node_modules/.cache/rosto.cjs && node node_modules/.cache/rosto.cjs
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import type { FaceLandmarks } from '../src/lib/face-frame'
import { buildFaceRig } from '../src/lib/face-rig'
import { parseFaceTemplate, type V3 } from '../src/lib/face-template'
import { findMouthGap } from '../src/lib/mouth-gap'
import { paintedEye } from '../src/lib/painted-eye'

let failed = 0
const ok = (name: string, good: boolean, seen?: unknown) => { console.log(good ? 'PASS' : 'FAIL', name, good ? '' : seen); if (!good) failed++ }
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol

// ── Olho pintado: elipse branca com íris azul e pupila, sobre pele ──────────
type Rgb = [number, number, number]
const SKIN: Rgb = [226, 176, 150]
const eyeAt = (w: number, h: number, iris: number) => (x: number, y: number): Rgb => {
  const d = Math.hypot(x, y)
  if (d < iris * 0.5) return [12, 12, 14]
  if (d < iris) return [50, 110, 180]
  return (x / (w / 2)) ** 2 + (y / (h / 2)) ** 2 < 1 ? [245, 245, 245] : SKIN
}
const big = paintedEye(eyeAt(4, 3.4, 1.1), [0, 0], 3)
ok('olho grande é medido inteiro', !!big && near(big.width, 4, 0.35) && near(big.height, 3.4, 0.45), big && [big.width, big.height])
ok('íris: tamanho e lugar', !!big?.iris && near(big.iris.radius, 1.1, 0.2) && Math.hypot(...big.look) < 0.2, big?.iris)
ok('marca fora do centro acha a mesma íris', near(paintedEye((x, y) => eyeAt(4, 3.4, 1.1)(x - 0.5, y), [0, 0], 3)?.look[0] ?? 9, 0.5, 0.2))
ok('olho humano não conta como grande', paintedEye(eyeAt(3, 1.2, 0.58), [0, 0], 3) === null)
ok('estátua (sem íris) não conta', paintedEye(() => [200, 198, 192], [0, 0], 3) === null)

// ── Boca aberta: bloco com uma fenda na frente ─────────────────────────────
const block = (open: number) => {
  const corners: [number, number][] = open
    ? [[-2, -1], [0, -1], [0, -open / 2], [-1, -open / 2], [-1, open / 2], [0, open / 2], [0, 1], [-2, 1]]
    : [[-2, -1], [0, -1], [0, 1], [-2, 1]]
  const dense = corners.flatMap(([z, y], i) => {
    const [z2, y2] = corners[(i + 1) % corners.length]
    const n = Math.ceil(Math.hypot(z2 - z, y2 - y) / 0.05)
    return Array.from({ length: n }, (_, k) => new THREE.Vector2(z + ((z2 - z) * k) / n, y + ((y2 - y) * k) / n))
  })
  return new THREE.ExtrudeGeometry(new THREE.Shape(dense), { depth: 1, steps: 20, bevelEnabled: false }).translate(0, 0, -0.5).rotateY(-Math.PI / 2)
}
const gapOf = (open: number) => {
  const p = block(open).getAttribute('position').array
  const tri = Array.from({ length: p.length / 3 }, (_, i) => i)
  return { p, tri, gap: findMouthGap(p, tri, { left: [-0.5, 0, 0], right: [0.5, 0, 0], upper: [0, open / 2, 0], lower: [0, -open / 2, 0] }) }
}
ok('boca fechada não tem vão', gapOf(0).gap === null)
ok('fresta entre lábios encostados não é boca aberta', gapOf(0.04).gap === null)
const { p, tri, gap } = gapOf(0.3)
ok('boca aberta: altura do vão', !!gap && near(gap.upper(0), 0.15, 0.02) && near(gap.lower(0), -0.15, 0.02))
if (gap) {
  const jaw = gap.jaw(p, tri, p.length / 3)
  const at = (test: (y: number, z: number) => boolean) => [...jaw].filter((_, v) => test(p[v * 3 + 1], p[v * 3 + 2]))
  const floor = at((y, z) => near(y, -0.15, 1e-3) && z > -0.5)
  const roof = at((y, z) => near(y, 0.15, 1e-3) && z > -0.5)
  const throat = at((y, z) => Math.abs(y) < 0.02 && near(z, -1, 1e-3))
  ok('o assoalho vai com a mandíbula e o céu fica', floor.every((k) => k > 0.95) && roof.every((k) => k < 0.05))
  ok('a garganta estica entre os dois', throat.length > 0 && throat.every((k) => k > 0.2 && k < 0.8), throat.slice(0, 3))
}

// ── Rig inteiro numa cabeça lisa com olhos pintados ────────────────────────
import templateFile from '../src/assets/ict-face.bin'
const bin = readFileSync(new URL(templateFile, `file:///${__dirname.replace(/\\/g, '/')}/`))
const tpl = parseFaceTemplate(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer)
const ref = (i: number): V3 => [0, 1, 2].map((k) => tpl.positions[tpl.landmarks[i] * 3 + k]) as V3
const mid = (...q: V3[]): V3 => [0, 1, 2].map((k) => q.reduce((s, v) => s + v[k], 0) / q.length) as V3
const heart = mid(ref(27), ref(8))
const [RX, RY, RZ] = [8, 12, 9]
const onHead = ([x, y]: V3): V3 => {
  const [a, b] = [(x - heart[0]) / RX, (y - heart[1]) / RY]
  return [x, y, RZ * Math.sqrt(Math.max(0.05, 1 - a * a - b * b))]
}
const marks = (points: boolean): FaceLandmarks => ({
  eyeLeft: onHead(mid(ref(36), ref(39))), eyeRight: onHead(mid(ref(42), ref(45))),
  mouthLeft: onHead(ref(48)), mouthRight: onHead(ref(54)), upperLip: onHead(ref(62)), lowerLip: onHead(ref(66)),
  ...(points && { points: Array.from({ length: 68 }, (_, i) => onHead(ref(i))) }),
}) as FaceLandmarks

function rig(paint: (x: number, y: number) => Rgb, points = false) {
  const lm = marks(points)
  const geo = new THREE.SphereGeometry(1, 180, 180).rotateY(Math.PI / 2).scale(RX, RY, RZ).translate(heart[0], heart[1], 0)
  const pos = geo.getAttribute('position')
  const tone = new Float32Array(pos.count * 3)
  const c = new THREE.Color()
  for (let v = 0; v < pos.count; v++) {
    const e = pos.getX(v) < heart[0] ? lm.eyeLeft : lm.eyeRight
    const [r, g, b] = pos.getZ(v) > 0 ? paint(pos.getX(v) - e[0], pos.getY(v) - e[1]) : SKIN
    c.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace).toArray(tone, v * 3)
  }
  geo.setAttribute('color', new THREE.BufferAttribute(tone, 3))
  geo.deleteAttribute('uv')
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true }))
  const names = buildFaceRig(mesh, lm, tpl, { gain: 1, mouth: true, eyes: true })
  const parts: THREE.Mesh[] = []
  mesh.traverse((o) => { if (o !== mesh && (o as THREE.Mesh).isMesh) parts.push(o as THREE.Mesh) })
  return { mesh, names, parts }
}

/** Maior avanço da peça em (x, y) com `morph` = 1; −∞ onde ela não passa. */
function front(part: THREE.Mesh, morph: string): (x: number, y: number) => number {
  const g = part.geometry
  const at = g.getAttribute('position')
  const k = part.morphTargetDictionary?.[morph]
  const d = k === undefined ? undefined : g.morphAttributes.position[k]
  const q = Array.from({ length: at.count }, (_, v): V3 => [at.getX(v) + (d?.getX(v) ?? 0), at.getY(v) + (d?.getY(v) ?? 0), at.getZ(v) + (d?.getZ(v) ?? 0)])
  const ids = g.index ? [...g.index.array] : q.map((_, i) => i)
  return (x, y) => {
    let best = -Infinity
    for (let t = 0; t < ids.length; t += 3) {
      const [a, b, e] = [q[ids[t]], q[ids[t + 1]], q[ids[t + 2]]]
      const den = (b[1] - e[1]) * (a[0] - e[0]) + (e[0] - b[0]) * (a[1] - e[1])
      if (Math.abs(den) < 1e-12) continue
      const u = ((b[1] - e[1]) * (x - e[0]) + (e[0] - b[0]) * (y - e[1])) / den
      const w = ((e[1] - a[1]) * (x - e[0]) + (a[0] - e[0]) * (y - e[1])) / den
      if (u >= -1e-6 && w >= -1e-6 && u + w <= 1 + 1e-6) best = Math.max(best, u * a[2] + w * b[2] + (1 - u - w) * e[2])
    }
    return best
  }
}

for (const points of [false, true]) {
  const tag = points ? ' (68 pontos)' : ' (6 pontos)'
  const human = rig(eyeAt(2.8, 1.1, 0.55), points)
  ok('humano: sem pálpebra fabricada' + tag, human.names.length === 52 && !human.parts.some((m) => /lids/.test(m.name)), human.names.length)
  const toon = rig(eyeAt(4.2, 3.6, 1.2), points)
  const lids = toon.parts.filter((m) => /lids/.test(m.name))
  ok('desenho: uma pálpebra por olho e 52 movimentos' + tag, toon.names.length === 52 && lids.length === 2, toon.parts.map((m) => m.name))
  // A pintura original tem de chegar ao globo: azul no meio da íris, preto na pupila, branco fora dela.
  const seen = (part: string, r: number): number[] => {
    const m = toon.parts.find((o) => o.name.endsWith(`Left_${part}`))!
    const [q, tone, e] = [m.geometry.getAttribute('position'), m.geometry.getAttribute('color'), marks(false).eyeLeft]
    let best = 0
    const off = (v: number) => Math.hypot(q.getX(v) - e[0] - r, q.getY(v) - e[1]) + (q.getZ(v) < 0 ? 99 : 0)
    for (let v = 1; v < q.count; v++) if (off(v) < off(best)) best = v
    const c = (m.material as THREE.MeshStandardMaterial).color
    return new THREE.Color(tone.getX(best) * c.r, tone.getY(best) * c.g, tone.getZ(best) * c.b).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace) as unknown as number[]
  }
  const [pupil, iris, white] = [seen('iris', 0), seen('iris', 0.9), seen('painted', 1.7)].map((c) => Object.values(c).map((x) => x * 255))
  ok('desenho: a pintura do olho chega ao globo' + tag, pupil[2] < 60 && near(iris[0], 50, 25) && near(iris[2], 180, 25) && Math.min(...white) > 225, [pupil, iris, white])
  const bad = [toon.mesh, ...toon.parts].some((m) => [m.geometry.getAttribute('position'), ...(m.geometry.morphAttributes.position ?? [])].some((a) => [...a.array].some((x) => !Number.isFinite(x))))
  ok('desenho: nenhum NaN' + tag, !bad)
  for (const s of ['Left', 'Right']) {
    const blink = `eyeBlink${s}`
    const e = marks(false)[s === 'Left' ? 'eyeLeft' : 'eyeRight']
    const layers = toon.parts.filter((m) => m.name.includes(`_${s}_`))
    const lid = layers.filter((m) => /lids/.test(m.name)).map((m) => front(m, blink))
    const ball = layers.filter((m) => !/lids/.test(m.name)).map((m) => front(m, blink))
    let [seen, all] = [0, 0]
    for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) {
      const [x, y] = [e[0] + i * 0.2, e[1] + j * 0.2]
      if (Math.hypot(i, j) * 0.2 > 1.2) continue
      all++
      if (Math.max(...ball.map((f) => f(x, y))) >= Math.max(...lid.map((f) => f(x, y)))) seen++
    }
    ok(`desenho: olho ${s} fechado cobre a íris${tag}`, ball.length === 2 && lid.length === 1 && seen === 0, `${seen}/${all}`)
  }
}

if (failed) process.exit(1)
