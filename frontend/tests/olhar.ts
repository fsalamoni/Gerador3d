// Quanto da abertura do olho cada forma de olhar já fecha, na cabeça de referência, e a piscada que sobra
// depois dela (`blinkBesidesGaze` em avatar-mapping.ts): cabeça erguida olhando a tela não pode fechar o olho.
// Rodar em frontend/:  npx esbuild tests/olhar.ts --bundle --platform=node --define:import.meta.env={} --loader:.bin=file --outfile=node_modules/.cache/olhar.cjs && node node_modules/.cache/olhar.cjs
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { parseFaceTemplate } from '../src/lib/face-template'
import { applyFaceToGlbMorphs } from '../src/lib/avatar-mapping'
import { blinkAtLevel, blinkWhileSmiling, CHEEK_WITH_SMILE, eyesTogether, FaceStabilizer, FUNNEL_MAX, jawWhileSmiling, READ_GAIN, smileFull } from '../src/lib/face-smoothing'
import { blinkBesidesGaze } from '../src/lib/avatar-mapping'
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

// Cabeça erguida olhando a câmera (renders do rosto modelo): graus, [eyeBlink E, D, eyeLookDown] aberto e fechado.
const lifted: [number, [number, number, number], [number, number, number]][] = [
  [-20, [0.178, 0.144, 0.109], [0.68, 0.653, 0.802]], [-10, [0.126, 0.072, 0.18], [0.687, 0.654, 0.857]],
  [0, [0.134, 0.071, 0.295], [0.756, 0.687, 0.862]], [5, [0.18, 0.131, 0.285], [0.68, 0.629, 0.852]],
  [10, [0.26, 0.22, 0.282], [0.72, 0.707, 0.872]], [15, [0.241, 0.239, 0.459], [0.679, 0.679, 0.878]],
  [20, [0.297, 0.313, 0.532], [0.69, 0.652, 0.849]], [25, [0.375, 0.388, 0.584], [0.654, 0.589, 0.808]],
]
const worst = (fix: boolean, pick: 1 | 2, most: boolean) => lifted.map((row) => {
  const [l, r, d] = row[pick]
  const each = [l, r].map((b) => closes(fix ? blinkAtLevel(b, row[0]) : b, d))
  return most ? Math.max(...each) : Math.min(...each)
})
console.log('fechado, antes ', worst(false, 2, false).map((x) => +x.toFixed(2)).join(' '))
console.log('fechado, depois', worst(true, 2, false).map((x) => +x.toFixed(2)).join(' '))
console.log('aberto, antes  ', worst(false, 1, true).map((x) => +x.toFixed(2)).join(' '))
console.log('aberto, depois ', worst(true, 1, true).map((x) => +x.toFixed(2)).join(' '))
ok('cabeça de -20° a 25°: olho fechado fecha 99% ou mais, nos dois olhos', Math.min(...worst(true, 2, false)) > 0.99, worst(true, 2, false))
ok('cabeça de -20° a 25°: olho aberto não passa de 35% fechado', Math.max(...worst(true, 1, true)) < 0.35, worst(true, 1, true))
ok('cabeça reta ou baixa: a leitura não muda', [-20, 0, 3].every((up) => blinkAtLevel(0.4, up) === 0.4))
{
  // Pelo estabilizador, com a matriz da cabeça 25° erguida: confere o sinal da inclinação.
  const stab = new FaceStabilizer()
  const m = new THREE.Matrix4().makeRotationX((-25 * Math.PI) / 180).toArray()
  let out = 0
  for (let t = 0; t < 60; t++) out = stab.process({ blendshapes: { eyeBlinkLeft: 0.654 }, matrix: m }, t * 33).blendshapes.eyeBlinkLeft
  ok('estabilizador: cabeça 25° erguida, olho fechado lê como fechado', out > 0.66, out)
}

{
  // Formas que a câmera lê fraco: o que ela lê com a forma a 100% no rosto modelo (expr.cjs + read52.cjs).
  const read = { mouthFunnel: 0.18, mouthFrownLeft: 0.18, mouthStretchLeft: 0.49, mouthUpperUpLeft: 0.61, mouthShrugUpper: 0.26, mouthShrugLower: 0.5, mouthSmileLeft: 0.91, mouthPucker: 0.95, jawOpen: 0.81 }
  const stab = new FaceStabilizer()
  let out: Record<string, number> = {}
  for (let t = 0; t < 60; t++) out = stab.process({ blendshapes: read, matrix: null }, t * 33).blendshapes
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01
  ok('fala: o "o" lido a 0,18 sai a 0,36', near(out.mouthFunnel, 0.36), out.mouthFunnel)
  ok('lábio de cima erguido lido a 0,61 sai acima de 0,9', out.mouthUpperUpLeft > 0.9, out.mouthUpperUpLeft)
  ok('boca esticada lida a 0,49 sai perto de 0,9', near(out.mouthStretchLeft, 0.882), out.mouthStretchLeft)
  ok('bico e queixo, que já chegam inteiros, não mudam; o sorriso inteiro quase não', near(out.mouthSmileLeft, smileFull(0.91)) && out.mouthSmileLeft < 0.96 && near(out.mouthPucker, 0.95) && near(out.jawOpen, 0.81))
  ok('risada: a bochecha sobe com o sorriso', near(out.cheekSquintLeft, CHEEK_WITH_SMILE * smileFull(0.91)) && !('cheekSquintRight' in out), out.cheekSquintLeft)
  // Sorriso de boca fechada: meio sorriso (50%) lê 0,39 em média, em 4 rostos.
  const half = new FaceStabilizer()
  for (let t = 0; t < 60; t++) out = half.process({ blendshapes: { mouthSmileLeft: 0.39 }, matrix: null }, t * 33).blendshapes
  ok('meio sorriso lido a 0,39 sai perto de 0,5', near(out.mouthSmileLeft, 0.509), out.mouthSmileLeft)
  ok('nenhum ganho passa de 2 nem fica abaixo de 1', Object.values(READ_GAIN).every((g) => g > 1 && g <= 2))
  const loud = new FaceStabilizer()
  for (let t = 0; t < 60; t++) out = loud.process({ blendshapes: { mouthFunnel: 0.5 }, matrix: null }, t * 33).blendshapes
  ok('o "o" da fala para no teto', Math.abs(out.mouthFunnel - FUNNEL_MAX) < 1e-6, out.mouthFunnel)
  const rest = new FaceStabilizer()
  for (let t = 0; t < 60; t++) out = rest.process({ blendshapes: { mouthFunnel: 0.004, mouthSmileLeft: 0.001, mouthPressLeft: 0.02 }, matrix: null }, t * 33).blendshapes
  ok('rosto em repouso continua em repouso', out.mouthFunnel < 0.01 && out.cheekSquintLeft < 0.01 && out.mouthPressLeft < 0.05, out)
}

// Alcance escolhido pelo usuário (receita, `live`): a piscada fecha mais cedo e a boca abre mais.
function driven(shapes: Record<string, number>, reach: { blink: number; jaw: number; tongue?: number }, name: string): number {
  const mesh = new THREE.Mesh()
  mesh.morphTargetDictionary = { eyeBlinkLeft: 0, eyeLookDownLeft: 1, jawOpen: 2, mouthSmileLeft: 3, tongueOut: 4 }
  mesh.morphTargetInfluences = [0, 0, 0, 0, 0]
  for (let t = 0; t < 40; t++) applyFaceToGlbMorphs(mesh, { blendshapes: shapes, matrix: null }, 0.5, reach)
  return mesh.morphTargetInfluences[mesh.morphTargetDictionary[name]]
}
// Cabeça 25° erguida, olho fechado, calibrado: a piscada sozinha chega a 75%.
const up = { eyeBlinkLeft: cal(0.541, 0.149), eyeLookDownLeft: cal(0.779, 0.294), jawOpen: 0.6, mouthSmileLeft: 0.5 }
const shutUp = (k: number) => Math.min(1, blinks * driven(up, { blink: k, jaw: 1 }, 'eyeBlinkLeft') + gaze * driven(up, { blink: k, jaw: 1 }, 'eyeLookDownLeft'))
ok('alcance da piscada 1 não muda nada', shutUp(1) < 0.9, shutUp(1))
ok('alcance da piscada 1,6 quase fecha o olho com a cabeça erguida', shutUp(1.6) > 0.95, shutUp(1.6))
ok('alcance da piscada 2 fecha o olho com a cabeça erguida', shutUp(2) > 0.99, shutUp(2))
ok('a piscada nunca passa de 1', driven({ ...up, eyeBlinkLeft: 1, eyeLookDownLeft: 0 }, { blink: 2, jaw: 1 }, 'eyeBlinkLeft') <= 1)
ok('alcance da boca 1 não muda nada', Math.abs(driven(up, { blink: 1, jaw: 1 }, 'jawOpen') - 0.6) < 1e-3)
ok('alcance da boca 1,5 abre mais', Math.abs(driven(up, { blink: 1, jaw: 1.5 }, 'jawOpen') - 0.9) < 1e-3)
ok('boca toda aberta com alcance 2 para em 1,3', Math.abs(driven({ ...up, jawOpen: 1 }, { blink: 1, jaw: 2 }, 'jawOpen') - 1.3) < 1e-3)
ok('piscada a 0,9 fecha tudo', driven({ ...up, eyeBlinkLeft: 0.1 + 0.56 * 0.9 * 0.95, eyeLookDownLeft: 0 }, { blink: 1, jaw: 1 }, 'eyeBlinkLeft') > 0.999)
ok('alcance menor que 1 abre menos', Math.abs(driven({ ...up, jawOpen: 1 }, { blink: 1, jaw: 0.5 }, 'jawOpen') - 0.5) < 1e-3)
ok('o alcance não mexe nas outras formas', Math.abs(driven(up, { blink: 2, jaw: 2 }, 'mouthSmileLeft') - 0.5) < 1e-3)
// A câmera não lê a língua: ela sai com a boca bem aberta, o quanto o usuário escolheu.
ok('língua: sem a escolha, fica como está', driven({ ...up, jawOpen: 1 }, { blink: 1, jaw: 1 }, 'tongueOut') === 0)
ok('língua: sai inteira com a boca toda aberta', driven({ ...up, jawOpen: 1 }, { blink: 1, jaw: 1, tongue: 1 }, 'tongueOut') > 0.99)
ok('língua: fica dentro na fala', driven({ ...up, jawOpen: 0.4 }, { blink: 1, jaw: 1, tongue: 1 }, 'tongueOut') === 0)
ok('língua: a escolha a meio leva a meio', Math.abs(driven({ ...up, jawOpen: 1 }, { blink: 1, jaw: 1, tongue: 0.5 }, 'tongueOut') - 0.5) < 1e-3)
{
  // Calibrar sem rosto na câmera não termina nem guarda repouso; com rosto, termina.
  const stab = new FaceStabilizer()
  let done = false
  stab.beginCalibration(3, () => { done = true })
  for (let t = 0; t < 10; t++) stab.process({ blendshapes: {}, matrix: null }, t * 33)
  ok('calibração: quadro sem rosto não conta', !done)
  const face = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  for (let t = 10; t < 13; t++) stab.process({ blendshapes: { jawOpen: 0.1 }, matrix: face }, t * 33)
  ok('calibração: com rosto, termina', done)
}
{
  // Leituras das quatro fotos do dono na câmera (2026-12-26): [piscada, olhar para baixo, sorriso, mandíbula, lábios].
  const shut = (blink: number, down: number, smile: number) => blinkBesidesGaze(blinkWhileSmiling(blink, smile), down)
  ok('rindo de olhos abertos: o olho não fecha', shut(0.58, 0.64, 0.88) < 0.1 && shut(0.52, 0.53, 0.81) < 0.1, [shut(0.58, 0.64, 0.88), shut(0.52, 0.53, 0.81)])
  ok('gargalhada de olhos fechados: fecha (de 0,9 em diante o shutTight leva a 1)', shut(0.79, 0.84, 0.52) > 0.9, shut(0.79, 0.84, 0.52))
  ok('sem sorriso a piscada não muda', blinkWhileSmiling(0.28, 0) === 0.28 && blinkWhileSmiling(0.7, 0) === 0.7)
  ok('piscada inteira sorrindo continua inteira', blinkWhileSmiling(1, 1) === 1)
  ok('gargalhada: a boca abre pela distância dos lábios', jawWhileSmiling(0.2, 0.52, 0.081) > 0.38, jawWhileSmiling(0.2, 0.52, 0.081))
  ok('sorriso de boca fechada: a boca fica fechada', jawWhileSmiling(0, 0.81, 0.003) === 0)
  ok('sem sorriso vale a leitura da câmera', jawWhileSmiling(0.7, 0, 0.093) === 0.7 && jawWhileSmiling(0.3, 0, 0.16) === 0.3)
  ok('sem os pontos do rosto vale a leitura da câmera', jawWhileSmiling(0.2, 0.9, undefined) === 0.2)
  const stab = new FaceStabilizer()
  let out: Record<string, number> = {}
  for (let t = 0; t < 60; t++) out = stab.process({ blendshapes: { jawOpen: 0.2, mouthSmileLeft: 0.54, mouthSmileRight: 0.51, eyeBlinkLeft: 0.56 }, matrix: null, lipGap: 0.081 }, t * 33).blendshapes
  ok('no filtro: gargalhada abre a boca e sorriso não pisca', out.jawOpen > 0.38 && out.eyeBlinkLeft < 0.45, [out.jawOpen, out.eyeBlinkLeft])
  ok('olhos juntos: diferença pequena vira a média', eyesTogether(0.78, 0.65) === eyesTogether(0.65, 0.78) && Math.abs(eyesTogether(0.78, 0.65) - 0.715) < 1e-9)
  ok('olhos juntos: piscadela continua de um olho só', Math.abs(eyesTogether(0.8, 0.1) - 0.8) < 1e-9 && Math.abs(eyesTogether(0.1, 0.8) - 0.1) < 1e-9)
  ok('olhos juntos: sem o outro olho vale a leitura', eyesTogether(0.4, undefined) === 0.4)
  // Fotos 2, 3 e 4 inteiras pelo filtro: os dois olhos têm de sair iguais.
  const fotos = [
    { eyeBlinkLeft: 0.58, eyeBlinkRight: 0.54, eyeSquintLeft: 0.78, eyeSquintRight: 0.65, eyeLookDownLeft: 0.64, eyeLookDownRight: 0.68, mouthSmileLeft: 0.86, mouthSmileRight: 0.91 },
    { eyeBlinkLeft: 0.79, eyeBlinkRight: 0.79, eyeSquintLeft: 0.49, eyeSquintRight: 0.58, eyeLookDownLeft: 0.84, eyeLookDownRight: 0.82, mouthSmileLeft: 0.54, mouthSmileRight: 0.51 },
    { eyeBlinkLeft: 0.52, eyeBlinkRight: 0.53, eyeSquintLeft: 0.47, eyeSquintRight: 0.49, eyeLookDownLeft: 0.53, eyeLookDownRight: 0.71, mouthSmileLeft: 0.88, mouthSmileRight: 0.74 },
  ]
  for (const [i, foto] of fotos.entries()) {
    const s = new FaceStabilizer()
    let o: Record<string, number> = {}
    for (let t = 0; t < 60; t++) o = s.process({ blendshapes: foto, matrix: null }, t * 33).blendshapes
    const gap = Math.max(...['eyeBlink', 'eyeSquint', 'eyeLookDown'].map((n) => Math.abs(o[n + 'Left'] - o[n + 'Right'])))
    ok(`foto ${i + 2}: olhos iguais dos dois lados`, gap < 0.03, gap)
  }
}
process.exit(failed ? 1 : 0)
