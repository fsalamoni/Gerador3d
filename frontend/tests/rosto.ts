// Confere o rig do rosto em casos que já falharam: olho de desenho maior que o humano e boca que já vem aberta.
// Rodar em frontend/:  npx esbuild tests/rosto.ts --bundle --platform=node --define:import.meta.env={} --loader:.bin=file --outfile=node_modules/.cache/rosto.cjs && node node_modules/.cache/rosto.cjs
import { findBeard } from '../src/lib/beard'
import { grainOf, twinSkin } from '../src/lib/twin-skin'
import { filmOf, sweep, wakeFilm } from '../src/lib/eye-film'
import { FUR_NAME, furLength, growFur, shorn, thinFur } from '../src/lib/fur'
import { finishHide } from '../src/lib/hide'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { FaceLandmarks } from '../src/lib/face-frame'
import { buildFaceRig, outsideSkin, EYE_ANATOMY_NAME, uncut, withoutGlint, type FaceLook } from '../src/lib/face-rig'
import { parseFaceTemplate, type V3 } from '../src/lib/face-template'
import { closeHoles } from '../src/lib/face-holes'
import { moveEars, shave, type Eyes } from '../src/lib/cat-face'
import { exportObj } from '../src/lib/avatar-export'
import { DepthMap } from '../src/lib/face-rig'
import { EditMesh } from '../src/lib/face-mesh-cut'
import { findMouthGap, shutMouth, throatDark } from '../src/lib/mouth-gap'
import { amberEdge, blackEyes, buttonEye, globesMissed, goggleEye, mirrored, ownIrises, paintedEye, paleSkin, ringTones, roundEyes, type Spot } from '../src/lib/painted-eye'
import { DEFAULT_RECIPE, modelMeshes, parseRecipe, tintRecipe } from '../src/lib/avatar-recipe'
import { computeFaceFrame, movePoints, restBoxes } from '../src/lib/face-frame'
import { closedLash, readEyes, type EyeCorners } from '../src/lib/eye-color'
import { blunted, crease, crooked, facing, missesMouth, onBrows, sameFace, samePlace, snouted, sunk, tooLow } from '../src/lib/face-landmark-detect'
import { undoDefaultMetal } from '../src/lib/gltf-metal'
import { beastFace, beastPoints, behindBeak, eyeRim, mouthEnd, onJaw, openBeak, paintedFace, seamMouth, underLip, underMoustache } from '../src/lib/painted-face'
import { mouthEnds, buildMuzzleRig, muzzleFrame, sideTusks } from '../src/lib/muzzle-rig'
import { CREATURE_PRESETS } from '../src/lib/creature-presets'
import { presetById } from '../src/lib/creature-presets'
import { aboveFold, beakTip, better, hookBeak, lipLine, longBeak, startsOf, traitsOf, type Start } from '../src/lib/creature-face'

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
// Branco pintado da cor da pele de um lado: sobra o risco escuro da beira, e o olho vai até ele.
const bare = paintedEye((x, y) => (x > 1 && Math.hypot(x, y) > 1.1 ? (near(x, 1.75, 0.15) && Math.abs(y) < 0.8 ? [40, 30, 30] : SKIN) : eyeAt(4, 3.4, 1.1)(x, y)), [0, 0], 3)
ok('olho sem branco de um lado é medido até o risco da beira', !!bare && bare.center[0] + bare.width / 2 > 1.7 && bare.blank.join() === '1' && big!.blank.length === 0, bare && [bare.center, bare.width, bare.blank])
ok('olho humano não conta como grande', paintedEye(eyeAt(3, 1.2, 0.58), [0, 0], 3) === null)
// Íris escura chapada, sem pupila nem traço preto, é olho de desenho; degradê escuro (sombra, axila) não é.
const plainEye = (x: number, y: number): Rgb => (Math.hypot(x, y) < 1.3 ? [14, 52, 38] : eyeAt(4, 3.4, 0)(x, y))
const shade = (x: number, y: number): Rgb => { const k = Math.min(1, 0.15 + Math.hypot(x, y) / 1.9); return Math.hypot(x, y) < 1.3 ? [70 * k, 130 * k, 90 * k] : eyeAt(4, 3.4, 0)(x, y) }
ok('íris escura chapada, sem pupila, é olho', near(paintedEye(plainEye, [0, 0], 3)?.iris?.radius ?? 9, 1.3, 0.25))
ok('sombra em degradê não é íris', paintedEye(shade, [0, 0], 3) === null)
// Pele quase branca e íris roxa: o branco do olho mal se separa da pele.
const pale = (x: number, y: number): Rgb => (Math.hypot(x, y) < 1.3 ? [62, 56, 110] : (x / 2) ** 2 + (y / 1.7) ** 2 < 1 ? [250, 246, 250] : [236, 214, 210])
ok('íris roxa em pele quase branca é olho', near(paintedEye(pale, [0, 0], 3)?.iris?.radius ?? 9, 1.3, 0.25))
ok('estátua (sem íris) não conta', paintedEye(() => [200, 198, 192], [0, 0], 3) === null)

// Olho de botão (cachorro de desenho): mancha escura com brilho, cercada direto pelo pelo; a distância entre os olhos é 200.
const button = (white: boolean) => (x: number, y: number): Rgb => {
  const r = Math.hypot(x / 1.15, y)
  if (r < 22) return Math.hypot(x + 8, y - 8) < 5 ? [240, 238, 236] : [52, 40, 44]
  return white && r < 34 ? [245, 245, 245] : SKIN
}
const bead = buttonEye(button(false), [4, -3], 200)
ok('olho de botão é medido até o pelo, com brilho e marca fora do centro', !!bead && near(bead.width, 53.6, 5) && near(bead.height, 46.6, 5) && Math.hypot(...bead.center) < 4, bead && [bead.width, bead.height, bead.center])
ok('olho com branco em volta, ou pele lisa, não é olho de botão', buttonEye(button(true), [0, 0], 200) === null && buttonEye(() => SKIN, [0, 0], 200) === null)
ok('pupila preta dentro de íris colorida não é olho de botão', buttonEye(eyeAt(100, 90, 50), [0, 0], 200) === null)
// Robô: aro azul e moldura cinza em volta da lente preta; sem o pedido de lente, não é botão.
const lamp = (x: number, y: number): Rgb => { const r = Math.hypot(x, y); return r < 30 ? [16, 14, 16] : r < 36 ? [70, 200, 235] : r < 46 ? [110, 105, 104] : r < 54 ? [40, 38, 40] : [222, 214, 214] }
const lensed = buttonEye(lamp, [3, 2], 200, true)
ok('lente de robô é o olho inteiro', !!lensed && near(lensed.width, 63.6, 5) && near(lensed.height, 63.6, 5) && buttonEye(lamp, [3, 2], 200) === null, lensed && [lensed.width, lensed.height])
// Dragão branco: a pele é quase da cor do branco do olho, e há um brilho grande dentro da íris.
const snow = (x: number, y: number): Rgb => {
  const r = Math.hypot(x, y)
  if (Math.hypot(x + 12, y - 14) < 11) return [250, 250, 250]
  return r < 24 ? [14, 14, 18] : r < 42 ? [60, 110, 170] : r < 46 ? [30, 28, 30] : [226, 222, 214]
}
const white = paleSkin(snow, [0, 0], 200)
const wide = white && buttonEye(snow, [6, -5], 200, false, white)
ok('olho grande em pele branca é medido inteiro', !!wide && near(wide.width, 97, 9) && near(wide.height, 97, 9) && Math.hypot(...wide.center) < 5, wide && [wide.width, wide.height, wide.center])
// O mesmo com rubor na bochecha e o canto escuro da boca logo abaixo: a pálpebra ia até eles e passava da cabeça.
const rosy = (x: number, y: number): Rgb => (Math.hypot(x + 85, y + 70) < 55 ? [214, 128, 134] : Math.hypot(x - 15, y + 72) < 7 ? [60, 50, 50] : snow(x, y))
const alone = buttonEye(rosy, [6, -5], 200, false, paleSkin(rosy, [0, 0], 200)!)
ok('rubor e canto da boca não entram no olho grande em pele branca', !!alone && near(alone.width, 97, 9) && near(alone.height, 97, 9) && Math.hypot(...alone.center) < 5, alone && [alone.width, alone.height, alone.center])
ok('pele com cor não passa por branca', paleSkin(button(false), [0, 0], 200) === null)

// ── Rosto pintado inteiro, visto de frente (desenho que o detector humano não reconhece) ──
const S = 512
const drawing = (mouth: boolean) => (x: number, y: number): Rgb | null => {
  if (Math.hypot(x - 256, y - 256) > 200) return null
  for (const cx of [190, 322]) if (Math.hypot(x - cx, y - 240) < 44) return eyeAt(66, 56, 18)(x - cx, y - 240)
  return mouth && Math.abs(x - 256) < 30 && Math.abs(y - 330) < 4 ? [140, 50, 45] : SKIN
}
const toon = paintedFace(drawing(true), S)
ok('desenho: os dois olhos', !!toon && near(toon.eyes[0].look[0], 190, 4) && near(toon.eyes[1].look[0], 322, 4) && near(toon.eyes[0].look[1], -240, 4), toon?.eyes.map((e) => e.look))
ok('desenho: a boca, de canto a canto', !!toon?.mouth && near(toon.mouth.left[0], 226, 5) && near(toon.mouth.right[0], 286, 5) && toon.mouth.upper[1] < toon.mouth.lower[1] && near(toon.mouth.lower[1], 334, 5), toon?.mouth)
ok('par de olhos sem boca não inventa boca', paintedFace(drawing(false), S)?.mouth === null)
// Garoto de desenho: a boca é um risquinho claro, e a sombra do pescoço, larga e lá atrás, ganhava dela.
const thin = (line: boolean) => (x: number, y: number): Rgb | null => {
  const c = drawing(false)(x, y)
  return !c ? c : line && Math.abs(x - 256) < 14 && Math.abs(y - 318) < 2 ? [205, 160, 135] : Math.abs(x - 256) < 28 && Math.abs(y - 362) < 5 ? [170, 90, 70] : c
}
const back = (_: number, y: number) => (y > 345 ? -80 : 0)
const small = paintedFace(thin(true), S, back)?.mouth
ok('risquinho no rosto vale mais que a sombra do pescoço', !!small && near(small.lower[1], 320, 5) && near(small.left[0], 242, 5) && near(small.right[0], 270, 5), small)
ok('só a sombra do pescoço não é boca', paintedFace(thin(false), S, back)?.mouth === null)
// A sombra embaixo do queixo está no próprio rosto, mas onde a pele já dobra para dentro.
const chin = paintedFace((x, y) => (Math.abs(x - 256) < 42 && y > 346 && y < 366 ? [170, 90, 70] : thin(true)(x, Math.min(y, 340))), S, (_, y) => Math.min(0, 340 - y))?.mouth
ok('risquinho no rosto vale mais que a sombra do queixo', !!chin && near(chin.lower[1], 320, 5) && near(chin.left[0], 242, 5), chin)
// Bocarra que vai além da janela de busca, com um medalhão no peito: sobrava só o medalhão, e a fala mexia o peito.
const grin = paintedFace((x, y) => { const c = drawing(false)(x, y); return !c ? c : Math.abs(x - 256) < 112 && Math.abs(y - 318) < 9 ? [120, 40, 40] : Math.abs(x - 256) < 14 && Math.abs(y - 378) < 8 ? [120, 110, 105] : c }, S)?.mouth
ok('boca larga vale mais que o medalhão no peito', !!grin && near(grin.lower[1], 328, 6) && near(grin.left[0], 144, 8), grin)
// Macaco de desenho: boca vermelha em pé, e a gola larga embaixo dela.
const oh = paintedFace((x, y) => { const c = drawing(false)(x, y); return !c ? c : ((x - 256 + (y - 318) * 0.3) / 13) ** 2 + ((y - 318) / 20) ** 2 < 1 ? [190, 30, 30] : Math.abs(x - 256) < 22 && Math.abs(y - 368) < 4 ? [170, 90, 70] : c }, S)?.mouth
ok('boca em "o" vale mais que a gola', !!oh && near(oh.upper[1], 298, 5) && near(oh.lower[1], 338, 5), oh)
ok('boca em "o": os dois cantos no mesmo nível', !!oh && near(oh.left[1], oh.right[1], 1), oh)
const patched = (x: number, y: number): Rgb | null => { const c = drawing(true)(x, y); return c && x > 256 ? [c[0] * 0.6, c[1] * 0.9, c[2]] : c }
ok('par com pele diferente em cada olho não é rosto', paintedFace(patched, S) === null)
const bearded = (x: number, y: number): Rgb | null => {
  const c = drawing(false)(x, y)
  if (!c || y < 300) return c
  return Math.hypot(x - 256, y - 335) < 9 ? [40, 15, 12] : Math.abs(y - 335) < 12 ? [150, 146, 142] : [238, 236, 232]
}
const santa = paintedFace(bearded, S)?.mouth
ok('boca escura emendada na sombra do bigode', !!santa && near(santa.left[0], 230, 5) && near(santa.right[0], 282, 5) && near(santa.left[1], santa.right[1], 1) && near(santa.upper[1], 326, 5), santa)
// ── Bico aberto, pela forma: avança entre os olhos, tem um vão embaixo e termina em dois cantos ──
const relief = (kind: 'bico' | 'bigode' | 'fechado' | 'nariz') => (x: number, y: number): number => {
  const [u, v] = [Math.abs(x - 256), y - 240]
  if (Math.hypot(x - 256, v) > 200) return -Infinity
  const out = Math.max(0, 1 - u / 60) // o quanto o bico avança, do canto (0) ao meio (1)
  if (kind === 'bigode') return v > 0 && v < 60 ? 70 - 0.1 * u : v >= 60 && v < 90 ? 20 : v >= 90 ? 50 : 0
  if (!out || v < 0) return 0
  if (kind === 'nariz') return v < 50 ? 30 + 40 * out + 0.2 * v : v < 64 ? 25 + 25 * out : v < 90 ? 30 + 40 * out : 0
  const lip = 40 + 15 * out
  return v < lip ? 20 + 60 * out + 0.2 * v : kind === 'bico' && v < lip + 14 * out ? 0 : v < lip + 30 * out ? 50 * out : 0
}
const beak = openBeak(relief('bico'), toon!.eyes)
ok('ave: bico aberto dá os quatro pontos da boca', !!beak && near(beak.upper[0], 256, 4) && near(beak.upper[1], 294, 5) && beak.lower[1] > 300 && beak.lower[1] < 326 && near(beak.left[0], 200, 10) && near(beak.right[0], 312, 10), beak)
// Coruja: cara chata com uma crista estreita que desce do meio dos olhos e acaba em -0,6. Sem crista, não há bico.
const crest = (x: number, y: number) => 0.3 + (y > -0.62 && Math.abs(x + 0.1) < 0.08 ? 0.2 : 0)
// Espécie, óculos e dentes vistos pela rede: a média das vistas passa da metade ou não vale.
const none = { feline: 0.1, reptile: 0.1, canine: 0.1, grazer: 0.1, glasses: 0.1 }
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
ok('marcas: gente fica como estava', same(traitsOf([none, none, none]), {}))
ok('marcas: vale a espécie de nota maior', traitsOf([{ ...none, feline: 0.6, canine: 0.9 }]).presetId === 'canine')
ok('marcas: uma vista só não decide', traitsOf([{ ...none, reptile: 0.9 }, none, none]).presetId === undefined)
ok('marcas: herbívoro ganha dente chato, e óculos ficam firmes', same(traitsOf([{ ...none, grazer: 0.8, glasses: 0.8 }]), { look: { teeth: { kind: 'flat' }, glasses: true } }))
ok('marcas: espécie com dente próprio não vira herbívoro', traitsOf([{ ...none, reptile: 0.9, grazer: 0.8 }]).look === undefined)
// Claridade lida a cada 0,02 distância entre os olhos, de 0,16 acima da boca para baixo: o Anão das correntes e a Policial.
const lipDrop = (list: number[]) => underLip((v) => { const l = list[Math.round((v + 0.16) / 0.02)]; return l === undefined ? null : [l, 5, 5] })
ok('anão: do contorno do lábio a boca desce até o traço', near(lipDrop([29, 23, 31, 23, 32, 32, 32, 50, 51, 50, 40, 40, 32, 26, 30, 22, 26, 16, 9, 11, 5, 22, 45, 67, 72, 66, 59, 52, 45]), 0.24, 0.001))
ok('policial: boca já no traço não sai do lugar', lipDrop([60, 51, 43, 41, 35, 31, 33, 25, 11, 18, 37, 46, 50, 54, 53, 52, 49, 46, 43, 41, 34, 30, 32, 35, 37, 41, 51, 55, 59]) === 0)
// Amarelo a mais que a pele cinza, medido no troll a cada 0,04 abaixo da borda lida.
const amber = (l: number[]) => amberEdge((d) => l[Math.min(l.length - 1, Math.round(d / 0.04))])
const troll = amber([24, 26, 21, 15, 7, 2, 1, 0])
ok('troll: a borda do olho âmbar vai até onde o amarelo acaba', troll !== null && troll > 0.09 && troll < 0.2, String(troll))
ok('troll: olho sem amarelo não passa por esta regra', amber([3, 2, 1, 0]) === null)
// Pele verde com um cano claro de cada lado da boca (orc); e o mesmo claro num focinho branco inteiro (tigre).
const orc = (white: (x: number, y: number) => boolean) => {
  const [P, tri, N]: [number[], number[], number] = [[], [], 41]
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) P.push(-1.6 + 0.08 * i, -0.9 + 0.045 * j, 0.3)
  for (let j = 0; j + 1 < N; j++) for (let i = 0; i + 1 < N; i++) { const a = j * N + i; tri.push(a, a + 1, a + N, a + 1, a + N + 1, a + N) }
  const uv = { getX: (i: number) => P[i * 3], getY: (i: number) => P[i * 3 + 1] }
  return [...sideTusks(P, tri, N * N, (x, y) => (white(x, y) ? [235, 215, 185] : [70, 80, 20]), uv)].map((i) => P[i * 3])
}
const tube = orc((x, y) => y < 0.15 && y > -0.6 && Math.abs(Math.abs(x) - 0.7 + y) < 0.12)
ok('orc: as duas presas são achadas, e só elas', tube.some((x) => x < 0) && tube.some((x) => x > 0) && tube.every((x) => Math.abs(x) > 0.3), String(tube.length))
ok('tigre: focinho branco não é presa', orc((x, y) => y < 0.2 && Math.abs(x) < 1).length === 0)
ok('orc: um lado só não vale', orc((x, y) => x > 0 && y < 0.15 && y > -0.6 && Math.abs(x - 0.7 + y) < 0.12).length === 0)
const nib = beakTip(crest)
ok('coruja: a ponta do bico é o fim da crista', !!nib && Math.abs(nib[0] + 0.1) < 0.06 && Math.abs(nib[1] + 0.6) < 0.03 && nib[2] === 0.5, nib)
ok('coruja: cara lisa não tem bico', beakTip((x) => 0.3 - x * x) === null)
// Tucano: ponta em -0,75 e 1,07 à frente. A boca lida era a ponta; o corte sobe para o meio, com os cantos na raiz. Bico curto fica como estava.
// Relevo lido no papagaio: bico largo, sem crista, que acaba de uma vez.
const broad = (x: number, y: number) => (y > -0.65 ? 0.48 : 0.25) - 0.8 * x * x
const parrot = beakTip(broad)
ok('papagaio: a ponta do bico largo é onde a pele cai', !!parrot && parrot[1] < -0.5 && parrot[1] > -0.7, String(parrot))
const reaches = (tip: [number, number, number], deep: (x: number, y: number) => number) => { const c = hookBeak(tip, deep); return { up: c.left[1] - tip[1], ahead: tip[2] - c.left[2], wide: c.right[0] - c.left[0] } }
const straight = reaches([0, -0.7, 0.41], () => 0.4)
ok('coruja: a boca começa na raiz do bico, não na ponta', straight.up > 0.25 && straight.wide > 0.4, JSON.stringify(straight))
ok('coruja: o corte não passa de 45 graus (senão o bico de cima vira mandíbula)', straight.ahead >= straight.up - 1e-6, JSON.stringify(straight))
const long = longBeak([-0.75, 1.07], (y) => 1.3 + 0.3 * y)
ok('tucano: a boca sobe da ponta para o meio do bico', !!long && near(long.upper[0], -0.37, 0.02) && long.lower[0] < long.upper[0] && near(long.upper[1], 1.18, 0.02) && long.corner[0] > long.upper[0] && long.corner[1] < 0.3, long)
ok('coruja, papagaio e gavião: bico curto não muda', [[-0.66, 0.38], [-0.91, 0.33], [-0.73, 0.63]].every(([y, z]) => longBeak([y, z], () => 0.9) === null))

// ── Boca do focinho: claridade medida a cada 0,02 distância entre os olhos, de 0,16 acima do ponto lido para baixo ──
const skinRow = (list: number[]) => (v: number) => list[Math.round((v + 0.16) / 0.02)] ?? null
const low = [
  lipLine(skinRow([48, 51, 47, 46, 41, 37, 36, 40, 47, 47, 35, 41, 33, 31, 30, 21, 24, 18, 14, 0, 12, 24, 23, 23])),
  lipLine(skinRow([45, 27, 31, 31, 29, 18, 27, 45, 37, 31, 25, 19, 13, 9, 1, 6, 19, 15, 9, 8, 6, 5, 6, 8])),
]
ok('dragão: a boca lida no beiço desce até a linha dela', near(low[0], 0.22, 0.03) && near(low[1], 0.12, 0.03), low)
ok('draconato azul, lobo e kobold: a boca que já está certa não desce', [
  [29, 32, 21, 21, 24, 19, 20, 23, 22, 10, 12, 15, 14, 12, 8, 8, 5, 7, 16, 18, 17, 7, 7, 11],
  [0, 0, 0, 6, 10, 6, 5, 8, 13, 13, 11, 4, 0, 0, 12, 17, 36, 16, 17, 22, 26, 22, 28, 27],
  [54, 48, 51, 46, 62, 57, 49, 49, 49, 46, 35, 32, 33, 31, 20, 14, 13, 12, 11, 10, 10, 11, 11, 10],
].every((q) => lipLine(skinRow(q)) === 0))
ok('bigode saliente não é bico', openBeak(relief('bigode'), toon!.eyes) === null)
ok('narigão sobre o bigode não é bico', openBeak(relief('nariz'), toon!.eyes) === null)
ok('bico fechado não vira boca aberta', openBeak(relief('fechado'), toon!.eyes) === null)
// Bico que cobre a boca: a pintura escura embaixo dele é o pescoço.
const hooked = (far: number) => (x: number, y: number) => Math.max(0, 1 - Math.abs(x - 256) / 40) * (y > 240 && y < 300 ? far : 0)
ok('boca pintada bem atrás da ponta do bico é o pescoço', behindBeak(hooked(110), toon!) && !behindBeak(hooked(60), toon!) && !behindBeak(relief('bigode'), toon!))
const cut = (x: number, y: number): Rgb | null => (x > 1 ? null : eyeAt(4, 3.4, 1.1)(x, y))
ok('íris cortada pela beira da figura não quebra a medida', [0, 0.5, -0.5].every((x) => paintedEye(cut, [x, 0], 3) !== undefined))
// Lente vazada: a malha tem um furo dentro da íris (homem de chapéu e óculos parava a montagem inteira).
const holed = (r: number) => (x: number, y: number): Rgb | null => (Math.hypot(x - 0.3, y + 0.5) < r ? null : eyeAt(4, 3.4, 1.1)(x, y))
ok('furo na malha dentro da íris não quebra a medida', [0.15, 0.3, 0.5, 0.8].every((r) => [0, 0.4].every((x) => paintedEye(holed(r), [x, 0], 3) !== undefined)))
// Furo pequeno no alto de uma íris em pé, preta em cima: a mesma leitura parava num palhaço.
const pit = (v: number) => (x: number, y: number): Rgb | null => (Math.hypot(x, y - v) < 0.2 ? null : (x / 1) ** 2 + (y / 1.7) ** 2 < 1 ? [12, 12, 14] : eyeAt(4.4, 4.6, 0)(x, y))
ok('furo no alto da íris não quebra a medida', [0.9, 1.1, 1.2, 1.3, 1.4].every((v) => paintedEye(pit(v), [0, 0], 3) !== undefined))
ok('rosto liso não tem bico', openBeak((x, y) => (Math.hypot(x - 256, y - 256) > 200 ? -Infinity : 0), toon!.eyes) === null)
ok('pele lisa não tem rosto', paintedFace((x, y) => (Math.hypot(x - 256, y - 256) > 200 ? null : SKIN), S) === null)

// ── Canto da boca: segue a linha pintada que sobe; reta (sombra) ou que desce (barba), não ──
const smile = (rise: number) => (x: number, y: number): Rgb => (Math.abs(y - (300 - rise * Math.max(0, Math.abs(x - 256) - 40))) < 3 && Math.abs(x - 256) < 80 ? [70, 40, 35] : SKIN)
const ends = (rise: number) => mouthEnd(smile(rise), [296, 300], [216, 300], [1, 0], 120)
ok('boca larga: o canto vai até o fim do sorriso', near(ends(0.6)[0], 335, 5) && near(ends(0.6)[1], 277, 5), ends(0.6))
ok('linha reta ou que desce não puxa o canto', ends(0)[0] === 296 && ends(-0.6)[0] === 296, [ends(0), ends(-0.6)])

// ── Bigode: a boca lida em cima dele desce até a fenda (medido nos dois pescadores; claridade / cor a cada 0,04) ──
const lines = (l: number[], c: number[]) => (v: number): Rgb | null => { const i = Math.round((v + 0.16) / 0.04); return l[i] === undefined ? null : [l[i], c[i], 0] }
const slits = [
  underMoustache(lines([57, 55, 51, 53, 46, 36, 49, 5, 34, 57, 68, 64, 60, 57, 58], [5, 6, 6, 8, 8, 9, 8, 7, 32, 42, 38, 39, 42, 43, 37])),
  underMoustache(lines([61, 54, 45, 39, 40, 44, 51, 56, 21, 16, 28, 38, 47, 48, 49], [2, 2, 3, 4, 4, 4, 4, 4, 4, 15, 25, 30, 33, 34, 33])),
]
ok('boca lida no bigode desce até a fenda', near(slits[0], 0.12, 0.03) && near(slits[1], 0.2, 0.03), slits)
ok('dragão branco, macaco e homem de barba ficam como estão', [
  lines([95, 97, 97, 97, 95, 94, 88, 84, 39, 87, 90, 89, 86, 81, 51], [4, 4, 4, 4, 5, 4, 4, 4, 3, 7, 6, 6, 7, 7, 35]),
  lines([87, 83, 73, 34, 48, 86, 54, 36, 41, 46, 47, 46, 39, 32, 24], [25, 26, 36, 45, 30, 24, 37, 35, 34, 33, 31, 25, 26, 24, 21]),
  lines([36, 71, 40, 34, 47, 77, 64, 30, 29, 42, 56, 63, 39, 32, 29], [20, 28, 41, 46, 41, 35, 36, 43, 36, 28, 24, 22, 17, 6, 2]),
].every((r) => underMoustache(r) === 0))

// ── Cor da íris ────────────────────────────────────────────────────────────
const lids: EyeCorners[] = [[{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: -25 }, { x: 50, y: 25 }]]
const human = (iris: Rgb, white: Rgb, at = 50) => ({ x, y }: { x: number; y: number }): Rgb => {
  const d = Math.hypot(x - at, y)
  return d < 6 ? [10, 10, 10] : d < 18 ? iris : white
}
const channels = (h?: string) => [1, 3, 5].map((i) => parseInt(h?.slice(i, i + 2) ?? '', 16))
ok('íris azul lida entre a pupila e o branco', channels(readEyes(lids, human([90, 120, 140], [225, 215, 215])).iris).every((c, i) => near(c, [90, 120, 140][i], 6)))
ok('branco rosado não vira cor do globo', readEyes(lids, human([90, 120, 140], [225, 205, 200])).sclera === undefined)
ok('olho todo vermelho fica vermelho', channels(readEyes(lids, human([200, 20, 20], [200, 20, 20])).sclera)[0] === 200)
const socket = readEyes(lids, ({ x }) => (x < 22 ? [60, 45, 30] : [165, 160, 150]))
ok('sombra no canto (estátua) não é íris', channels(socket.iris).every((c) => c > 90), socket)
ok('olho fechado não dá cor', readEyes([[{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: -3 }, { x: 50, y: 3 }]], human([90, 120, 140], [225, 215, 215])).iris === undefined)

// ── Olho pintado fechado: só pele entre as pálpebras lidas e o traço do cílio logo abaixo ──
const asleep = ({ x, y }: { x: number; y: number }): Rgb => (Math.abs(y - 40 - 0.1 * (x - 50)) < 4 ? [50, 30, 25] : SKIN)
const drop = closedLash(lids[0], asleep)
ok('olho pintado fechado: a pálpebra desce até o cílio', !!drop && near(drop(0), 11, 2) && near(drop(0.4) - drop(-0.4), 8, 1.5), drop && [drop(-0.4), drop(0), drop(0.4)])
ok('olho aberto ou pele sem cílio não conta como fechado', closedLash(lids[0], human([90, 120, 140], [225, 215, 215])) === null && closedLash(lids[0], () => SKIN) === null)
// O mesmo traço, com o miolo bem mais escuro que a bochecha: é olho aberto na sombra da testa.
ok('olho no escuro da testa não conta como fechado', closedLash(lids[0], (p) => (p.y > 45 ? SKIN : asleep(p)[0] === 50 ? [0, 0, 0] : [22, 20, 20])) === null)

// ── Boca de desenho: vale a pintura quando os lábios lidos caem fora dela ──
const lips = (upper: number, lower: number) => ({ eyeLeft: [-1, 2, 0], eyeRight: [1, 2, 0], upperLip: [0, upper, 0], lowerLip: [0, lower, 0] }) as unknown as FaceLandmarks
ok('lábios lidos no queixo: vale a boca pintada', missesMouth(lips(-0.1, -0.5), lips(0.4, 0)))
ok('lábios lidos dentro da boca, ou boca pintada fechada: vale a leitura', !missesMouth(lips(0.35, 0.05), lips(0.4, 0)) && !missesMouth(lips(-0.1, -0.5), lips(0.1, 0)))
const strayed = { ...lips(0.1, 0), eyeLeft: [-0.3, 2.9, 0] } as unknown as FaceLandmarks
ok('olho lido no cabelo (rosto torto): vale a pintura; boca pintada longe, sozinha, não', missesMouth(strayed, lips(0.1, 0)) && !missesMouth(lips(-1, -1.1), lips(0.1, 0)))

// ── Material sem valor de metal; íris pintada não recebe a cor lida ─────────
const mats = [{ pbrMetallicRoughness: { roughnessFactor: 0.9 } }, { pbrMetallicRoughness: { metallicFactor: 1 } }, { pbrMetallicRoughness: { metallicRoughnessTexture: { index: 0 } } }]
const loaded = mats.map(() => new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ metalness: 1 })))
const opened = (generator: string) => ({ scene: new THREE.Group().add(...loaded), parser: { json: { asset: { generator }, materials: mats }, associations: new Map(loaded.map((m, i) => [m.material, { materials: i }])) } }) as never
undoDefaultMetal(opened('Khronos glTF Blender I/O'))
ok('modelo de fora guarda o metal que tem', loaded.map((m) => m.material.metalness).join() === '1,1,1', loaded.map((m) => m.material.metalness))
undoDefaultMetal(opened('https://github.com/mikedh/trimesh'))
ok('metal ausente vira pele; metal escrito ou em mapa fica', loaded.map((m) => m.material.metalness).join() === '0,1,1', loaded.map((m) => m.material.metalness))
const tinted = (parts: string[], irisSeen?: boolean) => {
  const eyes = new THREE.Group()
  eyes.name = EYE_ANATOMY_NAME
  for (const n of parts) { const m = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color: 0x112233 })); m.name = `x_Left_${n}`; eyes.add(m) }
  const face = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial())
  face.add(eyes)
  tintRecipe(face, { ...DEFAULT_RECIPE, irisColor: '#ff0000', irisSeen })
  return ((eyes.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).color.getHex()
}
ok('íris pintada guarda a cor dela; a escolhida à mão vale', tinted(['iris', 'painted'], true) === 0x112233 && tinted(['iris', 'painted']) === 0xff0000 && tinted(['iris', 'eyeball'], true) === 0xff0000)
ok('o giro do personagem fica na receita, dentro do limite', parseRecipe({ ...DEFAULT_RECIPE, view: { zoom: 1, x: 0, y: 0, turn: 35 } })?.view?.turn === 35 && parseRecipe({ ...DEFAULT_RECIPE, view: { zoom: 1, x: 0, y: 0, turn: 400 } })?.view?.turn === 90 && parseRecipe({ ...DEFAULT_RECIPE, view: { zoom: 1, x: 0, y: 0 } })?.view?.turn === 0)
ok('o giro só do corpo fica na receita, dentro do limite', parseRecipe({ ...DEFAULT_RECIPE, view: { zoom: 1, x: 0, y: 0, body: -25 } })?.view?.body === -25 && Math.abs(parseRecipe({ ...DEFAULT_RECIPE, view: { zoom: 1, x: 0, y: 0, body: 400 } })?.view?.body ?? 0) <= 60)
ok('a marca de cor lida sobrevive ao link', parseRecipe({ ...DEFAULT_RECIPE, irisColor: '#ff0000', irisSeen: true })?.irisSeen === true)
ok('o tipo reconhecido fica guardado na receita', parseRecipe({ ...DEFAULT_RECIPE, seenAs: 'reptile' })?.seenAs === 'reptile' && parseRecipe({ ...DEFAULT_RECIPE, seenAs: 3 })?.seenAs === undefined)

// ── Frente do rosto: a caixa do modelo não conta o alcance das expressões ──
const boxed = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
boxed.geometry.morphAttributes.position = [0, 1, 2].map(() => new THREE.BufferAttribute(new Float32Array(72).fill(1), 3))
boxed.geometry.morphTargetsRelative = true
restBoxes(new THREE.Group().add(boxed))
ok('caixa do modelo ignora as expressões', boxed.geometry.boundingBox!.max.z === 0.5, boxed.geometry.boundingBox)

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
  // Fechar: a mandíbula sobe dois terços do vão, e a beira do lábio completa o resto.
  const count = p.length / 3
  const shut = Float32Array.from(p)
  const open = shutMouth(gap, shut, Float32Array.from({ length: count * 3 }, (_, i) => (i % 3 === 1 ? 0.2 * jaw[Math.floor(i / 3)] : 0)), jaw, 0.5)!
  const rim = Array.from({ length: count }, (_, v) => v).filter((v) => near(p[v * 3 + 1], -0.15, 1e-3) && near(p[v * 3 + 2], 0, 1e-3))
  ok('boca aberta no modelo: em repouso os lábios se encostam', rim.length > 0 && rim.every((v) => near(shut[v * 3 + 1], 0.15, 0.03)), rim.map((v) => shut[v * 3 + 1]).slice(0, 4))
  ok('boca aberta no modelo: abrir devolve a abertura original', shut.every((q, i) => near(q + 0.5 * open[i], p[i], 1e-5)))
  const same = Float32Array.from(p)
  ok('risada de canto a canto fica como veio, em vez de dobrar o rosto', shutMouth(gap, same, new Float32Array(count * 3).map((_, i) => (i % 3 === 1 ? -0.2 : 0)), jaw, 0.5) === null && same.every((q, i) => q === p[i]))
  const dark = throatDark(gap, p, count)
  ok('fundo da boca escurece e os lábios não', Math.max(...rim.map((v) => dark[v])) === 0 && Math.max(...dark) > 0.85)
}

// ── Olhão de desenho, íris de rosto realista e bicho de frente ─────────────
{
  // Branco de raio 3 com a pupila miúda fora do centro: a janela de `paintedEye` cabe inteira no branco.
  const goggle = (x: number, y: number): Rgb => (Math.hypot(x, y) < 0.6 ? [14, 12, 12] : Math.hypot(x + 1, y - 0.8) < 3 ? [244, 244, 242] : [40, 60, 40])
  const seen = goggleEye(goggle, [0.1, 0], 3)
  ok('olhão: mede o branco inteiro e a pupila fora do centro', !!seen && near(seen.width, 6, 0.4) && near(seen.center[0], -1, 0.25) && near(seen.center[1], 0.8, 0.25) && near(seen.iris!.radius, 0.6, 0.12) && Math.hypot(...seen.look) < 0.1, seen && [seen.width, seen.center, seen.look, seen.iris])
  ok('olhão: pupila solta em pele clara não é olho', goggleEye((x, y) => (Math.hypot(x, y) < 0.6 ? [14, 12, 12] : [226, 214, 208]), [0, 0], 3) === null)

  // Sapo: olho pequeno, muito longe do outro, com pupila de 0,6 do branco.
  const toad = (x: number, y: number): Rgb => (Math.hypot(x, y) < 0.8 ? [14, 12, 12] : Math.hypot(x, y) < 1.3 ? [244, 244, 242] : [120, 160, 40])
  ok('olhão: pupila grande só vale quando se pede (sapo)', goggleEye(toad, [0, 0], 1.5) === null && near(goggleEye(toad, [0, 0], 1.5, 0.65)?.width ?? 0, 2.6, 0.2), goggleEye(toad, [0, 0], 1.5, 0.65)?.width)

  // Olho humano: amêndoa de 3 × 1,2 com íris de raio 0,6 olhando um pouco para o lado, cortada pelas pálpebras.
  const almond = Array.from({ length: 32 }, (_, k): [number, number] => [1.5 * Math.cos((k * Math.PI) / 16), 0.6 * Math.sin((k * Math.PI) / 16)])
  const human = (iris: Rgb, pupil: Rgb) => (x: number, y: number): Rgb => {
    if ((x / 1.5) ** 2 + (y / 0.6) ** 2 > 1) return SKIN
    const d = Math.hypot(x - 0.2, y - 0.1)
    return d < 0.25 ? pupil : d < 0.6 ? iris : [225, 215, 210]
  }
  const alive = human([70, 100, 130], [15, 15, 18])
  const pair = ownIrises([alive, alive], [almond, almond])
  ok('rosto realista: acha a íris cortada pelas pálpebras', !!pair && pair.every((e) => near(e.look[0], 0.2, 0.12) && near(e.look[1], 0.1, 0.12) && near(e.radius, 0.6, 0.12) && near(e.color[2], 130, 12) && e.white[0] > 210), JSON.stringify(pair))
  const shiny = (x: number, y: number): Rgb => (Math.hypot(x, y - 0.15) < 0.25 && (x / 1.5) ** 2 + (y / 0.6) ** 2 < 1 ? [245, 248, 250] : human([70, 100, 130], [15, 15, 18])(x, y))
  const lit = ownIrises([shiny, shiny], [almond, almond])
  ok('brilho pintado na beira da íris não a tira do lugar', !!lit && lit.every((e) => Math.hypot(e.look[0] - 0.2, e.look[1] - 0.1) < 0.1 && near(e.radius, 0.6, 0.12)), JSON.stringify(lit?.map((e) => [e.look, e.radius])))
  const small = (x: number, y: number): Rgb => { const d = Math.hypot(x - 0.2, y - 0.1); return (x / 1.5) ** 2 + (y / 0.6) ** 2 >= 1 ? [214, 170, 145] : d < 0.17 ? [15, 15, 18] : d < 0.43 ? [70, 100, 130] : [225, 222, 215] }
  const tiny = ownIrises([small, small], [almond, almond])
  ok('íris miúda de rosto realista: não sai maior do que é', !!tiny && tiny.every((e) => near(e.radius, 0.43, 0.04) && Math.hypot(e.look[0] - 0.2, e.look[1] - 0.1) < 0.1), JSON.stringify(tiny?.map((e) => [e.look, e.radius])))
  const stone = human([190, 188, 182], [180, 178, 172])
  ok('olho de estátua não tem íris para guardar', ownIrises([stone, stone], [almond, almond]) === null)
  ok('um olho só não basta', ownIrises([alive, () => SKIN], [almond, almond]) === null)

  const faceWith = (mouth: [number, number]) => ({ eyeLeft: [-1, 0, 0], eyeRight: [1, 0, 0], mouthLeft: [mouth[0], -2, 0], mouthRight: [mouth[1], -2, 0], upperLip: [0, -1.9, 0], lowerLip: [0, -2.1, 0] }) as FaceLandmarks
  const reach = (z: number) => ({ eyeLeft: [-0.5, 0, 0], eyeRight: [0.5, 0, 0], mouthLeft: [-0.3, -0.6, z], mouthRight: [0.3, -0.6, z] }) as unknown as FaceLandmarks
  ok('hiena lida como gente é focinho; anão narigudo, não', snouted(reach(1.25), new THREE.Matrix4()) && snouted(reach(0.74), new THREE.Matrix4()) && !snouted(reach(0.42), new THREE.Matrix4()))
  // Números da tartaruga: a dobra do papo passava por boca, e a leitura da rede não valia por ter o focinho curto.
  const turtle = (upper: number, lower: number) => ({ eyeLeft: [-0.2, 0.62, 0.77], eyeRight: [0.19, 0.63, 0.76], mouthLeft: [-0.17, 0.43, 0.79], mouthRight: [0.17, 0.43, 0.79], upperLip: [0, upper, 0.93], lowerLip: [0, lower, 0.9] }) as FaceLandmarks
  const net = turtle(0.5, 0.41)
  ok('boca pintada sem altura é dobra da pele: vale a da rede, com o focinho medido até os cantos', crease({ ...turtle(0.26, 0.24), lowerLip: [0, 0.24, 0.92] }) && !crease(net) && !muzzleFrame(net) && Math.abs(muzzleFrame(blunted(net))!.length - 0.5) < 0.02)
  const views = [[0, 0.9], [330, 0.89], [345, 0.88], [15, 0.87], [180, 0.7], [90, 0.6]].map(([turn, s]) => ({ turn, s }) as Start)
  ok('busca do bicho: três começos, cada um para um lado, do mais parecido para o menos', startsOf(views).map((v) => v.turn).join() === '0,330,180', startsOf(views).map((v) => v.turn))
  ok('outro começo: a tartaruga ganha o seu, caminhão e baú não viram bicho', better(0.451, 0.426) && !better(0.376, 0.354) && !better(0.38, 0.361) && !better(0.431, 0.426) && !better())
  ok('boca numa narina é torta; boca pequena no meio, não', crooked(faceWith([-1.2, 0.2])) && !crooked(faceWith([-0.3, 0.25])) && !crooked(faceWith([-1, 0.6])))

  // Focinho de frente: duas pupilas miúdas em volta clara, focinho saltado no meio e a boca escura embaixo.
  const S = 512
  const beast = (x: number, y: number): Rgb | null => {
    if (((x - 256) / 150) ** 2 + ((y - 260) / 200) ** 2 > 1) return null
    for (const e of [206, 306]) { const d = Math.hypot(x - e, y - 160); if (d < 26) { const k = Math.min(1, Math.max(0, (d - 5.5) / 4)); return [12 + 228 * k, 10 + 228 * k, 10 + 220 * k] } }
    return Math.abs(x - 256) < 45 && Math.abs(y - 330) < 5 ? [30, 16, 14] : [190, 150, 100]
  }
  const round = (x: number, y: number) => 150 * Math.sqrt(Math.max(0, 1 - ((x - 256) / 150) ** 2 - ((y - 260) / 200) ** 2))
  const snouty = (x: number, y: number) => (beast(x, y) ? round(x, y) + 60 * Math.sqrt(Math.max(0, 1 - ((x - 256) / 75) ** 2 - ((y - 280) / 90) ** 2)) : -Infinity)
  const cow = beastFace(beast, snouty, S, [60, 460])
  ok('bicho de frente: olhos e boca', !!cow && near(cow.eyes[0][0], 206, 3) && near(cow.eyes[1][0], 306, 3) && near(cow.mouth.left[0], 211, 6) && near(cow.mouth.right[0], 301, 6) && near(cow.mouth.upper[1], 325, 6), JSON.stringify(cow))
  // Cachorro de desenho: olhos de botão grandes e uma boca clarinha.
  const dog = (x: number, y: number): Rgb | null => {
    if (Math.hypot(x - 256, y - 256) > 200) return null
    for (const cx of [170, 342]) { const k = (Math.hypot((x - cx) / 31, (y - 230) / 27) - 0.85) / 0.3; if (k < 1) return [52, 40, 44].map((c) => c + 162 * Math.max(0, k)) as Rgb }
    return Math.hypot(x - 256, y - 262) < 26 ? [52, 40, 44] : Math.abs(x - 256) < 22 && Math.abs(y - 340) < 6 ? [205, 140, 90] : [214, 212, 206]
  }
  const plump = (x: number, y: number) => (Math.hypot(x - 256, y - 256) > 200 ? -Infinity : 90 * Math.max(0, 1 - Math.hypot(x - 256, y - 300) / 110) - 0.004 * (x - 256) ** 2)
  const pup = beastFace(dog, plump, S, [56, 456])
  ok('cachorro de olhos de botão: olhos e a boca clarinha', !!pup && near(pup.eyes[0][0], 170, 8) && near(pup.eyes[1][0], 342, 8) && near((pup.mouth.upper[1] + pup.mouth.lower[1]) / 2, 340, 8), pup)
  const chest = (z: number) => ({ eyeLeft: [-0.5, 0, 0], eyeRight: [0.5, 0, 0], upperLip: [0, -0.9, z] }) as unknown as FaceLandmarks
  const turned = (deg: number, low = 0): FaceLandmarks => {
    const m = new THREE.Matrix4().makeRotationY(-THREE.MathUtils.degToRad(deg))
    const at = (x: number, y: number) => new THREE.Vector3(x, y, 1).applyMatrix4(m).toArray() as V3
    return { eyeLeft: at(-0.5, 0.5), eyeRight: at(0.5, 0.5), mouthLeft: at(-0.3, low), mouthRight: at(0.3, low), upperLip: at(0, low + 0.05), lowerLip: at(0, low - 0.05) }
  }
  ok('duas leituras do mesmo rosto; boca no peito é outro', sameFace(turned(40), turned(35)) && !sameFace(turned(40), turned(40, -0.5)) && !sameFace(turned(40), turned(0)))
  ok('a cara do bicho no mesmo lugar, mesmo de outro jeito; na orelha, não', samePlace(turned(40), turned(10)) && !samePlace(turned(40), turned(-60)))
  const looks = (y: number) => ({ eyeLeft: [-0.2, y, 0], eyeRight: [0.2, y, 0] }) as unknown as FaceLandmarks
  ok('olho pintado bem acima do que a rede vê é sobrancelha', onBrows(looks(0.21), looks(0.06), new THREE.Matrix4()) && !onBrows(looks(0.09), looks(0.06), new THREE.Matrix4()) && !onBrows(looks(0.03), looks(0.06), new THREE.Matrix4()))
  ok('olho pintado bem abaixo do que a rede vê é narina (jacaré)', onBrows(looks(-0.1), looks(0.06), new THREE.Matrix4()) === -1 && onBrows(looks(0.21), looks(0.06), new THREE.Matrix4()) === 1, onBrows(looks(-0.1), looks(0.06), new THREE.Matrix4()))
  // Gato preto: olho amarelo de pupila escura, e a boca é uma sombra fraca no degrau do beiço sobre o queixo; embaixo, o lenço.
  const cat = (x: number, y: number): Rgb | null => {
    if (Math.abs(x - 256) > 150 || y < 60) return null
    for (const cx of [206, 306]) if (Math.hypot((x - cx) / 17, (y - 200) / 10) < 1) return Math.hypot(x - cx, y - 200) < 5 ? [14, 12, 10] : [190, 170, 40]
    if (y > 345) return Math.abs(y - 380) < 3 ? [10, 14, 8] : [70, 90, 50]
    return Math.abs(y - 296) < 3 ? [22, 22, 26] : [52, 53, 60]
  }
  const flatFace = (_: number, y: number) => (y > 340 ? -70 : y > 296 ? 22 : y > 240 ? 34 : 0)
  const line = seamMouth(cat, flatFace, [[206, 200], [306, 200]])
  ok('boca do gato preto no degrau do beiço, e não no lenço', !!line && near((line.upper[1] + line.lower[1]) / 2, 296, 5) && line.left[0] < line.right[0], line)
  // Gato realista de boca fechada: a sombra é forte, mas o beiço quase não tem degrau.
  const shut = seamMouth(cat, (_, y) => (y > 340 ? -70 : y > 296 ? 30.4 : y > 240 ? 34 : 0), [[206, 200], [306, 200]])
  ok('boca fechada de gato, quase sem degrau', !!shut && near((shut.upper[1] + shut.lower[1]) / 2, 296, 5), shut)
  ok('focinho liso, sem linha: nada de boca inventada', seamMouth((x, y) => (cat(x, y) ? [52, 53, 60] : null), (_, y) => (y > 340 ? -70 : 20), [[206, 200], [306, 200]]) === null)
  const rims = [206, 306].map((x) => eyeRim(cat, [x, 200], 100))
  ok('contorno do olho amarelo no pelo preto', rims.every((r, k) => !!r && near(r[0][0], 189 + 100 * k, 3) && near(r[3][0], 223 + 100 * k, 3) && near(r[1][1], 191, 3) && near(r[5][1], 209, 3)), rims)
  ok('olho da cor do pelo não tem contorno', eyeRim(() => [52, 53, 60], [206, 200], 100) === null)
  // Onça: olho claro num pelo claro malhado; só o traço preto em volta separa os dois.
  const spotted = (x: number, y: number): Rgb => {
    const [d, r] = [Math.hypot((x - 206) / 1.4, y - 200), Math.hypot(((x + 1e3) % 24) - 12, ((y + 1e3) % 24) - 12)]
    return d < 4 ? [9, 9, 9] : d < 9 ? [225, 225, 225] : d < 14 ? [11, 11, 11] : r < 6 ? [14, 14, 14] : [205, 205, 205]
  }
  const pale = eyeRim(spotted, [206, 200], 100)
  ok('contorno do olho claro no pelo malhado', !!pale && near(pale[0][0], 193.4, 3) && near(pale[3][0], 218.6, 3) && near(pale[1][1], 191, 3) && near(pale[5][1], 209, 3), pale)
  // Gato realista: pelo branco em volta e um traço fino, falhado embaixo, com a pupila encostada nele em cima.
  const thin = (x: number, y: number): Rgb => {
    const d = Math.hypot((x - 206) / 1.4, y - 200)
    const pupil = Math.abs(x - 206) < 2.5 && y < 203
    return d < 10 ? (pupil ? [9, 9, 9] : [190, 190, 190]) : d < 13 && !(y > 200 && Math.abs(x - 203) < 1) ? [20, 20, 20] : [205, 205, 205]
  }
  const leaky = eyeRim(thin, [206, 200], 100)
  ok('contorno do olho com o traço preto falhado', !!leaky && near(leaky[0][0], 192, 3) && near(leaky[3][0], 220, 3) && near(leaky[1][1], 191, 3) && near(leaky[2][1], 191, 3) && near(leaky[5][1], 209, 3), leaky)
  // Lagarto: a boca é um traço pintado no focinho liso, que logo abaixo cai para o pescoço.
  const [muzzle, lip] = [(_: number, y: number) => (y > 320 ? -70 : 20), (_: number, y: number): Rgb => (Math.abs(y - 262) < 3 ? [60, 50, 40] : [180, 170, 120])]
  const eyes: [[number, number], [number, number]] = [[206, 200], [306, 200]]
  // Kobold: a boca pintada logo abaixo dos olhos e a dobra do papo mais embaixo, mais escura e com degrau.
  const newt = (_x: number, y: number): Rgb => (Math.abs(y - 230) < 2 ? [90, 50, 40] : Math.abs(y - 290) < 3 ? [20, 12, 10] : [190, 110, 80])
  const throat = (_: number, y: number) => (y > 290 ? 20 : 40)
  const mid = (q: ReturnType<typeof seamMouth>) => (q ? (q.upper[1] + q.lower[1]) / 2 : NaN)
  ok('focinho curto: perto do ponto da rede vale a boca, não o papo', near(mid(seamMouth(newt, throat, [[206, 200], [306, 200]])), 290, 6) && near(mid(seamMouth(newt, throat, [[206, 200], [306, 200]], true, [256, 232])), 230, 5))
  const drawn = seamMouth(lip, muzzle, eyes, true)
  ok('boca só pintada no focinho do lagarto', !!drawn && near((drawn.upper[1] + drawn.lower[1]) / 2, 262, 5) && seamMouth(lip, muzzle, eyes) === null, drawn)
  const lipsAt = (y: number) => ({ left: [220, y], right: [290, y], upper: [256, y - 3], lower: [256, y + 3] }) as NonNullable<typeof drawn>
  ok('boca na beira do focinho é o pescoço; no meio dele, não', onJaw(muzzle, eyes, lipsAt(320)) && !onJaw(muzzle, eyes, lipsAt(262)))
  ok('boca pintada já aberta não é beira de focinho', !onJaw(muzzle, eyes, { ...lipsAt(320), upper: [256, 290] }))
  const all = beastPoints(rims as [[number, number][], [number, number][]], line!)
  ok('os 68 pontos do gato: olhos do contorno, nariz acima da boca, queixo abaixo', all.length === 68 && all[36] === rims[0]![0] && all[45] === rims[1]![3] && all[30][1] < line!.upper[1] && all[8][1] > line!.lower[1] && near(all[30][0], 256, 4), all[30])
  ok('para onde a linha dos olhos olha', near(facing(turned(40).eyeLeft, turned(40).eyeRight, new THREE.Matrix4()), 40, 0.1))
  ok('boca lida no peito não vale; um pouco recuada, sim', sunk(chest(-0.4), new THREE.Matrix4()) && !sunk(chest(-0.1), new THREE.Matrix4()))
  ok('o mesmo desenho numa parede chata não é bicho', beastFace(beast, () => 0, S, [60, 460]) === null)
  ok('focinho sem mandíbula embaixo não tem boca', beastFace(beast, (x, y) => snouty(x, y) - (y > 330 ? 80 : 0), S, [60, 460]) === null)
}

// ── Rig inteiro numa cabeça lisa com olhos pintados ────────────────────────
import templateFile from '../src/assets/ict-face.bin'
const bin = readFileSync(new URL(templateFile, `file:///${__dirname.replace(/\\/g, '/')}/`))
const tpl = parseFaceTemplate(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer)
const ref3 = (i: number): V3 => [0, 1, 2].map((k) => tpl.positions[i * 3 + k]) as V3
const ref = (i: number): V3 => ref3(tpl.landmarks[i])
const mid = (...q: V3[]): V3 => [0, 1, 2].map((k) => q.reduce((s, v) => s + v[k], 0) / q.length) as V3
const dist2 = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1])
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

/** `shell` = distância de uma segunda folha, preta e virada para dentro, atrás da pele. `brow` = altura de um osso da sobrancelha logo acima dos olhos; `dent` = quanto a pele afunda na altura y; `warp` = leva cada ponto da frente a outro lugar. */
function rig(paint: (x: number, y: number, side: number) => Rgb, points = false, brow = 0, dent?: (y: number) => number, warp?: (p: V3) => V3, shell = 0, lm = marks(points)) {
  const geo = new THREE.SphereGeometry(1, 180, 180).rotateY(Math.PI / 2).scale(RX, RY, RZ).translate(heart[0], heart[1], 0)
  const pos = geo.getAttribute('position')
  const tone = new Float32Array(pos.count * 3)
  const c = new THREE.Color()
  for (let v = 0; v < pos.count; v++) if (pos.getZ(v) > 0) pos.setZ(v, pos.getZ(v) + brow * Math.exp(-(((pos.getY(v) - lm.eyeLeft[1] - 1.9) / 0.35) ** 2)))
  if (dent) for (let v = 0; v < pos.count; v++) if (pos.getZ(v) > 0) pos.setZ(v, pos.getZ(v) - dent(pos.getY(v)))
  if (warp) for (let v = 0; v < pos.count; v++) if (pos.getZ(v) > 0) pos.setXYZ(v, ...warp([pos.getX(v), pos.getY(v), pos.getZ(v)]))
  for (let v = 0; v < pos.count; v++) {
    const e = pos.getX(v) < heart[0] ? lm.eyeLeft : lm.eyeRight
    const [r, g, b] = pos.getZ(v) > 0 ? paint(pos.getX(v) - e[0], pos.getY(v) - e[1], e === lm.eyeLeft ? 1 : -1) : SKIN
    c.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace).toArray(tone, v * 3)
  }
  geo.setAttribute('color', new THREE.BufferAttribute(tone, 3))
  geo.deleteAttribute('uv')
  if (shell) {
    const [n, ids] = [pos.count, [...geo.index!.array]]
    const all = [...pos.array]
    for (let v = 0; v < n; v++) all.push(pos.getX(v), pos.getY(v), pos.getZ(v) - Math.sign(pos.getZ(v)) * shell)
    geo.setAttribute('position', new THREE.Float32BufferAttribute(all, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute([...tone, ...new Float32Array(n * 3)], 3))
    geo.setIndex([...ids, ...ids.map((_, i) => ids[i - (i % 3) + [0, 2, 1][i % 3]] + n)])
    geo.computeVertexNormals()
  }
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true }))
  const names = buildFaceRig(mesh, lm, tpl, { gain: 1, mouth: true, eyes: true })
  const parts: THREE.Mesh[] = []
  mesh.traverse((o) => { if (o !== mesh && (o as THREE.Mesh).isMesh) parts.push(o as THREE.Mesh) })
  return { mesh, names, parts }
}

/** Maior avanço da peça em (x, y) com `morph` = `w`; −∞ onde ela não passa. */
function front(part: THREE.Mesh, morph: string, w = 1): (x: number, y: number) => number {
  const g = part.geometry
  const at = g.getAttribute('position')
  const k = part.morphTargetDictionary?.[morph]
  const d = k === undefined ? undefined : g.morphAttributes.position[k]
  const q = Array.from({ length: at.count }, (_, v): V3 => [at.getX(v) + w * (d?.getX(v) ?? 0), at.getY(v) + w * (d?.getY(v) ?? 0), at.getZ(v) + w * (d?.getZ(v) ?? 0)])
  const ids = g.index ? [...g.index.array] : q.map((_, i) => i)
  return (x, y) => {
    let best = -Infinity
    for (let t = 0; t < ids.length; t += 3) {
      const [a, b, e] = [q[ids[t]], q[ids[t + 1]], q[ids[t + 2]]]
      const den = (b[1] - e[1]) * (a[0] - e[0]) + (e[0] - b[0]) * (a[1] - e[1])
      if (Math.abs(den) < 1e-12) continue
      const u = ((b[1] - e[1]) * (x - e[0]) + (e[0] - b[0]) * (y - e[1])) / den
      const s = ((e[1] - a[1]) * (x - e[0]) + (a[0] - e[0]) * (y - e[1])) / den
      if (u >= -1e-6 && s >= -1e-6 && u + s <= 1 + 1e-6) best = Math.max(best, u * a[2] + s * b[2] + (1 - u - s) * e[2])
    }
    return best
  }
}

// Sapo: olhão logo acima do canto da boca, e a boca de lado a lado. O canto descia com a pele do olho, e a boca aberta rasgava num degrau.
{
  const base = marks(false)
  const y = base.eyeLeft[1]
  const lm = { ...base, mouthLeft: onHead([heart[0] - 4.2, y - 1.8, 0]), mouthRight: onHead([heart[0] + 4.2, y - 1.8, 0]), upperLip: onHead([heart[0], y - 2.7, 0]), lowerLip: onHead([heart[0], y - 3, 0]) } as FaceLandmarks
  const { mesh } = rig((x, dy) => (Math.hypot(x, dy) < 0.8 ? [14, 12, 12] : Math.hypot(x, dy) < 1.3 ? [244, 244, 242] : [120, 160, 40]), false, 0, undefined, undefined, 0, lm)
  const g = mesh.geometry
  const [q, d] = [g.getAttribute('position'), g.morphAttributes.position[mesh.morphTargetDictionary!.jawOpen]]
  /** Quanto desce o que mais desce na linha da boca, em cada coluna. */
  const fall = Array.from({ length: 15 }, (_, i) => {
    const x = heart[0] + 0.25 * i
    let most = 0
    for (let v = 0; v < q.count; v++) if (Math.abs(q.getX(v) - x) < 0.13 && q.getZ(v) > 0 && Math.abs(q.getY(v) - (y - 2.85 + 1.05 * ((0.25 * i) / 4.2) ** 2)) < 0.5) most = Math.max(most, -d.getY(v))
    return most
  })
  const step = Math.max(...fall.slice(1).map((f, i) => fall[i] - f)) / fall[0]
  ok('sapo: o lábio desce em curva até perto do canto, sem degrau', fall[0] > 0.1 && step < 0.3, [step, ...fall])
}

// Espécie Felino num gato de olho pintado: o olho dele fica (trocava por um globo de fábrica), e os dentes da frente são miúdos.
{
  const { mesh } = rig(eyeAt(4.2, 3.6, 1.2), true)
  const cat = presetById('feline')!
  const build = (incisors?: number) => {
    buildFaceRig(mesh, marks(true), tpl, { gain: 1, mouth: true, eyes: true, mouthOptions: { ...cat.mouth, incisors }, eyeOptions: cat.eye })
    const names: string[] = []
    mesh.traverse((o) => { names.push(o.name) })
    let high = 0
    mesh.traverse((o) => {
      if (!/teeth/i.test(o.name)) return
      const at = (o as THREE.Mesh).geometry.getAttribute('position')
      const mid = (marks(true).mouthLeft[0] + marks(true).mouthRight[0]) / 2
      const ys = Array.from({ length: at.count }, (_, v) => v).filter((v) => Math.abs(at.getX(v) - mid) < 0.5).map((v) => at.getY(v))
      high = Math.max(...ys) - Math.min(...ys)
    })
    return { names, high }
  }
  const [human, small] = [build(1), build(cat.mouth?.incisors)]
  ok('felino: o olho pintado do modelo continua', small.names.some((n) => n.endsWith('_painted')), small.names)
  ok('felino: dentes da frente miúdos', small.high > 0 && small.high < 0.95 * human.high, [human.high, small.high, small.names])
}

// Felino sem olho pintado que sirva: íris que enche o olho, com fenda alta. E presa em cone, não em bloco.
{
  const { mesh } = rig(() => SKIN, true)
  const cat = presetById('feline')!
  buildFaceRig(mesh, marks(true), tpl, { gain: 1, mouth: true, eyes: true, mouthOptions: cat.mouth, eyeOptions: cat.eye })
  const part = (end: string) => { let g: THREE.BufferGeometry | undefined; mesh.traverse((o) => { if (o.name.endsWith(end)) g = (o as THREE.Mesh).geometry }); return g?.getAttribute('position') }
  const size = (end: string, k: 0 | 1) => { const q = part(end); const l = q ? Array.from({ length: q.count }, (_, v) => q.getComponent(v, k)) : [0]; return Math.max(...l) - Math.min(...l) }
  const wide = size('Left_iris', 0) / (Math.max(...tpl.landmarks.slice(36, 42).map((i) => tpl.positions[i * 3])) - Math.min(...tpl.landmarks.slice(36, 42).map((i) => tpl.positions[i * 3])))
  ok('felino: a íris de fábrica enche o olho', wide > 0.75, wide)
  ok('felino: a pupila é uma fenda alta', size('Left_pupil', 1) > 2 * size('Left_pupil', 0), [size('Left_pupil', 0), size('Left_pupil', 1)])
  const at = part('_teeth')!
  const mx = (marks(true).mouthLeft[0] + marks(true).mouthRight[0]) / 2
  // A presa de cima é o dente que mais desce, fora do meio da boca e acima dos de baixo.
  const canine = tpl.canines.map((c) => c.map((i) => ref3(i))).filter((c) => c[0][1] > ref(62)[1] - 1.5)[0]
  const x = canine.reduce((sum, q) => sum + q[0], 0) / canine.length
  const near1 = Array.from({ length: at.count }, (_, v): V3 => [at.getX(v), at.getY(v), at.getZ(v)]).filter((q) => Math.abs(q[0] - x) < 0.35 && Math.sign(q[0] - mx) === Math.sign(x - mx) && q[1] < ref(62)[1])
  const low = Math.min(...near1.map((q) => q[1]))
  const across = (a: number, b: number) => { const l = near1.filter((q) => q[1] >= low + a && q[1] <= low + b).map((q) => q[0]); return Math.max(...l) - Math.min(...l) }
  ok('felino: a presa acaba em ponta', across(0, 0.3) < 0.15 && across(0, 1.2) > 0.4, [across(0, 0.3), across(0, 1.2)])
  // Os da frente, de cima: cada coluna, da mais do meio até a presa, tem uma ponta; juntos e iguais, com um vão antes da presa.
  const upper = Array.from({ length: at.count }, (_, v): V3 => [at.getX(v), at.getY(v), at.getZ(v)]).filter((q) => q[1] < ref(62)[1] + 1 && q[1] > ref(62)[1] - 1.2)
  const tips = Array.from({ length: 13 }, (_, i) => Math.min(...upper.filter((q) => Math.abs((q[0] - mx) / (x - mx) - (i - 6) / 12) < 0.05).map((q) => q[1])))
  const space = Array.from({ length: 60 }, (_, i) => i / 60).filter((k) => !upper.some((q) => Math.abs((q[0] - mx) / (x - mx) - k) < 0.01))
  ok('felino: os dentes da frente ficam em fileira, com as pontas na mesma altura, e há um vão antes da presa', Math.max(...tips) - Math.min(...tips) < 0.2 && space.length > 4 && space.every((k) => k > 0.55), [tips, space])
}

// Olho de gato: a cor viva passa do contorno humano, e o que ficava na pele descia com a pálpebra como uma mancha.
{
  const cat = presetById('feline')!
  const skin = (paint: (x: number, y: number, side: number) => Rgb) => {
    const { mesh } = rig(paint, true)
    buildFaceRig(mesh, marks(true), tpl, { gain: 1, mouth: true, eyes: true, mouthOptions: cat.mouth, eyeOptions: cat.eye })
    return mesh.geometry
  }
  const e = marks(true).eyeLeft
  const inside = (x: number, y: number, w: number, h: number) => (x / (w / 2)) ** 2 + (y / (h / 2)) ** 2 < 1
  // Pelo preto e a pupila perdida na sombra: a íris não se lê.
  const black = skin((x, y) => (inside(x, y, 3.3, 1.7) ? [150, 146, 85] : [58, 56, 64]))
  const [at, tone] = [black.getAttribute('position'), black.getAttribute('color')]
  // Só a pele à vista: o miolo recortado e a dobra para dentro da borda não contam.
  const yellow = [...new Set(black.index!.array)].filter((v) => {
    const [x, y] = [at.getX(v), at.getY(v)]
    if (Math.hypot(x - e[0], y - e[1]) > 3 || at.getZ(v) < RZ * Math.sqrt(Math.max(0, 1 - ((x - heart[0]) / RX) ** 2 - ((y - heart[1]) / RY) ** 2)) - 0.1) return false
    const c = new THREE.Color(tone.getX(v), tone.getY(v), tone.getZ(v)).convertLinearToSRGB()
    return c.r - c.b > 0.18
  }).length
  ok('felino preto: nenhum amarelo do olho sobra na pele', yellow < 12, yellow)
  // Pelo claro, bochecha laranja e o delineado escuro mais alto no canto de dentro: ele fica no recorte do olho, e não na pele.
  const pale = skin((x, y, side) => {
    const [u, h] = [x * side, y + 0.2 * x * side]
    if (inside(u, h, 2.5, 1.2)) return Math.hypot(u, h) < 0.5 ? [14, 14, 12] : [190, 180, 80]
    return h > 0 && inside(u, h, 2.7, u > 0 ? 2.2 : 1.4) ? [45, 38, 24] : h < -0.95 ? [150, 105, 50] : [186, 174, 160]
  })
  const [q, idx] = [pale.getAttribute('position'), pale.index!.array]
  const covered = [[0.3, 0.6], [0.5, 0.52], [0.6, 0.46], [0.7, 0.4]].filter(([x, y]) => {
    for (let t = 0; t < idx.length; t += 3) {
      const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]]
      if (q.getZ(a) < 0) continue
      const side = (i: number, j: number) => (q.getX(j) - q.getX(i)) * (e[1] + y - q.getY(i)) - (q.getY(j) - q.getY(i)) * (e[0] + x - q.getX(i))
      if (side(a, b) > 0 && side(b, c) > 0 && side(c, a) > 0) return true
    }
    return false
  })
  ok('felino claro: o delineado do canto de dentro fica no olho, e não na pálpebra', !covered.length, covered)
}

// Focinho curto: a pele de baixo do queixo, parada, aparecia na boca aberta à frente do forro (tabaxi preto).
{
  // Aqui quem faz o papel dela é a folha de trás, funda o bastante para não sair com o recorte da boca. A cara
  // da esfera é inclinada: lá no fundo, a altura da boca fica uns 2 abaixo do lábio.
  const { mesh } = rig(() => SKIN, true, 0, undefined, undefined, 7)
  buildFaceRig(mesh, marks(true), tpl, { gain: 1, mouth: true, eyes: true, mouthOptions: presetById('feline')!.mouth })
  const [at, tone] = [mesh.geometry.getAttribute('position'), mesh.geometry.getAttribute('color')]
  const jaw = mesh.geometry.morphAttributes.position[mesh.morphTargetDictionary!.jawOpen]
  const [l, r, low] = [marks(true).mouthLeft, marks(true).mouthRight, marks(true).lowerLip]
  const used = [...new Set(mesh.geometry.index!.array)].filter((v) => Math.abs(at.getX(v) - (l[0] + r[0]) / 2) < 0.2 * (r[0] - l[0]) && at.getZ(v) > 0)
  const throat = used.filter((v) => tone.getX(v) < 0.01 && at.getY(v) < low[1] - 1.4 && at.getY(v) > low[1] - 2.2).map((v) => at.getY(v) + jaw.getY(v))
  const lipY = Math.min(...used.filter((v) => tone.getX(v) > 0.01 && Math.abs(at.getY(v) - low[1]) < 0.3).map((v) => at.getY(v) + jaw.getY(v)))
  ok('felino: aberta a boca, a pele de baixo do queixo desce até o lábio de baixo', throat.length > 5 && Math.max(...throat) < lipY + 0.3, [throat.length, Math.max(...throat), lipY])
  const nape = Math.max(...[...new Set(mesh.geometry.index!.array)].filter((v) => at.getZ(v) < -0.5 * RZ).map((v) => Math.abs(jaw.getY(v))))
  ok('felino: a nuca não desce com a mandíbula', nape < 0.01, nape)
}

// Lenço soldado ao queixo pela geração: com a boca aberta ele fica onde está, e o queixo desce na frente (tabaxis).
{
  const chin = ref(8)
  // Da altura do queixo a pele vai para trás e dali cai reta.
  const wall = (x: number) => RZ * Math.sqrt(Math.max(0, 1 - ((x - heart[0]) / RX) ** 2 - ((chin[1] - heart[1]) / RY) ** 2))
  const scarf = (p: V3): V3 => { const d = chin[1] - p[1]; return d < 0 ? p : [p[0], p[1], Math.max(0.01, wall(p[0]) - 1.8 * Math.min(1, d / 0.5))] }
  const { mesh } = rig(() => SKIN, true, 0, undefined, scarf)
  buildFaceRig(mesh, marks(true), tpl, { gain: 1, mouth: true, eyes: true, mouthOptions: presetById('feline')!.mouth })
  const at = mesh.geometry.getAttribute('position')
  const jaw = mesh.geometry.morphAttributes.position[mesh.morphTargetDictionary!.jawOpen]
  const go = (from: number, to: number) => Math.max(0, ...Array.from({ length: at.count }, (_, v) => v).filter((v) => at.getZ(v) > 0 && Math.abs(at.getX(v) - chin[0]) < 2 && chin[1] - at.getY(v) > from && chin[1] - at.getY(v) < to).map((v) => -jaw.getY(v)))
  const [beard, cloth] = [go(-0.6, 0), go(1.2, 4)]
  ok('felino: o lenço embaixo do queixo não desce com a boca', beard > 1 && cloth < 0.08 * beard, [beard, cloth])
}

// Pupila em fenda (felino): abre no susto e vira um risco com o olho apertado, sempre colada na íris.
{
  const { mesh } = rig(() => SKIN, true)
  buildFaceRig(mesh, marks(true), tpl, { gain: 1, mouth: true, eyes: true, mouthOptions: presetById('feline')!.mouth, eyeOptions: { pupilShape: 'slit-vertical', pupilNarrow: 0.3 } })
  const parts: Record<string, THREE.Mesh> = {}
  mesh.traverse((o) => { const n = /Left_(pupil|iris)$/.exec(o.name); if (n) parts[n[1]] = o as THREE.Mesh })
  const spot = (part: THREE.Mesh, v: number, morph?: string) => {
    const p = new THREE.Vector3().fromBufferAttribute(part.geometry.getAttribute('position'), v)
    return morph ? p.add(new THREE.Vector3().fromBufferAttribute(part.geometry.morphAttributes.position[part.morphTargetDictionary![morph]], v)) : p
  }
  const wide = (morph?: string) => spot(parts.pupil, 3 * 48, morph).distanceTo(spot(parts.pupil, 3 * 48 + 24, morph))
  const apart = Math.max(...[undefined, 'eyeWideLeft', 'eyeSquintLeft'].flatMap((m) => Array.from({ length: 48 }, (_, j) => spot(parts.pupil, 3 * 48 + j, m).distanceTo(spot(parts.iris, j, m)))))
  ok('pupila em fenda: abre no susto, estreita no olho apertado e não solta da íris', wide('eyeWideLeft') > 1.8 * wide() && wide('eyeSquintLeft') < 0.6 * wide() && apart < 1e-3 * wide(), [wide(), wide('eyeWideLeft'), wide('eyeSquintLeft'), apart])
}

// Óculos fundidos na pele: com a opção, a armação não anda nas expressões e o olho continua piscando igual.
{
  const made = (glasses: boolean) => {
    const { mesh } = rig(() => SKIN, true)
    buildFaceRig(mesh, marks(true), tpl, { gain: 1, mouth: true, eyes: true, look: { glasses } })
    const at = mesh.geometry.getAttribute('position')
    const [a, b] = [marks(true).eyeLeft, marks(true).eyeRight]
    const apart = Math.hypot(b[0] - a[0], b[1] - a[1])
    const go = (morph: string, near: (d: number, y: number) => boolean) => {
      const m = mesh.geometry.morphAttributes.position[mesh.morphTargetDictionary![morph]]
      return Math.max(0, ...Array.from({ length: at.count }, (_, v) => v).filter((v) => at.getZ(v) > 0 && near(Math.min(...[a, b].map((e) => Math.hypot(at.getX(v) - e[0], at.getY(v) - e[1]))) / apart, at.getY(v) - a[1])).map((v) => Math.hypot(m.getX(v), m.getY(v), m.getZ(v))))
    }
    const rim = (morph: string) => go(morph, (d, y) => d > 0.32 && d < 0.4 && y < 0)
    return { frame: Math.max(...['noseSneerLeft', 'cheekSquintLeft', 'mouthSmileLeft'].map(rim)), blink: go('eyeBlinkLeft', () => true), smile: go('mouthSmileLeft', () => true) }
  }
  const [worn, bare] = [made(true), made(false)]
  ok('óculos: a armação fica firme, a piscada e o sorriso não mudam', bare.frame > 0.1 && worn.frame < 0.02 * bare.frame && worn.blink === bare.blink && worn.smile > 0.95 * bare.smile, [worn, bare])
}

// Barba comprida: uma folha castanha que sai do queixo e desce pelo peito, com a roupa azul dos lados e atrás.
{
  const lm = marks(true)
  const low = lm.lowerLip[1]
  const bust = (hair: Rgb | null) => {
    const ball = new THREE.SphereGeometry(1, 120, 120).rotateY(Math.PI / 2).scale(RX, RY, RZ).translate(heart[0], heart[1], 0).toNonIndexed()
    const front = onHead([heart[0], low - 1.5, 0])[2]
    const chest = new THREE.PlaneGeometry(24, 13, 96, 52).translate(heart[0], low - 1.5 - 6.5, 0).toNonIndexed()
    const at = chest.getAttribute('position')
    const inBeard = (v: number) => hair !== null && Math.abs(at.getX(v) - heart[0]) < 3.5 && at.getY(v) > low - 11
    for (let v = 0; v < at.count; v++) at.setZ(v, inBeard(v) ? front + 0.3 : front - 5)
    const pos = new Float32Array([...ball.getAttribute('position').array, ...at.array])
    const n = ball.getAttribute('position').count
    const tone = new Float32Array(pos.length)
    const c = new THREE.Color()
    for (let v = 0; v < pos.length / 3; v++) {
      const [r, g, b] = v < n ? SKIN : inBeard(v - n) ? hair! : [40, 60, 140]
      c.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace).toArray(tone, v * 3)
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    geo.setAttribute('color', new THREE.BufferAttribute(tone, 3))
    const mesh = new THREE.Mesh(mergeVertices(geo), new THREE.MeshStandardMaterial({ vertexColors: true }))
    buildFaceRig(mesh, lm, tpl, { gain: 1, mouth: true, eyes: true })
    const [p, jaw, tag] = [mesh.geometry.getAttribute('position'), mesh.geometry.morphAttributes.position[mesh.morphTargetDictionary!.jawOpen], mesh.geometry.getAttribute('beard')]
    const near = (x: number, y: number) => Array.from({ length: p.count }, (_, v) => v).filter((v) => p.getZ(v) > front - (Math.abs(x) < 3.5 ? 1 : 6) && Math.hypot(p.getX(v) - heart[0] - x, p.getY(v) - low - y) < 0.6)
    const drop = (x: number, y: number) => { const l = near(x, y); return l.reduce((s, v) => s - jaw.getY(v), 0) / l.length }
    const mark = (x: number, y: number, k: 0 | 1) => { const l = near(x, y); return tag ? l.reduce((s, v) => s + tag.getComponent(v, k), 0) / l.length : -1 }
    // Uma fileira de pontos da barba, de um lado ao outro: quanto cada um anda na expressão, no eixo pedido.
    const row = (morph: string, y: number, k: number) => { const m = mesh.geometry.morphAttributes.position[mesh.morphTargetDictionary![morph]]; return [-2.8, -2.1, -1.4, -0.7, 0, 0.7, 1.4, 2.1, 2.8, 8].map((x) => { const l = near(x, y).filter((v) => Math.abs(p.getX(v) - heart[0] - x) < 0.3); return l.reduce((s, v) => s + m.getComponent(v, k), 0) / l.length }) }
    return { drop, mark, row, has: !!tag }
  }
  const [long, bare] = [bust([90, 45, 15]), bust(null)]
  const seen = [long.drop(0, -5), long.drop(0, -9.5), long.drop(8, -7), long.mark(0, -9, 0), long.mark(8, -7, 0), long.mark(0, -10, 1), long.mark(0, -4, 1), bare.has]
  ok('barba comprida: desce com o queixo, menos na ponta, e a roupa do lado fica', seen[0] as number > 0.8 && seen[1] as number > 0.3 && seen[1] as number < (seen[0] as number) && Math.abs(seen[2] as number) < 0.01, seen)
  ok('barba comprida: vira com a cabeça e só a ponta balança; sem barba, nada muda', long.mark(0, -9, 0) > 0.95 && long.mark(8, -7, 0) < 0.01 && long.mark(0, -10, 1) > 0.3 && long.mark(0, -4, 1) < 0.1 && !bare.has, seen)
  // Mechas vizinhas andam diferente, o riso abre a barba e o bico a junta; a roupa ao lado não se mexe.
  const [open, laugh, kiss] = [long.row('jawOpen', -7, 1), long.row('mouthSmileLeft', -7, 0), long.row('mouthPucker', -7, 0)]
  // Sem as mechas, os dois lados da barba desciam iguais.
  const uneven = Math.max(...[0, 1, 2, 3].map((i) => Math.abs(open[i] - open[8 - i])))
  ok('fios da barba: cada mecha se solta um tanto quando a boca abre', uneven > 0.08 && Math.abs(open[9]) < 0.01, open)
  ok('fios da barba: o riso de um lado abre esse lado, e o bico junta os dois', Math.max(Math.abs(laugh[8]), Math.abs(laugh[0])) > 0.08 && Math.min(Math.abs(laugh[8]), Math.abs(laugh[0])) < 0.05 && kiss[0] > kiss[8] + 0.2 && Math.abs(laugh[9]) < 0.01, [laugh, kiss])
}

// Mecha que desce da bochecha separada do queixo por um vão escuro, e trança fina que recua com o peito (anão ruivo): tudo vira com a cabeça.
{
  const [red, dark, coat]: Rgb[] = [[120, 60, 20], [8, 6, 5], [70, 80, 95]]
  const tip = (y: number) => y > -9 ? -0.3 + 0.3 * y : -3 + 1.05 * (y + 9)
  const lock = (x: number, y: number) => x > 4.6 && x < 7.5 && y > -7
  const gap = (x: number, y: number) => x > 2.8 && x <= 4.6 && y > -7 && y < 0.4
  const middle = (x: number, y: number) => Math.abs(x) < (y > -9 ? 2.8 : 1.6) && y > -15.5
  const depth = (x: number, y: number) => y > 0.4 ? (Math.abs(x) < 8 ? -0.02 * x * x : -Infinity) : middle(x, y) ? tip(y) : lock(x, y) || gap(x, y) ? -2.4 : tip(y) - 5
  const see = (x: number, y: number): Rgb => y > 0.4 ? SKIN : gap(x, y) ? dark : middle(x, y) || lock(x, y) ? red : coat
  const hair = findBeard(depth, see, 6, 0)
  const at = (x: number, y: number) => hair ? hair.at(x, y, depth(x, y)) : -1
  const seen = [at(6, -2), at(6, -5), at(3.7, -4), at(0, -5), at(0, -13), at(0, -14.4), at(-6, -4), at(6, -10), at(4, -13)]
  // A última fileira de pontos da silhueta, já fazendo a volta para trás.
  const edge = hair ? hair.at(7.45, -4, -3) : -1
  ok('barba com vão entre as mechas e trança comprida: nenhuma parte fica presa ao corpo', seen.slice(0, 6).every((w) => w > 0.95) && edge > 0.7, [...seen, edge])
  ok('barba com vão entre as mechas: a roupa dos lados fica parada', seen.slice(6).every((w) => Math.abs(w) < 0.01), seen)
}

// Barba grossa: de um lado dela é o fundo, do outro a roupa 4 cm atrás. A lateral que dá a volta vai com a barba, e a roupa fica.
{
  const [white, robe]: Rgb[] = [[225, 220, 215], [150, 20, 25]]
  const front = (y: number) => -0.3 + 0.1 * y
  const depth = (x: number, y: number) => y > 0.4 ? (Math.abs(x) < 8 ? -0.02 * x * x : -Infinity) : Math.abs(x) < 6 && y > -9 ? front(y) : x > 0 ? -Infinity : front(y) - 4
  const see = (x: number, y: number): Rgb => y > 0.4 ? SKIN : Math.abs(x) < 6 && y > -9 ? white : robe
  const hair = findBeard(depth, see, 6, 0)
  const at = (x: number, back: number) => hair ? hair.at(x, -4, front(-4) - back) : -1
  const seen = [at(5.95, 0), at(5.95, 3), at(-5.95, 0), at(-6.3, 4), at(-9, 4), at(0, 9)]
  ok('barba grossa: a lateral vai com ela até perto do que está atrás, e a roupa ao lado fica', seen.slice(0, 3).every((w) => w > 0.85) && seen.slice(3).every((w) => Math.abs(w) < 0.01), seen)
}

// Escamas com relevo e boca molhada: só desenho, e trocar a espécie devolve a pele como veio.
{
  const paint = new THREE.Texture()
  const hide = new THREE.MeshStandardMaterial({ map: paint, roughness: 0.9 })
  const body = new THREE.Mesh(new THREE.BoxGeometry(), hide)
  const inside = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }))
  inside.name = 'x_muzzle'
  body.add(inside)
  const worn = (presetId: string, material = {}) => { finishHide(body, { ...DEFAULT_RECIPE, presetId, material, landmarks: marks(true) }); return [hide.bumpMap === paint, hide.roughness] as const }
  const [dragon, person, chosen, again] = [worn('reptile'), worn('human'), worn('reptile', { roughness: 0.8 }), worn('human')]
  ok('réptil: escama com relevo e menos fosca; outra espécie volta à pele que veio', dragon[0] && dragon[1] < 0.7 && !person[0] && person[1] === 0.9 && !again[0] && again[1] === 0.9, [dragon, person, again])
  ok('réptil: o brilho escolhido por quem usa continua valendo', chosen[0] && chosen[1] === 0.8, chosen)
  const shader = { uniforms: {} as Record<string, unknown>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader }
  ;(inside.material as THREE.Material).onBeforeCompile(shader as never, null as never)
  ok('boca de focinho: a saliva entra em todos os passos do desenho', shader.vertexShader.includes('vWetAt = position') && ['float wetTooth', 'wetSwell + ', 'vec3(0.1), wetHere'].every((q) => shader.fragmentShader.includes(q)) && 'uWetFine' in shader.uniforms)
  const licked = (presetId: string) => {
    const tongue = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
    tongue.name = 'mouth_tongue'
    const face = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
    face.add(tongue)
    finishHide(face, { ...DEFAULT_RECIPE, presetId })
    return tongue.material.customProgramCacheKey().startsWith('wet')
  }
  ok('felino: a língua também fica molhada; a de gente não muda', licked('feline') && !licked('human'))
}

// Pelo do felino: só desenho por cima da pele. Olho e boca ficam limpos, a pele não muda e o arquivo exportado sai sem ele.
{
  const { mesh } = rig(() => SKIN, true)
  buildFaceRig(mesh, marks(true), tpl, { gain: 1, mouth: true, eyes: true })
  const lm = marks(true)
  const skin = mesh.geometry
  const before = Float32Array.from(skin.getAttribute('position').array)
  const parts = mesh.children.length
  growFur(mesh, lm, true)
  growFur(mesh, lm, true)
  const furs = mesh.children.filter((c) => c.name === FUR_NAME) as THREE.Mesh[]
  const long = furLength(skin, lm)
  const at = skin.getAttribute('position')
  const far = (v: number, p: number[]) => Math.hypot(at.getX(v) - p[0], at.getY(v) - p[1], at.getZ(v) - p[2])
  const apart = Math.hypot(lm.eyeRight[0] - lm.eyeLeft[0], lm.eyeRight[1] - lm.eyeLeft[1])
  const all = Array.from({ length: at.count }, (_, v) => v)
  const bare = Math.max(...all.filter((v) => Math.min(far(v, lm.eyeLeft), far(v, lm.eyeRight)) < 0.14 * apart || Math.min(far(v, lm.mouthLeft), far(v, lm.upperLip), far(v, lm.lowerLip)) < 0.05 * apart).map((v) => long[v]))
  const brow = Math.max(...all.filter((v) => at.getY(v) > lm.eyeLeft[1] + 0.5 * apart).map((v) => long[v]))
  ok('pelo: cresce uma vez só, com testa cheia e olho e lábio limpos', furs.length === 1 && bare === 0 && brow > 0.5, [furs.length, bare, brow])
  ok('pelo: acompanha todas as expressões da pele e não mexe nela', furs[0].geometry.morphAttributes.position.length === skin.morphAttributes.position.length && Object.keys(furs[0].morphTargetDictionary!).join() === Object.keys(mesh.morphTargetDictionary!).join() && before.every((x, i) => x === at.array[i]) && modelMeshes(mesh).length === 1)
  const shader = { uniforms: {} as Record<string, unknown>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader }
  ;(furs[0].material as THREE.Material).onBeforeCompile(shader as never, null as never)
  ok('pelo: entra nos dois lados do desenho', shader.vertexShader.includes('gl_InstanceID') && shader.fragmentShader.includes('furDice(c + 100.0)') && 'uFurLong' in shader.uniforms)
  const coat = furs[0].geometry as THREE.InstancedBufferGeometry
  thinFur(mesh)
  const half = [coat.instanceCount, (furs[0].userData.layers as { value: number }).value, furs[0].visible]
  thinFur(mesh)
  ok('pelo: quadro lento corta as camadas pela metade, na mesma altura, e depois tira o pelo', half.join() === '14,14,true' && !furs[0].visible, half)
  void shorn(mesh, () => mesh.children.length).then((inside) => {
    ok('pelo: o arquivo exportado sai sem as camadas e a tela continua com elas', inside === parts && mesh.children.length === parts + 1, [inside, parts, mesh.children.length])
    return exportObj(mesh)
  }).then((withFur) => {
    growFur(mesh, lm, undefined)
    ok('pelo: outra espécie fica sem', mesh.children.length === parts)
    return exportObj(mesh).then((plain) => ok('pelo: o OBJ é o mesmo com e sem pelo', withFur.byteLength > 1e5 && withFur.byteLength === plain.byteLength, [withFur.byteLength, plain.byteLength]))
  })
  const off = (fur: unknown) => parseRecipe({ ...DEFAULT_RECIPE, look: { fur } })?.look?.fur
  ok('pelo: a receita guarda ligado, desligado e "o da espécie"', off(false) === false && off(true) === true && off('sim') === undefined, [off(false), off(true), off('sim')])

}

// Gato: o bigode esculpido recolhe para a bochecha e o lenço, também fino mas largo, fica; o fio novo vai com a pele e com a cara dele.
{
  const eyes: Eyes = [[-3, 6, 0], [3, 6, 0]]
  const rod = new THREE.CylinderGeometry(0.08, 0.08, 3, 6, 20).rotateZ(Math.PI / 2).translate(4, 1.5, 1.5)
  const cheek = new THREE.SphereGeometry(5, 60, 40).translate(0, 3, -3)
  const scarf = new THREE.BoxGeometry(12, 4, 0.1, 40, 14, 1).translate(0, -4.5, 3)
  const geo = mergeGeometries([cheek, rod, scarf])!
  const edit = new EditMesh(geo, (x, y, z) => [x, y, z], new Set())
  const was = edit.p.slice()
  const [a, b] = [cheek.getAttribute('position').count, cheek.getAttribute('position').count + rod.getAttribute('position').count]
  const cut = shave(edit.p, edit.tri, eyes, false)
  const xs = edit.p.filter((_, k) => k % 3 === 0).slice(a, b)
  ok('gato: bigode esculpido some, rosto e lenço ficam', cut > 0 && Math.max(...xs) - Math.min(...xs) < 0.5 && edit.p.every((q, k) => (k >= a * 3 && k < b * 3) || q === was[k]), [cut, Math.max(...xs) - Math.min(...xs)])

  // Duas orelhas em pé; sem elas nada muda.
  const ear = (x: number) => new THREE.ConeGeometry(1.6, 4.5, 16, 12).translate(x, 11, -2)
  const heads = [mergeGeometries([new THREE.SphereGeometry(5, 30, 20).translate(0, 5, -4), ear(-4), ear(4)])!, new THREE.SphereGeometry(5, 30, 20).translate(0, 5, -4)]
  const [cat, bald] = heads.map((h) => {
    const at = h.getAttribute('position').array
    const moves = new Map(['browDownLeft', 'browDownRight', 'eyeWideLeft', 'eyeWideRight'].map((n) => [n, new Float32Array(at.length)]))
    return { found: moveEars(at, at.length / 3, moves, eyes), at, moves }
  })
  const reach = (m: Float32Array, side: number) => Math.max(...Array.from(m).map((_, k) => (k % 3 === 0 && cat.at[k] * side > 0 ? Math.hypot(m[k], m[k + 1], m[k + 2]) : 0)))
  const left = cat.moves.get('browDownLeft')!
  ok('gato: cada orelha deita com a sobrancelha do lado dela, e o rosto não', cat.found === 2 && reach(left, -1) > 0.5 && reach(left, 1) === 0 && Array.from(left).every((q, k) => cat.at[k - (k % 3) + 1] > 5 || !q), [cat.found, reach(left, -1), reach(left, 1)])
  ok('gato: sem orelha em pé, nada muda', bald.found === 0 && [...bald.moves.values()].every((m) => m.every((q) => !q)), bald.found)
}

// Os fios novos num rosto montado: presos à pele em toda expressão, armados no susto e colados no rosnado.
{
  const made = (cat: boolean) => { const { mesh } = rig(() => SKIN, true); buildFaceRig(mesh, marks(true), tpl, { gain: 1, mouth: true, eyes: true, mouthOptions: { cat } }); return mesh.getObjectByName('GR3D_MouthInterior_whiskers') as THREE.Mesh | undefined }
  const hairs = made(true)
  const tip = (name: string) => { const g = hairs!.geometry, d = g.morphAttributes.position[hairs!.morphTargetDictionary![name]]; return Math.max(...Array.from({ length: d.count }, (_, v) => Math.hypot(d.getX(v), d.getY(v), d.getZ(v)))) }
  ok('gato: bigodes nascem, reagem e só nele', !!hairs && !made(false) && tip('eyeWideLeft') > 0 && tip('noseSneerLeft') > 0 && tip('jawOpen') > 0, hairs && [tip('eyeWideLeft'), tip('noseSneerLeft')])
  ok('gato: a ponta do bigode não dobra com o ombro', (hairs?.material as THREE.Material | undefined)?.name === 'so-cabeca')
}

// Furo na pele junto da sobrancelha: tapado rente à pele em volta. Cabeça sem furo, ou com uma fresta de cabelo, não muda.
{
  const head = (hole: number, up = 1.8, wide = false) => {
    const at: number[] = []
    const ids: number[] = []
    for (const [z, open] of [[0, hole], [-6, 0]]) {
      const base = at.length / 3
      for (let j = 0; j <= 80; j++) for (let i = 0; i <= 80; i++) at.push(i / 5 - 8, j / 5 - 8, z)
      for (let j = 0; j < 80; j++) for (let i = 0; i < 80; i++) {
        if (Math.abs((i + 0.5) / 5 - 11) < open && Math.abs((j + 0.5) / 5 - 8 - up) < open / 2) continue
        const v = base + j * 81 + i
        ids.push(v, v + 1, v + 82, v, v + 82, v + 81)
      }
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(at, 3))
    geo.setIndex(ids)
    const edit = new EditMesh(geo, (x, y, z) => [x, y, z], new Set())
    const made = closeHoles(edit, (...box) => new DepthMap(edit.p, edit.tri, ...box), wide ? [[-3, 5, 0], [3, 5, 0]] : [[-3, 0, 0], [3, 0, 0]], false, wide)
    return { made, z: new DepthMap(edit.p, edit.tri, 2, up - 0.8, 41, 41, 0.05) }
  }
  const [torn, whole, slit] = [head(1), head(0), head(0.2)]
  ok('furo na testa é tapado rente à pele', torn.made > 0 && near(torn.z.at(3, 1.8), 0, 0.1), [torn.made, torn.z.at(3, 1.8)])
  const cheek = head(1, 1, true)
  ok('gato: furo na bochecha é tapado rente à pele', cheek.made > 0 && near(cheek.z.at(3, 1), 0, 0.1), [cheek.made, cheek.z.at(3, 1)])
  ok('sem furo, ou só com uma fresta, a malha não muda', whole.made === 0 && slit.made === 0, [whole.made, slit.made])
}

// Furo no lenço do gato: o remendo é um pedaço do mesmo pano. Vão entre duas peças, ou pano sem nada parecido por perto, fica.
{
  const scarf = (hole: number, step: number, tone: (x: number, y: number) => V3, chin = 99) => {
    const [at, paint, ids]: number[][] = [[], [], []]
    for (const [z, open] of [[0, hole], [-3, 0]]) {
      const base = at.length / 3
      for (let j = 0; j <= 80; j++) for (let i = 0; i <= 80; i++) { at.push(i / 5 - 8, j / 5 - 11, !z && j / 5 - 11 > chin ? 1.5 : !z && i / 5 > 11 ? step : z); paint.push(i / 5 - 8, j / 5 - 11) }
      for (let j = 0; j < 80; j++) for (let i = 0; i < 80; i++) {
        if (Math.abs((i + 0.5) / 5 - 11) < open && Math.abs((j + 0.5) / 5 - 8) < open / 2) continue
        const v = base + j * 81 + i
        ids.push(v, v + 1, v + 82, v, v + 82, v + 81)
      }
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(at, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(paint, 2))
    geo.setIndex(ids)
    const edit = new EditMesh(geo, (x, y, z) => [x, y, z], new Set())
    const before = edit.count
    const made = closeHoles(edit, (...box) => new DepthMap(edit.p, edit.tri, ...box), [[-3, 5, 0], [3, 5, 0]], false, true, () => tone)
    const uv = (edit as unknown as { channels: { size: number; data: number[] }[] }).channels.find((c) => c.size === 2)!.data
    const from = Array.from({ length: edit.count - before }, (_, i) => tone(uv[(before + i) * 2], uv[(before + i) * 2 + 1])[0])
    const front = Math.max(...Array.from({ length: edit.count - before }, (_, i) => edit.p[(before + i) * 3 + 2]))
    return { made, front, red: from.filter((r) => r === 200).length / (from.length || 1), z: new DepthMap(edit.p, edit.tri, 2, -4, 41, 41, 0.05).at(3, -3), open: ((m) => Array.from({ length: 60 * 38 }, (_, i) => m.at(2.4 + (i % 60) * 0.02, -3.37 + Math.floor(i / 60) * 0.02)).filter((d) => d < -1).length)(new DepthMap(edit.p, edit.tri, 2, -4, 101, 101, 0.02)) }
  }
  // Vermelho em volta do furo e couro logo abaixo.
  const [torn, gap, odd] = [scarf(1, 0, (_, y) => (y < -4 ? [90, 80, 70] : [200, 20, 30])), scarf(1, 4, () => [200, 20, 30]), scarf(1, 0, (x, y) => (Math.hypot(x - 3, y + 3) < 1.8 ? [200, 20, 30] : [20, 200, 30]))]
  ok('gato: furo no lenço é tapado com o mesmo pano', torn.made > 0 && near(torn.z, 0, 0.1) && torn.red === 1, torn)
  const under = scarf(1, 0, () => [200, 20, 30], -2.5)
  ok('gato: o remendo do lenço passa por baixo do queixo', under.made > 0 && under.front < 0.6, [under.made, under.front])
  const buckle = scarf(1, 0, () => [200, 20, 30], -2.7)
  ok('gato: encostado numa peça à frente, o remendo segue por baixo dela e não deixa fresta', buckle.made > 0 && buckle.open === 0 && buckle.front < 0.6, [buckle.made, buckle.open, buckle.front])
  ok('gato: vão entre duas peças e pano sem par ficam como estão', gap.made === 0 && odd.made === 0, [gap.made, odd.made])
}

// Remarcar um ponto no rosto já montado: pelo buraco do olho o raio só batia na nuca, e o rosto seguinte saía furado.
{
  const { mesh } = rig(() => [120, 80, 60])
  const eye = marks(false).eyeLeft
  mesh.updateMatrixWorld(true)
  const ray = new THREE.Raycaster(new THREE.Vector3(eye[0], eye[1], 9 * RZ), new THREE.Vector3(0, 0, -1))
  const depth = (m: THREE.Mesh) => eye[2] - (ray.intersectObject(m, false)[0]?.point.z ?? -99)
  ok('clique no olho de um rosto montado marca o olho, não a nuca', depth(mesh) > RZ && Math.abs(depth(uncut(mesh))) < 1, [depth(mesh), depth(uncut(mesh))])
}

// Receita já salva com o lábio na nuca (o clique atravessava a boca): volta para junto do outro lábio, com os pontos finos.
{
  const good = marks(true)
  const far: V3 = [good.upperLip[0], good.upperLip[1], -RZ]
  const bad = { ...good, upperLip: far, points: movePoints(good.points!, 'upperLip', good.upperLip, far) }
  const healed = parseRecipe({ landmarks: bad })!.landmarks!
  const off = (p: V3, q: V3) => Math.hypot(...p.map((x, k) => x - q[k])) / dist2(good.mouthLeft, good.mouthRight)
  ok('lábio salvo na nuca volta para a boca ao ler a receita', off(healed.upperLip, good.upperLip) < 0.35 && off(healed.points![51], good.points![51]) < 0.35, [healed.upperLip, good.upperLip])
  ok('receita boa passa sem mudança', JSON.stringify(parseRecipe({ landmarks: good })!.landmarks) === JSON.stringify(good))
}

// Olho pintado mais aberto que o contorno dos pontos: a pele tem de recomeçar onde a pintura acaba.
{
  const [c, out, a, b, inn] = [mid(ref(36), ref(39)), ref(36), ref(41), ref(40), ref(39)]
  const low = [out, a, b, inn].map((q) => [q[0] - c[0], q[1] - c[1]])
  const lid = (x: number) => { const k = low.findIndex((_, i) => i < 3 && x <= low[i + 1][0]); const [p, q] = [low[k], low[k + 1]]; return p[1] + ((q[1] - p[1]) * (x - p[0])) / (q[0] - p[0]) }
  const spilled = (iris: Rgb) => (x: number, y: number, side: number): Rgb => {
    const u = x * side
    if (u < low[0][0] || u > low[3][0] || y > 0.5 * Math.sqrt(1 - (u / 1.5) ** 2) || y < lid(u) + (u > 0.4 ? 0.2 : -0.05)) return SKIN
    const d = Math.hypot(x, y - 0.05)
    return d < 0.22 ? [12, 12, 14] : d < 0.52 ? iris : [205, 195, 190]
  }
  const opening = (paint: (x: number, y: number, side: number) => Rgb) => {
    const z = front(rig(paint, true).mesh, 'eyeBlinkLeft', 0)
    const e = marks(true).eyeLeft
    let y = 0
    while (y > -1.5 && !(z(e[0], e[1] + y) > 0)) y -= 0.02
    return -y
  }
  const [blue, brown] = [opening(spilled([95, 115, 130])), opening(spilled([75, 45, 30]))]
  ok('a pálpebra recomeça onde a pintura do olho acaba', near(blue, 0.44, 0.05), blue)
  ok('íris do tom da pele: a borda fica nos pontos do rosto', near(brown, 0.34, 0.05), brown)
  // Desenho: o olho desce bem mais que o contorno, e o branco dele é a cor da pele (palhaço).
  const clown = opening((x, y) => { const d = Math.hypot(x, y + 0.1); return d < 0.2 ? [12, 12, 14] : d < 0.6 ? [40, 120, 160] : [225, 220, 216] })
  ok('olho de desenho que desce além do contorno: a pálpebra vai até o fim dele', near(clown, 0.8, 0.1), clown)
  const bare = opening((x, y) => (Math.hypot(x, y) < 3 ? [200, 120, 70] : [225, 225, 228]))
  ok('sem olho pintado, o contorno não cresce', near(bare, 0.34, 0.05), bare)
}

{
  // Presas põem a boca lida à frente do rosto, que é montado inclinado: a altura da fresta entre as pálpebras encolhe.
  const lm = marks(true)
  for (const e of [36, 42]) {
    const c = mid(...lm.points!.slice(e, e + 6))
    const wide = dist2(lm.points![e], lm.points![e + 3])
    for (const i of [1, 2, 4, 5]) lm.points![e + i] = [lm.points![e + i][0], c[1] + (i < 3 ? 0.11 : -0.11) * wide, c[2] + (i < 3 ? 0.06 : -0.06) * wide]
  }
  for (const k of ['mouthLeft', 'mouthRight', 'upperLip', 'lowerLip'] as const) lm[k] = [lm[k][0], lm[k][1], lm[k][2] + 2]
  const { parts } = rig(eyeAt(2.8, 0.7, 0.55), true, 0, undefined, undefined, 0, lm)
  ok('olho semicerrado num rosto inclinado guarda a pintura', parts.some((m) => /Left_painted/.test(m.name)), parts.map((m) => m.name))
}

// Íris que quase enche o olho: olhando de lado, o giro inteiro trazia por cima dela uma faixa do que há em volta do olho.
{
  const turned = (wide: number) => {
    const ball = rig(eyeAt(wide, 3.6, 1.2)).parts.find((m) => /Left_iris/.test(m.name))!
    const [at, d] = [ball.geometry.getAttribute('position'), ball.geometry.morphAttributes.position]
    const go = (name: string, k: 0 | 1) => Math.max(...Array.from({ length: at.count }, (_, v) => Math.abs(d[ball.morphTargetDictionary![name]].getComponent(v, k))))
    return [go('eyeLookInLeft', 0), go('eyeLookUpLeft', 1)]
  }
  const [roomy, full] = [turned(4.2), turned(2.7)]
  ok('desenho: íris que quase enche o olho anda menos para os lados, e o mesmo para cima', full[0] / full[1] < 0.55 * (roomy[0] / roomy[1]), [roomy, full])
}

for (const points of [false, true]) {
  const tag = points ? ' (68 pontos)' : ' (6 pontos)'
  const human = rig(eyeAt(2.8, 1.1, 0.55), points)
  ok('humano: sem pálpebra fabricada' + tag, human.names.length === 52 && !human.parts.some((m) => /lids/.test(m.name)), human.names.length)
  // Com os 68 pontos o globo leva a íris pintada no rosto; sem eles, só o olho de fábrica é seguro.
  ok('humano: ' + (points ? 'guarda o olho pintado' : 'olho de fábrica') + tag, human.parts.some((m) => /Left_painted/.test(m.name)) === points && human.parts.some((m) => /Left_eyeball/.test(m.name)) !== points, human.parts.map((m) => m.name))
  const toon = rig(eyeAt(4.2, 3.6, 1.2), points)
  const lids = toon.parts.filter((m) => /lids/.test(m.name))
  const paint = [...lids[0].geometry.getAttribute('color').array]
  const [tones, fade] = [0, 3].map((c) => paint.filter((_, i) => i % 4 === c))
  ok('desenho: pálpebra some aos poucos na beira e é cheia no meio' + tag, fade.slice(0, 25).every((x) => x === 0) && fade.slice(26, 49).every((x) => x === 1) && (lids[0].material as THREE.Material).transparent)
  ok('desenho: pálpebra da cor da pele, com o traço dos cílios' + tag, Math.min(...tones) < 0.4 * Math.max(...tones) && tones.filter((x) => x > 0.7 * Math.max(...tones)).length > 0.8 * tones.length)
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

// Olho todo vermelho num rosto azul, mais baixo que o contorno humano: nada do vermelho pode sobrar na pele, que a piscada não cobre.
// O segundo é bem mais largo que o contorno (sobrava um triângulo no canto de fora).
for (const [half, limit, tag] of [[1.6, 0.3, ''], [2, 0.5, ' (olho largo)']] as const) {
  const red = (x: number, y: number) => (x / half) ** 2 + ((y + 0.35) / 0.8) ** 2 < 1
  const alien = rig((x, y) => (red(x, y) ? [170, 15, 15] : [30, 90, 160]), true)
  const [q, tone] = ['position', 'color'].map((k) => alien.mesh.geometry.getAttribute(k))
  const id = alien.mesh.geometry.index!.array
  // Área vermelha da pele vista de frente (a aba da borda, de lado, não conta).
  let left = 0
  for (let t = 0; t < id.length; t += 3) {
    const [a, b, c] = [id[t], id[t + 1], id[t + 2]]
    if ([a, b, c].every((v) => q.getZ(v) > 0 && tone.getX(v) > 0.3)) left += Math.max(0, (q.getX(b) - q.getX(a)) * (q.getY(c) - q.getY(a)) - (q.getX(c) - q.getX(a)) * (q.getY(b) - q.getY(a))) / 2
  }
  ok('olho de cor única: o contorno vai até onde a cor acaba' + tag, left < limit, left)
  ok('olho de cor única: o globo leva a pintura' + tag, alien.parts.some((m) => /Left_painted/.test(m.name)) && !alien.parts.some((m) => /Left_eyeball/.test(m.name)), alien.parts.map((m) => m.name))
}

// A meio caminho a pálpebra não pode entrar na pele: a beira do recorte aparecia como dentinhos.
const ridge = rig(eyeAt(4.2, 3.6, 1.2), true, 0.5)
for (const s of ['Left', 'Right']) for (const w of [0.3, 0.5, 0.7]) {
  const e = marks(false)[s === 'Left' ? 'eyeLeft' : 'eyeRight']
  const [skin, sheet] = [ridge.mesh, ridge.parts.find((m) => m.name.includes(`_${s}_lids`))!].map((m) => front(m, `eyeBlink${s}`, w))
  let [under, on] = [0, 0]
  for (let i = -8; i <= 8; i++) for (let j = 0; j <= 16; j++) {
    const [x, y] = [e[0] + i * 0.2, e[1] + j * 0.15]
    const z = sheet(x, y)
    if (z === -Infinity) continue
    on++
    if (z < skin(x, y)) under++
  }
  ok(`desenho: pálpebra ${s} em ${w} não entra na pele`, on > 20 && under <= 0.05 * on, `${under}/${on}`)
}

// Armação de óculos (faixa escura bem à frente) emendada na íris: o olho é medido como se ela não estivesse lá.
{
  const eye = eyeAt(4.2, 3.6, 1.6)
  const [plain, framed] = [rig(eye, true, 4), rig((x, y) => (Math.abs(y - 1.9) < 0.35 ? [30, 24, 22] : eye(x, y)), true, 4)].map(({ parts }) => {
    const lid = parts.find((m) => /_Left_lids/.test(m.name))
    lid?.geometry.computeBoundingBox()
    return lid && [lid.geometry.boundingBox!.min, lid.geometry.boundingBox!.max].flatMap((q) => [q.x, q.y])
  })
  ok('desenho de óculos: a pálpebra tem o tamanho do olho', !!plain && !!framed && framed.every((x, i) => near(x, plain[i], 0.45)), JSON.stringify([plain, framed]))
}

// Nem a de baixo pode aparecer antes do fim: rente à pele, era uma linha sob o olho no meio da piscada.
for (const s of ['Left', 'Right']) for (const w of [0.3, 0.5, 0.7, 1]) {
  const lid = ridge.parts.find((m) => m.name.includes(`_${s}_lids`))!
  const [ROWS, W] = [12, 25]
  const low = new THREE.Mesh(lid.geometry.clone().setIndex([...lid.geometry.index!.array].filter((_, i, t) => t.slice(i - (i % 3), i - (i % 3) + 3).every((v) => v >= ROWS * W && v < 2 * ROWS * W))))
  low.morphTargetDictionary = lid.morphTargetDictionary
  const [leaf, ...rest] = [low, ridge.mesh, ...ridge.parts.filter((m) => m.name.includes(`_${s}_`) && m !== lid)].map((m) => front(m, `eyeBlink${s}`, w))
  const e = marks(false)[s === 'Left' ? 'eyeLeft' : 'eyeRight']
  let seen = 0
  for (let i = -20; i <= 20; i++) for (let j = -30; j <= 10; j++) {
    const [x, y] = [e[0] + i * 0.1, e[1] + j * 0.08]
    if (leaf(x, y) > Math.max(...rest.map((f) => f(x, y)))) seen++
  }
  ok(`desenho: a pálpebra de baixo ${s} só aparece com o olho fechado (${w})`, w === 1 ? seen > 20 : seen === 0, seen)
}

// Fechado, nem um ponto do globo aparece. A malha se desloca aos poucos: em algumas posições um triângulo só encosta
// na linha do corte e sai inteiro, e a ponta que sobrava não descia com a pálpebra.
{
  const holes = [3].map((k) => {
    const shut = rig(eyeAt(2.8, 1.1, 0.55), true, 0, undefined, ([x, y, z]) => [x + 0.05 * Math.sin(7 * y + k), y + 0.05 * Math.sin(9 * x + 2 * k), z])
    return ['Left', 'Right'].reduce((sum, s) => {
      const e = marks(false)[s === 'Left' ? 'eyeLeft' : 'eyeRight']
      const [skin, ...ball] = [shut.mesh, ...shut.parts.filter((m) => m.name.includes(`_${s}_`))].map((m) => {
        const [q, id] = [m.geometry.getAttribute('position'), m.geometry.index!.array]
        const near = new THREE.Mesh(m.geometry.clone().setIndex([...id].filter((_, i) => { const v = id[i - (i % 3)]; return q.getZ(v) > 0 && Math.hypot(q.getX(v) - e[0], q.getY(v) - e[1]) < 2.5 })))
        near.morphTargetDictionary = m.morphTargetDictionary
        return front(near, `eyeBlink${s}`)
      })
      for (let i = -45; i <= 45; i++) for (let j = -30; j <= 30; j++) {
        const [x, y] = [e[0] + i * 0.03, e[1] + j * 0.03]
        if (Math.max(...ball.map((f) => f(x, y))) > skin(x, y)) sum++
      }
      return sum
    }, 0)
  })
  ok('olho fechado: nenhum furo na borda da pálpebra', holes.every((n) => n === 0), holes)
}

// Olho fechado visto de lado: por baixo da borda da pálpebra não pode aparecer o globo.
for (const yaw of [-0.9, -0.5, 0.5, 0.9]) {
  const turned = (m: THREE.Mesh) => {
    const g = m.geometry
    const k = m.morphTargetDictionary?.eyeBlinkLeft
    const [q, d] = [g.getAttribute('position'), k === undefined ? undefined : g.morphAttributes.position[k]]
    const out = new Float32Array(q.count * 3)
    const v = new THREE.Vector3()
    for (let i = 0; i < q.count; i++) v.set(q.getX(i) + (d?.getX(i) ?? 0), q.getY(i) + (d?.getY(i) ?? 0), q.getZ(i) + (d?.getZ(i) ?? 0)).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).toArray(out, i * 3)
    return front(new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(out, 3)).setIndex(g.index)), '')
  }
  const isBall = (m: THREE.Mesh) => m.name.includes('_Left_') && !/lids/.test(m.name)
  const ball = ridge.parts.filter(isBall).map(turned)
  const cover = [ridge.mesh, ...ridge.parts.filter((m) => !isBall(m))].map(turned)
  const e = new THREE.Vector3(...marks(false).eyeLeft).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
  let bare = 0
  for (let i = -18; i <= 18; i++) for (let j = -16; j <= 16; j++) {
    const [x, y] = [e.x + i * 0.1, e.y + j * 0.15]
    if (Math.max(...ball.map((f) => f(x, y))) > Math.max(...cover.map((f) => f(x, y)))) bare++
  }
  ok(`desenho: olho fechado não aparece de lado (${yaw})`, bare === 0, bare)
}

// Nariz que pende sobre a pele: visto de baixo, nada do interior da boca aparece entre ele e o lábio.
{
  const base = ref(62)[1] + 1.5
  const nose = ([x, y, z]: V3): V3 => {
    const wide = Math.max(0, 1 - ((x - heart[0]) / 1.8) ** 2)
    const t = Math.min(1, Math.max(0, (y - base) / 0.3)) * Math.min(1, Math.max(0, (base + 4 - y) / 3)) * wide
    return [x, y - 0.4 * t * Math.max(0, 1 - (y - base) / 2), z + 1.8 * t]
  }
  const { mesh, parts } = rig(eyeAt(3, 1.2, 0.58), true, 0, undefined, nose)
  const all = [mesh, ...parts]
  for (const m of all) (m.material as THREE.Material).side = THREE.DoubleSide
  const ray = new THREE.Raycaster()
  const lift = ['mouthUpperUpLeft', 'mouthUpperUpRight', 'noseSneerLeft', 'noseSneerRight']
  for (const w of [0, 0.5]) {
    for (const m of all) for (const name of lift) if (m.morphTargetDictionary?.[name] !== undefined) m.morphTargetInfluences![m.morphTargetDictionary[name]] = w
    let [leaks, seen] = [0, 0]
    for (const tilt of [0, 0.25, 0.4, 0.6]) for (let x = -1.6; x <= 1.6; x += 0.4) for (let y = base - 0.3 + 0.8 * w; y < base + 1.2; y += 0.1) {
      const to = new THREE.Vector3(0, Math.sin(tilt), -Math.cos(tilt))
      ray.set(new THREE.Vector3(heart[0] + x, y, onHead([heart[0], base, 0])[2]).addScaledVector(to, -20), to)
      const hit = ray.intersectObjects(all, false)[0]
      if (!hit) continue
      seen++
      if (hit.object !== mesh) leaks++
    }
    ok(`nariz saliente: a boca não aparece por baixo dele (lábio erguido ${w})`, seen > 250 && leaks === 0, `${leaks}/${seen}`)
  }
}

// Bigode que pende sobre o lábio de baixo: a pele atrás dele fica, senão o interior aparece com a boca fechada.
{
  const lipY = ref(62)[1]
  const beard = ([x, y, z]: V3): V3 => {
    const wide = Math.min(1, Math.max(0, (heart[0] - 1.2 - x) / 0.5)) * Math.min(1, Math.max(0, (x - heart[0] + 4) / 0.5))
    const t = Math.min(1, Math.max(0, (y - lipY - 0.3) / 0.3)) * Math.min(1, Math.max(0, (lipY + 3 - y) / 2)) * wide
    return [x, y - 3 * t * Math.max(0, 1 - (y - lipY - 0.3) / 2), z + 1.6 * t]
  }
  const { mesh, parts } = rig(eyeAt(3, 1.2, 0.58), true, 0, undefined, beard)
  const all = [mesh, ...parts]
  for (const m of all) (m.material as THREE.Material).side = THREE.DoubleSide
  const ray = new THREE.Raycaster()
  let [leaks, seen] = [0, 0]
  for (let x = -2; x <= 0; x += 0.05) for (let y = lipY - 2; y < lipY; y += 0.05) {
    ray.set(new THREE.Vector3(heart[0] + x, y, 40), new THREE.Vector3(0, 0, -1))
    const hit = ray.intersectObjects(all, false)[0]
    if (!hit) continue
    seen++
    if (hit.object !== mesh) leaks++
  }
  ok('bigode sobre o lábio: de frente, a boca fechada não aparece por baixo dele', seen > 1000 && leaks < 0.02 * seen, `${leaks}/${seen}`)
}

// Molares de baixo no nível dos da frente: mais altos, amontoavam-se na risada vista de lado como uma presa torta.
{
  const teeth = rig(() => SKIN, true).parts.find((m) => m.name.endsWith('_teeth'))!
  const [at, open] = [teeth.geometry.getAttribute('position'), teeth.geometry.morphAttributes.position[teeth.morphTargetDictionary!.jawOpen]]
  let [middle, sides] = [-Infinity, -Infinity]
  for (let v = 0; v < at.count; v++) {
    if (open.getY(v) > -0.1) continue
    const x = Math.abs(at.getX(v) - heart[0])
    if (x < 0.5) middle = Math.max(middle, at.getY(v))
    if (x > 1.95 && x < 2.25) sides = Math.max(sides, at.getY(v))
  }
  ok('arcada de baixo desce para os lados', Number.isFinite(middle) && sides < middle - 0.4, { middle, sides })
}

// Queixo raso sobre pescoço recuado (dragão): visto de lado e de baixo, o forro da boca não sai por baixo dele.
{
  const under = ref(62)[1] - 2.2
  const { mesh, parts } = rig(() => SKIN, true, 0, undefined, ([x, y, z]) => [x, y, z - 7 * Math.min(1, Math.max(0, (under - y) / 0.4))])
  const all = [mesh, ...parts]
  for (const m of all) (m.material as THREE.Material).side = THREE.DoubleSide
  const ray = new THREE.Raycaster()
  for (const w of [0, 1]) {
    for (const m of all) if (m.morphTargetDictionary?.jawOpen !== undefined) m.morphTargetInfluences![m.morphTargetDictionary.jawOpen] = w
    let [leaks, seen] = [0, 0]
    for (let y = under - 5; y < under - 0.2 - 2 * w; y += 0.2) for (let z = 0; z < RZ; z += 0.2) {
      ray.set(new THREE.Vector3(heart[0] - 30, y, z), new THREE.Vector3(1, 0, 0))
      const hit = ray.intersectObjects(all, false)[0]
      seen++
      if (hit && hit.object !== mesh) leaks++
    }
    ok(`queixo raso: o forro não sai por baixo dele (boca ${w})`, leaks < 0.005 * seen, `${leaks}/${seen}`)
  }
}

// Boca marcada perto do queixo (barba, correção à mão): os dentes de baixo saíam pelo pescoço, com a boca fechada.
{
  const under = ref(62)[1] - 1.4
  const { mesh, parts } = rig(() => SKIN, true, 0, undefined, ([x, y, z]) => [x, y, z - 7 * Math.min(1, Math.max(0, (under - y) / 0.4))])
  const at = parts.find((m) => m.name.endsWith('_teeth'))!.geometry.getAttribute('position')
  const skin = front(mesh, 'jawOpen', 0)
  const out = Array.from({ length: at.count }, (_, v) => at.getZ(v) - skin(at.getX(v), at.getY(v))).filter((d) => d > 0)
  ok('boca marcada perto do queixo: os dentes não furam a pele embaixo dele', out.length === 0, `${out.length} de ${at.count}, até ${Math.max(...out)}`)
}

// Presa de meio-orc: sai de trás do lábio de baixo e passa pela frente do de cima. Vai inteira com a mandíbula.
{
  const [lipY, e] = [ref(62)[1], [marks(false).eyeLeft, marks(false).eyeRight]]
  const ORC: Rgb = [96, 122, 78]
  const isTusk = (x: number, y: number) => { const w = 0.38 * Math.min(1, (lipY + 1.2 - y) / 0.9); return y > lipY - 0.5 && w > 0 && Math.abs(Math.abs(x - heart[0]) - 1.6) < w }
  const { mesh } = rig((x, y, side) => { const c = e[side > 0 ? 0 : 1]; return isTusk(x + c[0], y + c[1]) ? [236, 226, 200] : ORC }, true, 0, undefined, ([x, y, z]) => [x, y, z + (isTusk(x, y) ? 0.5 : 0)])
  const [at, jaw] = [mesh.geometry.getAttribute('position'), mesh.geometry.morphAttributes.position[mesh.morphTargetDictionary!.jawOpen]]
  const fall = { ponta: [] as number[], pe: [] as number[], labio: [] as number[] }
  for (let v = 0; v < at.count; v++) {
    const [x, y] = [at.getX(v), at.getY(v)]
    if (at.getZ(v) < 0) continue
    if (isTusk(x, y)) { if (y > lipY + 0.6 && at.getZ(v) > 8.8) fall.ponta.push(jaw.getY(v)); else if (y < lipY - 0.3) fall.pe.push(jaw.getY(v)) }
    else if (Math.abs(x - heart[0]) < 0.8 && y > lipY + 0.5 && y < lipY + 1) fall.labio.push(jaw.getY(v))
  }
  const mean = (q: number[]) => q.reduce((a, b) => a + b, 0) / q.length
  const [tip, foot, lip] = [mean(fall.ponta), mean(fall.pe), mean(fall.labio)]
  ok('presa de meio-orc desce inteira com a mandíbula', tip < 0.8 * foot && foot < -0.3 && Math.abs(lip) < 0.2 * Math.abs(foot), { tip, foot, lip, n: [fall.ponta.length, fall.pe.length] })
}

// Boca de desenho sem vinco: o corte sai na linha pintada, não na marca do detector (0,8 acima dela).
{
  const drawn = ref(62)[1] - 0.8
  const eyeY = mid(ref(36), ref(39))[1]
  const { mesh } = rig((x, y) => (Math.abs(y + eyeY - drawn) < 0.12 ? [40, 24, 20] : eyeAt(4.2, 3.6, 1.2)(x, y)))
  const [q, d] = [mesh.geometry.getAttribute('position'), mesh.geometry.morphAttributes.position[mesh.morphTargetDictionary!.jawOpen]]
  // Maior salto do movimento entre alturas vizinhas, no meio da boca.
  const rows = Array.from({ length: q.count }, (_, v) => v).filter((v) => q.getZ(v) > 5 && near(q.getX(v), heart[0], 0.4) && near(q.getY(v), drawn, 1.2)).sort((a, b) => q.getY(b) - q.getY(a))
  const still = rows.filter((v) => d.getY(v) > -0.3).map((v) => q.getY(v))
  const cut = Math.min(...still)
  ok('boca de desenho: o corte segue a linha pintada', cut < drawn && cut > drawn - 0.35, { cut, drawn })
}

// Gola logo abaixo do queixo, separada dele por um sulco fundo: fica parada com a boca aberta.
{
  const chin = ref(8)[1]
  const { mesh } = rig(eyeAt(4.2, 3.6, 1.2), false, 0, (y) => 3 * Math.exp(-(((y - chin + 0.4) / 0.35) ** 2)))
  const [q, d] = [mesh.geometry.getAttribute('position'), mesh.geometry.morphAttributes.position[mesh.morphTargetDictionary!.jawOpen]]
  let [jaw, collar] = [0, 0]
  for (let v = 0; v < q.count; v++) {
    const go = Math.hypot(d.getX(v), d.getY(v), d.getZ(v))
    if (Math.abs(q.getX(v) - heart[0]) > 2 || q.getZ(v) < 0) continue
    if (near(q.getY(v), chin + 0.8, 0.3)) jaw = Math.max(jaw, go)
    if (q.getY(v) < chin - 1.1) collar = Math.max(collar, go)
  }
  ok('gola sob o queixo fica parada com a boca aberta', jaw > 0.8 && collar < 0.05 * jaw, { jaw, collar })
}

// ── Ave de bico aberto: a mandíbula não leva junto o peito que fica embaixo dela ──
{
  // Perfil (z, y): bico de cima, boca, bico de baixo, garganta, e o peito que avança sob o bico.
  const side: [number, number][] = [[-2, 1.2], [0, 1], [1.2, 0.2], [0, 0.15], [0, -0.15], [1, -0.2], [0.1, -0.4], [0, -0.75], [1, -0.85], [1.2, -2.5], [-2, -2.5]]
  const dense = side.flatMap(([z, y], i) => {
    const [z2, y2] = side[(i + 1) % side.length]
    const n = Math.ceil(Math.hypot(z2 - z, y2 - y) / 0.06)
    return Array.from({ length: n }, (_, k) => new THREE.Vector2(z + ((z2 - z) * k) / n, y + ((y2 - y) * k) / n))
  })
  const geo = new THREE.ExtrudeGeometry(new THREE.Shape(dense), { depth: 1, steps: 16, bevelEnabled: false }).translate(0, 0, -0.5).rotateY(-Math.PI / 2)
  const lm = { eyeLeft: [-0.5, 0.8, 0], eyeRight: [0.5, 0.8, 0], mouthLeft: [-0.5, 0, 0], mouthRight: [0.5, 0, 0], upperLip: [0, 0.2, 1.2], lowerLip: [0, -0.2, 1] } as FaceLandmarks
  const { geometry } = buildMuzzleRig(geo, muzzleFrame(lm)!, { gain: 1, mouth: true, eyes: false, mouthOptions: { beak: true } }, [lm.eyeLeft as V3, lm.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
  const [q, d] = [geometry.getAttribute('position'), geometry.morphAttributes.position.find((a) => a.name === 'jawOpen')!]
  const was = geo.getAttribute('position') // o repouso fecha o bico: cada parte se acha onde o modelo a trouxe
  let [bill, chest, throat, shut] = [0, 0, 0, -Infinity]
  for (let v = 0; v < was.count; v++) {
    const go = Math.hypot(d.getX(v), d.getY(v), d.getZ(v))
    if (was.getZ(v) > 0.9 && near(was.getY(v), -0.2, 0.05)) { bill = Math.max(bill, go); shut = Math.max(shut, q.getY(v)) }
    if (was.getZ(v) > 0.6 && was.getY(v) < -0.75) chest = Math.max(chest, go)
    if (was.getZ(v) >= 0 && was.getY(v) < -0.5) throat = Math.max(throat, go)
  }
  ok('ave: em repouso o bico de baixo encosta no de cima', near(shut, 0.18, 0.05), shut)
  ok('ave: o bico de baixo abre e o peito fica', bill > 0.3 && chest < 0.1 * bill, { bill, chest })
  ok('ave: a garganta quase não anda', throat < 0.1 * bill, { bill, throat })
  const smile = geometry.morphAttributes.position.find((a) => a.name === 'mouthSmileRight')!
  const curl = Math.max(...Array.from({ length: q.count }, (_, v) => (q.getX(v) > 0.4 && q.getZ(v) > 0.5 ? smile.getY(v) : 0)))
  ok('ave: o sorriso curva a linha do bico', curl > 0.1, curl)
  // Focinho com a mesma boca aberta (lobo): os dentes do modelo estão na mandíbula, e o sorriso tem de mostrá-los.
  const wolf = buildMuzzleRig(geo, muzzleFrame(lm)!, { gain: 1, mouth: true, eyes: false }, [lm.eyeLeft as V3, lm.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l').geometry
  const down = (name: string) => { const go = wolf.morphAttributes.position.find((a) => a.name === name)!; return Math.max(...Array.from({ length: was.count }, (_, v) => (was.getZ(v) > 0.9 && near(was.getY(v), -0.2, 0.05) ? -go.getY(v) : 0))) }
  const [grin, wide] = [down('mouthUpperUpLeft'), down('jawOpen')]
  ok('focinho que já vem de boca aberta: sorrir mostrando os dentes abre um pouco a mandíbula', grin > 0.2 * wide && grin < 0.6 * wide, [grin, wide])
}

// ── Focinho de boca fechada com a cabeça sentada no peito: o queixo desce e o peito fica ──
{
  const side: [number, number][] = [[-2, 1.2], [0, 1], [1.2, 0.2], [1.2, -0.15], [0.4, -0.35], [0.8, -0.5], [1, -2.5], [-2, -2.5]]
  const dense = side.flatMap(([z, y], i) => {
    const [z2, y2] = side[(i + 1) % side.length]
    const n = Math.ceil(Math.hypot(z2 - z, y2 - y) / 0.06)
    return Array.from({ length: n }, (_, k) => new THREE.Vector2(z + ((z2 - z) * k) / n, y + ((y2 - y) * k) / n))
  })
  const geo = new THREE.ExtrudeGeometry(new THREE.Shape(dense), { depth: 1, steps: 16, bevelEnabled: false }).translate(0, 0, -0.5).rotateY(-Math.PI / 2)
  const lm = { eyeLeft: [-0.5, 0.8, 0], eyeRight: [0.5, 0.8, 0], mouthLeft: [-0.5, 0, 0], mouthRight: [0.5, 0, 0], upperLip: [0, 0.02, 1.2], lowerLip: [0, -0.02, 1.2] } as FaceLandmarks
  const { geometry } = buildMuzzleRig(geo, muzzleFrame(lm)!, { gain: 1, mouth: true, eyes: false }, [lm.eyeLeft as V3, lm.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
  const [q, d] = [geometry.getAttribute('position'), geometry.morphAttributes.position.find((a) => a.name === 'jawOpen')!]
  let [chin, chest] = [0, 0]
  for (let v = 0; v < q.count; v++) {
    const go = Math.hypot(d.getX(v), d.getY(v), d.getZ(v))
    if (q.getZ(v) > 1.1 && near(q.getY(v), -0.13, 0.05)) chin = Math.max(chin, go)
    if (q.getZ(v) > 0.7 && q.getY(v) < -0.45 && Math.abs(q.getX(v)) < 0.3) chest = Math.max(chest, go)
  }
  ok('focinho sobre o peito: o queixo desce e o peito fica', chin > 0.3 && chest < 0.25 * chin, { chin, chest })
  // Sorriso visto de frente: só o canto, lá atrás, andava, e no draconato não se notava.
  const lift = (name: string, at: (x: number, y: number) => boolean) => {
    const m = geometry.morphAttributes.position.find((a) => a.name === name)!
    return Array.from({ length: q.count }, (_, v) => v).filter((v) => q.getZ(v) > 1.1 && at(q.getX(v), q.getY(v))).map((v) => m.getY(v))
  }
  const [above, below] = [lift('mouthSmileRight', (x, y) => x > 0.4 && y > 0 && y < 0.1), lift('mouthSmileRight', (x, y) => x > 0.4 && y < 0 && y > -0.1)]
  const middle = lift('mouthSmileRight', (x, y) => Math.abs(x) < 0.05 && Math.abs(y) < 0.1)
  ok('focinho: o sorriso ergue o lado da boca na frente, e o meio fica', Math.max(...above) > 0.17 && Math.max(...middle) < 0.03, [Math.max(...above), Math.max(...middle)])
  ok('focinho: o sorriso leva os dois beiços juntos, sem abrir fresta', below.length > 0 && Math.max(...above) - Math.max(...below) < 0.03, [Math.max(...above), Math.max(...below)])
  // Na borda do corte há um vértice de cada beiço no mesmo lugar; o de baixo é o que desce com a mandíbula.
  const go = (name: string, v: number) => geometry.morphAttributes.position.find((a) => a.name === name)!.getY(v)
  const spots = new Map<string, number[]>()
  for (let v = 0; v < q.count; v++) {
    const key = [q.getX(v), q.getY(v), q.getZ(v)].map((c) => c.toFixed(4)).join()
    spots.set(key, [...(spots.get(key) ?? []), v])
  }
  const pairs = [...spots.values()].map((s) => s.sort((a, b) => go('jawOpen', a) - go('jawOpen', b))).filter((s) => go('jawOpen', s[s.length - 1]) - go('jawOpen', s[0]) > 0.2)
  const slit = Math.max(...pairs.map((s) => Math.abs(['mouthSmileLeft', 'mouthSmileRight'].reduce((a, n) => a + go(n, s[s.length - 1]) - go(n, s[0]), 0))))
  ok('focinho: sorrindo de boca fechada, os beiços não se separam na borda do corte', pairs.length > 10 && slit < 0.001, [pairs.length, slit])
}

// ── Focinho com olhos: sem buraco no fundo da garganta, e a marca na borda do olho ainda acha o globo ──
{
  const head = new THREE.SphereGeometry(1, 120, 90).scale(0.6, 0.5, 1.5)
  const eye = (s: number) => new THREE.SphereGeometry(0.13, 40, 30).translate(0.42 * s, 0.34, 0.2)
  const geo = mergeGeometries([head, eye(-1), eye(1)])!
  const lm = (off: number) => ({ eyeLeft: [-0.42 - 0.09, 0.34 + 0.09 + off, 0.2], eyeRight: [0.42 + 0.09, 0.34 + 0.09, 0.2], mouthLeft: [-0.6, 0, 0], mouthRight: [0.6, 0, 0], upperLip: [0, 0.03, 1.5], lowerLip: [0, -0.03, 1.5] }) as unknown as FaceLandmarks
  const mount = (off: number) => { const m = lm(off); return buildMuzzleRig(geo, muzzleFrame(m)!, { gain: 1, mouth: true, eyes: true }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l') }
  const { geometry, mouth, eyes } = mount(0)
  ok('focinho: acha os dois globos', eyes === 2, eyes)
  ok('focinho: marca fora do meio do olho ainda acha o globo', mount(-0.13).eyes === 2, mount(-0.13).eyes)
  const skin = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial())
  const all = [skin, mouth!]
  for (const m of all) { m.updateMorphTargets(); m.morphTargetInfluences![m.morphTargetDictionary!.jawOpen] = 1 }
  const ray = new THREE.Raycaster()
  let [holes, seen] = [0, 0]
  for (const yaw of [-0.4, 0, 0.4]) for (let x = -0.4; x <= 0.4; x += 0.05) for (let y = -0.4; y <= 0.3; y += 0.05) {
    const to = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw))
    ray.set(new THREE.Vector3(x, y, 0.2).addScaledVector(to, -10), to)
    seen++
    if (!ray.intersectObjects(all, true).length) holes++
  }
  ok('focinho: de boca aberta não se vê através da cabeça', holes === 0, `${holes}/${seen}`)
  // Olho pintado numa pele que não é esfera (águia): um lado dela saía por cima da pálpebra fechada.
  const proud = eye(-1)
  const q = proud.getAttribute('position')
  for (let i = 0; i < q.count; i++) {
    const d = new THREE.Vector3().fromBufferAttribute(q, i).sub(new THREE.Vector3(-0.42, 0.34, 0.2))
    d.multiplyScalar(1 + 0.3 * Math.max(0, Math.min(1, (d.z / 0.13 - 0.25) / 0.3)))
    q.setXYZ(i, d.x - 0.42, d.y + 0.34, d.z + 0.2)
  }
  const paint = (g: THREE.BufferGeometry, r: number, k: number, b: number) => { const c = g.clone(); c.setAttribute('color', new THREE.BufferAttribute(new Float32Array(c.getAttribute('position').count * 3).map((_, i) => [r, k, b][i % 3]), 3)); return c }
  const face = mergeGeometries([paint(head, 0.7, 0.35, 0.05), paint(proud, 0.01, 0.01, 0.02), paint(eye(1), 0.01, 0.01, 0.02)])!
  const m = lm(0)
  const { lids, geometry: hide } = buildMuzzleRig(face, muzzleFrame(m)!, { gain: 1, mouth: true, eyes: true }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
  const cover = lids!
  ;(cover.material as THREE.Material).side = THREE.DoubleSide
  cover.morphTargetInfluences![cover.morphTargetDictionary!.eyeBlinkLeft] = 1
  const flesh = new THREE.Mesh(hide, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }))
  let [bare, tried] = [0, 0]
  for (let u = -0.6; u <= 0.75; u += 0.15) for (let v = -0.45; v <= 0.45; v += 0.15) {
    const out = new THREE.Vector3(-1, 1, 0).normalize().addScaledVector(new THREE.Vector3(0, 0, 1), u).addScaledVector(new THREE.Vector3(1, 1, 0).normalize(), v).normalize()
    ray.set(new THREE.Vector3(-0.42, 0.34, 0.2).addScaledVector(out, 2), out.clone().negate())
    const [a, b] = [ray.intersectObject(cover)[0], ray.intersectObject(flesh)[0]]
    tried++
    if (b && !(a && a.distance < b.distance)) bare++
  }
  ok('focinho: a pálpebra fechada passa por cima da pele do olho', bare === 0, `${bare}/${tried}`)
  // A cor está na textura da pele; a dos vértices é branca, menos na linha onde as duas se encontram.
  const px = (cover.material as THREE.MeshStandardMaterial).map!.image.data as Uint8Array
  const tones = Array.from({ length: px.length / 4 }, (_, i) => new THREE.Color().setRGB(px[i * 4] / 255, px[i * 4 + 1] / 255, 0, THREE.SRGBColorSpace)).map((q) => [q.r, q.g])
  ok('focinho: a pálpebra tem a cor da pele em volta', tones.every((q) => near(q[0], 0.7, 0.05) && near(q[1], 0.35, 0.05)), tones.find((q) => !near(q[0], 0.7, 0.05)))
}

// ── Réptil: sorriso sem "V", rosnado que não fura a bochecha, dentes de uma cor só com gengiva, pálpebra de baixo que sobe ──
{
  const [c, r] = [[0.42, 0.34, 0.2], 0.13]
  const ball = (x: number, y: number, z: number) => new THREE.SphereGeometry(r, 40, 30).translate(x, y, z)
  const geo = mergeGeometries([new THREE.SphereGeometry(1, 240, 180).scale(0.6, 0.5, 1.5), ball(-c[0], c[1], c[2]), ball(c[0], c[1], c[2])])!
  const m = { eyeLeft: [-0.42, 0.34, 0.33], eyeRight: [0.42, 0.34, 0.33], mouthLeft: [-0.6, 0, 0], mouthRight: [0.6, 0, 0], upperLip: [0, 0.03, 1.5], lowerLip: [0, -0.03, 1.5] } as unknown as FaceLandmarks
  const eyeOptions = CREATURE_PRESETS.find((p) => p.id === 'reptile')!.eye
  const { geometry, mouth, lids } = buildMuzzleRig(geo, muzzleFrame(m)!, { gain: 1, mouth: true, eyes: true, eyeOptions } as Parameters<typeof buildMuzzleRig>[2], [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
  const skin = geometry.getAttribute('position')
  const rise = (name: string, at: (x: number, y: number, z: number) => boolean) => {
    const d = geometry.morphAttributes.position.find((a) => a.name === name)!
    return Math.max(0, ...Array.from({ length: skin.count }, (_, v) => (at(skin.getX(v), skin.getY(v), skin.getZ(v)) ? d.getY(v) : 0)))
  }
  const line = (from: number, to: number) => rise('mouthSmileRight', (x, y, z) => x > from && x < to && Math.abs(y) < 0.03 && z > 0.3)
  ok('réptil: no sorriso o meio da boca fica reto e o canto sobe', line(0, 0.16) < 0.1 * line(0.4, 0.6), [line(0, 0.16), line(0.4, 0.6)])
  const [tip, cheek] = [rise('noseSneerRight', (x, y, z) => x > 0 && x < 0.2 && y > 0 && y < 0.05 && z > 1.3), rise('noseSneerRight', (_x, y, z) => y > 0 && y < 0.05 && z < 0.6)]
  ok('réptil: o rosnado ergue a ponta do focinho, e a bochecha fica', tip > 0.03 && cheek < 0.1 * tip, [tip, cheek])
  const g = (mouth as THREE.Mesh).geometry
  const [at, tone, normal] = [g.getAttribute('position'), g.getAttribute('color'), g.getAttribute('normal')]
  const teeth = Array.from({ length: at.count }, (_, i) => i).filter((i) => tone.getZ(i) > 0.5)
  // Luz vinda de cima e da frente, como no estúdio.
  const lit = (list: number[]) => list.reduce((a, i) => a + Math.max(0, 0.7 * normal.getY(i) + 0.7 * normal.getZ(i)), 0) / list.length
  const jaw = g.morphAttributes.position.find((a) => a.name === 'jawOpen')!
  const [up, down] = [teeth.filter((i) => !jaw.getY(i)), teeth.filter((i) => jaw.getY(i))]
  ok('réptil: dente de cima pega a mesma luz do de baixo', up.length > 50 && down.length > 50 && near(lit(up) / lit(down), 1, 0.15), [lit(up), lit(down)])
  const sneer = g.morphAttributes.position.find((a) => a.name === 'noseSneerRight')!
  ok('réptil: no rosnado o dente sobe menos que o beiço, e a gengiva aparece', near(Math.max(...teeth.map((i) => sneer.getY(i))) / tip, 0.5, 0.1), [Math.max(...teeth.map((i) => sneer.getY(i))), tip])
  // Na ponta do focinho, a gengiva passa por fora da raiz dos dentes.
  const front = (list: number[], y0: number, y1: number) => Math.max(-9, ...list.filter((i) => Math.abs(at.getX(i)) < 0.1 && at.getY(i) >= y0 && at.getY(i) <= y1).map((i) => at.getZ(i)))
  const pink = Array.from({ length: at.count }, (_, i) => i).filter((i) => tone.getZ(i) < 0.3 && tone.getX(i) > 0.12 && tone.getY(i) > 0.35 * tone.getX(i))
  ok('réptil: a gengiva cobre a raiz dos dentes', front(pink, -0.02, 0.02) > front(teeth, -0.01, 0.01), [front(pink, -0.02, 0.02), front(teeth, -0.01, 0.01)])
  // Pálpebras: quanto do olho cada uma fecha, e no riso só a de baixo anda.
  const [lid, names] = [lids!.geometry, lids!.morphTargetDictionary!]
  const ends = (name: string) => {
    const [q, d] = [lid.getAttribute('position'), lid.morphAttributes.position[names[name]]]
    return Array.from({ length: q.count }, (_, i) => i).filter((i) => d.getX(i) || d.getY(i) || d.getZ(i)).map((i) => [q.getY(i) - c[1], d.getY(i)])
  }
  const [fall, climb] = [Math.max(...ends('eyeBlinkRight').map((q) => -q[1])), Math.max(...ends('eyeBlinkRight').map((q) => q[1]))]
  ok('réptil: a pálpebra de baixo fecha pelo menos metade do olho', climb > 0.9 * fall, [climb, fall])
  const squint = ends('eyeSquintRight')
  ok('réptil: rindo, só a pálpebra de baixo sobe, sem sobra em cima do olho', squint.length > 0 && Math.max(...squint.map((q) => -q[1])) < 0.02 * fall, squint.length)
}

// ── Pescoço logo abaixo do queixo: parado, ele atravessava o assoalho da boca aberta (lagarto) ──
{
  // Perfil: focinho curto por baixo e o pescoço vem logo atrás do queixo, para a frente.
  const side: [number, number][] = [[-2, 1.2], [0, 1], [1.2, 0.2], [1.2, -0.12], [0.35, -0.18], [0.75, -0.4], [0.85, -2.5], [-2, -2.5]]
  const dense = side.flatMap(([z, y], i) => {
    const [z2, y2] = side[(i + 1) % side.length]
    const n = Math.ceil(Math.hypot(z2 - z, y2 - y) / 0.04)
    return Array.from({ length: n }, (_, k) => new THREE.Vector2(z + ((z2 - z) * k) / n, y + ((y2 - y) * k) / n))
  })
  const geo = new THREE.ExtrudeGeometry(new THREE.Shape(dense), { depth: 1, steps: 24, bevelEnabled: false }).translate(0, 0, -0.5).rotateY(-Math.PI / 2)
  const lm = { eyeLeft: [-0.5, 0.8, 0], eyeRight: [0.5, 0.8, 0], mouthLeft: [-0.5, 0, 0], mouthRight: [0.5, 0, 0], upperLip: [0, 0.02, 1.2], lowerLip: [0, -0.02, 1.2] } as FaceLandmarks
  const { geometry, mouth } = buildMuzzleRig(geo, muzzleFrame(lm)!, { gain: 1, mouth: true, eyes: false }, [lm.eyeLeft as V3, lm.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
  const opened = (g: THREE.BufferGeometry) => {
    const [q, d] = [g.getAttribute('position'), g.morphAttributes.position.find((a) => a.name === 'jawOpen')!]
    const pos = Float32Array.from({ length: q.count * 3 }, (_, i) => q.array[i] + d.array[i])
    return new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3)).setIndex(g.index ? [...g.index.array] : Array.from({ length: q.count }, (_, i) => i)), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
  }
  const [skin, inside] = [opened(geometry), opened((mouth as THREE.Mesh).geometry)]
  skin.updateMatrixWorld(true); inside.updateMatrixWorld(true)
  let [bad, all] = [0, 0]
  const eye = new THREE.Vector3(0, 0, 6)
  for (let x = -0.3; x <= 0.3; x += 0.05) for (let y = -0.55; y <= -0.05; y += 0.025) {
    const ray = new THREE.Raycaster(eye, new THREE.Vector3(x, y, 0.6).sub(eye).normalize())
    const [s, i] = [ray.intersectObject(skin)[0]?.distance ?? 99, ray.intersectObject(inside)[0]?.distance ?? 99]
    if (i > 90) continue
    // O beiço e o queixo passam na frente do interior; o que está atrás da boca, não.
    const z = 6 - Math.min(s, i)
    if (z > 0.8) continue
    all++
    if (s < i) bad++
  }
  ok('focinho: o pescoço não atravessa o assoalho da boca aberta', all > 20 && bad === 0, [bad, all])
}

// ── Focinho: a marca de um olho caiu numa bola da sobrancelha, virada para a frente ──
{
  const [c, r] = [[0.42, 0.34, 0.2], 0.13]
  const ball = (x: number, y: number, z: number) => new THREE.SphereGeometry(r, 40, 30).translate(x, y, z)
  const geo = mergeGeometries([new THREE.SphereGeometry(1, 120, 90).scale(0.6, 0.5, 1.5), ball(-c[0], c[1], c[2]), ball(c[0], c[1], c[2]), ball(0.4, 0.56, 0.4)])!
  const m = { eyeLeft: [-0.42 - 0.12, 0.34 + 0.05, 0.2], eyeRight: [0.4, 0.56, 0.4 + r], mouthLeft: [-0.6, 0, 0], mouthRight: [0.6, 0, 0], upperLip: [0, 0.03, 1.5], lowerLip: [0, -0.03, 1.5] } as unknown as FaceLandmarks
  const { lids } = buildMuzzleRig(geo, muzzleFrame(m)!, { gain: 1, mouth: false, eyes: true }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
  const [at, d] = [lids!.geometry.getAttribute('position'), lids!.geometry.morphAttributes.position[lids!.morphTargetDictionary!.eyeBlinkRight]]
  let far = 0
  for (let i = 0; i < at.count; i++) if (d.getX(i) || d.getY(i) || d.getZ(i)) far = Math.max(far, Math.hypot(...c.map((q, k) => at.getComponent(i, k) + d.getComponent(i, k) - q)))
  ok('focinho: a pálpebra vai para o olho espelhado, e não para a sobrancelha', far > 0 && far < 1.4 * r, far)
}

// ── Prateleira do bigode: a parte de baixo dele, da ponta até o lábio, é rosto e não dobra do lábio (gnomo) ──
{
  const lipY = ref(62)[1]
  for (const deep of [1, 1.3]) {
    const shelf = ([x, y, z]: V3): V3 => {
      const t = Math.min(1, Math.max(0, (y - lipY - 0.05) / 0.1)) * Math.min(1, Math.max(0, (lipY + 3 - y) / 2)) * Math.min(1, Math.max(0, (4 - Math.abs(x - heart[0])) / 0.5))
      return [x, y, z + deep * t]
    }
    const { mesh, parts } = rig(eyeAt(3, 1.2, 0.58), true, 0, undefined, shelf)
    const all = [mesh, ...parts]
    for (const m of all) (m.material as THREE.Material).side = THREE.DoubleSide
    const ray = new THREE.Raycaster()
    let [leaks, seen] = [0, 0]
    for (let x = -1.8; x <= 1.8; x += 0.15) for (let y = lipY - 0.6; y < lipY + 0.8; y += 0.04) {
      ray.set(new THREE.Vector3(heart[0] + x, y, 40), new THREE.Vector3(0, 0, -1))
      const hit = ray.intersectObjects(all, false)[0]
      if (!hit) continue
      seen++
      if (hit.object !== mesh) leaks++
    }
    ok(`prateleira do bigode (${deep}): de frente, a boca fechada não aparece rasgada`, seen > 700 && leaks < 0.01 * seen, `${leaks}/${seen}`)
  }
}

// ── Focinho curto é focinho; boca funda atrás do bigode, não ──
{
  const at = (tip: number) => muzzleFrame({ eyeLeft: [-0.4, 0.8, 0], eyeRight: [0.4, 0.8, 0], mouthLeft: [-0.5, 0, 0], mouthRight: [0.5, 0, 0], upperLip: [0, 0.03, tip], lowerLip: [0, -0.03, tip] } as unknown as FaceLandmarks)
  ok('focinho curto (lagarto) usa a boca de bicho; gente e gato, não', !!at(0.52) && !at(0.39))
  ok('lábios fundos atrás do bigode não viram focinho', !at(-0.6))
  ok('modelo com os lados trocados ainda tem focinho', !!at(-1))
  // Dragão-barbudo com os cantos marcados à mão: a boca é mais larga que a distância entre os olhos.
  const wide = { eyeLeft: [-0.31, 0.47, 0.56], eyeRight: [0.29, 0.47, 0.56], mouthLeft: [-0.45, 0.225, 0.54], mouthRight: [0.45, 0.225, 0.52], upperLip: [0, 0.34, 0.9], lowerLip: [0.01, 0.31, 0.9] } as unknown as FaceLandmarks
  ok('lagarto de boca larga marcado à mão usa a boca de bicho; gente de boca larga, não', !!muzzleFrame(wide, true) && !muzzleFrame(wide))
  const guess = (y: number) => ({ p: { y } })
  const votes = [guess(-0.53), guess(-0.54), guess(-0.39), guess(-0.41)]
  ok('canto da boca: a dobra do papo não vota, e só fica se não há outro', aboveFold(votes, -0.23, 1).length === 2 && aboveFold(votes.slice(0, 2), -0.23, 1).length === 2)
}

// ── Pálpebra de bicho: a pele em volta do olho continua nela, sem trazer a cor do vizinho ──
{
  const [c, r] = [[0.42, 0.34, 0.2], 0.13]
  const m = { eyeLeft: [-0.51, 0.43, 0.2], eyeRight: [0.51, 0.43, 0.2], mouthLeft: [-0.6, 0, 0], mouthRight: [0.6, 0, 0], upperLip: [0, 0.03, 1.5], lowerLip: [0, -0.03, 1.5] } as unknown as FaceLandmarks
  const covers = (skin: (x: number, y: number, z: number) => Rgb, socket = false) => {
    const tint = (g: THREE.BufferGeometry) => { const q = g.getAttribute('position'); return g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: q.count }, (_, i) => skin(q.getX(i), q.getY(i), q.getZ(i))).flat(), 3)) }
    const ball = (s: number) => new THREE.SphereGeometry(r, 40, 30).translate(c[0] * s, c[1], c[2])
    // A pele que sobe em volta do olho, como numa órbita.
    const ridge = (s: number) => new THREE.TorusGeometry(0.2, 0.06, 24, 60).applyMatrix4(new THREE.Matrix4().lookAt(new THREE.Vector3(c[0] * s, c[1], 0), new THREE.Vector3(), new THREE.Vector3(0, 1, 0))).translate(c[0] * s, c[1], c[2])
    const geo = mergeGeometries([new THREE.SphereGeometry(1, 240, 180).scale(0.6, 0.5, 1.5), ball(-1), ball(1), ...(socket ? [ridge(-1), ridge(1)] : [])].map(tint))!
    const { lids } = buildMuzzleRig(geo, muzzleFrame(m)!, { gain: 1, mouth: false, eyes: true }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial({ vertexColors: true }), 'm', 'l')
    const tone = lids!.geometry.getAttribute('color')
    return tone ? Array.from({ length: tone.count }, (_, i) => [tone.getX(i), tone.getY(i), tone.getZ(i)]) : []
  }
  const scales = covers((_x, _y, z) => (Math.floor(z / 0.04) % 2 ? [0.3, 0.3, 0.3] : [0.1, 0.1, 0.1])).map((q) => q[0])
  ok('bicho: a pálpebra tem o desenho da pele, e não uma cor só', scales.filter((q) => q > 0.25).length > 50 && scales.filter((q) => q < 0.15).length > 50, scales.length)
  const mask = covers((x, y) => (Math.abs(x) - y < 0.24 ? [0.6, 0.3, 0.01] : [0.8, 0.8, 0.8]))
  ok('bicho: a pena branca além da pele amarela não entra na pálpebra', mask.length > 0 && mask.every((q) => q[2] < 0.35), [mask.length, mask.filter((q) => q[2] >= 0.35).length])
  // Ave e kobold: a beira do olho é um aro sem cor, ou o próprio globo. Só com ela o olho fechado parecia um buraco.
  const bird = covers((x, y, z) => (Math.hypot(Math.abs(x) - c[0], y - c[1], z - c[2]) < 0.135 ? [0.2, 0.2, 0.18] : [0.2, 0.11, 0.055]), true)
  const plume = bird.filter((q) => q[0] > 0.05 && q[0] > 2 * q[2]).length
  ok('ave: a pálpebra tem a cor da pena, e não a da beira do olho', plume > 0.4 * bird.length, [bird.length, plume])
  // Coruja: num olho a beira é a pena clara, no outro é o globo dourado. As duas pálpebras saem da mesma cor.
  const owl = covers((x, y, z) => { const near = Math.hypot(Math.abs(x) - c[0], y - c[1], z - c[2]) < 0.135; return near ? (x > 0 ? [0.12, 0.08, 0.01] : [0.6, 0.6, 0.6]) : [0.45, 0.44, 0.42] }, true)
  const gold = owl.filter((q) => q[2] < 0.4 * q[0]).length
  ok('coruja: nenhuma pálpebra fica da cor do globo', owl.length > 0 && gold < 0.1 * owl.length, [owl.length, gold])
}

// ── Pintura que parece olho grande e não é, e o olho da foto limpo da pele ──
{
  const drawnAs = (paint: (x: number, y: number) => Rgb) => rig(paint, true).parts.some((m) => /lids/.test(m.name))
  const [eye, brow] = [marks(true).eyeLeft, onHead(ref(19))]
  const rise = brow[1] - eye[1]
  const toon = eyeAt(4.2, 3.6, 1.2)
  ok('olho de desenho no lugar certo continua de desenho', drawnAs(toon))
  ok('mancha que sobe até a sobrancelha não é o olho', !drawnAs((x, y) => toon(x, y - (0.8 * rise - 1.8))), rise)
  // Pintura de guerra: a mancha escura em volta da íris, sem branco nenhum.
  ok('mancha de tinta mais escura que a pele não é o olho', !drawnAs((x, y) => { const q = toon(x, y); return q[0] === 245 ? [120, 60, 70] : q }))
  // Branco que a textura tingiu de pele, e a pupila perdida.
  const own = (white: Rgb, r = 0.95, shade = (_x: number) => 1, iris = 0.55) => {
    const face = rig((x, y) => { const d = Math.hypot(x, y); return d < iris && Math.abs(y) < 0.55 ? [92, 70, 52] : (x / 1.4) ** 2 + (y / 0.55) ** 2 < 1 ? white.map((q) => q * shade(x)) as Rgb : [190, 130, 100] }, true)
    const m = face.parts.find((o) => o.name.endsWith('Left_painted'))
    if (!m) return null
    const [q, tone, base] = [m.geometry.getAttribute('position'), m.geometry.getAttribute('color'), (m.material as THREE.MeshStandardMaterial).color]
    const at = (r: number) => { let best = 0; const off = (v: number) => Math.hypot(q.getX(v) - eye[0] - r, q.getY(v) - eye[1]) + (q.getZ(v) < 0 ? 99 : 0); for (let v = 1; v < q.count; v++) if (off(v) < off(best)) best = v; const c = new THREE.Color(tone.getX(best) * base.r, tone.getY(best) * base.g, tone.getZ(best) * base.b).convertLinearToSRGB(); return [c.r, c.g, c.b].map((x) => Math.round(x * 255)) }
    return at(r)
  }
  const tinted = own([222, 176, 150])
  ok('branco tingido de pele volta ao neutro', !!tinted && tinted[0] - tinted[2] < 45, tinted)
  const yellow = own([205, 185, 100])
  ok('olho amarelo de criatura continua amarelo', !!yellow && yellow[0] - yellow[2] > 95, yellow)
  // Olho fundo: o branco pintado escurece para o canto; o que a pálpebra esconde continua dali, sem saltar num fio claro.
  const deep = [0.8, 0.9].map((r) => own([215, 212, 205], r, (x) => 1 - 0.6 * Math.min(1, Math.max(0, (Math.abs(x) - 0.4) / 0.3)), 0.3))
  ok('branco na sombra: a beira do olho não fica mais clara que ele', !!deep[0] && !!deep[1] && deep[1][0] < 1.3 * deep[0][0], deep)
  const low = (mouth: number) => tooLow({ eyeLeft: [-1, 0, 0], eyeRight: [1, 0, 0], upperLip: [0, -mouth + 0.1, 0], lowerLip: [0, -mouth - 0.1, 0] } as unknown as FaceLandmarks)
  ok('boca lida na roupa não vale; a de rosto comprido, sim', low(5.1) && !low(4.4))
}

// ── Réptil: o anel escuro em volta do olho não é olho, e a pálpebra não cobre meia cara ──
// O segundo é o de olho grande e junto: o globo estimado cresce, e só a distância entre os olhos ainda pega o anel.
for (const [what, c, r, ring, e] of [['anel escuro em volta do olho', [0.42, 0.34, 0.2], 0.13, 0.3, 0.09], ['anel escuro em volta de olho grande', [0.32, 0.4, 0.2], 0.2, 0.31, 0.1]] as const) {
  const head = new THREE.SphereGeometry(1, 240, 180).scale(0.6, 0.5, 1.5)
  const tint = (g: THREE.BufferGeometry, dark: (x: number, y: number, z: number) => boolean) => {
    const q = g.getAttribute('position')
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: q.count }, (_, i) => (dark(q.getX(i), q.getY(i), q.getZ(i)) ? [0.01, 0.01, 0.02] : [0.3, 0.35, 0.1])).flat(), 3))
    return g
  }
  const ball = (s: number) => tint(new THREE.SphereGeometry(r, 40, 30).translate(c[0] * s, c[1], c[2]), () => true)
  const geo = mergeGeometries([tint(head, (x, y, z) => Math.hypot(Math.abs(x) - c[0], y - c[1], z - c[2]) < ring), ball(-1), ball(1)])!
  const m = { eyeLeft: [-c[0] - e, c[1] + e, c[2]], eyeRight: [c[0] + e, c[1] + e, c[2]], mouthLeft: [-0.6, 0, 0], mouthRight: [0.6, 0, 0], upperLip: [0, 0.03, 1.5], lowerLip: [0, -0.03, 1.5] } as unknown as FaceLandmarks
  const { lids } = buildMuzzleRig(geo, muzzleFrame(m)!, { gain: 1, mouth: false, eyes: true }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial({ vertexColors: true }), 'm', 'l')
  const q = lids!.geometry.getAttribute('position')
  let far = 0
  for (let i = 0; i < q.count; i++) far = Math.max(far, Math.hypot(Math.abs(q.getX(i)) - c[0], q.getY(i) - c[1], q.getZ(i) - c[2]))
  ok(`focinho: ${what} não vira pálpebra`, far < 1.7 * r, far / r)
}

// ── Kobold: a pupila em fenda corta a mancha amarela, e a pálpebra tem de cobrir o olho inteiro ──
{
  const [c, r, e] = [[0.42, 0.34, 0.2], 0.13, 0.09]
  const tint = (g: THREE.BufferGeometry, tone: (z: number) => V3) => {
    const q = g.getAttribute('position')
    return g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: q.count }, (_, i) => tone(q.getZ(i))).flat(), 3))
  }
  const ball = (s: number) => tint(new THREE.SphereGeometry(r, 80, 60).translate(c[0] * s, c[1], c[2]), (z) => (z > c[2] + 0.02 ? [0.01, 0.01, 0.02] : [0.7, 0.6, 0.02]))
  const geo = mergeGeometries([tint(new THREE.SphereGeometry(1, 240, 180).scale(0.6, 0.5, 1.5), () => [0.3, 0.12, 0.05]), ball(-1), ball(1)])!
  const m = { eyeLeft: [-c[0] - e, c[1] + e, c[2]], eyeRight: [c[0] + e, c[1] + e, c[2]], mouthLeft: [-0.6, 0, 0], mouthRight: [0.6, 0, 0], upperLip: [0, 0.03, 1.5], lowerLip: [0, -0.03, 1.5] } as unknown as FaceLandmarks
  const { lids } = buildMuzzleRig(geo, muzzleFrame(m)!, { gain: 1, mouth: false, eyes: true }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial({ vertexColors: true }), 'm', 'l')
  const [at, d] = [lids!.geometry.getAttribute('position'), lids!.geometry.morphAttributes.position[lids!.morphTargetDictionary!.eyeBlinkRight]]
  // O lado da frente do olho, depois da pupila.
  const front = c.map((q, k) => q + r * [0.5, 0.5, 0.7][k])
  let close = Infinity
  for (let i = 0; i < at.count; i++) close = Math.min(close, Math.hypot(...front.map((q, k) => at.getComponent(i, k) + d.getComponent(i, k) - q)))
  ok('focinho: pupila em fenda, e a pálpebra ainda cobre o olho inteiro', close < 0.25 * r, close / r)
}

// ── Draconato: a íris viva é só um pedaço do globo esculpido; a pálpebra cobria a íris e deixava o resto do olho aberto ──
{
  // Modelo com textura de verdade: o Node não tem tela, e aqui a "imagem" é uma fileira de cores lisas.
  const own = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas
  const inks: Rgb[] = [[96, 60, 30], [240, 150, 10], [8, 8, 10], [70, 45, 22]]
  ;(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = class {
    getContext() { return { drawImage() {}, getImageData: (_x: number, _y: number, S: number) => ({ data: Uint8ClampedArray.from({ length: S * S * 4 }, (_, i) => [...inks[Math.floor(((i >> 2) % S) / S * inks.length)], 255][i % 4]) }) } }
  }
  const [c, r] = [[0.42, 0.34, 0.2], 0.13]
  const ink = (g: THREE.BufferGeometry, which: (p: THREE.Vector3) => number) => {
    const q = g.getAttribute('position')
    return g.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: q.count }, (_, i) => [(which(new THREE.Vector3().fromBufferAttribute(q, i)) + 0.5) / inks.length, 0.5]).flat(), 2))
  }
  const look = (s: number) => new THREE.Vector3(0.5 * s, 0.5, 0.7).normalize()
  const ball = (s: number) => ink(new THREE.SphereGeometry(r, 160, 120).translate(c[0] * s, c[1], c[2]), (p) => {
    const d = p.sub(new THREE.Vector3(c[0] * s, c[1], c[2])).normalize()
    const iris = look(s).add(new THREE.Vector3(-0.25 * s, 0, 0.15)).normalize()
    return d.angleTo(iris) < 0.12 ? 2 : d.angleTo(iris) < 0.42 ? 1 : 3
  })
  const geo = mergeGeometries([ink(new THREE.SphereGeometry(1, 240, 180).scale(0.6, 0.5, 1.5), () => 0), ball(-1), ball(1)])!
  const eyeOf = (s: number) => new THREE.Vector3(c[0] * s, c[1], c[2]).addScaledVector(look(s), r).toArray() as V3
  const m = { eyeLeft: eyeOf(-1), eyeRight: eyeOf(1), mouthLeft: [-0.6, 0, 0], mouthRight: [0.6, 0, 0], upperLip: [0, 0.03, 1.5], lowerLip: [0, -0.03, 1.5] } as unknown as FaceLandmarks
  const map = new THREE.Texture({ width: 4, height: 1 } as unknown as HTMLImageElement)
  const { lids, geometry } = buildMuzzleRig(geo, muzzleFrame(m)!, { gain: 1, mouth: false, eyes: true }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial({ map }), 'm', 'l')
  ;(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = own
  const [cover, flesh] = [lids!, new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }))]
  ;(cover.material as THREE.Material).side = THREE.DoubleSide
  for (const name of ['eyeBlinkLeft', 'eyeBlinkRight']) cover.morphTargetInfluences![cover.morphTargetDictionary![name]] = 1
  let [bare, tried] = [0, 0]
  for (const s of [-1, 1]) for (let turn = 0; turn < 12; turn++) for (const wide of [0, 0.25, 0.5]) {
    const side = new THREE.Vector3(0, 1, 0).cross(look(s)).normalize().applyAxisAngle(look(s), (turn * Math.PI) / 6)
    const out = look(s).multiplyScalar(Math.cos(wide)).addScaledVector(side, Math.sin(wide))
    const ray = new THREE.Raycaster(new THREE.Vector3(c[0] * s, c[1], c[2]).addScaledVector(out, 1), out.clone().negate())
    const [a, b] = [ray.intersectObject(cover)[0], ray.intersectObject(flesh)[0]]
    tried++
    if (b && !(a && a.distance < b.distance)) bare++
  }
  ok('draconato: a pálpebra fechada cobre o olho esculpido inteiro, e não só a íris', bare === 0, `${bare}/${tried}`)
  // A cor é a da pele em volta: nada do amarelo da íris na pálpebra.
  const [px, at] = [(cover.material as THREE.MeshStandardMaterial).map!.image as { data: Uint8Array; width: number; height: number }, cover.geometry.getAttribute('uv')]
  const gold = Math.max(...Array.from({ length: at.count }, (_, v) => { const k = (Math.min(px.height - 1, Math.floor(at.getY(v) * px.height)) * px.width + Math.min(px.width - 1, Math.floor(at.getX(v) * px.width))) * 4; return px.data[k] }))
  ok('draconato: a pálpebra não leva o amarelo da íris', gold < 130, gold)
}

// ── Ave: o olho é um círculo, e a íris pintada passa do globo esculpido; o aro dela ficava de fora com o olho fechado (coruja) ──
{
  const disc = (x0: number, y0: number, r: number, inner: V3, outer: (x: number, y: number) => V3): Spot[] => Array.from({ length: 61 * 61 }, (_, k) => {
    const [x, y] = [(k % 61 - 30) / 100, (Math.floor(k / 61) - 30) / 100]
    const d = Math.hypot(x - x0, y - y0)
    return { x, y, tone: r && d < 0.07 ? [5, 0, 0] : d < r ? inner : outer(x, y) }
  })
  const [amber, down]: V3[] = [[60, 10, 45], [70, 2, 8]]
  const both = [disc(-0.04, -0.06, 0.17, amber, () => down), disc(0.06, 0, 0.17, amber, () => down)]
  const rim = roundEyes(both, 1)
  ok('olho de ave: acha o círculo da íris, no mesmo tamanho nos dois', !!rim && near(rim.r, 0.17, 0.015) && near(rim.at[0][0], -0.04, 0.021) && near(rim.at[0][1], -0.06, 0.021) && near(rim.at[1][0], 0.06, 0.021), rim)
  ok('olho de ave: sem mudança de cor em volta (corvo) não há círculo', !roundEyes([0, 1].map(() => disc(0, 0, 0.17, [8, 0, 0], () => [12, 0, 0])), 1))
  // Mancha de um lado só (pena escura ao lado do olho) não é um olho maior.
  const big = (tone: V3) => [0, 1].map(() => Array.from({ length: 91 * 91 }, (_, k): Spot => { const [x, y] = [(k % 91 - 45) / 100, (Math.floor(k / 91) - 45) / 100]; return { x, y, tone: Math.hypot(x, y - 0.06) < 0.24 ? tone : [92, 0, 5] } }))
  const cartoon = roundEyes(big([45, 0, -20]), 1, true)
  ok('olhão de desenho: acha o círculo grande; ave não aceita olho desse tamanho', !!cartoon && near(cartoon.r, 0.24, 0.021) && near(cartoon.at[0][1], 0.06, 0.03) && !roundEyes(big([45, 0, -20]), 1), cartoon)
  ok('olhão de desenho: contorno fraco (leão, siamês) fica com o oval', !roundEyes(big([74, 0, 5]), 1, true))
  ok('olho de ave: mancha de pena num lado só não é olho', !roundEyes([0, 1].map(() => disc(0, 0, 0, down, (x) => (x > 0.1 ? [20, 0, 0] : down))), 1))
  // Raposa facetada: olho todo preto, com o risco do contorno saindo do canto, e o ponto do olho na beira dele.
  const black = (cx: number, cy: number, dark: (x: number, y: number) => boolean) => Array.from({ length: 91 * 91 }, (_, k): Spot => { const [x, y] = [(k % 91 - 45) / 100, (Math.floor(k / 91) - 45) / 100]; return { x, y, tone: dark(x - cx, y - cy) ? [6, 0, 2] : [70, 20, 40] } })
  const fox = blackEyes([black(-0.08, -0.05, (x, y) => Math.hypot(x, y) < 0.12 || (x < 0 && x > -0.18 && Math.abs(y) < 0.015)), black(0.08, -0.05, (x, y) => Math.hypot(x, y) < 0.12)], 1)
  ok('olho todo preto: o tamanho e o meio dele, sem o risco do canto', !!fox && near(fox.r, 0.12, 0.012) && near(fox.at[0][0], -0.08, 0.02) && near(fox.at[1][1], -0.05, 0.012), fox)
  ok('risco preto, pelo preto e a sombra funda em volta do olho (hiena) não são olho', !blackEyes([0, 1].map(() => black(0, 0, (x, y) => Math.hypot(x, y) < 0.16)), 1) && !blackEyes([0, 1].map(() => black(0, 0, (x, y) => Math.abs(y) < 0.04 && Math.abs(x) < 0.2)), 1) && !blackEyes([0, 1].map(() => black(0, 0, () => true)), 1))
  // A pálpebra da ave é lisa: pena clara de um lado, escura do outro, com riscos pretos do contorno do olho no meio.
  const plumes = (from = -Math.PI) => Array.from({ length: 81 * 81 }, (_, k) => {
    const [x, y] = [(k % 81 - 40) / 100, (Math.floor(k / 81) - 40) / 100]
    const tone: V3 = k % 9 === 0 ? [4, 0, 0] : x > 0 ? [70, 2, 8] : [58, 2, 8]
    return { x, y, tone, hue: new THREE.Color().setScalar(tone[0] / 100) }
  }).filter((q) => Math.atan2(q.y, q.x) >= from)
  const lidOf = ringTones(plumes(), 0.2)!
  const tones = Array.from({ length: 48 }, (_, k) => lidOf((k * Math.PI) / 24, 1).r)
  const step = Math.max(...tones.map((q, i) => Math.abs(q - tones[(i + 1) % 48])))
  ok('pálpebra de ave: sem os riscos do contorno, clara de um lado e escura do outro, sem degrau', Math.min(...tones) > 0.55 && near(lidOf(0, 1).r, 0.7, 0.02) && near(lidOf(Math.PI, 1).r, 0.58, 0.02) && step < 0.04, [Math.min(...tones), step])
  ok('pálpebra de ave: com pele à vista só num canto não inventa a cor', ringTones(plumes(Math.PI / 2), 0.2) === null)

  // Medidas dos modelos: do ponto do olho à pintura, em raios dela, e o raio de cada globo.
  ok('globos fora do olho: desiguais (crocodilo) ou bem longe (draconato de bronze)', globesMissed([1.07, 0.77], [0.11, 0.15]) && globesMissed([0.95, 1.2], [0.23, 0.22]))
  ok('globos do mesmo tamanho um pouco fora são os olhos (draconato); um certo basta (lagarto)', !globesMissed([1.05, 0.95], [0.21, 0.19]) && !globesMissed([0.2, 1.02], [0.26, 0.18]))
  ok('ovais que andaram para o mesmo lado seguiram a sombra (crocodilo); espelhados são os olhos (draconato de bronze)', !mirrored(-0.3, -0.3) && mirrored(-0.15, 0.3))

  const own = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas
  const inks: Rgb[] = [[190, 180, 165], [200, 140, 40], [8, 8, 10], [190, 180, 165]]
  ;(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = class {
    getContext() { return { drawImage() {}, getImageData: (_x: number, _y: number, S: number) => ({ data: Uint8ClampedArray.from({ length: S * S * 4 }, (_, i) => [...inks[Math.floor(((i >> 2) % S) / S * inks.length)], 255][i % 4]) }) } }
  }
  const [c, r, iris] = [[0.42, 0.34, 0.2], 0.13, 0.15]
  const look = (s: number) => new THREE.Vector3(0.5 * s, 0.5, 0.7).normalize()
  const eyeOf = (s: number) => new THREE.Vector3(c[0] * s, c[1], c[2]).addScaledVector(look(s), r)
  const aside = (p: THREE.Vector3, s: number) => p.clone().sub(eyeOf(s)).projectOnPlane(look(s)).length()
  const ink = (g: THREE.BufferGeometry) => {
    const q = g.getAttribute('position')
    return g.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: q.count }, (_, i) => {
      const p = new THREE.Vector3().fromBufferAttribute(q, i)
      const d = p.distanceTo(eyeOf(Math.sign(p.x) || 1)) < 0.3 ? aside(p, Math.sign(p.x) || 1) : 9
      return [((d < 0.05 ? 2 : d < iris ? 1 : 0) + 0.5) / inks.length, 0.5]
    }).flat(), 2))
  }
  const ball = (s: number) => ink(new THREE.SphereGeometry(r, 160, 120).translate(c[0] * s, c[1], c[2]))
  const geo = mergeGeometries([ink(new THREE.SphereGeometry(1, 240, 180).scale(0.6, 0.5, 1.5)), ball(-1), ball(1)])!
  const m = { eyeLeft: eyeOf(-1).toArray(), eyeRight: eyeOf(1).toArray(), mouthLeft: [-0.6, 0, 0], mouthRight: [0.6, 0, 0], upperLip: [0, 0.03, 1.5], lowerLip: [0, -0.03, 1.5] } as unknown as FaceLandmarks
  const map = new THREE.Texture({ width: 4, height: 1 } as unknown as HTMLImageElement)
  const { lids, geometry } = buildMuzzleRig(geo, muzzleFrame(m)!, { gain: 1, mouth: false, eyes: true, mouthOptions: { beak: true } }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial({ map }), 'm', 'l')
  ;(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = own
  const [cover, flesh] = [lids!, new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }))]
  ;(cover.material as THREE.Material).side = THREE.DoubleSide
  for (const name of ['eyeBlinkLeft', 'eyeBlinkRight']) cover.morphTargetInfluences![cover.morphTargetDictionary![name]] = 1
  let [bare, tried] = [0, 0]
  for (const s of [-1, 1]) for (let turn = 0; turn < 24; turn++) for (const away of [0, 0.4, 0.7, 0.9]) {
    const side = new THREE.Vector3(0, 1, 0).cross(look(s)).normalize().applyAxisAngle(look(s), (turn * Math.PI) / 12)
    const ray = new THREE.Raycaster(eyeOf(s).addScaledVector(look(s), 1).addScaledVector(side, away * iris), look(s).negate())
    const [a, b] = [ray.intersectObject(cover)[0], ray.intersectObject(flesh)[0]]
    tried++
    if (b && !(a && a.distance < b.distance)) bare++
  }
  ok('coruja: a pálpebra fechada cobre a íris inteira, também o aro pintado fora do globo', bare === 0, `${bare}/${tried}`)
}

// ── Bochecha redonda, mais larga que a boca (dragão de desenho): metade dela caía com a mandíbula, como uma prateleira ──
{
  const m = { eyeLeft: [-0.5, 0.6, 0.4], eyeRight: [0.5, 0.6, 0.4], mouthLeft: [-0.5, 0, 0], mouthRight: [0.5, 0, 0], upperLip: [0, 0.03, 0.62], lowerLip: [0, -0.03, 0.62] } as unknown as FaceLandmarks
  const drop = (wide: number) => {
    const geo = new THREE.SphereGeometry(1, 120, 90).scale(wide, 1, 0.95).translate(0, 0, -0.32).toNonIndexed()
    const { geometry, mouth } = buildMuzzleRig(geo, muzzleFrame(m)!, { gain: 1, mouth: true, eyes: false }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
    const [p, open] = [geometry.getAttribute('position'), geometry.morphAttributes.position.find((q) => q.name === 'jawOpen')!]
    const most = (from: number, to: number, low = 9, high = -9) => Math.max(0, ...Array.from({ length: p.count }, (_, i) => (Math.abs(p.getX(i)) >= from && Math.abs(p.getX(i)) < to && Math.abs(p.getY(i)) < low && p.getY(i) > high ? Math.hypot(open.getX(i), open.getY(i), open.getZ(i)) : 0)))
    let lining = 0
    mouth!.traverse((o) => {
      const g = (o as THREE.Mesh).geometry
      const move = g?.morphAttributes.position?.find((q) => q.name === 'jawOpen')
      if (move) for (let i = 0; i < move.count; i++) if (Math.abs(g.getAttribute('position').getX(i)) > 0.5) lining = Math.max(lining, Math.hypot(move.getX(i), move.getY(i), move.getZ(i)))
    })
    return { side: most(0.62, 9, 0.04), chin: most(0, 0.2), under: most(0.56, 9, 9, -0.6), lining }
  }
  const round = drop(1.2)
  ok('bochecha redonda: a de baixo do canto da boca também fica com a cara, e não pende em lascas', round.under < 0.05, round)
  ok('bochecha redonda: no canto o forro da boca não desce mais que a pele', round.lining < 0.05, round)
  ok('bochecha redonda não solta na altura da boca, e o queixo desce', round.side < 0.08 && round.chin > 0.15, round)
}

// ── Réptil de boca larga (kobold): a linha pintada segue pela lateral da cabeça, bem além dos cantos marcados de frente ──
{
  const at = (deg: number, y: number, r = 1): V3 => [r * Math.sin((deg * Math.PI) / 180), y, r * Math.cos((deg * Math.PI) / 180)]
  const geo = new THREE.CylinderGeometry(1, 1, 3, 180, 90, true).toNonIndexed()
  const q = geo.getAttribute('position')
  // Cada ponto da textura diz o seu ângulo e a sua altura.
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: q.count }, (_, i) => [Math.atan2(q.getX(i), q.getZ(i)), q.getY(i)]).flat(), 2))
  const marked = (deg: number) => ({ eyeLeft: at(-45, 0.6), eyeRight: at(45, 0.6), mouthLeft: at(-deg, 0.03), mouthRight: at(deg, 0), upperLip: at(0, 0.03), lowerLip: at(0, -0.03) } as unknown as FaceLandmarks)
  /** Linha escura que desce para os lados, com escamas e um vão curto entre elas logo abaixo do canto esquerdo. */
  const skin = (left: number, right: number) => (a: number, y: number): V3 => {
    const deg = (a * 180) / Math.PI
    const lip = Math.abs(y + Math.abs(deg) * 0.002) < 0.012 && deg > -left && deg < right
    const crack = Math.abs(y + 0.12) < 0.012 && deg < -28 && deg > -36
    return lip ? [50, 40, 40] : crack ? [30, 25, 25] : [150, 120, 90]
  }
  const turn = (p: V3) => (Math.atan2(p[0], p[2]) * 180) / Math.PI
  const long = mouthEnds(geo, marked(30), skin(80, 80))
  ok('réptil: os cantos da boca vão até o fim da linha pintada, na mesma altura dos dois lados', !!long && turn(long[0]) < -50 && turn(long[1]) > 50 && long.every((p) => Math.abs(p[1] + Math.abs(turn(p)) * 0.002) < 0.03), long)
  ok('réptil: linha que acaba no canto, ou que só segue de um lado, não mexe na boca', !mouthEnds(geo, marked(30), skin(34, 34)) && !mouthEnds(geo, marked(30), skin(34, 80)))
  ok('réptil: focinho comprido já mostra a boca inteira, e os cantos ficam', !mouthEnds(geo, { ...marked(30), upperLip: at(0, 0.03, 1.8), lowerLip: at(0, -0.03, 1.8) } as FaceLandmarks, skin(80, 80)))
  ok('réptil: cantos que já estão na lateral, e modelo sem textura, ficam como estão', !mouthEnds(geo, marked(75), skin(110, 110)) && !mouthEnds(geo, marked(30), null))
}

// ── Réptil: a boca larga mostra o forro até o canto; quase preto, parecia um rasgo na cara ──
{
  const m = { eyeLeft: [-0.5, 0.6, 0.4], eyeRight: [0.5, 0.6, 0.4], mouthLeft: [-0.5, 0, 0], mouthRight: [0.5, 0, 0], upperLip: [0, 0.03, 0.62], lowerLip: [0, -0.03, 0.62] } as unknown as FaceLandmarks
  const lining = (scaly: boolean, map: THREE.Texture | null = null) => {
    const geo = new THREE.SphereGeometry(1, 120, 90).scale(0.75, 1, 0.95).translate(0, 0, -0.32).toNonIndexed()
    const { mouth } = buildMuzzleRig(geo, muzzleFrame(m, scaly)!, { gain: 1, mouth: true, eyes: false, ...(scaly && { eyeOptions: { lowerLid: 0.6 } }) }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial({ map }), 'm', 'l')
    const found: THREE.BufferGeometry[] = []
    mouth!.traverse((o) => { if ((o as THREE.Mesh).geometry?.morphAttributes.position) found.push((o as THREE.Mesh).geometry) })
    return found
  }
  const wet = lining(true).find((g) => g.morphAttributes.color)
  const most = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | THREE.GLBufferAttribute) => Math.max(...(a as THREE.BufferAttribute).array)
  const lit = wet?.morphAttributes.color.map((a) => [a.name, most(a)] as const) ?? []
  ok('réptil: ao abrir a boca o forro clareia para carne, e em mais nenhum movimento', lit.some(([n, q]) => n === 'jawOpen' && q > 0.05) && lit.every(([n, q]) => n === 'jawOpen' || q === 0), lit)
  ok('réptil: cada movimento da boca tem a sua cor, na mesma ordem', !!wet && wet.morphAttributes.color.length === wet.morphAttributes.position.length && wet.morphAttributes.color.every((a, i) => a.name === wet.morphAttributes.position[i].name))
  // Pele verde: a borda de baixo sai verde da pele, e um pouco para dentro já é gengiva.
  const own = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas
  ;(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = class { getContext() { return { drawImage() {}, getImageData: (_x: number, _y: number, S: number) => ({ data: new Uint8ClampedArray(S * S * 4).map((_, i) => [60, 170, 60, 255][i % 4]) }) } } }
  const green = lining(true, new THREE.Texture({ width: 1, height: 1 } as unknown as HTMLImageElement)).find((g) => g.morphAttributes.color)
  ;(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = own
  const open = green?.morphAttributes.color.find((a) => a.name === 'jawOpen')
  const drop = green?.morphAttributes.position.find((a) => a.name === 'jawOpen')
  const [tones, at] = [green?.getAttribute('color'), green?.getAttribute('position')]
  const hue = (i: number) => [0, 1, 2].map((k) => tones!.getComponent(i, k) + open!.getComponent(i, k))
  // Os da mandíbula, na frente: do mais de fora para dentro.
  const front = at ? Array.from({ length: at.count }, (_, i) => i).filter((i) => Math.abs(at.getX(i)) < 0.1 && Math.abs(at.getY(i)) < 0.1 && Math.hypot(...[0, 1, 2].map((k) => drop!.getComponent(i, k))) > 0.1).sort((a, b) => at.getZ(b) - at.getZ(a)) : []
  const [edge, inner] = [front[0], front.find((i) => at!.getZ(i) < at!.getZ(front[0]) - 0.05)]
  ok('réptil: aberta a boca, o beiço de baixo é da cor da pele e só depois vem a gengiva', !!open && edge !== undefined && inner !== undefined && hue(edge)[1] > 2 * hue(edge)[0] && hue(inner)[0] > hue(inner)[1], open && [edge, inner].map((i) => i !== undefined && hue(i)))
  ok('quem não é réptil fica com o forro de sempre', lining(false).every((g) => !g.morphAttributes.color))
}

// ── Cara chata de bicho (leão, siamês, tigre): olho só pintado, da cor do pelo, e o sulco raso entre o focinho e o queixo ──
{
  const own = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas
  const inks: Rgb[] = [[96, 60, 30], [78, 49, 25]]
  ;(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = class {
    getContext() { return { drawImage() {}, getImageData: (_x: number, _y: number, S: number) => ({ data: Uint8ClampedArray.from({ length: S * S * 4 }, (_, i) => [...inks[Math.floor(((i >> 2) % S) / S * inks.length)], 255][i % 4]) }) } }
  }
  const eyes = [-0.4, 0.4].map((x) => new THREE.Vector3(x, 0.6, 0.6))
  // Testa plana e inclinada, sem nada redondo onde assentar um globo.
  const geo = new THREE.BoxGeometry(1.6, 1.2, 1.6, 60, 60, 60).translate(0, 0.4, -0.2).toNonIndexed()
  const q = geo.getAttribute('position')
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: q.count }, (_, i) => [(eyes.some((e) => e.distanceTo(new THREE.Vector3().fromBufferAttribute(q, i)) < 0.1) ? 1.5 : 0.5) / 2, 0.5]).flat(), 2))
  const m = { eyeLeft: eyes[0].toArray(), eyeRight: eyes[1].toArray(), mouthLeft: [-0.5, 0, 0], mouthRight: [0.5, 0, 0], upperLip: [0, 0.03, 0.62], lowerLip: [0, -0.03, 0.62] } as unknown as FaceLandmarks
  const map = new THREE.Texture({ width: 2, height: 1 } as unknown as HTMLImageElement)
  const { lids, geometry } = buildMuzzleRig(geo, muzzleFrame(m)!, { gain: 1, mouth: false, eyes: true }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial({ map }), 'm', 'l')
  ;(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = own
  const [cover, flesh] = [lids!, new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }))]
  ;(cover.material as THREE.Material).side = THREE.DoubleSide
  const covered = (w: number) => {
    for (const name of ['eyeBlinkLeft', 'eyeBlinkRight']) cover.morphTargetInfluences![cover.morphTargetDictionary![name]] = w
    const spots = eyes.flatMap((e) => Array.from({ length: 12 }, (_, k) => e.clone().add(new THREE.Vector3(0.08 * Math.cos(k * Math.PI / 6), 0.05 * Math.sin(k * Math.PI / 6), 1))))
    return spots.filter((from) => { const ray = new THREE.Raycaster(from, new THREE.Vector3(0, 0, -1)); const [a, b] = [ray.intersectObject(cover)[0], ray.intersectObject(flesh)[0]]; return a && (!b || a.distance < b.distance) }).length / spots.length
  }
  ok('olho pintado da cor do pelo: piscar cobre os dois, por fora da pele', covered(1) === 1, covered(1))

  // Perfil com um sulco: fundo (boca aberta, águia) ou raso (tigre).
  const rest = (deep: number) => {
    const side: [number, number][] = [[-1, 1], [0.6, 1], [1, 0.15], [1 - deep, 0.13], [1 - deep, -0.13], [1, -0.15], [0.9, -0.6], [-1, -0.6]]
    const dense = side.flatMap(([z, y], i) => { const [z2, y2] = side[(i + 1) % side.length]; const n = Math.ceil(Math.hypot(z2 - z, y2 - y) / 0.04); return Array.from({ length: n }, (_, k) => new THREE.Vector2(z + ((z2 - z) * k) / n, y + ((y2 - y) * k) / n)) })
    const head = new THREE.ExtrudeGeometry(new THREE.Shape(dense), { depth: 1, steps: 16, bevelEnabled: false }).translate(0, 0, -0.5).rotateY(-Math.PI / 2)
    const lm = { eyeLeft: [-0.5, 0.8, 0], eyeRight: [0.5, 0.8, 0], mouthLeft: [-0.5, 0, 0], mouthRight: [0.5, 0, 0], upperLip: [0, 0.15, 1], lowerLip: [0, -0.15, 1] } as FaceLandmarks
    const built = buildMuzzleRig(head, muzzleFrame(lm)!, { gain: 1, mouth: true, eyes: false }, [lm.eyeLeft as V3, lm.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l').geometry.getAttribute('position')
    // Altura da ponta do queixo, a mais à frente dali.
    return Math.max(...Array.from({ length: built.count }, (_, v) => (built.getZ(v) > 0.93 && built.getY(v) < 0.1 ? built.getY(v) : -Infinity)))
  }
  ok('sulco raso não é boca aberta: o queixo fica onde estava', rest(0.12) < -0.1 && rest(0.45) > -0.1, [rest(0.12), rest(0.45)])
}

// ── Olho de réptil só pintado, com o brilho claro no alto, acima da íris: fechado, a pálpebra cobre também o brilho (dragão dourado) ──
{
  const own = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas
  const inks: Rgb[] = [[96, 60, 30], [190, 140, 20], [150, 146, 142], [14, 12, 10]]
  ;(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = class {
    getContext() { return { drawImage() {}, getImageData: (_x: number, _y: number, S: number) => ({ data: Uint8ClampedArray.from({ length: S * S * 4 }, (_, i) => [...inks[Math.floor(((i >> 2) % S) / S * inks.length)], 255][i % 4]) }) } }
  }
  const eyes = [-0.4, 0.4].map((x) => new THREE.Vector3(x, 0.6, 0.6))
  const geo = new THREE.BoxGeometry(1.6, 1.2, 1.6, 120, 120, 8).translate(0, 0.4, -0.2).toNonIndexed()
  const q = geo.getAttribute('position')
  // De baixo para cima: íris, brilho e a sombra da pálpebra. A pele dos lados tem a cor da íris, que assim não diz onde o olho acaba.
  const ink = (x: number, y: number) => (Math.hypot(x, y) < 0.07 || (Math.abs(Math.abs(x) - 0.2) < 0.07 && Math.abs(y) < 0.12) ? 1 : Math.abs(x) < 0.07 && y > 0 && y < 0.13 ? 2 : Math.abs(x) < 0.09 && y > 0 && y < 0.19 ? 3 : 0)
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: q.count }, (_, i) => { const e = eyes[q.getX(i) < 0 ? 0 : 1]; return [((q.getZ(i) > 0.59 ? ink(q.getX(i) - e.x, q.getY(i) - e.y) : 0) + 0.5) / inks.length, 0.5] }).flat(), 2))
  const m = { eyeLeft: eyes[0].toArray(), eyeRight: eyes[1].toArray(), mouthLeft: [-0.5, 0, 0], mouthRight: [0.5, 0, 0], upperLip: [0, 0.03, 0.62], lowerLip: [0, -0.03, 0.62] } as unknown as FaceLandmarks
  const map = new THREE.Texture({ width: inks.length, height: 1 } as unknown as HTMLImageElement)
  const { lids, geometry } = buildMuzzleRig(geo, muzzleFrame(m)!, { gain: 1, mouth: false, eyes: true, eyeOptions: { lowerLid: 0.6 } }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial({ map }), 'm', 'l')
  ;(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = own
  const flesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }))
  if (lids) (lids.material as THREE.Material).side = THREE.DoubleSide
  for (const name of ['eyeBlinkLeft', 'eyeBlinkRight']) if (lids) lids.morphTargetInfluences![lids.morphTargetDictionary![name]] = 1
  const spots = eyes.flatMap((e) => [0.1, 0.11, 0.12].flatMap((y) => [-0.03, 0, 0.03].map((x) => e.clone().add(new THREE.Vector3(x, y, 1)))))
  const covered = spots.filter((from) => { const ray = new THREE.Raycaster(from, new THREE.Vector3(0, 0, -1)); const [a, b] = [lids && ray.intersectObject(lids, false)[0], ray.intersectObject(flesh)[0]]; return a && (!b || a.distance < b.distance) }).length
  ok('réptil: o brilho pintado no alto do olho também some com o olho fechado', covered === spots.length, `${covered}/${spots.length}`)
}

// ── Pálpebra da cor da pele de cada olho: nem o aro verde do globo (kobold de D&D), nem a sombra do outro lado (lagarto), nem o espinho azul de cima (dragão vermelho) ──
{
  const own = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas
  const inks: Rgb[] = [[150, 60, 40], [200, 190, 20], [8, 8, 10], [110, 105, 15], [45, 18, 12], [30, 40, 150]]
  ;(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = class {
    getContext() { return { drawImage() {}, getImageData: (_x: number, _y: number, S: number) => ({ data: Uint8ClampedArray.from({ length: S * S * 4 }, (_, i) => [...inks[Math.floor(((i >> 2) % S) / S * inks.length)], 255][i % 4]) }) } }
  }
  const [c, r] = [[0.42, 0.34, 0.2], 0.13]
  const look = (s: number) => new THREE.Vector3(0.5 * s, 0.5, 0.7).normalize()
  const ink = (g: THREE.BufferGeometry, which: (p: THREE.Vector3) => number) => {
    const q = g.getAttribute('position')
    return g.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: q.count }, (_, i) => [(which(new THREE.Vector3().fromBufferAttribute(q, i)) + 0.5) / inks.length, 0.5]).flat(), 2))
  }
  /** Cor média (vermelho, verde, azul) da pálpebra fechada de cada olho. `skin`: tinta da pele naquele ponto, a tantos raios do olho. `part`: só esse pedaço, de 0 a 1 de um canto ao outro. */
  let shell: THREE.Mesh | null = null
  let body: THREE.BufferGeometry | null = null
  const lidTone = (skin: (far: number, p: THREE.Vector3) => number, scaly = false, part = [0, 1], facing?: V3) => {
    const ball = (s: number) => ink(new THREE.SphereGeometry(r, 160, 120).translate(c[0] * s, c[1], c[2]), (p) => {
      const d = p.sub(new THREE.Vector3(c[0] * s, c[1], c[2])).normalize()
      return Math.abs(d.x * 0.7 * s - d.z * 0.5) < 0.12 ? 2 : 1
    })
    const head = ink(new THREE.SphereGeometry(1, 480, 360).scale(0.6, 0.5, 1.5), (p) => skin(Math.hypot(Math.abs(p.x) - c[0], p.y - c[1], p.z - c[2]) / r, p))
    const eyeOf = (s: number) => new THREE.Vector3(c[0] * s, c[1], c[2]).addScaledVector(look(s), r).toArray() as V3
    const m = { eyeLeft: eyeOf(-1), eyeRight: eyeOf(1), mouthLeft: [-0.6, 0, 0], mouthRight: [0.6, 0, 0], upperLip: [0, 0.03, 1.5], lowerLip: [0, -0.03, 1.5] } as unknown as FaceLandmarks
    const whole = mergeGeometries([head, ball(-1), ball(1)])!
    if (facing) for (let i = 0; i < whole.attributes.normal.count; i++) whole.attributes.normal.setXYZ(i, ...facing)
    const { lids, geometry } = buildMuzzleRig(whole, muzzleFrame(m)!, { gain: 1, mouth: false, eyes: true, ...(scaly && { eyeOptions: { lowerLid: 0.6 } }) }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial({ map: new THREE.Texture({ width: 6, height: 1 } as unknown as HTMLImageElement) }), 'm', 'l')
    shell = lids
    body = geometry
    const px = (lids!.material as THREE.MeshStandardMaterial).map!.image as { data: Uint8Array; width: number; height: number }
    const at = lids!.geometry.getAttribute('uv')
    return [0, 1].map((e) => [0, 1, 2].map((k) => {
      const half = Array.from({ length: at.count / 2 }, (_, v) => v + (e * at.count) / 2).filter((v) => at.getX(v) * 2 - e >= part[0] && at.getX(v) * 2 - e <= part[1]).map((v) => px.data[(Math.min(px.height - 1, Math.floor(at.getY(v) * px.height)) * px.width + Math.min(px.width - 1, Math.floor(at.getX(v) * px.width))) * 4 + k])
      return half.reduce((sum, q) => sum + q, 0) / half.length
    }))
  }
  const ring = lidTone((far, p) => (far < 1.35 && p.x > 0 ? 3 : 0))
  const dusk = lidTone((far, p) => (far < 2.6 && p.x < 0 ? 4 : 0))
  const spike = lidTone((far, p) => (far > 1.25 && p.y > c[1] && Math.abs(Math.abs(p.x) - c[0]) < 0.03 ? 5 : 0))
  // Escama: a pele em volta é clara de um lado do olho e escura do outro (dragões), e a pálpebra acompanha.
  const split = (_: number, p: THREE.Vector3) => (Math.abs(p.x) > c[0] ? 4 : 0)
  const [one, other, flat] = [lidTone(split, true, [0, 0.42]), lidTone(split, true, [0.58, 1]), lidTone(() => 0, true)]
  const scaleRing = lidTone((far, p) => (far < 1.35 && p.x > 0 ? 3 : 0), true)
  // Com a luz de uma bola, a claridade quebrava na beira e a pálpebra fechada parecia um ovo encaixado na órbita (dragões).
  lidTone(() => 0, true, [0, 1], [0, -1, 0])
  const tilt = shell!.geometry.getAttribute('normal')
  const film = filmOf.get(shell!.geometry)
  const inside = [0, 1].map((e) => { const x = [...film?.film ?? []].flatMap((q, i, all) => (i % 3 === 0 && all[i + 2] === e ? [[q, Math.abs(film!.position[i])]] : [])); return x.length > 0 && Math.min(...x.filter((q) => q[0] > 0.9).map((q) => q[1])) > Math.max(...x.filter((q) => q[0] < 0.1).map((q) => q[1])) })
  const lidMesh = shell!
  wakeFilm(lidMesh)
  lidMesh.onBeforeRender(null as never, null as never, null as never, null as never, null as never, null as never)
  const idle = lidMesh.children.length
  // Olho fechado, visto de frente para ele: quanto do globo pintado ainda aparece na metade de baixo.
  const [cover, flesh] = [lidMesh, new THREE.Mesh(body!, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }))]
  ;(cover.material as THREE.Material).side = THREE.DoubleSide
  for (const name of ['eyeBlinkLeft', 'eyeBlinkRight']) cover.morphTargetInfluences![cover.morphTargetDictionary![name]] = 1
  let [bare, tried] = [0, 0]
  for (const s of [-1, 1]) for (let x = -12; x <= 12; x++) for (let y = -12; y < 0; y++) {
    const side = new THREE.Vector3(0, 1, 0).cross(look(s)).normalize()
    const from = new THREE.Vector3(c[0] * s, c[1], c[2]).addScaledVector(side, (x / 12) * r).addScaledVector(look(s).cross(side), (y / 12) * r).addScaledVector(look(s), 1)
    const ray = new THREE.Raycaster(from, look(s).negate())
    const [a, b] = [ray.intersectObject(cover, false)[0], ray.intersectObject(flesh)[0]]
    if (!b || Math.abs(b.point.distanceTo(new THREE.Vector3(c[0] * s, c[1], c[2])) - r) > 0.01 * r) continue
    tried++
    if (!(a && a.distance < b.distance)) bare++
  }
  const down = [...Array(275).keys()].map((i) => -tilt.getY(i)) // a folha de cima: 11 fileiras de 25, da beira para o encontro
  ;(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = own
  ok('réptil: a pálpebra é clara do lado da pele clara e escura do lado da escura', [0, 1].every((e) => Math.max(one[e][0], other[e][0]) > 1.4 * Math.min(one[e][0], other[e][0])), [one, other])
  ok('réptil: em pele de uma cor só, a pálpebra tem essa cor, sem o aro do globo', flat.every((q) => near(q[0], 150, 12)) && scaleRing[1][1] / scaleRing[1][0] < 0.45, [flat, scaleRing])
  ok('pálpebra: na beira a luz é a da pele vizinha, e no miolo é a do globo', down.slice(0, 25).every((q) => q > 0.6) && Math.min(...down.slice(137, 175)) < 0, [Math.min(...down.slice(0, 25)), Math.min(...down.slice(137, 175))])
  ok('réptil: com o olho fechado não sobra pintura do olho embaixo, nem no canto que passa do oval', tried > 100 && bare < 0.02 * tried, `${bare}/${tried}`)
  ok('membrana do olho: no réptil há uma em cada olho, e ela avança do canto de dentro para o de fora', inside.every(Boolean), inside)
  ok('membrana do olho: com o olho parado ela não está na cena, nem iria para o arquivo exportado', idle === 0, idle)
  ok('pálpebra: o aro da cor do globo não vira pele', ring[1][1] / ring[1][0] < 0.45, ring)
  ok('pálpebra: pele escura num olho só não escurece a do outro', dusk[1][0] > 0.9 * 150 && dusk[0][0] < 80, dusk)
  ok('pálpebra: espinho azul de cima não risca a pálpebra', spike.every((q) => q[2] / q[0] < 0.28), spike)
}

// ── Membrana do olho do réptil: passa numa piscada e nunca fica parada no meio do olho ──
{
  const play = (blinks: number[]) => { const s = { cover: 0, on: false, was: 0 }; return blinks.map((b) => { sweep(s, b, 1 / 60); return s.cover }) }
  const quick = play([0, 0.2, 0.5, 0.8, 1, 1, 1, 0.7, 0.4, 0.1, ...Array(20).fill(0)])
  ok('membrana do olho: cobre na piscada, ainda aparece com o olho abrindo e recolhe toda', Math.max(...quick) > 0.9 && quick[9] > 0.4 && quick.at(-1) === 0, quick.map((q) => +q.toFixed(2)))
  ok('membrana do olho: fechar devagar não a chama', Math.max(...play(Array.from({ length: 80 }, (_, i) => i / 79))) === 0)
  const held = play([0, 0.2, 0.45, ...Array(40).fill(0.45)])
  ok('membrana do olho: olho semicerrado de repente não a deixa parada', held.at(-1) === 0, held.at(-1))
}

// ── Pintura nítida de um lado e borrada do outro: o grão vem do lado bom (draconato vermelho) ──
{
  const head = new THREE.SphereGeometry(1, 96, 64)
  const side = (u: number, v: number) => -Math.cos(u * 2 * Math.PI) * Math.sin(v * Math.PI) // x da esfera em (u, v)
  const scales = (u: number, v: number) => (Math.floor(u * 128) + Math.floor(v * 64)) % 2 ? 190 : 70
  const paint = (blurred: boolean) => (u: number, v: number): V3 => { const q = blurred && side(u, 1 - v) < 0 ? 130 : scales(u, v); return [q, q, q] }
  const same = (x: number, y: number, z: number): V3 => [x, y, z]
  const grain = twinSkin(head, same, (p) => p[1] > 0.6, paint(true))
  const spread = (test: (x: number, y: number) => boolean) => {
    let [low, high] = [255, 0]
    for (let y = 100; y < 924; y += 3) for (let x = 0; x < 1024; x += 3) {
      const [u, v] = [(x + 0.5) / 1024, (y + 0.5) / 1024]
      if (!grain || !test(side(u, 1 - v), -Math.cos(v * Math.PI))) continue
      low = Math.min(low, grain.data[y * 1024 + x]); high = Math.max(high, grain.data[y * 1024 + x])
    }
    return high - low
  }
  const [dull, sharp, kept] = [spread((x, y) => x < -0.3 && Math.abs(y) < 0.4), spread((x) => x > 0.2), spread((x, y) => x < -0.3 && y > 0.75)]
  ok('escama: o lado borrado ganha o grão do lado nítido', dull > 60, dull)
  ok('escama: o lado nítido e o que é para pular ficam como estão', !!grain && sharp === 0 && kept === 0, [sharp, kept])
  const bent = head.clone()
  for (let i = 0; i < bent.attributes.position.count; i++) if (bent.attributes.position.getX(i) > 0) bent.attributes.position.setX(i, 1.25 * bent.attributes.position.getX(i))
  ok('escama: com um lado mais largo que o outro não se copia, que sairia riscado', twinSkin(bent, same, () => false, paint(true)) === null)
  ok('escama: com os dois lados nítidos não se empresta nada', twinSkin(head, same, () => false, paint(false)) === null)
  const skin = new THREE.Mesh(head, new THREE.MeshStandardMaterial({ map: new THREE.Texture() }))
  if (grain) grainOf.set(head, grain)
  finishHide(skin, { ...DEFAULT_RECIPE, presetId: 'reptile', landmarks: {} } as never)
  const shader = { uniforms: {} as Record<string, unknown>, vertexShader: '', fragmentShader: THREE.ShaderLib.standard.fragmentShader }
  skin.material.onBeforeCompile(shader as never, null as never)
  ok('escama: o grão emprestado entra na cor e no relevo', !!shader.uniforms.uGrain && (shader.fragmentShader.match(/texture2D\( ?uGrain/g) ?? []).length === 4, (shader.fragmentShader.match(/uGrain/g) ?? []).length)
}

// ── Minotauro: sem globo esculpido, a esfera assentava na bochecha e a pálpebra saía três vezes maior que o olho ──
{
  const geo = new THREE.SphereGeometry(1, 240, 180).scale(0.6, 0.5, 1.5)
  const side = (s: number): V3 => [0.48 * s, 0.25, 0.5]
  const m = { eyeLeft: side(-1), eyeRight: side(1), mouthLeft: [-0.6, 0, 0], mouthRight: [0.6, 0, 0], upperLip: [0, 0.03, 1.5], lowerLip: [0, -0.03, 1.5] } as unknown as FaceLandmarks
  const { lids } = buildMuzzleRig(geo, muzzleFrame(m)!, { gain: 1, mouth: false, eyes: true }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
  const wide = (name: string) => {
    const [at, d] = [lids!.geometry.getAttribute('position'), lids!.geometry.morphAttributes.position[lids!.morphTargetDictionary![name]]]
    let far = 0
    for (let i = 0; i < at.count; i++) if (d.getX(i) || d.getY(i) || d.getZ(i)) far = Math.max(far, Math.hypot(...side(name.endsWith('Left') ? -1 : 1).map((q, k) => at.getComponent(i, k) + d.getComponent(i, k) - q)))
    return far
  }
  const far = lids ? [wide('eyeBlinkLeft'), wide('eyeBlinkRight')] : []
  ok('focinho: olho que é só uma fenda ganha pálpebra do tamanho de um olho, nos dois lados', far.length === 2 && far.every((q) => q > 0.05 && q < 0.25), far)
}

// ── Lobo: focinho médio com o olho só pintado virava rosto de gente, e a pálpebra lida na beira da íris fechava dourada ──
// Hiena: um caroço da sobrancelha passava por globo, e a íris marrom, preta na metade de cima, fechava só embaixo.
// Coruja: com a pupila enorme, a procura da íris parava antes do dourado.
for (const what of ['lobo', 'lobo de contorno largo', 'hiena', 'coruja']) {
  const hyena = what === 'hiena'
  const side = (s: number): V3 => [0.3 * s, 0.25, 0.75 * Math.SQRT1_2]
  const lump = (s: number) => new THREE.SphereGeometry(0.04, 60, 40).translate(0.27 * s, 0.33, 0.47)
  const geo = mergeGeometries([new THREE.SphereGeometry(1, 360, 270).scale(0.6, 0.5, 0.75), ...(hyena ? [lump(-1), lump(1)] : [])])!
  const q = geo.getAttribute('position')
  const iris: number[] = []
  geo.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: q.count }, (_, i) => {
    const at = side(Math.sign(q.getX(i)) || 1)
    const far = Math.hypot(q.getX(i) - at[0], q.getY(i) - at[1], q.getZ(i) - at[2])
    if (far < (what === 'coruja' ? 0.11 : 0.06) && q.getX(i) > 0) iris.push(i)
    // Pupila, íris, o dourado dela na sombra, contorno preto e pelo cinza.
    if (what === 'coruja' && far < 0.11) return far < 0.08 ? [0.01, 0.01, 0.01] : [0.6, 0.3, 0.02]
    if (hyena && far < 0.05) return q.getY(i) > 0.255 ? [0.01, 0.01, 0.01] : [0.09, 0.03, 0.006]
    return far < 0.018 ? [0.01, 0.01, 0.01] : far < 0.05 ? [0.6, 0.3, 0.02] : far < 0.06 ? [0.2, 0.1, 0.007] : far < (what === 'lobo de contorno largo' ? 0.1 : 0.075) ? [0.01, 0.01, 0.01] : [0.2, 0.19, 0.18]
  }).flat(), 3))
  const m = { eyeLeft: side(-1), eyeRight: side(1), mouthLeft: [-0.6, 0, 0], mouthRight: [0.6, 0, 0], upperLip: [0, 0.03, 0.75], lowerLip: [0, -0.03, 0.75] } as unknown as FaceLandmarks
  const { lids, eyes } = buildMuzzleRig(geo, muzzleFrame(m)!, { gain: 1, mouth: false, eyes: true }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial({ vertexColors: true }), 'm', 'l')
  ok(`${what}, focinho médio de olho pintado: fica focinho e pisca dos dois lados`, eyes === 2 && !!lids, eyes)
  if (lids) {
    const [at, d, tone] = [lids.geometry.getAttribute('position'), lids.geometry.morphAttributes.position[lids.morphTargetDictionary!.eyeBlinkRight], lids.geometry.getAttribute('color')]
    const shut = Array.from({ length: at.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(at, i).add(new THREE.Vector3().fromBufferAttribute(d, i)))
    const bare = Math.max(...iris.map((i) => Math.min(...shut.map((p) => p.distanceTo(new THREE.Vector3().fromBufferAttribute(q, i))))))
    const gold = Math.max(...Array.from({ length: at.count }, (_, i) => tone.getX(i) / (tone.getZ(i) + 1e-3)))
    ok(`${what}, focinho médio de olho pintado: a pálpebra cobre a íris toda, na cor do pelo`, bare < 0.03 && gold < 2, [bare, gold])
    // A cor vem da pele abaixo do olho, em textura: nada do dourado, e o claro do pelo cinza.
    const px = (lids.material as THREE.MeshStandardMaterial).map?.image.data as Uint8Array | undefined
    const dots = Array.from({ length: (px?.length ?? 0) / 4 }, (_, i) => [px![i * 4], px![i * 4 + 2]])
    const [warm, light] = [Math.max(...dots.map(([a, b]) => a / (b + 1))), dots.reduce((sum, [a]) => sum + a, 0) / dots.length]
    ok(`${what}, focinho médio de olho pintado: a pálpebra leva a textura da pele logo abaixo do olho`, dots.length > 0 && warm < 1.5 && light > 40, [dots.length, warm, light])
    // Olho de contorno preto em pelo claro: sem o escuro do contorno, a pálpebra fechada parecia um olho branco.
    if (what === 'lobo de contorno largo') {
      const shade = Array.from({ length: tone.count }, (_, i) => tone.getX(i)).sort((x, y) => x - y)[tone.count >> 1]
      ok('lobo: o escuro do contorno do olho continua na pálpebra fechada', shade > 0.1 && shade < 0.7, shade)
    }
  }
}

// ── Minotauro: o focinho afina logo abaixo da boca, e o dente de cima furava o beiço de boca fechada ──
{
  const geo = new THREE.SphereGeometry(1, 240, 180).scale(0.6, 0.5, 1.5)
  const q = geo.getAttribute('position')
  const slim = (y: number) => 1 - 0.3 * Math.min(1, Math.max(0, -y / 0.06))
  for (let i = 0; i < q.count; i++) q.setXYZ(i, q.getX(i) * slim(q.getY(i)), q.getY(i), q.getZ(i) * slim(q.getY(i)))
  const m = { eyeLeft: [-0.48, 0.25, 0.5], eyeRight: [0.48, 0.25, 0.5], mouthLeft: [-0.6, 0, 0], mouthRight: [0.6, 0, 0], upperLip: [0, 0.03, 1.5], lowerLip: [0, -0.03, 1.5] } as unknown as FaceLandmarks
  const teeth = (kind?: 'flat') => {
    const { mouth } = buildMuzzleRig(geo.clone(), muzzleFrame(m)!, { gain: 1, mouth: true, eyes: false, look: kind && { teeth: { kind } } }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
    const [at, tone] = [mouth!.geometry.getAttribute('position'), mouth!.geometry.getAttribute('color')]
    return Array.from({ length: at.count }, (_, i) => i).filter((i) => tone.getZ(i) > 0.5).map((i) => [at.getX(i), at.getY(i), at.getZ(i)])
  }
  const out = (list: number[][]) => list.filter(([x, y, z]) => Math.hypot(x / 0.6, y / 0.5, z / 1.5) > 1.01 * Math.hypot(slim(y) * Math.sqrt(1 - (y / 0.5) ** 2), y / 0.5)).length
  const [cones, flats] = [teeth(), teeth('flat')]
  // Herbívoro só tem dente na frente: os do lado saíam pela bochecha onde a boca é torta.
  const deep = [cones, flats].map((list) => Math.min(...list.map((p) => p[2])))
  ok('focinho: dente reto fica só na frente da boca', deep[1] > 0.9 && deep[0] < 0.6, deep)
  ok('focinho: de boca fechada, dente nenhum fura o beiço', cones.length > 100 && flats.length > 40 && out(cones) === 0 && out(flats) === 0, [cones.length, out(cones), flats.length, out(flats)])
}

// ── Minotauro: malha irregular com os dois beiços ligados por fora do corte; um triângulo ficava preso nos dois e virava um fio ──
{
  const geo = new THREE.SphereGeometry(1, 160, 120).scale(0.6, 0.5, 1.5)
  const q = geo.getAttribute('position')
  // Vinco ondulado entre os beiços: na linha curva, o corte entre dois vértices cai um pouco fora dela.
  for (let i = 0; i < q.count; i++) {
    const [x, y, z] = [q.getX(i), q.getY(i) + 0.012 * Math.sin(97 * q.getX(i) + 61 * q.getZ(i)), q.getZ(i)]
    const deep = 1 - 0.08 * Math.exp(-(((y - 0.05 * Math.sin(9 * x)) / 0.03) ** 2))
    q.setXYZ(i, x * deep, y, z * deep)
  }
  const nearest = (y: number) => Array.from({ length: q.count }, (_, i) => i).reduce((a, b) => (Math.hypot(q.getX(b), q.getY(b) - y, q.getZ(b) - 1.5) < Math.hypot(q.getX(a), q.getY(a) - y, q.getZ(a) - 1.5) ? b : a))
  const [top, low, far] = [nearest(0.2), nearest(-0.2), q.count]
  geo.setAttribute('position', new THREE.Float32BufferAttribute([...q.array, 0, -9, 0.1], 3))
  geo.deleteAttribute('uv')
  geo.deleteAttribute('normal')
  geo.setIndex([...geo.index!.array, top, low, far])
  const m = { eyeLeft: [-0.48, 0.25, 0.5], eyeRight: [0.48, 0.25, 0.5], mouthLeft: [-0.6, 0, 0], mouthRight: [0.6, 0, 0], upperLip: [0, 0.03, 1.5], lowerLip: [0, -0.03, 1.5] } as unknown as FaceLandmarks
  const { geometry } = buildMuzzleRig(geo, muzzleFrame(m)!, { gain: 1, mouth: true, eyes: false }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
  const [at, jaw, ix] = [geometry.getAttribute('position'), geometry.morphAttributes.position.find((a) => a.name === 'jawOpen')!, geometry.index!.array]
  const go = (v: number) => Math.hypot(jaw.getX(v), jaw.getY(v), jaw.getZ(v))
  let [torn, open] = [0, 0]
  for (let t = 0; t < ix.length; t += 3) {
    const c = [ix[t], ix[t + 1], ix[t + 2]]
    if (!c.every((v) => at.getZ(v) > 0.8 && at.getY(v) > -1)) continue
    const d = c.map(go)
    open = Math.max(open, ...d)
    if (Math.max(...d) - Math.min(...d) > 0.2) torn++
  }
  ok('focinho: nenhum triângulo fica preso nos dois beiços', open > 0.3 && torn === 0, [open, torn])
}

// ── Minotauro: focinho de frente larga. O assoalho atravessava a língua, e a boca aberta era uma caixa da largura do focinho ──
{
  const geo = new THREE.BoxGeometry(1.1, 1, 2, 60, 50, 60)
  // O vinco dos beiços sobe para os lados, como no modelo.
  const p = geo.getAttribute('position')
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)]
    const deep = 1 - 0.08 * Math.exp(-(((y - 0.14 * Math.min(1, Math.abs(x) / 0.4)) / 0.03) ** 2))
    p.setXYZ(i, x * deep, y, z * deep)
  }
  const m = { eyeLeft: [-0.48, 0.25, 0.5], eyeRight: [0.48, 0.25, 0.5], mouthLeft: [-0.55, 0, 0], mouthRight: [0.55, 0, 0], upperLip: [0, 0.03, 1], lowerLip: [0, -0.03, 1] } as unknown as FaceLandmarks
  const rig = (kind?: 'flat') => buildMuzzleRig(geo.clone(), muzzleFrame(m)!, { gain: 1, mouth: true, eyes: false, look: kind && { teeth: { kind } } }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
  const [cow, wolf] = [rig('flat'), rig()]
  const side = (r: typeof cow, name: string, axis: 0 | 1) => {
    const [q, d] = [r.geometry.getAttribute('position'), r.geometry.morphAttributes.position.find((a) => a.name === name)!]
    return Math.max(...Array.from({ length: q.count }, (_, v) => (q.getX(v) > 0.45 && q.getZ(v) > 0.9 && q.getY(v) < 0 && q.getY(v) > -0.2 ? -d.getComponent(v, axis) : 0)))
  }
  ok('herbívoro: a mandíbula aberta entra para o meio; a dos outros, não', side(cow, 'jawOpen', 0) > 0.08 && side(wolf, 'jawOpen', 0) < 0.001, [side(cow, 'jawOpen', 0), side(wolf, 'jawOpen', 0)])
  ok('herbívoro: no bico a boca quase não abre', side(cow, 'mouthPucker', 1) < 0.5 * side(wolf, 'mouthPucker', 1) && side(cow, 'mouthPucker', 1) > 0, [side(cow, 'mouthPucker', 1), side(wolf, 'mouthPucker', 1)])
  const flare = (r: typeof cow) => { const d = r.geometry.morphAttributes.position.find((a) => a.name === 'mouthSmileRight')!; return Math.max(...Array.from({ length: d.count }, (_, v) => d.getX(v))) }
  ok('herbívoro: o sorriso não abre os lados do focinho', flare(cow) > 0 && flare(cow) < 0.4 * flare(wolf), [flare(cow), flare(wolf)])
  // De cima para baixo sobre a língua (só ela anda no tongueOut): o primeiro toque na parte de baixo tem de ser nela.
  const g = cow.mouth!.geometry
  const [at, out, jaw] = [g.getAttribute('position'), g.morphAttributes.position.find((a) => a.name === 'tongueOut')!, g.morphAttributes.position.find((a) => a.name === 'jawOpen')!]
  const isTongue = (v: number) => out.getZ(v) > 0
  const lowPart = [...Array(g.index!.count / 3).keys()].map((t) => [0, 1, 2].map((k) => g.index!.getX(t * 3 + k))).filter((c) => c.every((v) => Math.abs(jaw.getY(v)) > 1e-6 || isTongue(v)))
  const sheet = new THREE.BufferGeometry()
  sheet.setAttribute('position', at)
  sheet.setIndex(lowPart.flat())
  const body = new THREE.Mesh(sheet, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
  const ray = new THREE.Raycaster()
  let [over, buried] = [0, 0]
  for (let x = -0.18; x <= 0.18; x += 0.02) for (let z = 0.4; z < 0.8; z += 0.02) { // sem a beirada, que encosta mesmo no assoalho
    ray.set(new THREE.Vector3(x, 1, z), new THREE.Vector3(0, -1, 0))
    const hits = ray.intersectObject(body).map((h) => isTongue(h.face!.a))
    if (!hits.includes(true)) continue
    over++
    if (!hits[0]) buried++
  }
  ok('focinho de frente larga: o assoalho da boca não atravessa a língua', over > 60 && buried === 0, [over, buried])
}

// ── Ave de rapina: a ponta do gancho desce abaixo da linha da boca, e o corte a levava com a mandíbula ──
{
  const prong = new THREE.CylinderGeometry(0.05, 0.05, 0.5, 24, 40).translate(0, 0, 1.65)
  const head = () => new THREE.SphereGeometry(1, 240, 180).scale(0.6, 0.5, 1.5)
  const m = { eyeLeft: [-0.48, 0.25, 0.5], eyeRight: [0.48, 0.25, 0.5], mouthLeft: [-0.6, 0, 0], mouthRight: [0.6, 0, 0], upperLip: [0, 0.03, 1.5], lowerLip: [0, -0.03, 1.5] } as unknown as FaceLandmarks
  const opened = (geo: THREE.BufferGeometry) => {
    const { geometry: g } = buildMuzzleRig(geo, muzzleFrame(m)!, { gain: 1, mouth: true, eyes: false }, [m.eyeLeft as V3, m.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
    const [at, d] = [g.getAttribute('position'), g.morphAttributes.position.find((q) => q.name === 'jawOpen')!]
    const used = new Set(g.index!.array)
    let [hook, jaw] = [0, 0]
    for (const i of used) {
      const far = Math.hypot(d.getX(i), d.getY(i), d.getZ(i))
      if (at.getZ(i) > 1.55) hook = Math.max(hook, far)
      else jaw = Math.max(jaw, far)
    }
    return [hook, jaw]
  }
  const [hook, jaw] = opened(mergeGeometries([head(), prong])!)
  ok('ave: a ponta do gancho fica no bico de cima quando a mandíbula abre', hook < 1e-6 && jaw > 0.1, [hook, jaw])
  const [, plain] = opened(head())
  ok('ave: com gancho, a mandíbula abre mais, porque ele a esconde de frente', jaw > 1.3 * plain, [jaw, plain])
}

// ── Boca larga (macaco): cantos na lateral de um focinho, com vinco e queixo que recua ──
const lipY = ref(62)[1]
const reachX = 4.6
const snout = (x: number, y: number) => {
  const head = 9 * Math.sqrt(Math.max(0, 1 - ((x - heart[0]) / 9) ** 2 - ((y - heart[1]) / 12) ** 2))
  const [u, w] = [(x - heart[0]) / 5.4, (y - lipY) / 4]
  const nose = 4 * Math.sqrt(Math.max(0, 1 - u * u - w * w)) + Math.min(0, y - lipY) * 0.35
  const groove = Math.abs(x - heart[0]) < reachX ? 0.5 * Math.exp(-(((y - lipY) / 0.18) ** 2)) : 0
  return head + Math.max(0, nose) - groove
}
const apeGeo = new THREE.PlaneGeometry(18, 24, 180, 240).translate(heart[0], heart[1], 0)
{
  const q = apeGeo.getAttribute('position')
  for (let v = 0; v < q.count; v++) q.setZ(v, snout(q.getX(v), q.getY(v)))
  apeGeo.computeVertexNormals()
}
const on = (x: number, y: number): V3 => [x, y, snout(x, y)]
const apeMarks = { ...marks(false), mouthLeft: on(heart[0] - reachX, lipY), mouthRight: on(heart[0] + reachX, lipY), upperLip: on(heart[0], lipY + 0.3), lowerLip: on(heart[0], lipY - 0.3) } as FaceLandmarks
const ape = new THREE.Mesh(apeGeo, new THREE.MeshStandardMaterial({ color: 0xc8a080 }))
buildFaceRig(ape, apeMarks, tpl, { gain: 1, mouth: true, eyes: false })
const within = new Map<string, THREE.Mesh>()
ape.traverse((o) => { const part = /MouthInterior_(\w+)/.exec(o.name)?.[1]; if (part) within.set(part, o as THREE.Mesh) })
/** Colunas da boca em que se vê: buraco (nem pele nem interior), interior, dente. */
const look = (w: number) => {
  const [skin, ...rest] = [ape, ...within.values()].map((m) => front(m, 'jawOpen', w))
  const seen = { hole: 0, inside: 0, teeth: 0, wide: 0 }
  const names = [...within.keys()]
  for (let i = -23; i <= 23; i++) {
    let open = false
    for (let j = -30; j <= 10; j++) {
      const [x, y] = [heart[0] + i * 0.2, lipY + j * 0.15]
      const zs = rest.map((f) => f(x, y))
      const best = Math.max(...zs)
      const s = skin(x, y)
      if (best === -Infinity && s === -Infinity) seen.hole++
      if (best <= s) continue
      open = true
      seen.inside++
      if (names[zs.indexOf(best)] === 'teeth') seen.teeth++
    }
    if (open) seen.wide++
  }
  return seen
}
const [closed, gape] = [look(0), look(1)]
ok('boca larga: fechada não mostra rasgo', closed.inside === 0 && closed.hole === 0, closed)
ok('boca larga: abre quase de canto a canto', gape.wide >= 0.7 * 46, gape)
ok('boca larga: aberta mostra os dentes', gape.teeth > 0.08 * gape.inside, gape)
// ── Rosto que já vem de boca aberta: sulco raso ganha boca nova; boca funda fecha com a que tem ──
for (const [what, deep, tall] of [['sulco raso', 1, 0.7], ['boca funda', 3, 1]] as const) {
  const half = 2.6
  const slot = (x: number, y: number) => deep * Math.min(1, Math.max(0, (half - Math.abs(x - heart[0])) / 0.3)) * (Math.abs(y - lipY) < tall / 2 ? 1 : 0)
  const skin = (x: number, y: number) => 9 * Math.sqrt(Math.max(0, 1 - ((x - heart[0]) / 9) ** 2 - ((y - heart[1]) / 12) ** 2))
  const geo = new THREE.PlaneGeometry(18, 24, 180, 240).translate(heart[0], heart[1], 0)
  const q = geo.getAttribute('position')
  for (let v = 0; v < q.count; v++) q.setZ(v, skin(q.getX(v), q.getY(v)) - slot(q.getX(v), q.getY(v)))
  geo.computeVertexNormals()
  const at = (x: number, y: number): V3 => [x, y, skin(x, y)]
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial())
  buildFaceRig(m, { ...marks(false), mouthLeft: at(heart[0] - half, lipY), mouthRight: at(heart[0] + half, lipY), upperLip: at(heart[0], lipY + tall / 2), lowerLip: at(heart[0], lipY - tall / 2) } as FaceLandmarks, tpl, { gain: 1, mouth: true, eyes: false })
  const parts = new Set<string>()
  m.traverse((o) => { const part = /MouthInterior_(\w+)/.exec(o.name)?.[1]; if (part) parts.add(part) })
  /** Altura do vão no meio da boca: linhas em que a pele fica bem atrás dos lábios, ou falta. */
  const hollow = (w: number) => {
    const f = front(m, 'jawOpen', w)
    return Array.from({ length: 80 }, (_, j) => lipY + 1 - j * 0.05).filter((y) => f(heart[0], y) < skin(heart[0], y) - 0.7).length * 0.05
  }
  const [shut, open] = [hollow(0), hollow(1)]
  ok(`${what}: fecha em repouso e abre`, shut < 0.25 * tall && open > 0.8 * tall, { shut, open })
  ok(`${what}: ${deep < 2 ? 'ganha dentes e língua' : 'fica com o interior que tem'}`, deep < 2 ? parts.has('teeth') && parts.has('tongue') : parts.has('throat') && !parts.has('teeth'), [...parts])
}

// Um dente que ficasse metade em cada arcada teria uma aresta esticada entre as duas.
{
  const g = within.get('teeth')!.geometry
  const [q, ix] = [g.getAttribute('position'), g.index!]
  let long = 0
  for (let t = 0; t < ix.count; t++) {
    const [a, b] = [ix.getX(t), ix.getX(t % 3 === 2 ? t - 2 : t + 1)]
    long = Math.max(long, Math.abs(q.getY(a) - q.getY(b)))
  }
  ok('boca larga: nenhum dente fica partido entre as duas arcadas', long < 1, long)
}

// ── Reflexo branco pintado no olho de uma cor só ──
{
  const red: [number, number, number] = [110, 20, 16]
  const eye = (x: number, y: number): [number, number, number] => (Math.hypot(x - 0.1, y - 0.2) < 0.08 ? [225, 215, 210] : [110 + 40 * y, 20, 16])
  const clean = withoutGlint(eye, red, 1)
  ok('reflexo pintado some e o degradê do olho fica', clean(0.1, 0.2)![1] < 30 && clean(0.1, -0.4)![0] === 94, clean(0.1, 0.2))
  ok('olho de branco claro não muda', withoutGlint(eye, [230, 228, 225], 1) === eye)
}

// ── Dentes, língua e íris escolhidos pelo usuário ──
{
  const flat = () => new THREE.Mesh(apeGeo.clone(), new THREE.MeshStandardMaterial({ color: 0xc8a080 }))
  const build = (pick?: FaceLook, eyes = false) => {
    const m = flat()
    buildFaceRig(m, apeMarks, tpl, { gain: 1, mouth: true, eyes, look: pick })
    const parts = new Map<string, THREE.Mesh>()
    m.traverse((o) => { const part = /MouthInterior_(\w+)|EyeAnatomy_\w+?_(\w+)/.exec(o.name); if (part) parts.set(part[1] ?? part[2], o as THREE.Mesh) })
    return parts
  }
  const spread = (m: THREE.Mesh) => { const b = new THREE.Box3().setFromBufferAttribute(m.geometry.getAttribute('position') as THREE.BufferAttribute); return b.max.y - b.min.y }
  const same = (a: THREE.Mesh, b: THREE.Mesh) => a.geometry.getAttribute('position').array.every((x, i) => x === b.geometry.getAttribute('position').array[i])
  const plainRig = build()
  const kinds = (['vampire', 'serrated', 'orc'] as const).map((kind) => build({ teeth: { kind } }).get('teeth')!)
  ok('escolha igual à de fábrica não muda dente nenhum', same(plainRig.get('teeth')!, build({ teeth: { size: 'medium', kind: 'normal', shade: 0.5 }, tongue: true, iris: true }).get('teeth')!))
  ok('cada tipo de dente tem forma própria, sem número quebrado', kinds.every((m) => !same(m, plainRig.get('teeth')!) && [...m.geometry.getAttribute('position').array].every(Number.isFinite)))
  ok('presa de orc anda com a mandíbula até o último vértice', (() => { const g = kinds[2].geometry; const a = g.morphAttributes.position.find((q) => q.name === 'jawOpen')!; return a.count === g.getAttribute('position').count && Math.abs(a.getY(a.count - 1)) > 0.1 })())
  const sizes = (['short', 'medium', 'long'] as const).map((size) => build({ teeth: { size } }).get('teeth')!)
  ok('curto, médio e longo são diferentes', !same(sizes[0], sizes[1]) && !same(sizes[1], sizes[2]), sizes.map(spread))
  // Os molares de baixo pareciam papel amassado: facetas afiadas.
  const back = (() => {
    const g = plainRig.get('teeth')!.geometry
    const [p, index, jaw] = [g.getAttribute('position'), [...g.index!.array], g.morphAttributes.position.find((q) => q.name === 'jawOpen')!]
    const box = new THREE.Box3().setFromBufferAttribute(p as THREE.BufferAttribute)
    const mx = (box.min.x + box.max.x) / 2
    const far = (i: number) => Math.abs(jaw.getY(i)) > 0.1 && Math.abs(p.getX(i) - mx) > 0.33 * (box.max.x - box.min.x)
    const at = (i: number) => new THREE.Vector3().fromBufferAttribute(p, i)
    const sides = new Map<string, THREE.Vector3[]>()
    for (let t = 0; t < index.length; t += 3) {
      const tri = index.slice(t, t + 3)
      if (!tri.every(far)) continue
      const n = new THREE.Triangle(...(tri.map(at) as [THREE.Vector3, THREE.Vector3, THREE.Vector3])).getNormal(new THREE.Vector3())
      for (const k of [0, 1, 2]) { const key = [tri[k], tri[(k + 1) % 3]].sort((a, b) => a - b).join(); sides.set(key, [...(sides.get(key) ?? []), n]) }
    }
    const bends = [...sides.values()].filter((v) => v.length === 2).map(([a, b]) => (a.angleTo(b) * 180) / Math.PI).sort((a, b) => a - b)
    return { sharp: bends[Math.floor(0.95 * bends.length)], n: bends.length }
  })()
  ok('dentes de trás de baixo: sem facetas afiadas', back.n > 200 && back.sharp < 68, back)
  // O canto do corte, com o forro aceso atrás, virava uma ponta vermelha por cima do bigode.
  const corner = (() => {
    const g = plainRig.get('inner')!.geometry
    const [p, tone] = [g.getAttribute('position'), g.getAttribute('color')]
    const [ids, box] = [[...Array(p.count).keys()], new THREE.Box3().setFromBufferAttribute(p as THREE.BufferAttribute)]
    const [mx, half] = [(box.min.x + box.max.x) / 2, (box.max.x - box.min.x) / 2]
    const top = (test: (u: number) => boolean) => Math.max(...ids.filter((i) => test(Math.abs(p.getX(i) - mx) / half)).map((i) => tone.getX(i)))
    return [top((u) => u > 0.95), top((u) => u < 0.4)]
  })()
  ok('boca aberta: o forro escurece no canto', corner[0] < 0.03 * corner[1], corner)
  ok('sem dentes e sem língua: as peças somem, o resto fica', (() => { const p = build({ teeth: { kind: 'none' }, tongue: false }); return !p.has('teeth') && !p.has('tongue') && p.has('gums') && p.has('inner') })())
  ok('sem íris: só o globo', (() => { const p = build({ iris: false }, true); return p.has('globe') && !p.has('iris') && !p.has('pupil') && !p.has('painted') })())
  ok('língua fosca: a luz de trás não deixa clarão azulado', (plainRig.get('tongue')!.material as THREE.MeshStandardMaterial).roughness === 1)
  const g = plainRig.get('tongue')!.geometry
  const edges = new Map<string, number>()
  for (let t = 0; t < g.index!.count; t++) { const [a, b] = [g.index!.getX(t), g.index!.getX(t % 3 === 2 ? t - 2 : t + 1)].sort((x, y) => x - y); edges.set(`${a},${b}`, (edges.get(`${a},${b}`) ?? 0) + 1) }
  ok('língua lisa: só a raiz e a ponta têm beira aberta', [...edges].filter(([, n]) => n === 1).length === 48)
}

// ── Gengiva e dentes de cima ──
// Subindo pelo meio de cada dente da frente: primeiro dente, depois gengiva, e ela não volta a sumir atrás dele.
for (const [what, face, tall] of [['rosto liso', rig(() => SKIN, true), 0.35], ['pele funda sob o nariz', rig(() => SKIN, true, 0, (y) => 0.9 * Math.exp(-(((y - ref(62)[1] - 1.6) / 0.7) ** 2))), 0.2]] as const) {
  const [tooth, gum] = ['teeth', 'gums'].map((n) => front(face.parts.find((p) => p.name.endsWith(n))!, ''))
  let crossed = 0
  let least = Infinity
  for (const dx of [-1.8, -1.1, -0.45, 0.45, 1.1, 1.8]) {
    const x = ref(62)[0] + dx
    let [swaps, crown, was] = [0, 0, true]
    for (let y = ref(62)[1] + 0.1; y < ref(62)[1] + 2.4; y += 0.03) {
      const [t, g] = [tooth(x, y), gum(x, y)]
      if (t === -Infinity || g === -Infinity) continue
      if (t > g !== was) { swaps++; was = t > g }
      if (t > g) crown += 0.03
    }
    crossed = Math.max(crossed, swaps)
    if (Math.abs(dx) < 1) least = Math.min(least, crown)
  }
  ok(`${what}: a gengiva cobre a raiz do dente sem ser furada por ele`, crossed <= 1, crossed)
  ok(`${what}: aparece dente, e não só gengiva, com o lábio erguido`, least > tall, least)
}

// ── Rindo de verdade: várias expressões ao mesmo tempo ──
{
  /** A peça parada na soma das expressões, como o ao vivo a mostra. */
  const posed = (m: THREE.Mesh, pose: Record<string, number>): THREE.Mesh => {
    const g = new THREE.BufferGeometry().setAttribute('position', m.geometry.getAttribute('position').clone()).setIndex(m.geometry.index)
    const p = g.getAttribute('position')
    for (const [name, w] of Object.entries(pose)) {
      const d = m.geometry.morphAttributes.position[m.morphTargetDictionary?.[name] ?? -1]
      if (d) for (let v = 0; v < p.count; v++) p.setXYZ(v, p.getX(v) + w * d.getX(v), p.getY(v) + w * d.getY(v), p.getZ(v) + w * d.getZ(v))
    }
    return new THREE.Mesh(g)
  }
  const face = rig(() => SKIN, true)
  const teeth = face.parts.find((p) => p.name.endsWith('teeth'))!
  const both = (n: string, w: number) => ({ [n + 'Left']: w, [n + 'Right']: w })
  // Lidas na câmera: riso de boca quase fechada, gargalhada e sorriso de boca fechada.
  for (const [what, pose] of [
    ['riso apertado', { ...both('mouthSmile', 0.85), ...both('mouthPress', 0.5), ...both('cheekSquint', 0.5), jawOpen: 0.12, mouthRollLower: 0.14, mouthRollUpper: 0.66 }],
    ['gargalhada', { ...both('mouthSmile', 0.4), ...both('mouthPress', 0.54), ...both('mouthLowerDown', 0.18), ...both('mouthUpperUp', 0.13), jawOpen: 0.21, mouthRollLower: 0.13, mouthRollUpper: 0.2 }],
    ['boca fechada', { ...both('mouthSmile', 0.77), ...both('mouthPress', 0.35), mouthShrugLower: 0.7, mouthRollLower: 0.06 }],
  ] as [string, Record<string, number>][]) {
    const [tooth, skin] = [front(posed(teeth, pose), ''), front(posed(face.mesh, pose), '')]
    let through = 0
    for (let x = ref(62)[0] - 2; x <= ref(62)[0] + 2; x += 0.1) for (let y = ref(66)[1] - 1.5; y < ref(62)[1] + 1.5; y += 0.1) { const over = tooth(x, y) - skin(x, y); if (over > 0 && over < 1.5) through++ }
    ok(`${what}: nenhum dente atravessa o lábio`, through === 0, through)
  }
  // Boca aberta: o lábio de baixo faz um arco, e não um V.
  const open = front(posed(face.mesh, { jawOpen: 1 }), '')
  const half = (ref(54)[0] - ref(48)[0]) / 2
  const [deep, side, corner] = [0, 0.5, 0.9].map((u) => {
    let y = ref(66)[1] - 6
    while (open(ref(62)[0] + u * half, y) > 0) y += 0.05
    return y
  })
  ok('boca aberta é redonda embaixo', (corner - side) / (corner - deep) > 0.75, [deep, side, corner])
}

// ── Olho vermelho com moldura preta num rosto azul ──
{
  const wide = dist2(ref(36), ref(39))
  const blue = rig((x, y) => {
    const d = Math.hypot(x / 1.6, y) / wide
    return d < 0.22 ? [170, 20, 10] : d < 0.36 ? [6, 6, 8] : [20, 110, 150]
  })
  const [p, c] = ['position', 'color'].map((n) => blue.mesh.geometry.getAttribute(n))
  // Só a linha dos cílios pode ser preta: a pálpebra fechada, dali para cima, é da cor da pele.
  const black = ['Left', 'Right'].map((side, k) => {
    const e = k ? mid(ref(42), ref(45)) : mid(ref(36), ref(39))
    const name = 'eyeBlink' + side
    const d = blue.mesh.geometry.morphAttributes.position[blue.mesh.morphTargetDictionary![name]]
    const tops = [blue.mesh, ...blue.parts].map((m) => front(m, name))
    return [...new Set(blue.mesh.geometry.index!.array)].filter((v) => {
      if (d.getY(v) > -0.05 || c.getX(v) + c.getY(v) + c.getZ(v) > 0.02) return false
      const [x, y, z] = [p.getX(v) + d.getX(v), p.getY(v) + d.getY(v), p.getZ(v) + d.getZ(v)]
      return Math.abs(x - e[0]) < 0.8 && y > e[1] - 0.15 && tops.every((top) => top(x, y) < z + 0.02)
    }).length
  })
  ok('moldura preta do olho não desce com a pálpebra', Math.max(...black) < 3, black)
}

// ── Queixo que recua logo abaixo do lábio ──
for (const deep of [2, 4]) {
  const lipY = ref(66)[1]
  const face = rig(() => SKIN, true, 0, (y) => deep / (1 + Math.exp((y - lipY + 1.3) / 0.08)))
  const [skin, lining] = [front(face.mesh, ''), front(face.parts.find((p) => p.name.endsWith('inner'))!, '')]
  const [skinOpen, liningOpen] = [front(face.mesh, 'jawOpen'), front(face.parts.find((p) => p.name.endsWith('inner'))!, 'jawOpen')]
  let [holes, seen, through] = [0, 0, 0]
  for (let x = -1.5; x <= 1.5; x += 0.1) {
    for (let y = lipY - 0.9; y > lipY - 2.5; y -= 0.05) { seen++; if (skin(x, y) < 0 || lining(x, y) > skin(x, y)) holes++ }
    // O contorno do lábio de baixo aberto é onde a pele volta a aparecer, de cima para baixo.
    for (let y = lipY - 5.2; y > lipY - 7.5; y -= 0.05) if (skinOpen(x, y) > 0 && liningOpen(x, y) > skinOpen(x, y)) through++
  }
  ok(`queixo recuado ${deep}: a pele sob o lábio fica inteira`, holes === 0, `${holes} de ${seen}`)
  ok(`queixo recuado ${deep}: aberta, o forro da boca não atravessa o queixo`, through === 0, through)
}

// ── Boca aberta vista de baixo e de lado ──
{
  const lipY = ref(66)[1]
  /** O que se vê de baixo: a mesma conta de `front`, com a altura no lugar da profundidade. */
  const beneath = (m: THREE.Mesh): THREE.Mesh => {
    const turn = (q: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => new THREE.BufferAttribute(Float32Array.from({ length: q.count * 3 }, (_, i) => { const v = Math.floor(i / 3); return i % 3 === 0 ? q.getX(v) : i % 3 === 1 ? q.getZ(v) : -q.getY(v) }), 3)
    const g = new THREE.BufferGeometry().setAttribute('position', turn(m.geometry.getAttribute('position'))).setIndex(m.geometry.index)
    g.morphAttributes.position = [turn(m.geometry.morphAttributes.position[m.morphTargetDictionary!.jawOpen])]
    const out = new THREE.Mesh(g)
    out.morphTargetDictionary = { jawOpen: 0 }
    return out
  }
  // Queixo fino: o que está bem abaixo do lábio sobe para perto dele.
  const thin = (p: V3): V3 => (p[1] < lipY - 1 ? [p[0], lipY - 1 + (p[1] - lipY + 1) * 0.12, p[2]] : p)
  for (const [what, warp] of [['queixo comum', undefined], ['queixo fino', thin]] as [string, ((p: V3) => V3) | undefined][]) {
    const face = rig(() => SKIN, true, 0, undefined, warp)
    const skin = front(beneath(face.mesh), 'jawOpen')
    const parts = ['teeth', 'gums'].map((n) => face.parts.find((p) => p.name.endsWith(n))!)
    let [out, seen] = [0, 0]
    for (const part of parts) {
      const seenPart = front(beneath(part), 'jawOpen')
      for (let x = -2; x <= 2; x += 0.2) for (let z = -5; z < 7; z += 0.2) { const [p, s] = [seenPart(x, z), skin(x, z)]; if (p > -1e8 && s > -1e8) { seen++; if (p > s + 0.05) out++ } }
    }
    ok(`${what}: aberta, dente e gengiva não saem por baixo`, seen > 20 && out < 0.01 * seen, [out, seen])
    const tone = parts[0].geometry.getAttribute('color')
    ok(`${what}: dente do fundo escurece sem ficar preto`, Math.min(...Array.from({ length: tone.count }, (_, i) => tone.getX(i))) >= 0.29)
  }
}

// ── Forro da boca do lado de fora da pele ──
{
  const g = new THREE.BoxGeometry(4, 4, 4, 8, 8, 8)
  const [pos, idx] = [g.getAttribute('position').array, [...g.index!.array]]
  const out = outsideSkin(pos, idx, false, [[2.3, 0.1, 0.2]])
  ok('forro fora da pele é percebido', out([2.3, 0.1, 0.2]) && !out([1.8, 0.1, 0.2]) && !out([0, 0, 0]))
  const flipped = outsideSkin(pos, idx.map((_, i) => idx[i - (i % 3) + [0, 2, 1][i % 3]]), true, [[2.3, 0.1, 0.2]])
  ok('e no rosto espelhado também', flipped([2.3, 0.1, 0.2]) && !flipped([1.8, 0.1, 0.2]))
}

// ── Para onde o rosto olha ──
{
  const turned = (deg: number): V3 => { const a = (deg * Math.PI) / 180; return [Math.cos(a), 0, Math.sin(a)] }
  const facing = (mouth: number) => {
    const m = turned(mouth)
    const f = computeFaceFrame({ eyeLeft: [-3, 6, 0], eyeRight: [3, 6, 0], mouthLeft: m.map((c) => -2 * c) as V3, mouthRight: m.map((c) => 2 * c) as V3, upperLip: [0, 0.3, 0], lowerLip: [0, -0.3, 0] } as FaceLandmarks)
    return (Math.atan2(f.right.z, f.right.x) * 180) / Math.PI
  }
  ok('bigode na frente de um canto da boca não vira o rosto', Math.abs(facing(28)) < 1, facing(28))
  ok('boca pouco inclinada segue valendo', Math.abs(facing(10) - 10) < 0.01, facing(10))
  const tilted = (drop: number, points?: V3[]) => {
    const f = computeFaceFrame({ eyeLeft: [-3, 6, 0], eyeRight: [3, 6, 0], mouthLeft: [-2, -drop, 0], mouthRight: [2, 0, 0], upperLip: [0, 0.3, 0], lowerLip: [0, -0.3, 0], points } as FaceLandmarks)
    return (Math.atan2(f.right.y, f.right.x) * 180) / Math.PI
  }
  ok('canto da boca marcado mais baixo não inclina o rosto', Math.abs(tilted(0.8)) < 0.01, tilted(0.8))
  ok('com os 68 pontos a boca segue valendo', Math.abs(tilted(0.8, []) - 11.3) < 0.1, tilted(0.8, []))
}

// ── Rosto gerado: pálpebra fechada só com pele ──
{
  /** Cor do que se vê de frente, com a piscada em `w`. */
  const seenColor = (m: THREE.Mesh, x: number, y: number, w: number): Rgb | null => {
    const g = m.geometry
    const [at, tone, d] = [g.getAttribute('position'), g.getAttribute('color'), g.morphAttributes.position[m.morphTargetDictionary!.eyeBlinkLeft]]
    const p = (v: number, c: number) => at.getComponent(v, c) + w * d.getComponent(v, c)
    let [best, out]: [number, Rgb | null] = [-Infinity, null]
    const ids = g.index!.array
    for (let t = 0; t < ids.length; t += 3) {
      const [a, b, e] = [ids[t], ids[t + 1], ids[t + 2]]
      const den = (p(b, 1) - p(e, 1)) * (p(a, 0) - p(e, 0)) + (p(e, 0) - p(b, 0)) * (p(a, 1) - p(e, 1))
      if (Math.abs(den) < 1e-12) continue
      const u = ((p(b, 1) - p(e, 1)) * (x - p(e, 0)) + (p(e, 0) - p(b, 0)) * (y - p(e, 1))) / den
      const s = ((p(e, 1) - p(a, 1)) * (x - p(e, 0)) + (p(a, 0) - p(e, 0)) * (y - p(e, 1))) / den
      if (u < 0 || s < 0 || u + s > 1) continue
      const z = u * p(a, 2) + s * p(b, 2) + (1 - u - s) * p(e, 2)
      if (z > best) { best = z; out = [0, 1, 2].map((c) => u * tone.getComponent(a, c) + s * tone.getComponent(b, c) + (1 - u - s) * tone.getComponent(e, c)) as Rgb }
    }
    return out
  }
  const e = marks(false).eyeLeft
  /** Olho pintado com a inclinação do contorno do olho esquerdo. */
  const almond = (x: number, y: number) => eyeAt(2.3, 0.9, 0.42)(x, y - 0.07 + 0.25 * x)
  /** Fração da pálpebra fechada que `odd` aponta. */
  const stray = (m: THREE.Mesh, w: number, odd: (q: Rgb) => boolean) => {
    let [bad, all] = [0, 0]
    for (let x = -0.8; x <= 0.8; x += 0.1) for (let y = -0.3; y <= 0.9; y += 0.05) {
      const q = seenColor(m, e[0] + x, e[1] + y, w)
      if (q) { all++; if (odd(q)) bad++ }
    }
    return bad / all
  }
  const double = stray(rig(almond, true, 0, undefined, undefined, 0.1).mesh, 1, (q) => q[0] < 0.05)
  ok('casca dupla: a folha de trás não aparece na pálpebra fechada', double < 0.01, double)
}

// ── Brilho forte embaixo de um dos olhos ──
{
  const drawn = eyeAt(4.2, 3.6, 1.2)
  const face = rig((x, y, side) => { const q = drawn(x, y); return q !== SKIN ? q : side < 0 && y < 0 ? [252, 228, 185] : [221, 149, 97] }, true)
  const tones = face.parts.filter((m) => /lids/.test(m.name)).map((m) => { const q = m.geometry.getAttribute('color'); return [0, 1, 2].map((c) => Array.from({ length: q.count }, (_, i) => q.getComponent(i, c)).sort((u, v) => u - v)[Math.floor(0.6 * q.count)]) })
  ok('brilho de um lado: as duas pálpebras têm a cor da pele', tones.length === 2 && Math.hypot(...tones[0].map((q, c) => q - tones[1][c])) < 0.05, tones)
}

// ── Olho fechado com sorriso ──
{
  const face = rig(eyeAt(2.8, 1.1, 0.55), true)
  const g = face.mesh.geometry
  const [at, dict] = [g.getAttribute('position'), face.mesh.morphTargetDictionary!]
  for (const [what, names] of [['só a piscada', []], ['sorriso', ['mouthSmileLeft']], ['bochecha', ['cheekSquintLeft']], ['aperto', ['eyeSquintLeft']], ['tudo', ['mouthSmileLeft', 'cheekSquintLeft', 'eyeSquintLeft']]] as [string, string[]][]) {
    const e = marks(false).eyeLeft
    const pos = new Float32Array(at.count * 3)
    for (let v = 0; v < at.count; v++) for (let c = 0; c < 3; c++) pos[v * 3 + c] = at.getComponent(v, c) + ['eyeBlinkLeft', ...names].reduce((a, n) => a + g.morphAttributes.position[dict[n]].getComponent(v, c), 0)
    const [up, low] = [true, false].map((top) => {
      const id = [...g.index!.array].filter((_, i, t) => { const q = t.slice(i - (i % 3), i - (i % 3) + 3); const y = (at.getY(q[0]) + at.getY(q[1]) + at.getY(q[2])) / 3; const near = Math.abs(at.getX(q[0]) - e[0]) < 2.2 && Math.abs(y - e[1]) < 2.5 && at.getZ(q[0]) > 0; return near && (y > e[1] - 0.1) === top })
      return front(new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3)).setIndex(id)), '')
    })
    // De cima para baixo a pele visível troca uma vez só, da pálpebra de cima para a de baixo.
    let torn = 0
    for (let x = -1; x <= 1; x += 0.1) {
      let passed = false
      for (let y = 1; y > -1.6; y -= 0.02) {
        const [u, l] = [up(e[0] + x, e[1] + y), low(e[0] + x, e[1] + y)]
        if (l > u) passed = true; else if (passed && u > l) torn++
      }
    }
    ok(`olho fechado com ${what}: a pálpebra de cima não atravessa a de baixo`, torn === 0, torn)
  }
}

// ── Risada com olheira funda: a pele rente ao globo sobe junto com a bochecha, senão ela dobra numa mancha escura ──
{
  const e = marks(false).eyeLeft
  const face = rig(eyeAt(2.8, 1.1, 0.55), true, 0, undefined, (p) => [p[0], p[1], p[2] - 2.2 * Math.exp(-(((p[0] - e[0]) / 1.6) ** 2) - ((p[1] - e[1] + 1.8) / 1.2) ** 2)])
  const g = face.mesh.geometry
  const [at, dict] = [g.getAttribute('position'), face.mesh.morphTargetDictionary!]
  const laugh = Object.entries({ mouthSmileLeft: 0.8, cheekSquintLeft: 0.5, eyeSquintLeft: 0.6, mouthUpperUpLeft: 0.5 })
  // Quanto a pele sobe, da pálpebra de baixo até a bochecha.
  const rise = Array.from({ length: 9 }, (_, k) => {
    const list = Array.from({ length: at.count }, (_, v) => v).filter((v) => Math.abs(at.getX(v) - e[0]) < 0.5 && at.getZ(v) > 0 && Math.abs(at.getY(v) - (e[1] - 0.8 - 0.3 * k)) < 0.2)
    return list.reduce((s, v) => s + laugh.reduce((q, [n, w]) => q + w * g.morphAttributes.position[dict[n]].getY(v), 0), 0) / list.length
  })
  ok('risada: a olheira sobe junto com a bochecha', Math.min(...rise.slice(1)) > rise[0], rise)
  const globe = face.parts.find((m) => /Left_painted/.test(m.name))!.geometry
  ok('globo humano: o que o olhar nunca mostra fica de fora', new Set(globe.index!.array).size < globe.getAttribute('position').count)
}

// Reflexo do olho de desenho: no meio do globo a superfície é redonda; achatada, a luz virava névoa.
{
  const e = marks(false).eyeLeft
  const spots = ridge.parts.filter((m) => /_Left_(iris|painted)$/.test(m.name)).flatMap((m) => {
    const [q, n] = ['position', 'normal'].map((k) => m.geometry.getAttribute(k))
    return Array.from({ length: q.count }, (_, v) => ({ x: q.getX(v) - e[0], y: q.getY(v) - e[1], z: q.getZ(v), n: n.getX(v) })).filter((s) => s.z > 0 && Math.abs(s.y) < 0.3 && Math.abs(Math.abs(s.x) - 0.8) < 0.2)
  })
  const side = (k: number) => { const l = spots.filter((s) => s.x * k > 0); return l.reduce((a, s) => a + s.n, 0) / l.length }
  ok('desenho: o meio do globo é redondo', side(1) - side(-1) > 0.25, side(1) - side(-1))
}

// ── Sorriso de uma cabeça de casca dupla: nem a folha de trás no olho, nem fresta entre os lábios ──
{
  const e = marks(false).eyeLeft
  const almond = (x: number, y: number) => eyeAt(2.3, 0.9, 0.42)(x, y - 0.07 + 0.25 * x)
  const smile = { mouthSmileLeft: 0.7, mouthSmileRight: 0.7, cheekSquintLeft: 0.4, cheekSquintRight: 0.4, eyeSquintLeft: 0.5, eyeSquintRight: 0.5 }
  /** Só a pele, já com o sorriso: a folha da frente e a de trás. */
  const smiling = (m: THREE.Mesh, pose: Record<string, number> = smile) => {
    const g = m.geometry
    const [at, tone] = [g.getAttribute('position'), g.getAttribute('color')]
    const pos = Float32Array.from({ length: at.count * 3 }, (_, i) => at.array[i] + Object.entries(pose).reduce((a, [n, w]) => a + w * g.morphAttributes.position[m.morphTargetDictionary![n]].array[i], 0))
    const ids = [...g.index!.array]
    const sheet = (dark: boolean) => front(new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3))
      .setIndex(ids.filter((_, i) => { const t = ids.slice(i - (i % 3), i - (i % 3) + 3); return pos[t[0] * 3 + 2] > 0 && t.every((v) => tone.getX(v) < 0.02) === dark }))), '')
    return [sheet(false), sheet(true)]
  }
  const [skin, back] = smiling(rig(almond, true, 0, undefined, undefined, 0.1).mesh)
  let [bad, all] = [0, 0]
  for (let x = -1; x <= 1; x += 0.05) for (let y = -1.2; y <= 0.1; y += 0.05) {
    const [s, b] = [skin(e[0] + x, e[1] + y), back(e[0] + x, e[1] + y)]
    if (s > 0) { all++; if (b > s) bad++ }
  }
  ok('sorriso na casca dupla: a folha de trás fica atrás da pálpebra de baixo', all > 300 && bad === 0, [bad, all])

  // Boca aberta: no queixo, a folha de trás recuava menos que a pele e saía por ela.
  {
    const lm = marks(true)
    const [l, r] = [lm.mouthLeft, lm.mouthRight]
    const wide = r[0] - l[0]
    const [skin, back] = smiling(rig(almond, true, 0, undefined, undefined, 0.05 * wide).mesh, { ...smile, jawOpen: 0.5 })
    let [bad, all] = [0, 0]
    for (let x = -0.4; x <= 1.4; x += 0.04) for (let y = 0.5; y <= 1.3; y += 0.04) {
      const at = [l[0] + x * wide, l[1] - y * wide] as const
      if (skin(...at) > 0) { all++; if (back(...at) > skin(...at)) bad++ }
    }
    ok('boca aberta na casca dupla: a folha de trás não sai pelo queixo', all > 300 && bad === 0, [bad, all])
  }

  // Pares da borda do corte: mesmo lugar, um vértice de cada lábio (o de baixo é o que desce com a mandíbula).
  const m = rig(almond, true).mesh
  const at = m.geometry.getAttribute('position')
  const up = (n: string, v: number) => m.geometry.morphAttributes.position[m.morphTargetDictionary![n]].getY(v)
  const [l, r] = [marks(true).mouthLeft, marks(true).mouthRight]
  const spots = new Map<string, number[]>()
  for (let v = 0; v < at.count; v++) if (at.getZ(v) > 0 && at.getX(v) > l[0] && at.getX(v) < r[0] && Math.abs(at.getY(v) - l[1]) < 1.5) {
    const key = [0, 1, 2].map((c) => at.getComponent(v, c).toFixed(4)).join()
    spots.set(key, [...(spots.get(key) ?? []), v])
  }
  const pairs = [...spots.values()].map((q) => q.sort((a, b) => up('jawOpen', a) - up('jawOpen', b))).filter((q) => q.length > 1 && up('jawOpen', q[q.length - 1]) - up('jawOpen', q[0]) > 0.3)
  const gap = Math.max(...pairs.map((q) => ['mouthSmileLeft', 'mouthSmileRight'].reduce((a, n) => a + up(n, q[q.length - 1]) - up(n, q[0]), 0)))
  ok('sorriso de boca fechada: o lábio de baixo sobe junto com o de cima', pairs.length > 10 && gap < 0.001, [pairs.length, gap])
}

// ── Olho na sombra: o branco de fábrica acompanha a pintura ──
{
  // Pintura sem íris legível, quase da cor da pele em volta: o olho é o de fábrica.
  const white = (skin: Rgb, paint: Rgb) => {
    const drawn = eyeAt(2.8, 1.1, 0)
    const part = rig((x, y) => (drawn(x, y) === SKIN ? skin : paint), true).parts.find((m) => /Left_eyeball$/.test(m.name))
    return part ? (part.material as THREE.MeshStandardMaterial).color.r : NaN
  }
  const [day, night] = [white(SKIN, [150, 140, 130]), white([40, 30, 25], [30, 24, 21])]
  ok('olho na sombra: o branco de fábrica não brilha', night < 0.6 * day, [day, night])
}

// ── Focinho de queixo raso sobre o peito: a pele logo abaixo da boca desce inteira com a mandíbula ──
{
  const side: [number, number][] = [[-2, 1.2], [0, 1], [1.2, 0.2], [1.2, -0.1], [0.3, -0.18], [0.2, -0.5], [0.8, -0.7], [1, -2.5], [-2, -2.5]]
  const dense = side.flatMap(([z, y], i) => {
    const [z2, y2] = side[(i + 1) % side.length]
    const n = Math.ceil(Math.hypot(z2 - z, y2 - y) / 0.06)
    return Array.from({ length: n }, (_, k) => new THREE.Vector2(z + ((z2 - z) * k) / n, y + ((y2 - y) * k) / n))
  })
  const geo = new THREE.ExtrudeGeometry(new THREE.Shape(dense), { depth: 1, steps: 16, bevelEnabled: false }).translate(0, 0, -0.5).rotateY(-Math.PI / 2)
  const lm = { eyeLeft: [-0.5, 0.8, 0], eyeRight: [0.5, 0.8, 0], mouthLeft: [-0.5, 0, 0], mouthRight: [0.5, 0, 0], upperLip: [0, 0.02, 1.2], lowerLip: [0, -0.02, 1.2] } as FaceLandmarks
  const { geometry, mouth } = buildMuzzleRig(geo, muzzleFrame(lm)!, { gain: 1, mouth: true, eyes: false }, [lm.eyeLeft as V3, lm.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
  /** De cima para baixo, a primeira superfície de baixo da boca: assoalho e língua, ou a pele do queixo. */
  const from = (g: THREE.BufferGeometry, keep: (y: number) => boolean) => {
    const [q, d] = [g.getAttribute('position'), g.morphAttributes.position.find((a) => a.name === 'jawOpen')!]
    const ids = g.index ? [...g.index.array] : Array.from({ length: q.count }, (_, i) => i)
    const pos = Float32Array.from({ length: q.count * 3 }, (_, i) => { const [v, c] = [Math.floor(i / 3), [0, 2, 1][i % 3]]; return q.getComponent(v, c) + d.getComponent(v, c) })
    return front(new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3)).setIndex(ids.filter((_, i) => ids.slice(i - (i % 3), i - (i % 3) + 3).every((v) => keep(q.getY(v)))))), '')
  }
  const [floor, chin] = [from((mouth as THREE.Mesh).geometry, (y) => y < -0.03), from(geometry, (y) => y < -0.05 && y > -0.4)]
  let [bad, all] = [0, 0]
  for (let x = -0.2; x <= 0.2; x += 0.05) for (let z = 0.3; z <= 0.48; z += 0.02) {
    const [f, c] = [floor(x, z), chin(x, z)]
    if (f > -9 && c > -9) { all++; if (c > f) bad++ }
  }
  ok('queixo raso, boca aberta: a pele não aparece por cima da língua', all > 30 && bad === 0, [bad, all])
  // O fundo fica na sombra: claro, aparecia no canto da boca como um risco vermelho (minotauro).
  const [spot, tone] = [(mouth as THREE.Mesh).geometry.getAttribute('position'), (mouth as THREE.Mesh).geometry.getAttribute('color')]
  const reach = Math.max(...Array.from({ length: spot.count }, (_, i) => spot.getZ(i)))
  const red = (from: number, to: number) => Math.max(...Array.from({ length: spot.count }, (_, i) => (spot.getZ(i) >= from * reach && spot.getZ(i) <= to * reach && tone.getZ(i) < 0.5 ? tone.getX(i) : 0)))
  ok('focinho: o fundo da boca e a raiz da língua ficam na sombra', red(-1, 0.12) < 0.4 * red(0.5, 1), [red(-1, 0.12), red(0.5, 1)])
}

// ── Focinho curto e largo (kobold): sem dente perto do canto, a boca aberta mostrava ali uma ponta preta ──
{
  const back = (tip: number) => {
    const geo = new THREE.BoxGeometry(1, 2, tip + 2, 16, 32, 32).translate(0, 0, tip / 2 - 1)
    const lm = { eyeLeft: [-0.5, 0.8, 0], eyeRight: [0.5, 0.8, 0], mouthLeft: [-0.5, 0, 0], mouthRight: [0.5, 0, 0], upperLip: [0, 0.02, tip], lowerLip: [0, -0.02, tip] } as FaceLandmarks
    const { mouth } = buildMuzzleRig(geo, muzzleFrame(lm)!, { gain: 1, mouth: true, eyes: false }, [lm.eyeLeft as V3, lm.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
    const [q, c] = [(mouth as THREE.Mesh).geometry.getAttribute('position'), (mouth as THREE.Mesh).geometry.getAttribute('color')]
    return Math.min(...Array.from({ length: q.count }, (_, v) => (c.getY(v) > 0.5 ? q.getZ(v) : Infinity))) // só o esmalte é claro
  }
  const [short, long] = [back(0.5), back(0.9)]
  ok('focinho curto: a fila de dentes chega perto do canto; no comprido, fica onde estava', short < 0.12 && long > 0.12 && long < 0.3, [short, long])
}

// ── Focinho comprido (kobold do dono): o corte segue a linha pintada, o interior vai de canto a canto e a bochecha segura o fundo ──
{
  const rig = (geo: THREE.BufferGeometry, tip: number, material = new THREE.MeshStandardMaterial()) => {
    const lm = { eyeLeft: [-0.5, 0.8, 0], eyeRight: [0.5, 0.8, 0], mouthLeft: [-0.5, 0, 0], mouthRight: [0.5, 0, 0], upperLip: [0, 0.02, tip], lowerLip: [0, -0.02, tip] } as FaceLandmarks
    const { geometry, mouth } = buildMuzzleRig(geo, muzzleFrame(lm)!, { gain: 1, mouth: true, eyes: false }, [lm.eyeLeft as V3, lm.eyeRight as V3], material, 'm', 'l')
    return { geometry, inside: (mouth as THREE.Mesh).geometry.getAttribute('position') }
  }
  // Malha rala e lisa, com a boca só pintada 0,08 acima da linha marcada: o beiço de baixo ficava preso no de cima.
  const S = 512
  const paint = new Uint8Array(S * S * 4).fill(255)
  for (let row = 0; row < S; row++) if (Math.abs((row + 0.5) / S - 0.54) < 0.006) for (let k = 0; k < S; k++) paint.set([40, 20, 20, 255], (row * S + k) * 4)
  // O Node não tem tela: a "imagem" é a pintura acima, lida no tamanho pedido.
  const own = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas
  ;(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = class {
    getContext() { return { drawImage() {}, getImageData: (_x: number, _y: number, N: number) => ({ data: Uint8ClampedArray.from({ length: N * N * 4 }, (_, i) => paint[(Math.floor((Math.floor(i / 4 / N) * S) / N) * S + Math.floor((((i >> 2) % N) * S) / N)) * 4 + (i % 4)]) }) } }
  }
  const map = new THREE.Texture({ width: S, height: S } as unknown as HTMLImageElement)
  map.flipY = false
  const { inside } = rig(new THREE.BoxGeometry(1, 2, 3.05, 4, 8, 8).translate(0, 0, -0.475), 1.05, new THREE.MeshStandardMaterial({ map }))
  ;(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = own
  const tip = Math.max(...Array.from({ length: inside.count }, (_, i) => inside.getZ(i)))
  const front = Array.from({ length: inside.count }, (_, i) => i).filter((i) => inside.getZ(i) > tip - 1e-4 && Math.abs(inside.getX(i)) < 0.2).map((i) => inside.getY(i))
  ok('focinho: o corte passa na linha pintada, não na reta entre os pontos', front.length > 0 && front.every((y) => Math.abs(y - 0.08) < 0.02), front.slice(0, 4))

  // Focinho mais largo que a boca (minotauro): o interior começava no ponto mais largo, e atrás dele se via o cenário.
  const bulge = new THREE.BoxGeometry(1, 2, 3, 16, 32, 60).translate(0, 0, -0.5)
  const q = bulge.getAttribute('position')
  for (let i = 0; i < q.count; i++) q.setX(i, q.getX(i) * (1 + 0.3 * Math.exp(-(((q.getZ(i) - 0.7) / 0.2) ** 2))))
  const wide = rig(bulge, 1).inside
  const ends = [-1, 1].map((s) => Math.min(...Array.from({ length: wide.count }, (_, i) => (wide.getX(i) * s > 0.4 ? wide.getZ(i) : Infinity))))
  ok('focinho mais largo que a boca: o interior vai de um canto ao outro', ends.every((z) => z < 0.1), ends)

  const drop = (long: number) => {
    const { geometry } = rig(new THREE.BoxGeometry(1, 2, long + 2, 16, 32, 60).translate(0, 0, long / 2 - 1), long)
    const [p, d] = [geometry.getAttribute('position'), geometry.morphAttributes.position.find((a) => a.name === 'jawOpen')!]
    const most = (from: number, to: number) => Math.max(...Array.from({ length: p.count }, (_, i) => (p.getZ(i) >= from * long && p.getZ(i) <= to * long ? -d.getY(i) : 0)))
    return [most(0, 0.35), most(0.95, 1)]
  }
  const [far, near] = [drop(1.05), drop(0.7)]
  ok('focinho comprido: a boca abre na frente e fica fechada na bochecha; no curto, abre como antes', far[0] < 0.01 && far[1] > 0.4 && near[0] > 0.05, [far, near])
  const longest = drop(1.3)[1]
  ok('focinho muito comprido: a mandíbula não cai mais do que no de tamanho normal', longest < 0.55, longest)

  // Focinho que aponta para baixo com o beiço pendendo na ponta (dragão vermelho): de frente os dentes de cima sumiam atrás dele.
  const [cos, sin] = [Math.cos(0.5), Math.sin(0.5)]
  const nose = new THREE.BoxGeometry(1, 1, 1.8, 24, 24, 48).translate(0, 0, 0.1)
  const skin = nose.getAttribute('position')
  for (let i = 0; i < skin.count; i++) if (skin.getZ(i) > 0.8 && skin.getY(i) > 0.02) skin.setZ(i, skin.getZ(i) + 0.12)
  nose.rotateX(0.5)
  const at = (y: number, z: number): V3 => [0, y * cos - z * sin, y * sin + z * cos]
  const lm = { eyeLeft: [-0.5, 0.8, 0], eyeRight: [0.5, 0.8, 0], mouthLeft: [-0.5, 0, 0], mouthRight: [0.5, 0, 0], upperLip: at(0.02, 1.08), lowerLip: at(-0.02, 1.08) } as FaceLandmarks
  const down = buildMuzzleRig(nose, muzzleFrame(lm)!, { gain: 1, mouth: true, eyes: false }, [lm.eyeLeft as V3, lm.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
  const [face, bite] = [down.geometry, (down.mouth as THREE.Mesh).geometry]
  const still = (g: THREE.BufferGeometry, i: number) => { const d = g.morphAttributes.position.find((q) => q.name === 'jawOpen')!; return Math.hypot(d.getY(i), d.getZ(i)) < 1e-6 }
  const middle = (g: THREE.BufferGeometry, keep: (i: number) => boolean) => { const p = g.getAttribute('position'); return Math.min(...Array.from({ length: p.count }, (_, i) => (Math.abs(p.getX(i)) < 0.1 && p.getZ(i) > 0.75 && still(g, i) && keep(i) ? p.getY(i) : Infinity))) }
  const white = bite.getAttribute('color')
  const shown = middle(face, () => true) - middle(bite, (i) => white.getX(i) > 0.8)
  ok('focinho que aponta para baixo: os dentes de cima passam do beiço', shown > 0.015, shown)

  // Pescoço logo abaixo do queixo: a câmera leva a mandíbula além de 1, e ali ele atravessava o assoalho da boca.
  const [jaw, neck] = [new THREE.BoxGeometry(1, 0.6, 2, 16, 16, 40), new THREE.BoxGeometry(0.8, 1, 0.6, 16, 20, 12).translate(0, -0.85, 0.35)]
  const both = new THREE.BufferGeometry()
  for (const name of ['position', 'normal', 'uv']) both.setAttribute(name, new THREE.Float32BufferAttribute([...jaw.getAttribute(name).array, ...neck.getAttribute(name).array], name === 'uv' ? 2 : 3))
  both.setIndex([...jaw.index!.array, ...Array.from(neck.index!.array, (i) => i + jaw.getAttribute('position').count)])
  const wideOpen = { eyeLeft: [-0.5, 0.8, 0], eyeRight: [0.5, 0.8, 0], mouthLeft: [-0.5, 0, 0], mouthRight: [0.5, 0, 0], upperLip: [0, 0.02, 1], lowerLip: [0, -0.02, 1] } as FaceLandmarks
  const built = buildMuzzleRig(both, muzzleFrame(wideOpen)!, { gain: 1, mouth: true, eyes: false }, [wideOpen.eyeLeft as V3, wideOpen.eyeRight as V3], new THREE.MeshStandardMaterial(), 'm', 'l')
  const posed = (g: THREE.BufferGeometry, w: number) => { const [p, d] = [g.getAttribute('position'), g.morphAttributes.position.find((q) => q.name === 'jawOpen')!]; return Array.from({ length: p.count }, (_, i): V3 => [p.getX(i) + w * d.getX(i), p.getY(i) + w * d.getY(i), p.getZ(i) + w * d.getZ(i)]) }
  const over = [1, 1.3].map((w) => {
    const [flesh, mouth] = [posed(built.geometry, w), posed((built.mouth as THREE.Mesh).geometry, w)]
    const throat = flesh.filter((q, i) => built.geometry.getAttribute('position').getY(i) < -0.33 && Math.abs(q[0]) < 0.25 && q[2] > 0.1)
    return throat.filter((q) => mouth.some((b) => Math.hypot(b[0] - q[0], b[2] - q[2]) < 0.05 && b[1] < q[1] - 0.02)).length
  })
  ok('pescoço embaixo do queixo não atravessa a boca, nem na abertura máxima da câmera', over.every((c) => c === 0), over)
}

// ── Montar fora da linha principal dá o mesmo que na página, também ao remontar ──
import { applyRecipe, DEFAULT_RECIPE, type AvatarRecipe } from '../src/lib/avatar-recipe'
import { applyRecipeOffthread, openMats, runRigJob, type RigJob } from '../src/lib/rig-offthread'

async function offthread() {
  let jobs = 0
  const g = globalThis as Record<string, unknown>
  const RealURL = URL
  g.URL = class extends RealURL { constructor(u: string | URL, b?: string | URL) { super(u, b ?? 'file:///') } }
  g.fetch = async () => new Response(bin)
  g.Worker = class {
    onmessage?: (e: { data: unknown }) => void
    terminate() {}
    postMessage(job: RigJob) {
      jobs++
      void runRigJob(structuredClone(job)).then(({ reply }) => this.onmessage?.({ data: structuredClone(reply) }))
    }
  }
  const head = () => {
    const geo = new THREE.SphereGeometry(1, 120, 120).rotateY(Math.PI / 2).scale(RX, RY, RZ).translate(heart[0], heart[1], 0)
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.getAttribute('position').count * 3).fill(0.6), 3))
    geo.deleteAttribute('uv')
    return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true }))
  }
  /** Tudo o que se vê: peças, vértices, expressões e cores. */
  const seen = (mesh: THREE.Mesh) => {
    const out: string[] = []
    mesh.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh) { out.push(o.name); return }
      const lists = [m.geometry.getAttribute('position'), ...(m.geometry.morphAttributes.position ?? [])]
      const sums = lists.map((a) => { let t = 0; for (let i = 0; i < a.array.length; i++) t += a.array[i] * ((i % 97) + 1); return t.toFixed(3) })
      out.push([o === mesh ? 'pele' : o.name, Object.keys(m.morphTargetDictionary ?? {}).join(), (m.material as THREE.MeshStandardMaterial).color?.getHexString(), ...sums].join(' '))
    })
    return out.join('\n')
  }
  const full: AvatarRecipe = { ...DEFAULT_RECIPE, landmarks: marks(true), hair: true }
  const [here, there] = [head(), head()]
  const looks: [string, AvatarRecipe][] = [['primeira', full], ['sem boca nem cabelo', { ...full, mouth: false, hair: false }], ['de volta', { ...full, irisColor: '#3366aa' }]]
  for (const [name, look] of looks) {
    applyRecipe(here, look, tpl)
    await applyRecipeOffthread(there, look)
    const [a, b] = [seen(here), seen(there)]
    ok('fora da página, montagem ' + name + ': igual à da página', a === b, [here.children.map((c) => c.name), there.children.map((c) => c.name)])
  }
  ok('fora da página: o Worker montou as três', jobs === 3, jobs)
  // Textura feita de números (o couro da pálpebra dos bichos) tem de atravessar a volta do Worker.
  const hide = new THREE.DataTexture(new Uint8Array([9, 8, 7, 255, 1, 2, 3, 255]), 2, 1)
  hide.colorSpace = THREE.SRGBColorSpace
  const [got] = openMats(structuredClone([{ json: new THREE.MeshStandardMaterial({ map: hide }).toJSON() }]))
  const px = got.map?.image as { data: Uint8Array; width: number } | undefined
  ok('fora da página: a textura da pálpebra chega inteira', px?.width === 2 && px.data[4] === 1 && got.map?.colorSpace === THREE.SRGBColorSpace, px)
  const unmeasured: string[] = [] // o primeiro desenho mediria estas na tela
  there.traverse((o) => { if ((o as THREE.Mesh).isMesh && !(o as THREE.Mesh).geometry.boundingSphere) unmeasured.push(o.name) })
  ok('fora da página: a esfera de cada peça já vem medida', unmeasured.length === 0, unmeasured)
}
void offthread().then(() => { if (failed) process.exit(1) }, (e) => { console.error(e); process.exit(1) })
