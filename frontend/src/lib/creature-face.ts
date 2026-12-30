/**
 * Olhos e boca de uma criatura (réptil, felino, ave…), que o detector de gente não acha. Só no app do PC: quem
 * reconhece as partes é a rede de visão do motor local (worker-3dgen/face_points.py). Aqui se desenham as vistas,
 * acha-se para onde a cabeça olha (pode estar virada em relação ao corpo) e levam-se os pontos para a malha.
 */
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { FaceLandmarks, V3 } from './face-frame'
import { muzzleFrame } from './muzzle-rig'
import type { AvatarLook } from './avatar-recipe'

type Name = 'eyeLeft' | 'eyeRight' | 'mouthLeft' | 'mouthRight' | 'upperLip' | 'lowerLip'
type Peak = [x: number, y: number, likeness: number]
type Peaks = Record<string, Partial<Record<Name, Peak>>>
type View = Peaks & { bird: number; traits: Record<string, number> }
/** Quadro de uma vista: centro (no modelo sem giro) e meio lado. */
interface Frame { center: THREE.Vector3; half: number }

const NAMES: Name[] = ['eyeLeft', 'eyeRight', 'mouthLeft', 'mouthRight', 'upperLip', 'lowerLip']
const TURNS = [0, 30, -30, 60, -60]
const SIDE = 518
/** As criaturas de fábrica, com os pontos conhecidos. Mudou alguma? Troque a chave. */
const KNOWN = ['dragao', 'lobo', 'onca', 'ave']
const KEY = 'fabrica-1'
const rad = THREE.MathUtils.degToRad

/** Pontos vistos de cada lado: com o modelo girado para um lado, o outro olho some atrás do focinho. */
const seenAt = (turn: number): Name[] => (turn > 0 ? ['eyeLeft', 'mouthLeft', 'upperLip', 'lowerLip'] : turn < 0 ? ['eyeRight', 'mouthRight', 'upperLip', 'lowerLip'] : NAMES)

class Stage {
  private renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  private scene = new THREE.Scene()
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 20)
  private caster = new THREE.Raycaster()
  mesh = new THREE.Mesh()
  private base = new THREE.Matrix4()

  constructor() {
    this.renderer.setSize(SIDE, SIDE, false)
    this.scene.background = new THREE.Color(0x808890)
    const sun = new THREE.DirectionalLight(0xffffff, 1.2)
    sun.position.set(0.3, 0.8, 1)
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x777788, 2.4), sun, this.mesh)
    this.mesh.matrixAutoUpdate = false
  }

  /** Põe um modelo em cena com o maior lado valendo 1,6 e o centro na origem. */
  show(geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], given: THREE.Matrix4) {
    this.mesh.geometry = geometry
    this.mesh.material = (Array.isArray(material) ? material : [material]).map((m) => Object.assign(m.clone(), { metalness: 0, side: THREE.DoubleSide }))
    if (!Array.isArray(material)) this.mesh.material = (this.mesh.material as THREE.Material[])[0]
    const box = new THREE.Box3().setFromBufferAttribute(geometry.getAttribute('position') as THREE.BufferAttribute).applyMatrix4(given)
    const size = box.getSize(new THREE.Vector3())
    const k = 1.6 / Math.max(size.x, size.y, size.z)
    this.base.makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(box.getCenter(new THREE.Vector3()).negate())).multiply(given)
  }

  private aim(turn: number, { center, half }: Frame) {
    const spin = new THREE.Matrix4().makeRotationY(rad(turn))
    this.mesh.matrix.multiplyMatrices(spin, this.base)
    this.mesh.updateMatrixWorld(true)
    const at = center.clone().applyMatrix4(spin)
    Object.assign(this.camera, { left: -half, right: half, top: half, bottom: -half })
    this.camera.position.set(at.x, at.y, 10)
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld(true)
  }

  photo(turn: number, frame: Frame): string {
    this.aim(turn, frame)
    this.renderer.render(this.scene, this.camera)
    return this.renderer.domElement.toDataURL('image/jpeg', 0.95)
  }

  /** Claridade (0 a 100) de cada lugar da vista, em volta de (x, y) de 0 a 1. */
  light(turn: number, frame: Frame): (x: number, y: number) => number | null {
    this.aim(turn, frame)
    this.renderer.render(this.scene, this.camera)
    const sheet = Object.assign(document.createElement('canvas'), { width: SIDE, height: SIDE }).getContext('2d')!
    sheet.drawImage(this.renderer.domElement, 0, 0)
    const { data } = sheet.getImageData(0, 0, SIDE, SIDE)
    return (x, y) => {
      const [i, j] = [Math.round(x * SIDE), Math.round(y * SIDE)]
      if (i < 2 || j < 2 || i > SIDE - 3 || j > SIDE - 3) return null
      let sum = 0
      for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) {
        const k = 4 * ((j + b) * SIDE + i + a)
        const [red, green, blue] = [data[k], data[k + 1], data[k + 2]].map((q) => (q / 255) ** 2.2)
        sum += 0.2126 * red + 0.7152 * green + 0.0722 * blue
      }
      return Math.max(0, 116 * Math.cbrt(sum / 25) - 16)
    }
  }

  /** Quadro da parte de cima: em corpo inteiro a cabeça some na vista de longe. */
  top(): Frame {
    const pos = this.mesh.geometry.getAttribute('position')
    const [v, sum] = [new THREE.Vector3(), new THREE.Vector3()]
    let [high, n] = [-Infinity, 0]
    const step = Math.max(1, Math.floor(pos.count / 20000))
    const all: THREE.Vector3[] = []
    for (let i = 0; i < pos.count; i += step) { all.push(v.fromBufferAttribute(pos, i).applyMatrix4(this.base).clone()); high = Math.max(high, v.y) }
    for (const p of all) if (p.y > high - 0.6) { sum.add(p); n++ }
    return { center: sum.divideScalar(n).setY(high - 0.35), half: 0.42 }
  }

  /** O ponto da pele mais perto de `p`, visto de frente para o rosto. */
  onto(turn: number, p: THREE.Vector3): THREE.Vector3 | null {
    return this.touch(turn, { center: p, half: 1 }, [0.5, 0.5, 0])
  }

  /** O ponto da pele visto em (x, y), de volta ao modelo sem giro; o mais próximo, se cair no vazio. */
  touch(turn: number, frame: Frame, [x, y]: Peak): THREE.Vector3 | null {
    this.aim(turn, frame)
    for (const r of [0, 0.01, 0.025]) for (let k = 0; k < (r ? 8 : 1); k++) {
      const [dx, dy] = [r * Math.cos((k * Math.PI) / 4), r * Math.sin((k * Math.PI) / 4)]
      this.caster.setFromCamera(new THREE.Vector2((x + dx) * 2 - 1, 1 - (y + dy) * 2), this.camera)
      const hit = this.caster.intersectObject(this.mesh, false)[0]
      if (hit) return hit.point.applyMatrix4(new THREE.Matrix4().makeRotationY(-rad(turn)))
    }
    return null
  }

  /** Onde um ponto da malha aparece na vista, ou `null` se está escondido. */
  spot(turn: number, frame: Frame, p: V3): [number, number] | null {
    this.aim(turn, frame)
    const at = this.mesh.localToWorld(new THREE.Vector3(...p))
    const s = at.clone().project(this.camera)
    this.caster.setFromCamera(new THREE.Vector2(s.x, s.y), this.camera)
    const hit = this.caster.intersectObject(this.mesh, false)[0]
    return hit && hit.point.z - at.z < 0.06 * frame.half ? [(s.x + 1) / 2, (1 - s.y) / 2] : null
  }

  /** Bocarra já aberta: logo abaixo do beiço há um vão, depois a mandíbula, fina, e outro vão (o peito segue até embaixo). */
  gaping(turn: number, tip: THREE.Vector3, eyes: THREE.Vector3): boolean {
    const ahead = tip.clone().sub(eyes).setY(0)
    const L = ahead.length()
    let [gap, jaw] = [0, 0]
    for (let k = 1; k <= 45; k++) {
      const p = this.onto(turn, tip.clone().setY(tip.y - 0.03 * k * L))
      const deep = !p || p.sub(tip).dot(ahead) / (L * L) < -0.5
      if (!gap && !deep && k > 5) return false
      if (deep && jaw) return true
      if (deep) gap++
      else if (gap >= 3 && ++jaw > 14) return false
    }
    return false
  }

  toModel = (p: V3) => new THREE.Vector3(...p).applyMatrix4(this.base)
  toMesh = (p: THREE.Vector3): V3 => p.clone().applyMatrix4(this.base.clone().invert()).toArray().map((x) => Number(x.toPrecision(6))) as V3

  close() {
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }
}

/**
 * A boca lida no meio do beiço de cima desce até a linha dela (dragão: abria um dedo acima dos dentes). Quanto descer, em
 * distâncias entre os olhos (0 = já está certa). `row(v)` é a claridade da pele a `v` abaixo do ponto lido. Só vale uma linha
 * bem mais escura (15 pontos; medido: 18 e 23 nos errados, até 11 nos certos) que o ponto lido, a pele de cima e a de baixo: a sombra do queixo não clareia depois (kobold, minotauro).
 */
export function lipLine(row: (v: number) => number | null): number {
  const list = (from: number, to: number) => Array.from({ length: Math.round((to - from) / 0.02) + 1 }, (_, k) => row(from + 0.02 * k)).filter((q) => q !== null)
  const here = Math.min(...list(-0.04, 0.04))
  let best = [0, Infinity]
  for (let v = 0.08; v < 0.25; v += 0.02) {
    const q = row(v)
    const above = list(-0.16, v - 0.06).sort((x, y) => x - y)
    if (q !== null && q < best[1] && Math.min(here, above[above.length >> 1], Math.max(...list(v + 0.04, v + 0.1))) - q > 15) best = [v, q]
  }
  return best[0]
}

/** O bico de uma ave de cara chata (coruja): a crista estreita que desce do meio dos olhos. `deep(x, y)` é a frente da pele a `x` do
 *  meio e `y` acima dos olhos, tudo em distâncias entre os olhos. Devolve a ponta, [x, y, z]. */
export function beakTip(deep: (x: number, y: number) => number | null): V3 | null {
  const rows: { tip: V3; rise: number }[] = []
  for (let y = -0.05; y > -1; y -= 0.05) {
    let row = { tip: [0, y, 0] as V3, rise: 0 }
    for (let x = -0.15; x < 0.16; x += 0.05) {
      const [z, a, b] = [deep(x, y), deep(x - 0.2, y), deep(x + 0.2, y)]
      if (z !== null && a !== null && b !== null && z - (a + b) / 2 > row.rise) row = { tip: [x, y, z], rise: z - (a + b) / 2 }
    }
    rows.push(row)
  }
  const top = rows.reduce((p, q) => (q.rise > p.rise ? q : p))
  if (top.rise < 0.12) {
    // Bico largo (papagaio) não faz crista: a ponta é onde a pele do meio cai de uma vez.
    const drop = (y: number) => (deep(0, y) ?? 0) - (deep(0, y - 0.15) ?? Infinity)
    const y = rows.map((r) => r.tip[1]).filter((q) => q < -0.3).reduce((p, q) => (drop(q) > drop(p) + 0.02 ? q : p), -0.35)
    return drop(y) < 0.12 ? null : [0, y, deep(0, y)!]
  }
  let k = rows.indexOf(top)
  while (rows[k + 1]?.rise > 0.75 * top.rise) k++
  return rows[k].tip
}

/** A boca de um bico curto e curvo: ela sai do lado, na raiz do bico, e passa por baixo da ponta. Cortada só na altura da ponta, a
 *  coruja, o corvo e o papagaio mal abriam o bico. Tudo em distâncias entre os olhos, como em `beakTip`. */
export function hookBeak([x, y, z]: V3, deep: (x: number, y: number) => number | null): Record<'left' | 'right' | 'upper' | 'lower', V3> {
  const [w, root] = [0.24, 0.55 * y]
  // Nunca mais íngreme que 45 graus: num bico que desce reto (coruja) o de cima passava por mandíbula e era ele que subia.
  const side = Math.min(z + 0.45 * y, ...[-w, w].map((s) => (deep(x + s, root) ?? z) - 0.08))
  return { left: [x - w, root, side], right: [x + w, root, side], upper: [x, y, z], lower: [x, y - 0.08, z - 0.04] }
}

/** A boca de um bico comprido (tucano, corvo): os lábios lidos caem na ponta dele, e só ela abria. O corte fica no meio da altura, e os
 *  cantos na raiz do bico. `tip` = [y, z] da ponta e `front(y)` = frente da pele no meio, a partir dos olhos e em distâncias entre eles.
 *  Bico que não avança (coruja, papagaio, gavião: até 0,63) devolve null: ali o corte partiria o bico de cima. */
export function longBeak([y, z]: [number, number], front: (y: number) => number | null): Record<'corner' | 'upper' | 'lower', [number, number]> | null {
  const ahead = front(0.53 * y)
  if (z < 0.7 || y > -0.3 || ahead === null || ahead < 0.7) return null
  return { corner: [0.28 * y, 0.15], upper: [0.53 * y + 0.03, ahead], lower: [0.53 * y - 0.04, ahead] }
}

/** Quadro da cabeça a partir dos pontos: o mesmo enquadramento nas referências e no modelo novo. */
function headFrame(at: Record<Name, THREE.Vector3>): Frame {
  const eyes = at.eyeLeft.clone().add(at.eyeRight).multiplyScalar(0.5)
  const eye = at.eyeLeft.distanceTo(at.eyeRight)
  const center = new THREE.Box3().setFromPoints(Object.values(at)).getCenter(new THREE.Vector3())
  center.y += 0.1 * eye
  return { center, half: 1.15 * Math.max(eye, at.upperLip.distanceTo(eyes)) }
}

async function references() {
  const out: { image: string; yaw: number; points: Partial<Record<Name, [number, number]>> }[] = []
  const stage = new Stage()
  try {
    for (const name of KNOWN) {
      const [gltf, recipe] = await Promise.all([new GLTFLoader().loadAsync(`/models/${name}.glb`), fetch(`/models/${name}.rig.json`).then((r) => r.json())])
      gltf.scene.updateMatrixWorld(true)
      let mesh: THREE.Mesh | undefined
      gltf.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) mesh ??= o as THREE.Mesh })
      if (!mesh) continue
      if (!mesh.geometry.getAttribute('normal')) mesh.geometry.computeVertexNormals()
      stage.show(mesh.geometry, mesh.material, mesh.matrixWorld)
      const frame = headFrame(Object.fromEntries(NAMES.map((n) => [n, stage.toModel(recipe.landmarks[n])])) as Record<Name, THREE.Vector3>)
      for (const yaw of TURNS) {
        const points = Object.fromEntries(NAMES.flatMap((n) => { const p = stage.spot(yaw, frame, recipe.landmarks[n]); return p ? [[n, p]] : [] }))
        out.push({ image: stage.photo(yaw, frame), yaw, points })
      }
    }
  } finally {
    stage.close()
  }
  return out
}

async function peaks(images: string[]): Promise<View[] | null> {
  const ask = (refs: unknown[]) => fetch('/api/local/face-points', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ images, key: KEY, refs }) })
  let r = await ask([])
  if (r.status === 409) r = await ask(await references())
  return r.ok ? (await r.json()).views : null
}

/** Semelhança média abaixo disto não é rosto de bicho. Medido com as 23 cabeças: objetos (barco, baú, casa, caminhão, carro) até 0,38; bichos de 0,41 para cima. */
export const LEAST = 0.4
/** Altura máxima do canto da boca em relação ao beiço, em larguras da boca, numa cara chata. */
const LEVEL = 0.05
/** Daqui para cima é bicho com certeza, mesmo de cara chata (gato, touro). Medido: de 0,57 a 0,74. */
export const SURE = 0.52
/** Focinho que se garante a ele, em larguras de boca: o rig de focinho pede mais de 0,45, e mais de 0,55 para fechar olho sem globo. */
const SNOUT = 0.62
/** Média das cinco vistas acima disto é cabeça de ave. Medido na biblioteca do dono: as duas aves, 0,79 e 0,83; o resto, até 0,38. */
const BIRD = 0.6

/** O que a cabeça é, para nascer com a boca, os olhos e a pele certos. */
export interface Traits { presetId?: string; look?: AvatarLook }

/** Cada nota passa de 0,5 quando a rede reconhece a marca. A espécie é a de nota maior. */
export function traitsOf(views: Record<string, number>[]): Traits {
  const mean = (name: string) => views.reduce((sum, v) => sum + (v[name] ?? 0), 0) / views.length
  const [best] = ['feline', 'reptile', 'canine'].sort((a, b) => mean(b) - mean(a))
  const presetId = mean(best) > 0.5 ? best : undefined
  const look: AvatarLook = { ...(!presetId && mean('grazer') > 0.5 && { teeth: { kind: 'flat' as const } }), ...(mean('glasses') > 0.5 && { glasses: true }) }
  return { ...(presetId && { presetId }), ...(Object.keys(look).length && { look }) }
}

/** Olha a cabeça de frente e um pouco de cada lado, com o rosto já achado. Sem a rede neste PC, nada. */
export async function creatureTraits(source: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], given: THREE.Matrix4, face: FaceLandmarks): Promise<Traits> {
  const stage = new Stage()
  try {
    stage.show(source, material, given)
    const at = Object.fromEntries(NAMES.map((n) => [n, stage.toModel(face[n] as V3)])) as Record<Name, THREE.Vector3>
    const across = at.eyeRight.clone().sub(at.eyeLeft)
    const yaw = THREE.MathUtils.radToDeg(Math.atan2(across.z, across.x))
    const views = await peaks([0, 30, -30].map((w) => stage.photo(yaw + w, headFrame(at))))
    return views ? traitsOf(views.map((v) => v.traits)) : {}
  } finally {
    stage.close()
  }
}

interface Seen { likeness?: number; yaw?: number; accord?: number; face?: FaceLandmarks; beak?: boolean }
/** Uma vista da volta inteira de onde a busca de perto pode partir. */
export interface Start { s: number; turn: number; at: Record<Name, THREE.Vector3> }

/** O melhor começo e mais dois, cada um olhando para outro lado: o desenho muda um pouco de uma placa de vídeo para outra, e
 *  por isso o lagarto começava pela nuca e o draconato por um lugar sem boca. */
export function startsOf(all: Start[]): Start[] {
  const kept: Start[] = []
  for (const a of [...all].sort((p, q) => q.s - p.s)) if (kept.length < 3 && kept.every((k) => Math.abs((((a.turn - k.turn) % 360) + 540) % 360 - 180) >= 30)) kept.push(a)
  return kept
}

/** Sem a dobra do papo, embaixo do queixo, que ganhava dos cantos da boca no voto (crocodilo, dragão-barbudo). Medido em 43 criaturas: o canto
 *  certo fica até 0,11 abaixo da ponta, em distâncias entre os olhos; a dobra, a 0,30 e 0,46. Se só há palpites baixos, ficam eles. */
export function aboveFold<T extends { p: { y: number } }>(all: T[], tipY: number, eye: number): T[] {
  const high = all.filter((h) => tipY - h.p.y < 0.2 * eye)
  return high.length ? high : all
}

/** Outro começo só vale se convence mais: cada tentativa é mais uma chance de acaso. Em todas elas, seis objetos (barco,
 *  caminhão, baú) deram até 0,38; os bichos, de 0,41 para cima. */
export const better = (likeness = 0, before = 0) => likeness >= Math.max(0.4, before + 0.02)

export async function creatureFace(source: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], given: THREE.Matrix4, seen: Seen = {}): Promise<FaceLandmarks | null> {
  const starts: Start[] = []
  for (let k = 0; k === 0 || k < starts.length; k++) {
    const now: Seen = {}
    const face = await search(source, material, given, now, starts, k)
    if (k && !better(now.likeness, seen.likeness)) continue
    if (!k || now.face) Object.assign(seen, now)
    if (face) return face
  }
  return null
}

async function search(source: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], given: THREE.Matrix4, seen: Seen, starts: Start[], first: number): Promise<FaceLandmarks | null> {
  const stage = new Stage()
  try {
    stage.show(source, material, given)
    // Volta inteira, de longe e só a parte de cima: para onde a cabeça olha.
    const round = Array.from({ length: 12 }, (_, k) => k * 30)
    const FACE = ['eyeLeft', 'eyeRight', 'mouthLeft', 'mouthRight'] as const
    const straight = (p: Partial<Record<Name, Peak>>) => p.eyeLeft![0] < p.eyeRight![0] && Math.max(p.eyeLeft![1], p.eyeRight![1]) < Math.max(p.upperLip![1], p.lowerLip![1])
    const all: Start[] = []
    if (!starts.length) for (const frame of [{ center: new THREE.Vector3(), half: 0.85 }, stage.top()]) {
      const far = await peaks(round.map((y) => stage.photo(y, frame)))
      if (!far) return null
      round.forEach((turn, k) => {
        const front = far[k]['0']
        let s = FACE.reduce((a, n) => a + front[n]![2], 0) / 4 - (straight(front) ? 0 : 0.3)
        for (const w of [30, -30]) { const p = far[(k + w / 30 + 12) % 12][String(w)]; s += seenAt(w).slice(0, 2).reduce((a, n) => a + (p[n]?.[2] ?? 0), 0) / 4 }
        const spots = Object.fromEntries(NAMES.map((n) => [n, stage.touch(turn, frame, front[n]!)])) as Record<Name, THREE.Vector3 | null>
        if (Object.values(spots).every(Boolean)) all.push({ s, turn, at: spots as Start['at'] })
      })
    }
    if (!starts.length) starts.push(...startsOf(all))
    if (!starts[first]) return null
    let yaw = starts[first].turn
    let at: Record<Name, THREE.Vector3 | null> | null = starts[first].at
    let [likeness, accord] = [0, 0]
    let hearts: THREE.Vector3[] = []
    let blunt = false
    /** Plano do meio dado pelo focinho, quando os dois olhos caem no mesmo lugar mesmo já de frente. */
    let profile = false
    let middle: { p: THREE.Vector3; across: THREE.Vector3; gap: number } | null = null
    // De perto, em cinco vistas; a segunda volta já parte do giro certo.
    for (let pass = 0, good = 0; pass < 6 && good < 2; pass++) {
      const frame = headFrame(at as Record<Name, THREE.Vector3>)
      const near = await peaks(TURNS.map((w) => stage.photo(yaw + w, frame)))
      if (!near) return null
      seen.beak = near.reduce((sum, v) => sum + v.bird, 0) / near.length > BIRD
      const heard = new Map<Name, { p: THREE.Vector3; s: number }[]>(NAMES.map((n) => [n, []]))
      TURNS.forEach((w, i) => {
        for (const n of seenAt(w)) {
          const peak = near[i][String(w)]?.[n]
          const p = peak && stage.touch(yaw + w, frame, peak)
          if (p) heard.get(n)!.push({ p, s: peak[2] })
        }
      })
      // Vale o ponto com que as outras vistas mais concordam.
      const span = 0.25 * frame.half
      const vote = (list: { p: THREE.Vector3; s: number }[]) => {
        const votes = list.map((a) => list.reduce((s, b) => s + b.s * Math.exp(-((a.p.distanceTo(b.p) / span) ** 2)), 0))
        const top = Math.max(...votes)
        const h = list[votes.indexOf(top)]
        // Quanto as vistas concordam com o ponto escolhido, de 0 a 1.
        return h && { ...h, agree: top / list.reduce((s, b) => s + b.s, 0) }
      }
      if (middle) {
        // Os dois votaram no olho mais nítido: agora cada um só vale do seu lado, e lado sem voto espelha o outro.
        const { p, across, gap } = middle
        const off = (h: { p: THREE.Vector3 }) => h.p.clone().sub(p).dot(across)
        const both = [...heard.get('eyeLeft')!, ...heard.get('eyeRight')!]
        const sides = [both.filter((h) => off(h) < -gap), both.filter((h) => off(h) > gap)]
        for (const k of [0, 1]) if (!sides[k].length) for (const h of sides[1 - k]) {
          const q = stage.onto(yaw + (k ? -45 : 45), h.p.clone().addScaledVector(across, -2 * off(h)))
          if (q) sides[k].push({ p: q, s: h.s })
        }
        heard.set('eyeLeft', sides[0]).set('eyeRight', sides[1])
      }
      const [eyeL, eyeR, upper, lower] = (['eyeLeft', 'eyeRight', 'upperLip', 'lowerLip'] as const).map((n) => vote(heard.get(n)!))
      if (!eyeL || !eyeR || !upper || !lower) return null
      // Um lado do rosto confere o outro: os cantos da boca votam juntos, com o direito espelhado no esquerdo.
      const eyes = eyeL.p.clone().add(eyeR.p).multiplyScalar(0.5)
      const across = eyeR.p.clone().sub(eyeL.p).setY(0)
      const eye = across.length()
      const tip = upper.p.clone().add(lower.p).multiplyScalar(0.5)
      const ahead = tip.clone().sub(eyes).setY(0)
      if (eye < 0.4 * ahead.length()) {
        // De perfil os dois olhos caem no mesmo lugar: quem diz para onde a cabeça olha é o focinho.
        const side = new THREE.Vector3(ahead.z, 0, -ahead.x).multiplyScalar(0.45)
        yaw = -THREE.MathUtils.radToDeg(Math.atan2(ahead.x, ahead.z))
        const beside = (p: THREE.Vector3, k: number) => p.clone().addScaledVector(side, k)
        at = { eyeLeft: beside(eyes, -1), eyeRight: beside(eyes, 1), mouthLeft: beside(tip, -1), mouthRight: beside(tip, 1), upperLip: tip, lowerLip: tip } as Record<Name, THREE.Vector3>
        if (profile) middle = { p: tip, across: side.clone().normalize(), gap: 0.1 * ahead.length() }
        profile = true
        good = 0
        continue
      }
      good++
      across.normalize()
      const mirror = (p: THREE.Vector3) => p.clone().addScaledVector(across, -2 * p.clone().sub(eyes).dot(across))
      // Num focinho o canto fica bem atrás da ponta; palpite colado nela é a frente do beiço.
      const snout = tip.clone().sub(eyes).dot(new THREE.Vector3(-across.z, 0, across.x)) > 0.6 * eye
      // Canto lá embaixo, no peito (visto num lagarto de armadura), não conta: o limite é a distância dos olhos à boca.
      const deep = tip.distanceTo(eyes)
      const turned = THREE.MathUtils.radToDeg(Math.atan2(across.z, across.x))
      const corners = (far: number) => {
        const all = [...heard.get('mouthLeft')!, ...heard.get('mouthRight')!.map((h) => ({ p: mirror(h.p), s: h.s }))]
          .filter((h) => tip.y - h.p.y < deep && h.p.clone().sub(eyes).dot(across) < 0 && h.p.distanceTo(tip) >= far * eye)
        const corner = vote(aboveFold(all, tip.y, eye))
        const [left, right] = corner ? [stage.onto(turned + 60, corner.p), stage.onto(turned - 60, mirror(corner.p))] : []
        return corner && left && right ? { corner, left, right } : null
      }
      const snoutLike = (c: ReturnType<typeof corners>) => !!c && !!muzzleFrame(Object.fromEntries(
        [['eyeLeft', eyeL.p], ['eyeRight', eyeR.p], ['mouthLeft', c.left], ['mouthRight', c.right], ['upperLip', upper.p], ['lowerLip', lower.p]]
          .map(([n, p]) => [n, stage.toMesh(p as THREE.Vector3)])) as unknown as FaceLandmarks)
      // Focinho estreito (draconato): os cantos certos estavam a 0,54 da ponta, e a busca desistia.
      let sides = corners(snout ? 0.6 : 0) ?? (snout ? corners(0.45) : null)
      let beak: typeof sides = null
      // Bico curto para baixo (águia): a boca vai até o lado da cabeça, e o palpite colado na ponta esconde o canto de verdade.
      if (!snout && ahead.length() > 0.4 * eye && !snoutLike(sides)) { const wide = corners(0.6); if (snoutLike(wide)) sides = beak = wide }
      // Ave de cara chata: os palpites do canto podem cair todos na pena. Não faz falta, o bico é achado no fim.
      blunt = !sides && !!seen.beak
      if (blunt) sides = { corner: upper, left: tip.clone().addScaledVector(across, -0.2 * eye), right: tip.clone().addScaledVector(across, 0.2 * eye) }
      // Olhos e beiço achados, e os cantos não (siamês, de cara toda preta): deduz os dois, com nota zero.
      if (!sides && !seen.beak) {
        const [left, right] = [-1, 1].map((k) => { const p = tip.clone().addScaledVector(across, 0.45 * k * eye); return stage.onto(turned - 60 * k, p) ?? p })
        sides = { corner: { p: left, s: 0, agree: 0 }, left, right }
      }
      if (!sides) return null
      const { corner, left, right } = sides
      accord = (eyeL.agree + eyeR.agree + corner.agree + upper.agree + lower.agree) / 5
      const pick = [eyeL, eyeR, { p: left, s: corner.s }, { p: right, s: corner.s }, upper, lower]
      at = Object.fromEntries(NAMES.map((n, k) => [n, pick[k].p])) as Record<Name, THREE.Vector3>
      // Na ave o ponto cai na borda do olhão; o meio dos palpites que concordam é o meio dele. Só na resposta: nas voltas, ele
      // girava a cabeça. E só se um deles for longe do ponto: num lagarto, o ponto já certo piorava a pálpebra.
      hearts = [eyeL.p, eyeR.p]
      if (beak) {
        const middles = ([[eyeL, 'eyeLeft', 30], [eyeR, 'eyeRight', -30]] as const).map(([e, n, w]) => {
          const sum = new THREE.Vector3()
          let all = 0
          for (const h of heard.get(n)!) { const k = h.s * Math.exp(-((h.p.distanceTo(e.p) / span) ** 2)); sum.addScaledVector(h.p, k); all += k }
          return stage.onto(turned + w, sum.divideScalar(all)) ?? e.p
        })
        if (middles.some((p, k) => p.distanceTo(hearts[k]) > 0.05 * eye)) hearts = middles
      }
      yaw = turned
      likeness = pick.reduce((s, p) => s + p.s, 0) / pick.length
    }
    if (!likeness) return null
    Object.assign(at!, { eyeLeft: hearts[0], eyeRight: hearts[1] })
    if (!seen.beak) {
      // O beiço fica no meio do rosto: em focinho peludo ele saía para um lado, e a boca abria torta (gnoll, lobisomem).
      const mid = hearts[0].clone().add(hearts[1]).multiplyScalar(0.5)
      const across = hearts[1].clone().sub(hearts[0]).setY(0)
      const eye = across.length()
      across.divideScalar(eye)
      for (const n of ['upperLip', 'lowerLip'] as const) {
        const off = at![n]!.clone().sub(mid).dot(across)
        const p = Math.abs(off) > 0.08 * eye && stage.onto(yaw, at![n]!.clone().addScaledVector(across, -off))
        if (p) at![n] = p
      }
      // Boca fechada tem os dois beiços juntos (medido: até 0,15 nos certos). Longe assim, o de cima foi lido no nariz (0,29 a 0,71:
      // pantera, lobisomem, gnoll), e a boca abria ali. ponytail: num modelo de boca entreaberta fica a linha do beiço de baixo.
      if (at!.upperLip!.distanceTo(at!.lowerLip!) > 0.25 * eye) {
        // O de baixo muito mais fundo caiu por trás do queixo (0,73 numa raposa de lenço): aí vale o de cima.
        const under = at!.upperLip!.clone().sub(at!.lowerLip!).dot(new THREE.Vector3(-across.z, 0, across.x)) > 0.5 * eye
        const [good, bad, side] = under ? (['upperLip', 'lowerLip', -1] as const) : (['lowerLip', 'upperLip', 1] as const)
        const p = stage.onto(yaw, at![good]!.clone().setY(at![good]!.y + side * 0.05 * eye))
        if (p) at![bad] = p
      }
    }
    if (!seen.beak && likeness >= SURE) {
      // Cara chata com a boca bem lida: os cantos entram na cabeça até dar um focinho. O rig de gente trocava os olhos e rasgava a boca.
      const [left, right] = [at!.mouthLeft!, at!.mouthRight!]
      const back = left.clone().add(right).multiplyScalar(0.5).sub(at!.upperLip!.clone().add(at!.lowerLip!).multiplyScalar(0.5))
      const across = right.clone().sub(left)
      const width = across.length()
      back.addScaledVector(across, -back.dot(across) / width ** 2)
      const ahead = hearts[1].clone().sub(hearts[0]).setY(0).normalize()
      ahead.set(-ahead.z, 0, ahead.x)
      const [deep, rise] = [-back.dot(ahead), back.y]
      const flat = Math.max(0, (SNOUT * width) ** 2 - rise ** 2) > deep ** 2
      // Em cara chata o canto fica na altura do beiço e a até meia distância dos olhos do meio (medido em sete). Lido largo ou alto
      // demais, o corte saía por cima da bochecha do tigre e rasgava o queixo do leopardo.
      const [eye, high] = [hearts[0].distanceTo(hearts[1]), flat ? THREE.MathUtils.clamp(rise, -LEVEL * width, LEVEL * width) : rise]
      const slim = flat ? Math.min(1, (0.96 * eye) / width) : 1
      for (const [p, k] of [[left, 1], [right, -1]] as const) p.addScaledVector(across, (k * (1 - slim)) / 2).setY(p.y + high - rise)
      // `need` é o que falta para trás, com a altura que os cantos já têm.
      const need = Math.sqrt(Math.max(0, (SNOUT * slim * width) ** 2 - high ** 2)) - deep
      if (need > 0) for (const p of [left, right]) p.addScaledVector(ahead, -need)
    }
    const read = () => Object.fromEntries(NAMES.map((n) => [n, stage.toMesh(at![n]!)])) as unknown as FaceLandmarks
    let face = read()
    // Ave de cara chata: os cantos lidos caem na pena. Só no fim, porque nas voltas isso desviava a águia.
    // Ponta lida acima dos cantos é o começo do bico, entre os olhos.
    const high = at!.upperLip!.y - (at!.mouthLeft!.y + at!.mouthRight!.y) / 2 > 0.12 * hearts[0].distanceTo(hearts[1])
    if (seen.beak && (blunt || high || !muzzleFrame(face))) {
      const mid = hearts[0].clone().add(hearts[1]).multiplyScalar(0.5)
      const across = hearts[1].clone().sub(hearts[0]).setY(0)
      const eye = across.length()
      const ahead = new THREE.Vector3(-across.z, 0, across.x).divideScalar(eye)
      const spot = (x: number, y: number, z = 0) => mid.clone().addScaledVector(across, x).addScaledVector(ahead, z * eye).setY(mid.y + y * eye)
      const deep = (x: number, y: number) => { const p = stage.onto(yaw, spot(x, y)); return p && p.sub(mid).dot(ahead) / eye }
      const end = beakTip(deep)
      if (end) {
        const cut = hookBeak(end, deep)
        Object.assign(at!, { mouthLeft: spot(...cut.left), mouthRight: spot(...cut.right), upperLip: spot(...cut.upper), lowerLip: spot(...cut.lower) })
        face = read()
      }
    }
    if (seen.beak) {
      const mid = hearts[0].clone().add(hearts[1]).multiplyScalar(0.5)
      const eye = hearts[0].distanceTo(hearts[1])
      const tip = at!.upperLip!.clone().add(at!.lowerLip!).multiplyScalar(0.5).sub(mid)
      // Para a frente é para onde o bico aponta: pelos olhos, um pouco tortos, o interior da boca saía por um lado dele.
      const ahead = tip.clone().setY(0).normalize()
      const across = new THREE.Vector3(ahead.z, 0, -ahead.x)
      const spot = ([y, z]: [number, number], side = 0) => mid.clone().addScaledVector(across, side * eye).addScaledVector(ahead, z * eye).setY(mid.y + y * eye)
      const cut = longBeak([tip.y / eye, tip.dot(ahead) / eye], (y) => { const p = stage.onto(yaw, spot([y, 0])); return p && p.sub(mid).dot(ahead) / eye })
      if (cut) {
        Object.assign(at!, { mouthLeft: spot(cut.corner, -0.33), mouthRight: spot(cut.corner, 0.33), upperLip: spot(cut.upper), lowerLip: spot(cut.lower) })
        face = read()
      }
    }
    if (!seen.beak && muzzleFrame(face)) {
      const eye = hearts[0].distanceTo(hearts[1])
      const lips = at!.upperLip!.clone().add(at!.lowerLip!).multiplyScalar(0.5)
      const light = stage.light(yaw, { center: lips, half: 0.5 * eye })
      const drop = lipLine((v) => {
        const line = [-0.2, -0.1, 0, 0.1, 0.2].map((u) => light(0.5 + u, 0.5 + v)).filter((q) => q !== null).sort((x, y) => x - y)
        return line.length ? line[line.length >> 1] : null
      })
      const [upper, lower] = [at!.upperLip!, at!.lowerLip!].map((p) => drop && stage.onto(yaw, p.clone().setY(p.y - drop * eye)))
      if (upper && lower) {
        Object.assign(at!, { upperLip: upper, lowerLip: lower })
        face = read()
      }
    }
    Object.assign(seen, { likeness, yaw, accord, face })
    // Só focinho: com cara chata ou bocarra aberta os pontos iriam para o rig de gente, que rasga a cabeça
    // (visto num dragão de corpo inteiro). Aí é melhor pedir os cliques, como antes.
    // Com a bocarra aberta os dois lábios caem no beiço de cima, e a fala esticaria uma cortina de pele. Embaixo de um bico curvo
    // há sempre um vão, e não é boca (visto num papagaio).
    const tip = at!.upperLip!.clone().add(at!.lowerLip!).multiplyScalar(0.5)
    const eyes = at!.eyeLeft!.clone().add(at!.eyeRight!).multiplyScalar(0.5)
    return likeness < LEAST || !muzzleFrame(face) || (!seen.beak && stage.gaping(yaw, tip, eyes)) ? null : face
  } finally {
    stage.close()
  }
}
