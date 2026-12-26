// Mede o quanto do movimento da boca chega ao personagem e com que atraso, da leitura da câmera ao morph
// (suavização One-Euro + passo do desenho). Não mede a câmera nem o MediaPipe.
// Rodar em frontend/:  npx esbuild tests/resposta.ts --bundle --platform=node --define:import.meta.env={} | node
import * as THREE from 'three'
import { applyFaceToGlbMorphs, headLerp, renderLerp } from '../src/lib/avatar-mapping'
import { FaceStabilizer } from '../src/lib/face-smoothing'

let failed = 0
const ok = (name: string, good: boolean, got?: unknown) => { console.log(good ? 'PASS' : 'FAIL', name, got ?? ''); if (!good) failed++ }

/** Ruído repetível de ±`amp` (a leitura do MediaPipe treme parada). */
function noise(amp: number) {
  let s = 12345
  return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s / 0x7fffffff - 0.5) * 2 * amp }
}

/** Passa `signal(t)` pela cadeia: câmera a `camFps`, desenho a `drawFps`. Devolve [t, saída] por quadro desenhado. */
function run(signal: (t: number) => number, seconds: number, camFps = 30, drawFps = 60, amp = 0.012, name = 'mouthPucker'): [number, number][] {
  const stab = new FaceStabilizer()
  const mesh = new THREE.Mesh()
  mesh.morphTargetDictionary = { [name]: 0 }
  mesh.morphTargetInfluences = [0]
  const jitter = noise(amp)
  let frame = { blendshapes: { [name]: 0 } as Record<string, number>, matrix: null as number[] | null }
  const out: [number, number][] = []
  let nextCam = 0
  for (let i = 0; i < seconds * drawFps; i++) {
    const t = i / drawFps
    while (nextCam <= t + 1e-9) {
      frame = stab.process({ blendshapes: { [name]: Math.min(1, Math.max(0, signal(nextCam) + jitter())) }, matrix: null }, nextCam * 1000)
      nextCam += 1 / camFps
    }
    applyFaceToGlbMorphs(mesh, frame, renderLerp(1 / drawFps))
    out.push([t, mesh.morphTargetInfluences[0]])
  }
  return out
}

/** Fala: a boca vai e volta `hz` vezes por segundo. Devolve a fração da amplitude que chega e o atraso em ms. */
function speech(hz: number, camFps = 30, drawFps = 60): { kept: number; delay: number } {
  const out = run((t) => 0.4 + 0.3 * Math.sin(2 * Math.PI * hz * t), 6, camFps, drawFps).filter(([t]) => t > 2)
  // Ajuste de seno na frequência conhecida: amplitude e fase.
  let [a, b] = [0, 0]
  for (const [t, v] of out) { a += v * Math.sin(2 * Math.PI * hz * t); b += v * Math.cos(2 * Math.PI * hz * t) }
  const amp = (2 * Math.hypot(a, b)) / out.length
  const phase = Math.atan2(-b, a) // atraso positivo
  return { kept: amp / 0.3, delay: ((phase < 0 ? phase + 2 * Math.PI : phase) / (2 * Math.PI * hz)) * 1000 }
}

/** Tremor com o rosto parado: desvio padrão da saída. */
function rest(): number {
  const v = run(() => 0.3, 6).filter(([t]) => t > 2).map(([, x]) => x)
  const mean = v.reduce((p, x) => p + x, 0) / v.length
  return Math.sqrt(v.reduce((p, x) => p + (x - mean) ** 2, 0) / v.length)
}

/** Abrir de repente (risada): ms até chegar a 90% do caminho. */
function step(): number {
  const out = run((t) => (t < 1 ? 0.1 : 0.8), 3, 30, 60, 0)
  return (out.find(([t, v]) => t >= 1 && v >= 0.1 + 0.9 * 0.7)![0] - 1) * 1000
}

/** Piscada rápida: a câmera lê olho fechado (0,7) por `ms`. Devolve o máximo que a pálpebra do personagem fecha. */
function blink(ms: number, camFps = 30): number {
  return Math.max(...run((t) => (t >= 1 && t < 1 + ms / 1000 ? 0.7 : 0.1), 2, camFps, 60, 0.012, 'eyeBlinkLeft').map(([, v]) => v))
}
const pisca = { p100: blink(100), p133: blink(133), p100a60: blink(100, 60) }
console.log(JSON.stringify(pisca, (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v)))
ok('piscada de 100 ms fecha o olho quase todo (a 30 e a 60 quadros da câmera)', pisca.p100 > 0.85 && pisca.p100a60 > 0.85, pisca)

/** Cabeça: `yaw(t)` em graus pela cadeia (filtro da pose + passo do desenho). Devolve [t, graus] por quadro desenhado. */
function head(yaw: (t: number) => number, seconds: number, camFps = 30, drawFps = 60, amp = 0.15): [number, number][] {
  const stab = new FaceStabilizer()
  const jitter = noise(amp)
  const [m, q, e, at, tgt] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Euler(), new THREE.Quaternion(), new THREE.Quaternion()]
  const out: [number, number][] = []
  let nextCam = 0
  for (let i = 0; i < seconds * drawFps; i++) {
    const t = i / drawFps
    while (nextCam <= t + 1e-9) {
      m.makeRotationY(((yaw(nextCam) + jitter()) * Math.PI) / 180)
      const f = stab.process({ blendshapes: {}, matrix: m.toArray() }, nextCam * 1000)
      tgt.setFromRotationMatrix(m.fromArray(f.matrix!))
      nextCam += 1 / camFps
    }
    at.slerp(q.copy(tgt), headLerp(1 / drawFps))
    out.push([t, (e.setFromQuaternion(at, 'YXZ').y * 180) / Math.PI])
  }
  return out
}
{
  // Giro de 30° em 0,35 s: quanto depois da cabeça de verdade o personagem passa por 27°.
  const turn = (camFps: number, drawFps: number) => (head((t) => 30 * Math.min(1, Math.max(0, (t - 1) / 0.35)), 3, camFps, drawFps, 0).find(([, y]) => y >= 27)![0] - (1 + 0.9 * 0.35)) * 1000
  const still = head(() => 10, 6).filter(([t]) => t > 2).map(([, y]) => y)
  const mean = still.reduce((p, x) => p + x, 0) / still.length
  const shake = Math.sqrt(still.reduce((p, x) => p + (x - mean) ** 2, 0) / still.length)
  const cabeca = { giro30: turn(30, 60), giro30a30: turn(30, 30), giro60: turn(60, 60), parada: shake }
  console.log(JSON.stringify(cabeca, (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v)))
  ok('giro de cabeça: 90% com menos de 90 ms de atraso', cabeca.giro30 < 90 && cabeca.giro60 < 90, cabeca)
  ok('giro de cabeça: desenho a 30 ou 60 quadros dá quase o mesmo', Math.abs(cabeca.giro30a30 - cabeca.giro30) < 25, [cabeca.giro30a30, cabeca.giro30])
  ok('cabeça parada não treme (desvio menor que 0,08° com leitura de ±0,15°)', shake < 0.08, shake)
}

const r = { fala3: speech(3), fala5: speech(5), fala5a30: speech(5, 30, 30), parado: rest(), salto: step() }
console.log(JSON.stringify(r, (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v)))
ok('fala a 3 por segundo: chega 80% do movimento', r.fala3.kept > 0.8, r.fala3.kept)
ok('fala a 5 por segundo: chega 78% do movimento', r.fala5.kept > 0.78, r.fala5.kept)
ok('fala a 5 por segundo: atraso menor que 32 ms', r.fala5.delay < 32, r.fala5.delay)
ok('abrir de repente chega a 90% em menos de 70 ms', r.salto < 70, r.salto)
ok('rosto parado não treme (desvio menor que 0,006)', r.parado < 0.006, r.parado)
ok('desenho a 30 ou 60 quadros dá quase o mesmo', Math.abs(r.fala5a30.kept - r.fala5.kept) < 0.08, [r.fala5a30.kept, r.fala5.kept])
process.exit(failed ? 1 : 0)
