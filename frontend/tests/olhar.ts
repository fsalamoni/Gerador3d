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
// Cabeça erguida, olhos na tela: olhar para baixo alto e pálpebra a meio caminho. Antes fechava 86%.
ok('cabeça erguida: o olho fecha só o que a câmera viu', Math.abs(closes(0.45, 0.8) - 0.45) < 0.03, closes(0.45, 0.8))
ok('piscada de verdade ainda fecha', closes(0.9, 0.7) > 0.88 && closes(1, 0.6) > 0.98, [closes(0.9, 0.7), closes(1, 0.6)])
ok('olhando em frente a piscada passa como veio', Math.abs(closes(0.6, 0) - 0.6) < 0.01, closes(0.6, 0))
ok('personagem sem a forma de olhar para baixo recebe a piscada inteira', Math.abs(closes(0.45, 0.8, ['eyeBlinkLeft']) - 0.45 * blinks) < 0.01)
process.exit(failed ? 1 : 0)
