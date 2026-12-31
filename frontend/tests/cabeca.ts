// Cabeça que chega com um lado sem pintura: o lado bom é espelhado, e cabeça e corpo ficam de frente. Rodar em frontend/:
//   npx esbuild tests/cabeca.ts --bundle --platform=node --define:import.meta.env={} --log-level=error | node
const store = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v),
    get length() { return store.size }, key: (i: number) => [...store.keys()][i] ?? null, removeItem: (k: string) => void store.delete(k),
  },
  location: { href: 'http://localhost/' },
})

import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { FaceLandmarks, V3 } from '../src/lib/face-frame'
import { DEFAULT_RECIPE, loadRecipe, parseRecipe, saveRecipe, saveWhole, undoCount, undoRecipe } from '../src/lib/avatar-recipe'
import { findWhole, headAcross, wearWhole, wholeFace, wholeOf } from '../src/lib/whole-head'

let fail = 0
const ok = (name: string, cond: boolean, extra?: unknown) => {
  if (!cond) fail++
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' ' + JSON.stringify(extra)}`)
}

const TURN = 0.6 // para onde a cabeça olha no arquivo; o corpo olha para −0,3
type Kind = 'liso' | 'inteiro' | 'cicatriz' | 'cabelo' | 'outra'
/** Busto: cabeça comprida com focinho em +z, pescoço e tronco. A pintura guarda o lado do rosto em u: < 0,5 é o lado bom. */
function bust(kind: Kind) {
  const head = new THREE.SphereGeometry(1, 90, 90)
  const p = head.getAttribute('position')
  const uv = head.getAttribute('uv')
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)]
    const long = z > 0 ? 1.5 : 1
    // Lado liso também tem outra forma, um pouco: o gerador a inventou.
    const puff = kind === 'cabelo' && x > 0.2 ? 1.8 : kind === 'outra' && x > 0 ? 3 : kind === 'liso' && x > 0 ? 1.03 : 1
    p.setXYZ(i, x * 0.5 * puff, y * 0.45 + 0.6, z * 0.5 * long)
    uv.setXY(i, 0.5 + 0.49 * Math.sign(x) * Math.min(1, Math.abs(x)), 0.05 + 0.9 * (0.5 + y / 2))
  }
  head.rotateY(TURN)
  const plain = (g: THREE.BufferGeometry) => { const t = g.getAttribute('uv'); for (let i = 0; i < t.count; i++) t.setXY(i, 0.01, 0.01); return g }
  const neck = plain(new THREE.CylinderGeometry(0.25, 0.28, 0.5, 40, 20)).translate(0, 0, 0)
  const body = plain(new THREE.SphereGeometry(1, 60, 40)).scale(0.9, 0.35, 0.35).rotateY(-0.3).translate(0, -0.45, 0)
  const geo = mergeGeometries([head, neck, body])!
  const at = (x: number, y: number, z: number): V3 => new THREE.Vector3(x, y, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), TURN).toArray() as V3
  // Os pontos do lado liso saem fora do lugar, como no lagarto.
  const lm: FaceLandmarks = {
    eyeLeft: at(-0.33, 0.75, 0.45), eyeRight: at(0.36, 0.73, 0.32), mouthLeft: at(-0.3, 0.45, 0.45), mouthRight: at(0.33, 0.45, 0.35),
    upperLip: at(0.03, 0.47, 0.7), lowerLip: at(0.03, 0.42, 0.68),
  }
  const texel = (u: number, v: number): V3 => {
    const bare = kind === 'liso' || kind === 'outra' ? u > 0.5 : kind === 'cicatriz' ? u > 0.7 && u < 0.85 && v > 0.55 && v < 0.75 : false
    if (u < 0.02 || bare) return [120, 130, 60]
    return (Math.floor(u * 90) + Math.floor(v * 90)) % 2 ? [170, 180, 90] : [60, 70, 20]
  }
  return { geo, lm, texel }
}

const { geo, lm, texel } = bust('liso')
const whole = findWhole(geo, lm, texel)
ok('lado sem pintura: achado', !!whole)
for (const kind of ['inteiro', 'cicatriz', 'cabelo', 'outra'] as const) {
  const b = bust(kind)
  // cicatriz: um pedaço sem pintura; cabelo: volume pintado de um lado só; outra: o lado liso não tem nada a ver com o bom.
  ok(`${kind}: fica como veio`, findWhole(b.geo, b.lm, b.texel) === null)
}
{
  const b = bust('inteiro')
  const [l, r] = [b.lm.eyeLeft, b.lm.eyeRight]
  const n = headAcross(b.geo, b.lm)
  // Os olhos marcados erram mais de 10°; a forma da cabeça, não.
  ok('de frente: vale a forma da cabeça, e não os pontos', !!n && Math.abs(Math.atan2(-n[2], n[0]) - TURN) < 0.02 && Math.abs(Math.atan2(l[2] - r[2], r[0] - l[0]) - TURN) > 0.15, n)
  const up = (p: V3, y: number): V3 => [p[0], p[1] + y, p[2]]
  const level = headAcross(b.geo, { ...b.lm, eyeRight: up(r, 0.05), mouthRight: up(b.lm.mouthRight, 0.05) })
  ok('de frente: só tomba quando os olhos e a boca concordam com a forma', !!level && level[1] === 0, level)
  const o = bust('outra').lm
  ok('de frente: arquivo de cabeça para baixo não se arrisca', headAcross(b.geo, { ...b.lm, eyeLeft: o.mouthLeft, eyeRight: o.mouthRight, mouthLeft: o.eyeLeft, mouthRight: o.eyeRight, lowerLip: o.eyeLeft }) === null)
}
if (whole) {
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial())
  const face = wholeFace(geo, lm, texel)!
  const made = wearWhole(mesh, geo, face.whole)
  const [pos, uv, tri] = [made.getAttribute('position'), made.getAttribute('uv'), made.getIndex()!.array]
  // Na altura do rosto: nada liso, e cada ponto tem o seu do outro lado.
  const mid = (face.eyeLeft[0] + face.eyeRight[0]) / 2
  // O meio do rosto pode vir um pouco tombado: vale a linha do meio dos olhos ao meio da boca.
  const chin = (face.mouthLeft[0] + face.mouthRight[0]) / 2
  const line = new THREE.Vector3((face.eyeLeft[1] + face.eyeRight[1] - face.mouthLeft[1] - face.mouthRight[1]) / 2, chin - mid, 0).normalize()
  const flip = (q: THREE.Vector3) => q.clone().addScaledVector(line, -2 * (line.x * (q.x - mid) + line.y * (q.y - (face.eyeLeft[1] + face.eyeRight[1]) / 2)))
  const up = Array.from({ length: pos.count }, (_, i) => i).filter((i) => pos.getY(i) > 0.45)
  ok('nenhum ponto do rosto lê a parte lisa da pintura', up.every((i) => uv.getX(i) < 0.53), Math.max(...up.map((i) => uv.getX(i))))
  const pts = up.map((i) => new THREE.Vector3().fromBufferAttribute(pos as THREE.BufferAttribute, i))
  const far = pts.filter((_, k) => k % 7 === 0).map(flip).filter((q) => q.y > 0.46).map((q) => Math.min(...pts.map((r) => r.distanceTo(q))))
  ok('os dois lados do rosto são iguais', Math.max(...far) < 1e-3, Math.max(...far))
  ok('os pontos do rosto são espelho um do outro', Math.abs(face.eyeLeft[1] - face.eyeRight[1]) < 0.03 && Math.abs(face.eyeLeft[2] - face.eyeRight[2]) < 1e-6)
  const nose = pts.reduce((a, b) => (b.z > a.z ? b : a))
  ok('a cabeça olha para a frente', Math.abs(nose.x - mid) < 0.03 && face.upperLip[2] > face.eyeLeft[2], nose.toArray())
  const low = Array.from({ length: pos.count }, (_, i) => i).filter((i) => pos.getY(i) < -0.4)
  const [sx, sz] = [low.reduce((s, i) => s + pos.getX(i), 0) / low.length, low.reduce((s, i) => s + pos.getZ(i), 0) / low.length]
  const skew = low.reduce((s, i) => s + (pos.getX(i) - sx) * (pos.getZ(i) - sz), 0) / low.reduce((s, i) => s + (pos.getX(i) - sx) ** 2, 0)
  ok('o corpo olha para a frente', Math.abs(skew) < 0.05, skew)
  // Sem buraco: na emenda do meio, toda aresta tem dois triângulos.
  const key = (i: number) => [pos.getX(i), pos.getY(i), pos.getZ(i)].map((q) => Math.round(q * 1e4)).join()
  const edges = new Map<string, number>()
  for (let t = 0; t < tri.length; t += 3) for (let k = 0; k < 3; k++) {
    const [a, b] = [tri[t + k], tri[t + ((k + 1) % 3)]]
    if (Math.min(pos.getY(a), pos.getY(b)) < 0.45) continue
    const [x, y] = [key(a), key(b)].sort()
    if (x !== y) edges.set(`${x}|${y}`, (edges.get(`${x}|${y}`) ?? 0) + 1)
  }
  const open = [...edges.values()].filter((n) => n < 2).length
  ok('o rosto não tem buraco', open === 0, open)
  ok('a malha do arquivo não muda', geo.getAttribute('position').count === bust('liso').geo.getAttribute('position').count && wearWhole(mesh, made, false) === geo && wholeOf(mesh) === false)
  ok('desfeito, não volta sozinho', wholeFace(geo, { ...lm, whole: false }, texel) === null)

  const url = '/models/lado-liso.glb'
  const old = { ...DEFAULT_RECIPE, landmarks: lm, savedAt: 1 }
  saveRecipe(url, old, undefined, false)
  saveWhole(url, old, face)
  void loadRecipe(url).then((now) => {
    const kept = now?.landmarks?.whole
    ok('a receita guarda a cabeça inteira', !!kept && Object.entries(face.whole as object).every(([k, q]) => JSON.stringify(q) === JSON.stringify(kept[k as keyof typeof kept])), kept)
    ok('entra como um passo do Desfazer', undoCount(url) === 1, undoCount(url))
    const back = undoRecipe(url)
    ok('desfazer devolve os pontos de antes, sem refazer ao abrir', back?.landmarks?.whole === false && back.landmarks.eyeRight.join() === lm.eyeRight.join())
    const bad = parseRecipe({ ...old, landmarks: { ...lm, whole: { ...face.whole, n: [1, 1, 1] } } })
    ok('medida estragada num link é ignorada', !!bad?.landmarks && bad.landmarks.whole === undefined)
    if (fail) process.exit(1)
  })
} else process.exitCode = 1
