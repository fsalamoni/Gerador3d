/**
 * Encontra os pontos do rosto NO MODELO: fotografa a malha de frente e usa o mesmo
 * detector do rastreio ao vivo, depois projeta cada ponto de volta na superfície.
 *
 * Devolve null se o detector não carregar (sem internet) ou não reconhecer um rosto
 * (criaturas muito estilizadas); quem chama cai na estimativa por proporção.
 */
import { muzzleFrame } from './muzzle-rig'
import * as THREE from 'three'
import { createImageLandmarker } from './face-tracking'
import { IS_LOCAL } from './runtime'
import type { FaceLandmarks, V3 } from './face-frame'
import { beastFace, beastPoints, behindBeak, eyeRim, mouthEnd, onJaw, openBeak, paintedFace, seamMouth, SURE, underLip, underMoustache } from './painted-face'
import { DepthMap } from './face-rig'
import { lab } from './painted-eye'
import { closedLash, readEyes, type EyeCorners } from './eye-color'

/** Pontos do MediaPipe na ordem iBUG 68 (índice 0 = lado esquerdo da imagem). */
const IBUG68 = [
  127, 234, 93, 132, 58, 136, 150, 176, 152, 400, 379, 365, 288, 361, 323, 454, 356,
  70, 63, 105, 66, 107, 336, 296, 334, 293, 300,
  168, 197, 5, 4, 75, 97, 2, 326, 305,
  33, 160, 158, 133, 153, 144, 362, 385, 387, 263, 373, 380,
  61, 39, 37, 0, 267, 269, 291, 405, 314, 17, 84, 181,
  78, 82, 13, 312, 308, 317, 14, 87,
]

export { movePoints } from './face-frame'

const SIZE = 512

export async function detectFaceLandmarks(
  mesh: THREE.Mesh, source: THREE.BufferGeometry,
  /** Da malha para um espaço em que o personagem olha para +Z, de pé (se o arquivo estiver direito). */
  given = new THREE.Matrix4(),
  /** Saída: o que o detector viu além dos pontos. `iris` é a cor da íris na textura (#rrggbb); `beak`, que a cabeça é de ave. */
  seen: { iris?: string; sclera?: string; beak?: boolean } = {},
  /** Tentar também as outras posições (arquivo deitado ou virado). */
  rotations = true,
): Promise<FaceLandmarks | null> {
  if (!source.getAttribute('position')) return null
  if (new THREE.Box3().setFromBufferAttribute(source.getAttribute('position') as THREE.BufferAttribute).isEmpty()) return null
  let detector: Awaited<ReturnType<typeof createImageLandmarker>>
  try {
    detector = await createImageLandmarker()
  } catch (e) {
    console.warn('Detector de rosto indisponível; usando a estimativa por proporção.', e)
    return null
  }
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  try {
    renderer.setSize(SIZE, SIZE, false)
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x808890)
    scene.add(new THREE.HemisphereLight(0xffffff, 0x666677, 2))
    const key = new THREE.DirectionalLight(0xffffff, 1.6)
    key.position.set(0.4, 0.8, 1)
    scene.add(key)
    const copy = new THREE.Mesh(source, mesh.material)
    const skin = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial
    // Só a pintura, sem luz nem sombra.
    // Sem textura nem cor por vértice (escultura), a vista "só pintura" é uma silhueta lisa: não conta.
    const painted = !!skin.map || skin.vertexColors
    const flat = new THREE.MeshBasicMaterial({ map: skin.map ?? null, alphaMap: skin.alphaMap ?? null, alphaTest: skin.alphaTest || (skin.transparent ? 0.5 : 0), vertexColors: skin.vertexColors, side: THREE.DoubleSide })
    copy.matrixAutoUpdate = false
    scene.add(copy)
    const camera = new THREE.PerspectiveCamera(20, 1, 0.01, 1)
    const caster = new THREE.Raycaster()
    // Modelo com o buraco dos olhos aberto: vale a pele mais próxima do ponto.
    const hitBefore = (p: { x: number; y: number }, limit: number, from: THREE.Camera = camera): V3 | null => {
      for (const r of [0, 0.008, 0.016, 0.03, 0.045]) {
        for (let k = 0; k < (r ? 8 : 1); k++) {
          const [dx, dy] = [r * Math.cos((k * Math.PI) / 4), r * Math.sin((k * Math.PI) / 4)]
          caster.setFromCamera(new THREE.Vector2((p.x + dx) * 2 - 1, 1 - (p.y + dy) * 2), from)
          const h = caster.intersectObject(copy, false)[0]
          // Pelo buraco se vê a nuca por dentro: longe demais para ser rosto.
          if (h && h.point.z > limit) return [h.point.x, h.point.y, h.point.z]
        }
      }
      return null
    }
    // `firm`: todas as vistas concordaram (assim em todos os rostos de gente certos do banco); `sure`: o último
    // desenho lido é um bicho de lados iguais. Leitura de gente que hesita perde para ele: num cachorro de olhos
    // de botão, os olhos de gente caíram nas bochechas do focinho.
    let [firm, sure] = [false, false]
    /** O que as fotos do rosto mostram: o modelo iluminado ou, na segunda tentativa, só a pintura. */
    let shown = mesh.material
    /**
     * Rosto de verdade fica no mesmo lugar visto um pouco de lado e sem luz; engano (dois brilhos no
     * cabelo, os dedos da mão) some ou muda a cada vista. Medido em 11 bustos: até 0,19 da distância
     * entre os olhos nos rostos; nos dois enganos, 9 de 10 vistas sem rosto nenhum. Dois dos três
     * pontos bastam por vista: de lado, o nariz do palhaço tapa um olho.
     */
    const steady = (
      points: (V3 | null)[], [x, y, side]: V3,
      look: (x: number, y: number, side: number) => { x: number; y: number }[] | undefined, hit: (p: { x: number; y: number }) => V3 | null,
    ): boolean => {
      const spots = (at: (i: number) => V3 | null) => [[36, 39], [42, 45], [48, 54]].map(([a, b]) => {
        const [p, q] = [at(a), at(b)]
        return p && q && new THREE.Vector3(...p).add(new THREE.Vector3(...q)).multiplyScalar(0.5)
      })
      const claim = spots((i) => points[i])
      if (claim.some((p) => !p)) return false
      const near = 0.25 * claim[0]!.distanceTo(claim[1]!)
      const [rest, cam] = [copy.matrix.clone(), camera.clone()]
      const pivot = claim[0]!.clone().add(claim[1]!).add(claim[2]!).divideScalar(3)
      let same = 0
      const views = ([[-0.26, false], [0.26, false], [0, true], [-0.26, true], [0.26, true]] as const).filter(([, paint]) => painted || !paint)
      for (const [yaw, paint] of views) {
        const turn = new THREE.Matrix4().makeTranslation(pivot).multiply(new THREE.Matrix4().makeRotationY(yaw)).multiply(new THREE.Matrix4().makeTranslation(pivot.clone().negate()))
        copy.material = paint ? flat : mesh.material
        copy.matrix.multiplyMatrices(turn, rest)
        copy.updateMatrixWorld(true)
        const face = look(x, y, side)
        const back = turn.invert()
        if (face && spots((i) => hit(face[IBUG68[i]])).filter((p, k) => p && p.applyMatrix4(back).distanceTo(claim[k]!) < near).length > 1) same++
      }
      copy.material = shown
      copy.matrix.copy(rest)
      copy.updateMatrixWorld(true)
      camera.copy(cam)
      firm = same === views.length
      return same >= (painted ? 3 : 2)
    }
    /** Foto da malha só com a pintura: a cor em cada pixel, `null` no fundo. */
    const painting = (from: THREE.Camera) => {
      const gray = scene.background
      scene.background = null
      copy.material = flat
      renderer.render(scene, from)
      scene.background = gray
      copy.material = shown
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = SIZE
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(renderer.domElement, 0, 0)
      const px = ctx.getImageData(0, 0, SIZE, SIZE).data
      return (x: number, y: number): V3 | null => {
        const i = (y * SIZE + x) * 4
        return x < 0 || y < 0 || x >= SIZE || y >= SIZE || px[i + 3] < 255 ? null : [px[i], px[i + 1], px[i + 2]]
      }
    }
    /** Personagem de desenho: olhos e boca pela pintura, vista de frente. Com `eyes`, já achados, só a boca. */
    const drawn = (beast: boolean, upright = given, eyes?: [V3, V3], nearLips?: V3, around?: [V3, V3]): FaceLandmarks | null => {
      const bb = new THREE.Box3().setFromBufferAttribute(source.getAttribute('position') as THREE.BufferAttribute).applyMatrix4(upright)
      const [size, mid] = [bb.getSize(new THREE.Vector3()), bb.getCenter(new THREE.Vector3())]
      copy.matrix.copy(upright)
      copy.updateMatrixWorld(true)
      const half = Math.max(size.x, size.y) * 0.51
      const front = new THREE.OrthographicCamera(-half, half, half, -half, 0, size.z * 3)
      front.position.set(mid.x, mid.y, bb.max.z + size.z)
      front.updateMatrixWorld()
      const view = painting(front)
      const pos = source.getAttribute('position')
      const px = new Float32Array(pos.count * 3)
      const p = new THREE.Vector3()
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(upright)
        px.set([(0.5 + (p.x - mid.x) / (2 * half)) * SIZE, (0.5 - (p.y - mid.y) / (2 * half)) * SIZE, (p.z / (2 * half)) * SIZE], i * 3)
      }
      const relief = new DepthMap(px, source.index?.array ?? Uint32Array.from({ length: pos.count }, (_, i) => i), 0, 0, SIZE, SIZE, 1)
      const depth = (x: number, y: number) => relief.at(x, y)
      const back = upright.clone().invert()
      const on = ([x, y]: [number, number]): V3 | null => {
        const p = hitBefore({ x: (x + 0.5) / SIZE, y: (y + 0.5) / SIZE }, mid.z, front)
        return p && (new THREE.Vector3(...p).applyMatrix4(back).toArray().map((c) => Number(c.toPrecision(6))) as V3)
      }
      const row = (y: number) => (0.5 - (y - mid.y) / (2 * half)) * SIZE
      const cartoon = () => {
        const face = paintedFace(view, SIZE, depth, around?.map(seat) as [[number, number], [number, number]] | undefined)
        if (face && around) {
          const eyes = face.eyes.map((e): [number, number] => [e.look[0], -e.look[1]]) as [[number, number], [number, number]]
          const seam = seamMouth(view, depth, eyes, true)
          return seam && { eyes, mouth: seam, muzzle: true }
        }
        const beak = face && openBeak(depth, face.eyes)
        const mouth = face && (beak ?? (behindBeak(depth, face) ? null : face.mouth))
        // Mancha de onça também faz par de olhos: com boca embaixo, só rosto. E num personagem de pé
        // os olhos não ficam no terço de baixo (as manchas do peito da onça, sim).
        if (!mouth || face.eyes.some((e) => -e.look[1] > row(bb.min.y + 0.33 * size.y))) return null
        const eyes = face.eyes.map((e): [number, number] => [e.look[0], -e.look[1]]) as [[number, number], [number, number]]
        const seam = !beak && onJaw(depth, eyes, mouth) && seamMouth(view, depth, eyes, true)
        return { eyes, mouth: seam || mouth, muzzle: !!seam }
      }
      const seat = (e: V3): [number, number] => {
        const q = new THREE.Vector3(...e).applyMatrix4(upright)
        return [(0.5 + (q.x - mid.x) / (2 * half)) * SIZE, row(q.y)]
      }
      const placed = eyes?.map(seat) as [[number, number], [number, number]] | undefined
      const seam = placed && seamMouth(view, depth, placed, !!nearLips, nearLips && seat(nearLips))
      const toon = placed ? seam && { eyes: placed, mouth: seam, muzzle: true } : cartoon()
      const animal = !toon && !placed && beast ? beastFace(view, depth, SIZE, [row(bb.max.y), row(bb.min.y)]) : null
      const face = toon ?? animal
      if (!face) return null
      const { left, right, upper, lower } = face.mouth
      const [a, b] = face.eyes.map(on)
      const lips = [left, right, upper, lower].map(on)
      if (!a || !b || lips.some((p) => !p)) return null
      sure = !!animal && animal.alike > SURE
      if (animal || toon?.muzzle) {
        const placed = face.eyes
        // De perto o contorno do olho aparece: com ele o rig guarda a íris pintada em vez de pôr um olho de gente.
        const apart = Math.hypot(placed[1][0] - placed[0][0], placed[1][1] - placed[0][1])
        const zoom = SIZE / (1.8 * apart)
        const [ox, oy] = [0, 1].map((k) => (placed[0][k] + placed[1][k]) / 2 - SIZE / 2 / zoom)
        const near = front.clone()
        near.setViewOffset(SIZE, SIZE, ox, oy, SIZE / zoom, SIZE / zoom)
        const close = painting(near)
        const rims = placed.map(([x, y]) => eyeRim(close, [(x - ox) * zoom, (y - oy) * zoom], apart * zoom)?.map(([u, v]): [number, number] => [ox + u / zoom, oy + v / zoom]))
        const points = rims[0] && rims[1] ? beastPoints([rims[0], rims[1]], face.mouth).map(on) : []
        // Cabeça mais estreita que a do gato: ponta de sobrancelha que cai fora dela fica onde ela começa.
        for (let i = 17; i < 27 && points.length; i++) points[i] ??= points[i < 22 ? 21 : 22]
        if (points.length && points.every((p, i) => p || i < 17)) {
          const avg = (...ids: number[]): V3 => [0, 1, 2].map((k) => ids.reduce((s, i) => s + points[i]![k], 0) / ids.length) as V3
          const pts = points.map((p) => p ?? lips[3]!)
          return {
            eyeLeft: avg(36, 37, 38, 39, 40, 41), eyeRight: avg(42, 43, 44, 45, 46, 47), mouthLeft: pts[48], mouthRight: pts[54],
            upperLip: avg(51, 62), lowerLip: avg(57, 66), browLeft: pts[19], browRight: pts[24], jaw: pts[8], points: pts,
          }
        }
      }
      return { eyeLeft: a, eyeRight: b, mouthLeft: lips[0]!, mouthRight: lips[1]!, upperLip: lips[2]!, lowerLip: lips[3]! }
    }
    const attempt = (upright: THREE.Matrix4, parts: number[], strict = false): FaceLandmarks | null => {
    const bb = new THREE.Box3().setFromBufferAttribute(source.getAttribute('position') as THREE.BufferAttribute).applyMatrix4(upright)
    copy.matrix.copy(upright)
    copy.updateMatrixWorld(true)
    const back = upright.clone().invert()
    const size = bb.getSize(new THREE.Vector3())
    const mid = bb.getCenter(new THREE.Vector3())

    const look = (x: number, y: number, side: number) => {
      const d = (side / 2) / Math.tan((10 * Math.PI) / 180)
      camera.position.set(x, y, bb.max.z + d)
      camera.near = d * 0.05
      camera.far = d + size.z * 2
      camera.lookAt(x, y, mid.z)
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      renderer.render(scene, camera)
      return detector.detect(renderer.domElement).faceLandmarks[0]
    }

    // Cabeça, busto ou corpo inteiro: procura com enquadramentos cada vez mais fechados no topo.
    let face: { x: number; y: number }[] | undefined
    let [cx, cy, side] = [mid.x, mid.y, 0]
    for (const part of parts) {
      side = size.y * part * 1.25
      cy = bb.max.y - (size.y * part) / 2
      face = look(cx, cy, side)
      if (face) break
    }
    if (!face) return null

    const hit = (p: { x: number; y: number }) => hitBefore(p, mid.z)
    // Fecha no rosto encontrado e mede de novo, agora com resolução.
    const box = face.reduce((b, p) => [Math.min(b[0], p.x), Math.min(b[1], p.y), Math.max(b[2], p.x), Math.max(b[3], p.y)], [1, 1, 0, 0])
    const nose = hit(face[4]) ?? [cx, cy, bb.max.z]
    const depthScale = (camera.position.z - nose[2]) * 2 * Math.tan((10 * Math.PI) / 180)
    const fx = camera.position.x + ((box[0] + box[2]) / 2 - 0.5) * depthScale
    const fy = camera.position.y - ((box[1] + box[3]) / 2 - 0.5) * depthScale
    const close = Math.max(box[2] - box[0], box[3] - box[1]) * depthScale * 1.5
    // O quadro que deu o rosto é o que `steady` confere.
    let frame: V3 = [fx, fy, close]
    face = look(...frame)
    if (!face) { frame = [cx, cy, side]; face = look(...frame) }
    if (!face) return null

    const points = IBUG68.map((i) => hit(face![i]))
    // O contorno do rosto pode cair fora da malha; o rig não usa a profundidade dele.
    if (points.some((p, i) => !p && i >= 17)) return null
    // Numa posição que não é a do arquivo o detector acha rosto onde não há (visto: um rosto na sola
    // do pé do kobold e outro num relevo da armadura). Rosto de verdade tem relevo de rosto (a ponta
    // do nariz à frente do plano dos cantos dos olhos e da boca; medido: 0,37 da distância entre os
    // cantos de fora dos olhos num busto, 0,00 e 0,89 nos dois enganos) e não é miúdo perto do modelo
    // (0,24 do tamanho no busto, 0,04 no engano). Corpo inteiro deitado fica de fora: marcar à mão.
    if (strict) {
      const z = (i: number) => points[i]![2]
      const span = Math.hypot(points[45]![0] - points[36]![0], points[45]![1] - points[36]![1])
      const relief = (z(30) - (z(36) + z(45) + z(48) + z(54)) / 4) / span
      if (relief < 0.2 || relief > 0.7 || span < 0.06 * Math.max(size.x, size.y, size.z)) return null
    }
    // Orelha comprida e chifre enchem o quadro: na segunda tentativa a conferência recua um pouco.
    if (!steady(points, shown === flat ? [frame[0], frame[1], 1.3 * frame[2]] : frame, look, hit)) return null
    const paint = painted ? painting(camera) : () => null
    const texel = (p: { x: number; y: number }) => paint(Math.floor(p.x * SIZE), Math.floor(p.y * SIZE))
    const corners = [[33, 133, 159, 145], [362, 263, 386, 374]].map((ids) => ids.map((i) => face![i]) as EyeCorners)
    const shut = painted ? corners.map((eye) => closedLash(eye, texel)) : []
    if (painted) {
      lowerMouth(face, points, paint, hit)
      widenMouth(face, points, paint, hit)
    }
    if (shut[0] && shut[1]) corners.forEach(([a, b], e) => {
      const wide = Math.hypot(b.x - a.x, b.y - a.y)
      const [ux, uy] = [(b.x - a.x) / wide, (b.y - a.y) / wide]
      for (let i = 36 + 6 * e; i < 42 + 6 * e; i++) {
        const p = face![IBUG68[i]]
        const d = shut[e]!(((p.x - (a.x + b.x) / 2) * ux + (p.y - (a.y + b.y) / 2) * uy) / wide)
        points[i] = hit({ x: p.x - d * uy, y: p.y + d * ux }) ?? points[i]
      }
    })
    // De volta à malha; 6 algarismos bastam e a receita também viaja em link.
    const pts = points.map((p) => new THREE.Vector3(...(p ?? nose)).applyMatrix4(back).toArray().map((x) => Number(x.toPrecision(6)))) as V3[]
    const avg = (...ids: number[]): V3 => [0, 1, 2].map((k) => ids.reduce((s, i) => s + pts[i][k], 0) / ids.length) as V3
    if (!points[8]) pts[7] = pts[8] = pts[9] = avg(57)
    // Olho fechado não tem cor de íris para ler: fica a de fábrica, e não a da pele.
    if (!(shut[0] && shut[1])) Object.assign(seen, readEyes(corners, texel))
    return {
      eyeLeft: avg(36, 37, 38, 39, 40, 41),
      eyeRight: avg(42, 43, 44, 45, 46, 47),
      mouthLeft: pts[48],
      mouthRight: pts[54],
      upperLip: avg(51, 62),
      lowerLip: avg(57, 66),
      browLeft: pts[19],
      browRight: pts[24],
      jaw: pts[8],
      points: pts,
    }
    }
    // Arquivo importado pode vir deitado ou de costas (visto num busto gerado por IA, com a cabeça
    // para +X): sem rosto na posição dada, tenta as outras 23 posições de um cubo, com menos
    // enquadramentos em cada uma. Os pontos voltam sempre no espaço da malha.
    const first = attempt(given, [1, 0.65, 0.4, 0.25, 0.16])
    if (!rotations) return first
    // Em boca de desenho o detector de gente às vezes põe os lábios no queixo: aí vale a pintura.
    const lost = !!first && sunk(first, given)
    const wavers = !!first && !firm
    const paint = painted || !first ? drawn(!first || lost || wavers || crooked(first)) : null
    const cartoon = paint && !tooLow(paint) ? paint : null
    if (first && !lost && firm && !snouted(first, given) && !(cartoon && ((wavers && sure) || missesMouth(first, cartoon)))) return first
    // Criatura: só o motor do app reconhece (réptil, felino, ave…). Demora, então só roda se alguém perguntar.
    const guess: { likeness?: number; yaw?: number; face?: FaceLandmarks; beak?: boolean } = {}
    let [enough, certain] = [Infinity, Infinity]
    let asked: Promise<FaceLandmarks | null> | null = null
    const animal = () => (asked ??= IS_LOCAL ? import('./creature-face').then((m) => { [enough, certain] = [m.LEAST, m.SURE]; return m.creatureFace(source, mesh.material, given, guess) }).then((face) => { if (guess.beak) seen.beak = true; return face }).catch((e) => {
      console.warn('Reconhecimento de criatura indisponível.', e)
      return null
    }) : Promise.resolve(null))
    // Focinho lido como rosto de gente (hiena): a boca ia parar no nariz.
    if (first && snouted(first, given)) {
      const creature = await animal()
      if (creature) return creature
      // Os dois leitores veem um focinho, só que curto para a rede (0,43 da largura da boca).
      if (guess.face && guess.likeness! >= enough) return blunted({ ...guess.face, eyeLeft: first.eyeLeft, eyeRight: first.eyeRight })
    }
    if (cartoon && (!first || lost || (wavers && sure) || missesMouth(first, cartoon))) {
      const creature = await animal()
      // Ave: a pintura só vale se viu o bico inteiro (águia de bico aberto); lida como cara chata ou com um canto mais alto
      // que o outro, a coruja ganhava olho de gente e o papagaio não abria o bico.
      const level = Math.abs(cartoon.mouthLeft[1] - cartoon.mouthRight[1]) < 0.15 * Math.hypot(...[0, 1, 2].map((k) => cartoon.mouthLeft[k] - cartoon.mouthRight[k]))
      if (creature && guess.beak && !(level && muzzleFrame(cartoon))) return creature
      // Bicho sem dúvida nenhuma: a pintura lia nariz e boca do cachorro como uma boca só, aberta em cima do nariz.
      if (creature && !guess.beak && guess.likeness! >= certain) return creature
      const brows = guess.face && guess.likeness! >= enough ? onBrows(cartoon, guess.face, given) : 0
      if (!guess.face || !brows) return cartoon
      const eyes: [V3, V3] = [guess.face.eyeLeft as V3, guess.face.eyeRight as V3]
      // Narina lida como olho (visto num jacaré): os olhos pintados existem mais acima, perto dos que a rede viu.
      const again = brows < 0 ? drawn(false, given, undefined, undefined, eyes) : null
      // O jacaré pinta o meio da boca mais escuro que os lados: vale a boca que a rede viu, se for mais larga.
      const wide = (q: Partial<FaceLandmarks>) => Math.hypot(...[0, 1, 2].map((k) => (q.mouthLeft as V3)[k] - (q.mouthRight as V3)[k]))
      const { mouthLeft, mouthRight, upperLip, lowerLip } = guess.face
      if (again && wide(guess.face) > wide(again)) return { ...again, mouthLeft, mouthRight, upperLip, lowerLip } as FaceLandmarks
      return again ?? drawn(true, given, eyes) ?? cartoon
    }
    /** Rosto de gente achado só na segunda chance, longe de onde está a cara do bicho (visto: na orelha de um gato preto). */
    const astray = async (found: FaceLandmarks) => { await animal(); return !!guess.face && guess.likeness! >= enough && !samePlace(found, guess.face) }
    // Nem todas as vistas viram o mesmo rosto: antes de aceitar, pergunta-se onde está a cara do bicho.
    if (first && !lost && !(await astray(first))) return first
    // Pele verde ou olho fundo na sombra (orc): sem luz, só com a pintura, o detector ainda vê gente.
    if (!first && painted) {
      copy.material = shown = flat
      const found = [0.65, 1, 0.4].reduce<FaceLandmarks | null>((got, part) => got ?? attempt(given, [part]), null)
      copy.material = shown = mesh.material
      if (found && !sunk(found, given) && !snouted(found, given) && (firm || !crooked(found)) && !(await astray(found))) return found
    }
    const tips = [[0, 0, 0], [0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [2, 0, 0]]
    // Se já viu gente nesta posição, o arquivo está de pé.
    if (!first) for (const [x, , z] of tips) {
      for (let yaw = 0; yaw < 4; yaw++) {
        if (!x && !z && !yaw) continue
        const turn = new THREE.Matrix4().makeRotationY((yaw * Math.PI) / 2)
          .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((x * Math.PI) / 2, 0, (z * Math.PI) / 2)))
        const found = attempt(turn.multiply(given), [1, 0.5, 0.25], true)
        if (found && !snouted(found, turn) && !(await astray(found))) return found
      }
    }
    const creature = await animal()
    if (creature || !painted || !guess.face || !(guess.likeness! >= enough)) return creature
    // Bicho de cara chata com a cabeça virada: a rede diz para onde ele olha e mais ou menos onde ficam olhos e
    // boca; a pintura, vista de frente para o rosto, acha o lugar exato. Só vale se as duas concordam.
    // Um pouco de lado, a boca sai estreita e torta: vale a leitura em que ela olha para onde os olhos olham.
    let best: FaceLandmarks | null = null
    let least = Infinity
    const span = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    for (const w of [0, -5, 5, -10, 10, -15, 15, -20, 20]) {
      const found = drawn(true, new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(guess.yaw! + w)).multiply(given))
      if (!found || !sameFace(found, guess.face)) continue
      // Boca mais alta que meia distância entre os olhos juntou o nariz: cortada ali, abriria no meio do focinho.
      if (span(found.upperLip, found.lowerLip) > 0.55 * span(found.eyeLeft, found.eyeRight)) continue
      const skew = Math.abs(facing(found.mouthLeft, found.mouthRight, given) - facing(found.eyeLeft, found.eyeRight, given))
      if (skew < least) [best, least] = [found, skew]
      if (least < 6) break
    }
    // Pupila que a pintura não separa (gato, lagarto): ficam os olhos que a rede viu, e só a boca vem da pintura.
    const { eyeLeft, eyeRight, upperLip, lowerLip } = guess.face
    const lips = [0, 1, 2].map((k) => (upperLip[k] + lowerLip[k]) / 2) as V3
    const loose = (at?: V3) => drawn(true, new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(guess.yaw!)).multiply(given), [eyeLeft as V3, eyeRight as V3], at)
    // Focinho curto (kobold): a boca fica logo abaixo dos olhos e a busca achava a dobra do papo, a 1,14 distância entre
    // os olhos da boca que a rede vê (nos rostos certos, até 0,52). Aí ela é procurada de novo só ali perto.
    const far = (f: FaceLandmarks) => [0, 1, 2].reduce((s, k) => s + ((f.upperLip[k] + f.lowerLip[k]) / 2 - lips[k]) ** 2, 0) > (0.8 * span(eyeLeft, eyeRight)) ** 2
    const found = best ?? loose()
    if (found && !far(found)) return best || !crease(found) ? found : blunted(guess.face)
    const near = found && loose(lips)
    return near && { ...near, eyeLeft, eyeRight }
  } finally {
    detector.close()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

/** Boca pintada sem altura é dobra da pele: a do papo da tartaruga deu 0,06 da distância entre os olhos nas três medidas; a boca do tabaxi, 0,15 e 0,16. */
export function crease(face: FaceLandmarks): boolean {
  const span = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  return span(face.upperLip, face.lowerLip) < 0.1 * span(face.eyeLeft, face.eyeRight)
}

/** Focinho curto (tartaruga, hiena): a rede põe os cantos perto da ponta. Recuados até meia largura de boca, vale o rig de focinho. */
export function blunted(face: FaceLandmarks): FaceLandmarks {
  const v = (p: ArrayLike<number>) => new THREE.Vector3(p[0], p[1], p[2])
  const [a, b] = [v(face.mouthLeft), v(face.mouthRight)]
  const across = b.clone().sub(a)
  const out = v(face.upperLip).add(v(face.lowerLip)).sub(a).sub(b).multiplyScalar(0.5).projectOnPlane(across.clone().normalize())
  const back = out.clone().normalize().multiplyScalar(Math.min(0, out.length() - 0.5 * across.length()))
  return { ...face, mouthLeft: a.add(back).toArray() as V3, mouthRight: b.add(back).toArray() as V3 }
}

/**
 * A boca pintada é alta (aberta) e a linha entre os lábios da outra leitura cai fora dela. Na altura da boca,
 * de baixo (0) para cima (1), as leituras certas dão 0,50 a 0,72; o erro visto, −0,35 e −0,18.
 * E um olho lido longe do olho pintado (no cabelo, com o rosto todo torto) perde o rosto inteiro: em distâncias
 * entre os olhos, o erro visto deu 0,59; as leituras certas, até 0,23.
 */
export function missesMouth(human: FaceLandmarks, paint: FaceLandmarks): boolean {
  const v = (p: number[]) => new THREE.Vector3(p[0], p[1], p[2])
  const low = v(paint.lowerLip as V3)
  const up = v(paint.upperLip as V3).sub(low)
  const eyes = v(paint.eyeLeft as V3).distanceTo(v(paint.eyeRight as V3))
  if ((['eyeLeft', 'eyeRight'] as const).some((k) => v(human[k] as V3).distanceTo(v(paint[k] as V3)) > 0.4 * eyes)) return true
  if (up.length() < 0.12 * eyes) return false
  const seam = v(human.upperLip as V3).add(v(human.lowerLip as V3)).multiplyScalar(0.5).sub(low).dot(up) / up.lengthSq()
  return seam < 0 || seam > 1
}

/**
 * A boca quase toda de um lado do meio dos olhos: num bicho o detector de gente a põe numa narina.
 * O lado curto dividido pelo comprido deu 0,17 na vaca; nos rostos certos, 0,43 ou mais.
 */
export function crooked(face: FaceLandmarks): boolean {
  const v = (p: number[]) => new THREE.Vector3(p[0], p[1], p[2])
  const [a, b] = [v(face.eyeLeft as V3), v(face.eyeRight as V3)]
  const [middle, span] = [a.clone().add(b).multiplyScalar(0.5), b.clone().sub(a)]
  const sides = [-v(face.mouthLeft as V3).sub(middle).dot(span), v(face.mouthRight as V3).sub(middle).dot(span)]
  return Math.min(...sides) < 0.3 * Math.max(...sides)
}

/**
 * A boca muito à frente dos olhos é focinho, não rosto de gente. Em distâncias entre os olhos, as hienas deram 0,74 e 1,25;
 * os 59 rostos de gente e de humanoide medidos, até 0,42.
 */
export function snouted(face: FaceLandmarks, given: THREE.Matrix4): boolean {
  const v = (p: number[]) => new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(given)
  const [a, b] = [v(face.eyeLeft as V3), v(face.eyeRight as V3)]
  const ahead = new THREE.Vector3(a.z - b.z, 0, b.x - a.x).normalize()
  return v(face.mouthLeft as V3).add(v(face.mouthRight as V3)).sub(a).sub(b).dot(ahead) / 2 > 0.6 * a.distanceTo(b)
}

/** Duas leituras do mesmo rosto: cada olho e o meio da boca a menos de 0,35 da distância entre os olhos. */
export function sameFace(a: FaceLandmarks, b: FaceLandmarks): boolean {
  const v = (p: number[]) => new THREE.Vector3(p[0], p[1], p[2])
  const spots = (f: FaceLandmarks) => [v(f.eyeLeft as V3), v(f.eyeRight as V3), v(f.upperLip as V3).add(v(f.lowerLip as V3)).multiplyScalar(0.5)]
  const [p, q] = [spots(a), spots(b)]
  return p.every((x, i) => x.distanceTo(q[i]) < 0.35 * p[0].distanceTo(p[1]))
}

/**
 * Sobrancelha grossa e escura lida como olho (visto num porco): os dois olhos da pintura bem acima dos que a rede de
 * criaturas vê (1). Ou narina lida como olho (num jacaré): os dois bem abaixo (−1). Em distâncias entre os olhos, o erro
 * deu 0,38 e −0,41; nas leituras certas, até 0,09. Zero: a pintura vale.
 */
export function onBrows(paint: FaceLandmarks, net: FaceLandmarks, given: THREE.Matrix4): number {
  const v = (p: number[]) => new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(given)
  const apart = v(net.eyeLeft as V3).distanceTo(v(net.eyeRight as V3))
  const off = (['eyeLeft', 'eyeRight'] as const).map((k) => (v(paint[k] as V3).y - v(net[k] as V3).y) / apart)
  return off.every((q) => q > 0.25) ? 1 : off.every((q) => q < -0.25) ? -1 : 0
}

/** O meio dos olhos de um cai a menos de uma distância entre os olhos do meio dos olhos do outro. */
export function samePlace(a: FaceLandmarks, b: FaceLandmarks): boolean {
  const v = (p: number[]) => new THREE.Vector3(p[0], p[1], p[2])
  const [p, q] = [a, b].map((f) => v(f.eyeLeft as V3).add(v(f.eyeRight as V3)).multiplyScalar(0.5))
  return p.distanceTo(q) < v(b.eyeLeft as V3).distanceTo(v(b.eyeRight as V3))
}

/** Para onde olha a linha de `a` a `b`, em graus em volta do eixo vertical. */
export function facing(a: ArrayLike<number>, b: ArrayLike<number>, given: THREE.Matrix4): number {
  const [p, q] = [a, b].map((v) => new THREE.Vector3(v[0], v[1], v[2]).applyMatrix4(given))
  return THREE.MathUtils.radToDeg(Math.atan2(q.z - p.z, q.x - p.x))
}

/**
 * Boca lida na roupa: num gato de peitoral, a linha escura da armadura. Do meio dos olhos à boca, em distâncias entre
 * os olhos, os rostos certos do banco vão até 2,19 (olhinhos juntos, boca aberta); os dois erros, 2,51 e 2,68.
 */
export function tooLow(face: FaceLandmarks): boolean {
  const [a, b, up, low] = [face.eyeLeft, face.eyeRight, face.upperLip, face.lowerLip].map((p) => new THREE.Vector3(...p as V3))
  return up.add(low).multiplyScalar(0.5).distanceTo(a.clone().add(b).multiplyScalar(0.5)) > 2.35 * a.distanceTo(b)
}

/** Boca bem atrás dos olhos não é do rosto: as certas ficam até 0,08 da distância entre os olhos; no peito de um robô, 0,37. */
export function sunk(face: FaceLandmarks, given: THREE.Matrix4): boolean {
  const [a, b, m] = [face.eyeLeft, face.eyeRight, face.upperLip].map((p) => new THREE.Vector3(...p as V3).applyMatrix4(given))
  return m.z < Math.min(a.z, b.z) - 0.25 * a.distanceTo(b)
}

/** Boca lida em cima do bigode, ou no contorno do lábio de cima, desce inteira até a fenda que fica embaixo. */
function lowerMouth(
  face: { x: number; y: number }[], points: (V3 | null)[], paint: (x: number, y: number) => V3 | null,
  hit: (p: { x: number; y: number }) => V3 | null,
): void {
  const mid = (...ids: number[]) => ({ x: ids.reduce((s, i) => s + face[IBUG68[i]].x, 0) / ids.length, y: ids.reduce((s, i) => s + face[IBUG68[i]].y, 0) / ids.length })
  const [a, b, seam] = [mid(36, 39), mid(42, 45), mid(62, 66)]
  const [ux, uy] = [b.x - a.x, b.y - a.y]
  const row = (v: number) => {
    const line = [-0.12, -0.08, -0.04, 0, 0.04, 0.08, 0.12].flatMap((u) => {
      const c = paint(Math.round((seam.x + u * ux - v * uy) * SIZE), Math.round((seam.y + u * uy + v * ux) * SIZE))
      return c ? [lab(c)] : []
    })
    return line.length < 5 ? null : [0, 1, 2].map((k) => line.map((q) => q[k]).sort((p, q) => p - q)[line.length >> 1]) as V3
  }
  const parted = Math.hypot(...[0, 1, 2].map((k) => points[62]![k] - points[66]![k])) > 0.05 * Math.hypot(...[0, 1, 2].map((k) => points[45]![k] - points[36]![k]))
  const drop = underMoustache(row) || (parted ? 0 : underLip(row))
  if (!drop) return
  const down = Array.from({ length: 20 }, (_, k) => ({ x: face[IBUG68[48 + k]].x - drop * uy, y: face[IBUG68[48 + k]].y + drop * ux }))
  const moved = down.map(hit)
  if (moved.some((p) => !p)) return
  moved.forEach((p, k) => { points[48 + k] = p; face[IBUG68[48 + k]] = { ...face[IBUG68[48 + k]], ...down[k] } })
}

/** Leva os cantos da boca até o fim da linha pintada; os pontos entre eles acompanham. */
function widenMouth(
  face: { x: number; y: number }[], points: (V3 | null)[], paint: (x: number, y: number) => V3 | null,
  hit: (p: { x: number; y: number }) => V3 | null,
): void {
  const px = (...ids: number[]) => [0, 1].map((k) => (SIZE * ids.reduce((s, i) => s + (k ? face[IBUG68[i]].y : face[IBUG68[i]].x), 0)) / ids.length) as [number, number]
  const [a, b] = [px(36, 39), px(42, 45)]
  const eye = Math.hypot(b[0] - a[0], b[1] - a[1])
  const along: [number, number] = [(b[0] - a[0]) / eye, (b[1] - a[1]) / eye]
  const corners = [px(48), px(54)]
  const far = Math.hypot(...[0, 1, 2].map((k) => points[45]![k] - points[36]![k]))
  const open = Math.hypot(...[0, 1, 2].map((k) => points[62]![k] - points[66]![k])) > 0.1 * far
  // A pele recua da boca para a bochecha. Se avança, a linha seguida já era a armação dos óculos ou o bigode.
  // Com a boca aberta o canto parte de dentro do vão: ali avançar um pouco é o certo.
  const ends = corners.map((c, i) => {
    const end = mouthEnd(paint, c, corners[1 - i], along, eye)
    const [from, to] = [c, end].map(([x, y]) => hit({ x: x / SIZE, y: y / SIZE }))
    const short = open && Math.hypot(end[0] - c[0], end[1] - c[1]) < 0.25 * eye
    return from && to && (short || to[2] < from[2] + 0.03 * far) ? end : c
  })
  const half = Math.hypot(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]) / 2
  const moved = Array.from({ length: 20 }, (_, k): V3 | null => {
    const p = px(48 + k)
    const t = Math.max(-1, Math.min(1, ((p[0] - (corners[0][0] + corners[1][0]) / 2) * along[0] + (p[1] - (corners[0][1] + corners[1][1]) / 2) * along[1]) / half))
    const s = t < 0 ? 0 : 1
    const [x, y] = [0, 1].map((c) => (p[c] + t * t * (ends[s][c] - corners[s][c])) / SIZE)
    return hit({ x, y })
  })
  if (moved.every(Boolean)) moved.forEach((p, k) => { points[48 + k] = p })
}
