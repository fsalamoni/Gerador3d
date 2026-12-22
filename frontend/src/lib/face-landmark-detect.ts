/**
 * Encontra os pontos do rosto NO MODELO: fotografa a malha de frente e usa o mesmo
 * detector do rastreio ao vivo, depois projeta cada ponto de volta na superfície.
 *
 * Devolve null se o detector não carregar (sem internet) ou não reconhecer um rosto
 * (criaturas muito estilizadas); quem chama cai na estimativa por proporção.
 */
import * as THREE from 'three'
import { createImageLandmarker } from './face-tracking'
import type { FaceLandmarks, LandmarkKey, V3 } from './face-frame'

/** Pontos do MediaPipe na ordem iBUG 68 (índice 0 = lado esquerdo da imagem). */
const IBUG68 = [
  127, 234, 93, 132, 58, 136, 150, 176, 152, 400, 379, 365, 288, 361, 323, 454, 356,
  70, 63, 105, 66, 107, 336, 296, 334, 293, 300,
  168, 197, 5, 4, 75, 97, 2, 326, 305,
  33, 160, 158, 133, 153, 144, 362, 385, 387, 263, 373, 380,
  61, 39, 37, 0, 267, 269, 291, 405, 314, 17, 84, 181,
  78, 82, 13, 312, 308, 317, 14, 87,
]

const SIZE = 512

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

export async function detectFaceLandmarks(
  mesh: THREE.Mesh, source: THREE.BufferGeometry,
  /** Da malha para um espaço em que o personagem olha para +Z, de pé. */
  upright = new THREE.Matrix4(),
): Promise<FaceLandmarks | null> {
  if (!source.getAttribute('position')) return null
  const bb = new THREE.Box3().setFromBufferAttribute(source.getAttribute('position') as THREE.BufferAttribute).applyMatrix4(upright)
  if (bb.isEmpty()) return null
  let detector: Awaited<ReturnType<typeof createImageLandmarker>>
  try {
    detector = await createImageLandmarker()
  } catch (e) {
    console.warn('Detector de rosto indisponível; usando a estimativa por proporção.', e)
    return null
  }
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  try {
    renderer.setSize(SIZE, SIZE, false)
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x808890)
    scene.add(new THREE.HemisphereLight(0xffffff, 0x666677, 2))
    const key = new THREE.DirectionalLight(0xffffff, 1.6)
    key.position.set(0.4, 0.8, 1)
    scene.add(key)
    const copy = new THREE.Mesh(source, mesh.material)
    copy.morphTargetInfluences = undefined
    copy.matrixAutoUpdate = false
    copy.matrix.copy(upright)
    copy.updateMatrixWorld(true)
    const back = upright.clone().invert()
    scene.add(copy)
    const size = bb.getSize(new THREE.Vector3())
    const mid = bb.getCenter(new THREE.Vector3())
    const camera = new THREE.PerspectiveCamera(20, 1, 0.01, 1)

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
    for (const part of [1, 0.65, 0.4, 0.25, 0.16]) {
      side = size.y * part * 1.25
      cy = bb.max.y - (size.y * part) / 2
      face = look(cx, cy, side)
      if (face) break
    }
    if (!face) return null

    const caster = new THREE.Raycaster()
    // Modelo com o buraco dos olhos aberto: vale a pele mais próxima do ponto.
    const hit = (p: { x: number; y: number }): V3 | null => {
      for (const r of [0, 0.008, 0.016, 0.03, 0.045]) {
        for (let k = 0; k < (r ? 8 : 1); k++) {
          const [dx, dy] = [r * Math.cos((k * Math.PI) / 4), r * Math.sin((k * Math.PI) / 4)]
          caster.setFromCamera(new THREE.Vector2((p.x + dx) * 2 - 1, 1 - (p.y + dy) * 2), camera)
          const h = caster.intersectObject(copy, false)[0]
          // Pelo buraco se vê a nuca por dentro: longe demais para ser rosto.
          if (h && h.distance < camera.position.z - mid.z) return [h.point.x, h.point.y, h.point.z]
        }
      }
      return null
    }
    // Fecha no rosto encontrado e mede de novo, agora com resolução.
    const box = face.reduce((b, p) => [Math.min(b[0], p.x), Math.min(b[1], p.y), Math.max(b[2], p.x), Math.max(b[3], p.y)], [1, 1, 0, 0])
    const nose = hit(face[4]) ?? [cx, cy, bb.max.z]
    const depthScale = (camera.position.z - nose[2]) * 2 * Math.tan((10 * Math.PI) / 180)
    const fx = camera.position.x + ((box[0] + box[2]) / 2 - 0.5) * depthScale
    const fy = camera.position.y - ((box[1] + box[3]) / 2 - 0.5) * depthScale
    const close = Math.max(box[2] - box[0], box[3] - box[1]) * depthScale * 1.5
    face = look(fx, fy, close) ?? look(cx, cy, side)
    if (!face) return null

    const points = IBUG68.map((i) => hit(face![i]))
    // O contorno do rosto pode cair fora da malha; o rig não usa a profundidade dele.
    if (points.some((p, i) => !p && i >= 17)) return null
    // De volta à malha; 6 algarismos bastam e a receita também viaja em link.
    const pts = points.map((p) => new THREE.Vector3(...(p ?? nose)).applyMatrix4(back).toArray().map((x) => Number(x.toPrecision(6)))) as V3[]
    const avg = (...ids: number[]): V3 => [0, 1, 2].map((k) => ids.reduce((s, i) => s + pts[i][k], 0) / ids.length) as V3
    if (!points[8]) pts[7] = pts[8] = pts[9] = avg(57)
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
  } finally {
    detector.close()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
