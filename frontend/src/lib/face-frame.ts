/**
 * Pontos do rosto e o referencial que eles definem (direita/cima/frente). Compartilhado
 * por todas as peças do rig, para que concordem por construção.
 */
import * as THREE from 'three'
import type { Whole } from './whole-head'
import { reduceGeometry } from './mesh-reduce'

export type LandmarkKey =
  | 'eyeLeft' | 'eyeRight'
  | 'mouthLeft' | 'mouthRight'
  | 'upperLip' | 'lowerLip'
  | 'browLeft' | 'browRight'
  | 'jaw'

/** Landmark positions in the target mesh's LOCAL space (geometry coordinates). */
export interface FaceLandmarks {
  eyeLeft: V3
  eyeRight: V3
  mouthLeft: V3
  mouthRight: V3
  upperLip: V3
  lowerLip: V3
  browLeft?: V3
  browRight?: V3
  jaw?: V3
  /**
   * Para onde o rosto olha, quando se sabe. Sem isso a frente sai do plano olhos-boca, que num
   * focinho comprido fica inclinado para baixo (a boca está bem à frente dos olhos).
   */
  forward?: V3
  /** Os 68 pontos detectados (ordem iBUG), quando houver: encaixe bem mais fiel. */
  points?: V3[]
  /** Os pontos estão na cabeça refeita a partir do lado bom ({@link Whole}); `false` = a pessoa desfez, fica a do arquivo. */
  whole?: Whole | false
}
export type V3 = [number, number, number]

const v = (a: V3) => new THREE.Vector3(a[0], a[1], a[2])

/**
 * Face-local frame + scales derived from the landmarks. Shared by the morph
 * transfer and the mouth and eye builders in face-rig.ts so they agree by
 * construction. `centroid` (mesh centroid) orients `fwd` outward.
 */
export interface FaceFrame {
  right: THREE.Vector3
  up: THREE.Vector3
  fwd: THREE.Vector3
  mouthC: THREE.Vector3
  eyeMid: THREE.Vector3
  mouthW: number
  mouthH: number
  eyeW: number
  faceH: number
}

export function computeFaceFrame(lm: FaceLandmarks, centroid?: THREE.Vector3): FaceFrame {
  const eyeL = v(lm.eyeLeft)
  const eyeR = v(lm.eyeRight)
  const mouthL = v(lm.mouthLeft)
  const mouthR = v(lm.mouthRight)
  const upLip = v(lm.upperLip)
  const loLip = v(lm.lowerLip)
  const mouthC = mouthL.clone().add(mouthR).multiplyScalar(0.5)
  const eyeMid = eyeL.clone().add(eyeR).multiplyScalar(0.5)
  let right = mouthR.clone().sub(mouthL).normalize()
  // Um bigode na frente de um canto só põe esse canto mais à frente que o outro, e o rosto todo virava para o lado
  // (medido: 28° num pescador). Boca e olhos correm juntos; quando discordam tanto, valem os olhos.
  const brow = eyeR.clone().sub(eyeL).normalize()
  if (brow.dot(right) > 0 && brow.dot(right) < Math.cos((20 * Math.PI) / 180)) right = brow
  // Canto da boca marcado mais baixo que o outro: sem os 68 pontos para segurar, o rosto todo inclinava e os globos dos olhos
  // saíam da pele (a partir de 10° no homem azul). Só a altura conta aqui; boca virada para o lado segue valendo.
  const rise = eyeMid.clone().sub(mouthC).normalize()
  if (!lm.points && brow.dot(right) > 0 && Math.abs(Math.asin(right.dot(rise)) - Math.asin(brow.dot(rise))) > (8 * Math.PI) / 180) right = brow
  let up = eyeMid.clone().sub(mouthC)
  up.addScaledVector(right, -up.dot(right)).normalize()
  let fwd = new THREE.Vector3().crossVectors(right, up).normalize()
  if (centroid && mouthC.clone().sub(centroid).dot(fwd) < 0) fwd.negate()
  if (lm.forward) {
    const hint = v(lm.forward)
    hint.addScaledVector(right, -hint.dot(right))
    // Só vale se for uma direção de verdade e não contradisser os olhos acima da boca.
    if (hint.lengthSq() > 1e-12 && Number.isFinite(hint.lengthSq())) {
      const side = fwd.dot(new THREE.Vector3().crossVectors(right, up)) < 0 ? -1 : 1
      const upHint = new THREE.Vector3().crossVectors(hint.normalize(), right).multiplyScalar(side)
      if (upHint.dot(up) > 0.2) { fwd = hint; up = upHint.normalize() }
    }
  }
  return {
    right, up, fwd, mouthC, eyeMid,
    mouthW: Math.max(1e-5, mouthL.distanceTo(mouthR)),
    mouthH: Math.max(mouthL.distanceTo(mouthR) * 0.18, upLip.distanceTo(loLip)),
    eyeW: Math.max(1e-5, eyeL.distanceTo(eyeR)),
    faceH: Math.max(1e-5, eyeMid.distanceTo(mouthC)),
  }
}

/**
 * A linha dos olhos ao lábio (`snout`) só diz para onde o rosto olha num focinho, que avança para a frente. Num rosto chato com
 * o lábio marcado um pouco baixo ela é comprida e aponta para baixo: o personagem aparecia de costas. Quanto ela avança, medido em
 * 57 personagens: rosto de gente até 0,28 do comprimento, focinho de 0,34 para cima.
 */
export const isSnout = (snout: THREE.Vector3, fwd: THREE.Vector3, eyes: number): boolean => snout.length() > eyes && snout.dot(fwd) > 0.3 * snout.length()

/**
 * Quanto o rosto está virado, em radianos, em volta da vertical: o valor do meio entre a linha do focinho (`aheads[0]`),
 * a linha dos olhos e a da boca (`pairs`, da esquerda para a direita). Um ponto marcado fora do lugar estraga só uma das
 * três e o personagem continua de frente. Frente ou costas: quando os dois lábios discordam, desempata o lado dos olhos
 * (um clique que pegou a capa atrás punha o personagem de costas).
 */
export function faceYaw(aheads: THREE.Vector3[], pairs: THREE.Vector3[]): number {
  const eyes = pairs[0]
  const sides = aheads.map((a) => -eyes.z * a.x + eyes.x * a.z >= 0)
  const fwd = sides.every((s) => s === sides[0]) ? aheads[0] : aheads[sides.indexOf(true)]
  const yaw = Math.atan2(fwd.x, fwd.z)
  const turns = pairs.map((d) => {
    const s = -d.z * fwd.x + d.x * fwd.z < 0 ? -1 : 1
    const t = Math.atan2(-d.z * s, d.x * s) - yaw
    return Math.atan2(Math.sin(t), Math.cos(t))
  })
  return yaw + [0, ...turns].sort((a, b) => a - b)[1]
}

/**
 * Para onde o rosto olha, pela própria superfície: a média das normais em volta dos olhos e da
 * boca. Medido em 5 cabeças humanas e 4 com focinho, o resultado fica uns 9° abaixo da frente
 * verdadeira e quase não muda com o comprimento do focinho nem com a densidade da malha. O plano olhos-boca só serve de frente em rosto chato; num focinho a boca fica bem à
 * frente dos olhos e esse plano inclina para baixo, levando junto o corte dos lábios, os olhos
 * e o interior da boca. Devolve `null` se não houver superfície suficiente para decidir.
 */
export function surfaceForward(geo: THREE.BufferGeometry, lm: FaceLandmarks): V3 | null {
  const pos = geo.getAttribute('position')
  if (!pos) return null
  const plane = computeFaceFrame({ ...lm, forward: undefined }, meshCentroid(pos as THREE.BufferAttribute))
  const reach = 0.5 * plane.eyeW
  const sites = [v(lm.eyeLeft), v(lm.eyeRight), v(lm.upperLip).add(v(lm.lowerLip)).multiplyScalar(0.5)]
  const sums = sites.map(() => new THREE.Vector3())
  const idx = geo.index
  const n = idx ? idx.count : pos.count
  const [a, b, c, m, e1, e2] = [0, 1, 2, 3, 4, 5].map(() => new THREE.Vector3())
  for (let t = 0; t + 2 < n; t += 3) {
    a.fromBufferAttribute(pos, idx ? idx.getX(t) : t)
    b.fromBufferAttribute(pos, idx ? idx.getX(t + 1) : t + 1)
    c.fromBufferAttribute(pos, idx ? idx.getX(t + 2) : t + 2)
    m.copy(a).add(b).add(c).multiplyScalar(1 / 3)
    for (let k = 0; k < sites.length; k++) {
      const d2 = m.distanceToSquared(sites[k])
      if (d2 > 6.25 * reach * reach) continue
      // Produto vetorial = normal vezes o dobro da área: triângulo grande pesa mais. O peso cai
      // suave com a distância: com corte seco, malha de poucos polígonos mudava a resposta em 10°.
      sums[k].addScaledVector(e1.subVectors(b, a).cross(e2.subVectors(c, a)), Math.exp(-d2 / (reach * reach)))
    }
  }
  const out = new THREE.Vector3()
  for (let k = 0; k < sums.length; k++) {
    if (sums[k].length() < 0.02 * reach * reach) continue // sem pele ali (órbita vazada, malha aberta)
    // Malha com as faces viradas para dentro: quem decide o sentido é o plano olhos-boca.
    if (sums[k].dot(plane.fwd) < 0) sums[k].negate()
    out.addScaledVector(sums[k].normalize(), k === 2 ? 2 : 1)
  }
  out.addScaledVector(plane.right, -out.dot(plane.right))
  if (!(out.length() > 0.5)) return null
  out.normalize()
  return [out.x, out.y, out.z]
}

/**
 * A frente a usar num rosto, ou `undefined` quando vale o plano olhos-boca.
 *
 * Focinho: a boca fica bem à frente dos olhos, e o plano olhos-boca, que serve de frente num
 * rosto chato, inclina para baixo e leva junto cortes, olhos e interior da boca. A superfície
 * diz para onde o rosto olha (`surfaceForward`) com um desvio constante: em rosto humano ela
 * fica 17° abaixo do plano (medido em 3 cabeças: 12°, 21° e 23°). Somado esse ângulo, as duas
 * respostas coincidem em rosto chato, e aí vale o plano, como sempre valeu. Quando discordam
 * por mais de 7°, é focinho, e vale a superfície.
 */
export function faceForward(geo: THREE.BufferGeometry, lm: FaceLandmarks): V3 | undefined {
  if (lm.forward) return lm.forward
  const seen = surfaceForward(geo, lm)
  if (!seen) return undefined
  const plane = computeFaceFrame(lm, meshCentroid(geo.getAttribute('position') as THREE.BufferAttribute))
  const s = v(seen)
  const side = plane.up.clone().addScaledVector(s, -plane.up.dot(s)).normalize()
  const lift = (17 * Math.PI) / 180
  s.multiplyScalar(Math.cos(lift)).addScaledVector(side, Math.sin(lift))
  const t = Math.min(1, Math.max(0, ((plane.fwd.angleTo(s) * 180) / Math.PI - 7) / 5))
  const w = t * t * (3 - 2 * t)
  if (!(w > 0)) return undefined
  const out = plane.fwd.clone().lerp(s, w).normalize()
  return [out.x, out.y, out.z]
}

/**
 * Caixa de cada malha em repouso. A que o three calcula soma o alcance de todos os morphs: com as
 * expressões montadas ela ia muito além do modelo, o "meio" caía na frente do rosto e o
 * personagem era virado de costas.
 */
export function restBoxes(root: THREE.Object3D): void {
  root.traverse((o) => {
    const g = (o as THREE.Mesh).geometry
    const pos = g?.getAttribute('position')
    if (pos) g.boundingBox = new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute)
  })
}

export function meshCentroid(pos: THREE.BufferAttribute): THREE.Vector3 {
  const c = new THREE.Vector3()
  const n = pos.count
  for (let i = 0; i < n; i++) c.x += pos.getX(i), (c.y += pos.getY(i)), (c.z += pos.getZ(i))
  return c.multiplyScalar(1 / Math.max(1, n))
}

// ── Persistence ───────────────────────────────────────────────────────────────

const STORE_KEY = 'gr3d.faceRig.v2'
type RigStore = Record<string, FaceLandmarks>

function readStore(): RigStore {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') as RigStore
  } catch {
    return {}
  }
}

export function rigKey(url: string): string {
  if (!url) return ''
  if (url.startsWith('blob:')) return url
  return url.split('?')[0]
}

export function loadLandmarks(url: string): FaceLandmarks | null {
  const key = rigKey(url)
  if (!key) return null
  const lm = readStore()[key]
  // Require the v2 fields (upper/lower lip) to apply automatically.
  if (lm && lm.upperLip && lm.lowerLip) return lm
  return null
}

/**
 * Meio dos lábios estimado dos 4 pontos clicados (olhos e cantos da boca): um raio de fora do
 * modelo para o meio dos cantos, um pouco acima e um pouco abaixo. `source` é a geometria sem
 * os cortes do rig.
 */
export function lipsFromCorners(
  mesh: THREE.Mesh, source: THREE.BufferGeometry, m: Pick<FaceLandmarks, 'eyeLeft' | 'eyeRight' | 'mouthLeft' | 'mouthRight'>,
): { upperLip: V3; lowerLip: V3 } | null {
  const geo = mesh.geometry
  const v = (p: [number, number, number]) => new THREE.Vector3(p[0], p[1], p[2])
  const [eL, eR, mL, mR] = [v(m.eyeLeft), v(m.eyeRight), v(m.mouthLeft), v(m.mouthRight)]
  const right = eR.clone().sub(eL)
  const span = right.length()
  const mid = mL.clone().add(mR).multiplyScalar(0.5)
  const up = eL.clone().add(eR).multiplyScalar(0.5).sub(mid)
  if (!(span > 1e-9)) return null
  right.divideScalar(span)
  up.addScaledVector(right, -up.dot(right))
  if (!(up.length() > 1e-9)) return null
  up.normalize()
  // Para fora do modelo, sem supor para que lado a cabeça olha.
  const fwd = new THREE.Vector3().crossVectors(right, up)
  geo.computeBoundingBox()
  const centre = geo.boundingBox?.getCenter(new THREE.Vector3())
  if (centre && mid.clone().sub(centre).dot(fwd) < 0) fwd.negate()
  mesh.updateWorldMatrix(true, false)
  // O raio parte de fora do modelo inteiro: num focinho comprido, um vão dos olhos à frente
  // dos cantos da boca ainda é dentro do focinho.
  const reach = geo.boundingBox ? geo.boundingBox.getSize(new THREE.Vector3()).length() : span
  const ray = new THREE.Raycaster()
  const onSurface = (p: THREE.Vector3): [number, number, number] => {
    const from = mesh.localToWorld(p.clone().addScaledVector(fwd, reach))
    const dir = fwd.clone().negate().transformDirection(mesh.matrixWorld)
    ray.set(from, dir)
    const hit = ray.intersectObject(mesh, false)[0]
    const q = hit ? mesh.worldToLocal(hit.point.clone()) : p
    return [q.x, q.y, q.z]
  }
  const lips = () => ({
    upperLip: onSurface(mid.clone().addScaledVector(up, 0.06 * span)),
    lowerLip: onSurface(mid.clone().addScaledVector(up, -0.06 * span)),
  })
  const first = lips()
  // Olhos de lado (réptil, cavalo): a linha olhos-boca não diz onde é a frente (num kobold de
  // teste os cantos da boca ficam atrás dos olhos). Quem diz é a soma das normais dos dois olhos,
  // que ainda olham um pouco para a frente. A ponta do focinho é o ponto mais longe do meio dos
  // cantos em volta dessa direção, no plano de simetria; o cosseno desfavorece chifre e testa.
  // ponytail: 112 raios sem BVH, na malha reduzida (medido: 20 s com 112 raios na malha de 1 milhão).
  const pos = source.getAttribute('position')
  const idx = source.index
  const normals = [eL, eR].map((eye) => {
    const sum = new THREE.Vector3()
    const [a, b, c] = [0, 1, 2].map(() => new THREE.Vector3())
    const n = idx ? idx.count : pos.count
    for (let t = 0; t + 2 < n; t += 3) {
      a.fromBufferAttribute(pos, idx ? idx.getX(t) : t)
      if (a.distanceToSquared(eye) > 0.01 * span * span) continue
      b.fromBufferAttribute(pos, idx ? idx.getX(t + 1) : t + 1)
      c.fromBufferAttribute(pos, idx ? idx.getX(t + 2) : t + 2)
      sum.add(b.sub(a).cross(c.sub(a)))
    }
    return sum.normalize()
  })
  if (normals[0].dot(right) > 0) normals[0].negate() // malha de faces viradas: o sentido é para fora
  if (normals[1].dot(right) < 0) normals[1].negate()
  const f0 = normals[0].clone().add(normals[1])
  f0.addScaledVector(right, -f0.dot(right))
  if (normals[0].lengthSq() > 0.5 && normals[1].lengthSq() > 0.5 && normals[0].dot(normals[1]) < 0.5 && f0.length() > 0.2) {
    f0.normalize()
    const lite = new THREE.Mesh(reduceGeometry(source, 100_000))
    lite.matrixWorld.copy(mesh.matrixWorld)
    const u0 = new THREE.Vector3().crossVectors(f0, right)
    let best = 0
    for (let deg = -75; deg <= 75; deg += 3) {
      const t = (deg * Math.PI) / 180
      const dir = f0.clone().multiplyScalar(Math.cos(t)).addScaledVector(u0, Math.sin(t))
      ray.set(mesh.localToWorld(mid.clone().addScaledVector(dir, reach)), dir.clone().negate().transformDirection(mesh.matrixWorld))
      const hit = ray.intersectObject(lite, false)[0]
      const score = hit ? mesh.worldToLocal(hit.point.clone()).distanceTo(mid) * Math.cos(t) : 0
      if (score > best) { best = score; fwd.copy(dir) }
    }
    up.crossVectors(fwd, right).normalize()
    if (up.dot(eL.clone().add(eR).multiplyScalar(0.5).sub(mid)) < 0) up.negate()
    // O ponto mais longe é o nariz; a linha da boca é o primeiro entalhe do perfil abaixo dele.
    const [tip, top] = [fwd.clone(), up.clone()]
    const at = (deg: number) => tip.clone().multiplyScalar(Math.cos((deg * Math.PI) / 180)).addScaledVector(top, -Math.sin((deg * Math.PI) / 180))
    const far = Array.from({ length: 61 }, (_, i) => {
      const dir = at(i * 0.5)
      ray.set(mesh.localToWorld(mid.clone().addScaledVector(dir, reach)), dir.clone().negate().transformDirection(mesh.matrixWorld))
      const hit = ray.intersectObject(lite, false)[0]
      return hit ? mesh.worldToLocal(hit.point.clone()).distanceTo(mid) : 0
    })
    const notch = (i: number) => Math.min(Math.max(...far.slice(Math.max(0, i - 8), i)), Math.max(...far.slice(i + 1, i + 9))) - far[i]
    const found = far.findIndex((d, i) => i > 2 && i < far.length - 3 && d > 0 && notch(i) > 0.004 * d && far[i] <= Math.min(far[i - 1], far[i + 1]))
    if (found > 0) {
      fwd.copy(at(found * 0.5))
      up.crossVectors(fwd, right).normalize()
      if (up.dot(top) < 0) up.negate()
    }
    return lips()
  }
  // Focinho: o plano olhos-boca aponta para baixo e o raio erra a linha dos lábios. Com uma
  // primeira estimativa dos lábios já dá para perguntar à superfície onde é a frente.
  const seen = faceForward(source, { ...m, ...first })
  if (!seen) return first
  fwd.set(seen[0], seen[1], seen[2])
  up.crossVectors(fwd, right).normalize()
  if (up.dot(eL.clone().add(eR).multiplyScalar(0.5).sub(mid)) < 0) up.negate()
  return lips()
}

/** Que pontos do iBUG acompanham cada marca, quando o usuário a corrige. */
const FOLLOW: Record<LandmarkKey, number[]> = {
  eyeLeft: [36, 37, 38, 39, 40, 41],
  eyeRight: [42, 43, 44, 45, 46, 47],
  mouthLeft: [48, 60],
  mouthRight: [54, 64],
  upperLip: [49, 50, 51, 52, 53, 61, 62, 63],
  lowerLip: [55, 56, 57, 58, 59, 65, 66, 67],
  browLeft: [17, 18, 19, 20, 21],
  browRight: [22, 23, 24, 25, 26],
  jaw: [7, 8, 9],
}

/** Leva os pontos detectados junto com a marca corrigida à mão. */
export function movePoints(points: V3[], key: LandmarkKey, from: V3, to: V3): V3[] {
  const move = new Set(FOLLOW[key])
  return points.map((p, i) => (move.has(i) ? [p[0] + to[0] - from[0], p[1] + to[1] - from[1], p[2] + to[2] - from[2]] : p))
}

/**
 * Lábio marcado na nuca: até a 0.7.86, o clique atravessava a boca do rosto montado, e o personagem ficava salvo
 * virado e furado. Os lábios se tocam na boca fechada (56 personagens medidos: até 0,54 da largura da boca
 * entre eles; no estragado, 3,9), então o que fugiu volta para junto do outro, com os pontos finos dele.
 */
export function healLips(lm: FaceLandmarks): FaceLandmarks {
  const v = (p: V3) => new THREE.Vector3(...p)
  const [up, low, a, b] = [v(lm.upperLip), v(lm.lowerLip), v(lm.mouthLeft), v(lm.mouthRight)]
  const eyes = v(lm.eyeLeft).add(v(lm.eyeRight)).multiplyScalar(0.5)
  const [wide, gap, mid] = [a.distanceTo(b), up.distanceTo(low), a.clone().add(b).multiplyScalar(0.5)]
  if (!(gap > 1.5 * wide && gap > v(lm.eyeLeft).distanceTo(v(lm.eyeRight)))) return lm
  const lost = up.distanceTo(mid) > low.distanceTo(mid) ? 'upperLip' : 'lowerLip'
  const step = eyes.sub(mid).normalize().multiplyScalar(0.15 * wide * (lost === 'upperLip' ? 1 : -1))
  const back = (lost === 'upperLip' ? low : up).clone().add(step).toArray() as V3
  return { ...lm, [lost]: back, ...(lm.points && { points: movePoints(lm.points, lost, lm[lost], back) }) }
}
