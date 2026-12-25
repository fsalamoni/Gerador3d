// Quanto da abertura do olho cada forma de olhar já fecha, na cabeça de referência, e a piscada que sobra
// depois dela (`blinkBesidesGaze` em avatar-mapping.ts): cabeça erguida olhando a tela não pode fechar o olho.
// Rodar em frontend/:  npx esbuild tests/olhar.ts --bundle --platform=node --define:import.meta.env={} --loader:.bin=file --outfile=node_modules/.cache/olhar.cjs && node node_modules/.cache/olhar.cjs
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { parseFaceTemplate } from '../src/lib/face-template'
import { applyFaceToGlbMorphs } from '../src/lib/avatar-mapping'
import templateFile from '../src/assets/ict-face.bin'

const bin = readFileSync(new URL(templateFile, `file:///${__dirname.replace(/\\/g, '/')}/`))
const tpl = parseFaceTemplate(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer)
let failed = 0
const ok = (name: string, pass: boolean, info?: unknown) => { console.log(pass ? 'PASS' : 'FAIL', name, info ?? ''); if (!pass) failed++ }

/** Altura do vértice `v` com a forma `shape` a 100%. */
const y = (v: number, shape?: string) => {
  const s = shape ? tpl.shapes.get(shape) : undefined
  const k = s ? Array.from(s.idx).indexOf(v) : -1
  return tpl.positions[v * 3 + 1] + (k < 0 ? 0 : s!.d[k * 3 + 1])
}
// iBUG: olho 36–41 e 42–47; 37/38 e 43/44 em cima, 41/40 e 47/46 embaixo.
const eyes = { Left: [[37, 41], [38, 40]], Right: [[43, 47], [44, 46]] } as const
const sides = Object.keys(eyes) as (keyof typeof eyes)[]
const open = (side: keyof typeof eyes, shape?: string) =>
  eyes[side].reduce((s, [up, low]) => s + y(tpl.landmarks[up], shape) - y(tpl.landmarks[low], shape), 0) / 2
/** Fração da abertura que a forma fecha no olho que ela mais mexe. */
const shut = (shape: string) => Math.max(...sides.map((s) => 1 - open(s, shape) / open(s)))

const [blinks, gaze] = [shut('eyeBlinkLeft'), shut('eyeLookDownLeft')]
console.log({ eyeBlink: +blinks.toFixed(3), eyeLookDown: +gaze.toFixed(3), eyeLookUp: +shut('eyeLookUpLeft').toFixed(3), eyeSquint: +shut('eyeSquintLeft').toFixed(3) })
ok('as constantes do código são as da referência', Math.abs(blinks - 0.95) < 0.02 && Math.abs(gaze - 0.54) < 0.02 && shut('eyeLookDownRight') === gaze)

/** O quanto o olho do personagem fecha (0 a 1) com o que a câmera leu, depois de `frames` quadros. */
function closes(blink: number, down: number, names = ['eyeBlinkLeft', 'eyeLookDownLeft']): number {
  const mesh = new THREE.Mesh()
  mesh.morphTargetDictionary = Object.fromEntries(names.map((n, i) => [n, i]))
  mesh.morphTargetInfluences = names.map(() => 0)
  const frame = { blendshapes: { eyeBlinkLeft: blink, eyeLookDownLeft: down }, matrix: null }
  for (let t = 0; t < 40; t++) applyFaceToGlbMorphs(mesh, frame)
  const [b, d] = [mesh.morphTargetInfluences[0], mesh.morphTargetInfluences[1] ?? 0]
  return Math.min(1, blinks * b + gaze * d)
}
// Leituras do MediaPipe no rosto modelo (renders, olho esquerdo): [eyeBlink, eyeLookDown].
// Calibrado = como sai do FaceStabilizer depois de "Calibrar" com o rosto em repouso (0,15 e 0,29), ganho 1,15.
const cal = (raw: number, base: number) => Math.min(1, Math.max(0, ((raw - base) / (1 - base)) * 1.15))
const seen = (b: number, d: number, calibrated: boolean) => calibrated ? closes(cal(b, 0.149), cal(d, 0.294)) : closes(b, d)
for (const c of [true, false]) {
  const tag = c ? ' (calibrado)' : ' (sem calibrar)'
  ok('olho fechado fecha todo' + tag, seen(0.726, 0.859, c) > 0.99, seen(0.726, 0.859, c))
  ok('olho fechado olhando para baixo 15° fecha todo' + tag, seen(0.68, 0.829, c) > 0.99, seen(0.68, 0.829, c))
  ok('olho aberto em repouso fica aberto' + tag, seen(0.149, 0.294, c) < 0.2, seen(0.149, 0.294, c))
  // Cabeça 25° erguida olhando a câmera: a pálpebra cobre 43% do olho de verdade.
  ok('cabeça erguida olhando a tela: olho aberto' + tag, seen(0.435, 0.562, c) < 0.65, seen(0.435, 0.562, c))
  ok('cabeça erguida 15°: olho aberto' + tag, seen(0.247, 0.431, c) < 0.3, seen(0.247, 0.431, c))
  ok('meia piscada fica no meio' + tag, seen(0.374, 0.458, c) > 0.25 && seen(0.374, 0.458, c) < 0.6, seen(0.374, 0.458, c))
  ok('sorriso largo não fecha o olho' + tag, seen(0.224, 0.381, c) < 0.3, seen(0.224, 0.381, c))
}
ok('personagem sem a forma de olhar para baixo também fecha todo', closes(0.726, 0.859, ['eyeBlinkLeft']) > 0.94)
process.exit(failed ? 1 : 0)
