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
  /** Da malha para um espaço em que o personagem olha para +Z, de pé (se o arquivo estiver direito). */
  given = new THREE.Matrix4(),
  /** Saída: o que o detector viu além dos pontos. `iris` é a cor da íris na textura (#rrggbb). */
  seen: { iris?: string; sclera?: string } = {},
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
    copy.matrixAutoUpdate = false
    scene.add(copy)
    const camera = new THREE.PerspectiveCamera(20, 1, 0.01, 1)
    const caster = new THREE.Raycaster()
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
    // De volta à malha; 6 algarismos bastam e a receita também viaja em link.
    const pts = points.map((p) => new THREE.Vector3(...(p ?? nose)).applyMatrix4(back).toArray().map((x) => Number(x.toPrecision(6)))) as V3[]
    const avg = (...ids: number[]): V3 => [0, 1, 2].map((k) => ids.reduce((s, i) => s + pts[i][k], 0) / ids.length) as V3
    if (!points[8]) pts[7] = pts[8] = pts[9] = avg(57)
    Object.assign(seen, eyeColors(face, mesh.material, (p) => {
      caster.setFromCamera(new THREE.Vector2(p.x * 2 - 1, 1 - p.y * 2), camera)
      return caster.intersectObject(copy, false)[0]?.uv
    }))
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
    if (first || !rotations) return first
    const tips = [[0, 0, 0], [0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [2, 0, 0]]
    for (const [x, , z] of tips) {
      for (let yaw = 0; yaw < 4; yaw++) {
        if (!x && !z && !yaw) continue
        const turn = new THREE.Matrix4().makeRotationY((yaw * Math.PI) / 2)
          .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((x * Math.PI) / 2, 0, (z * Math.PI) / 2)))
        const found = attempt(turn.multiply(given), [1, 0.5, 0.25], true)
        if (found) return found
      }
    }
    return null
  } finally {
    detector.close()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

/**
 * Cor da íris pintada na textura. Lê texels (pelo UV do ponto visto, e não pelos vértices: na
 * malha reduzida quase não há vértice dentro da íris) num disco em volta do centro de cada íris
 * que o detector dá (pontos 468 e 473). A íris pintada pode ser bem menor que a estimada, então o
 * disco pega também branco do olho, pupila e pálpebra: fica o terço mais colorido do que não é
 * escuro nem cor de pele. Sem textura, de olho fechado ou com o olho em malha à parte, não
 * devolve nada.
 */
function eyeColors(
  face: { x: number; y: number }[], material: THREE.Material | THREE.Material[],
  uvAt: (p: { x: number; y: number }) => THREE.Vector2 | undefined,
): { iris?: string; sclera?: string } {
  const map = (material as THREE.MeshStandardMaterial).map
  if (!map?.image || face.length < 478) return {}
  try {
    const S = 2048
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = S
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(map.image as CanvasImageSource, 0, 0, S, S)
    const px = ctx.getImageData(0, 0, S, S).data
    const wrap = (t: number) => Math.min(S - 1, Math.floor((t - Math.floor(t)) * S))
    const texels = (at: { x: number; y: number }[]): THREE.Color[] => at.flatMap((p) => {
      const uv = uvAt(p)
      if (!uv) return []
      const i = (wrap(map.flipY ? 1 - uv.y : uv.y) * S + wrap(uv.x)) * 4
      return [new THREE.Color().setRGB(px[i] / 255, px[i + 1] / 255, px[i + 2] / 255, THREE.SRGBColorSpace)]
    })
    const mean = (list: THREE.Color[]) => list.reduce((sum, c) => sum.add(c), new THREE.Color(0, 0, 0)).multiplyScalar(1 / list.length)
    const chroma = (c: THREE.Color) => Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b)
    const cheeks = texels([face[50], face[280], face[117], face[346]])
    if (!cheeks.length) return {}
    const skin = mean(cheeks)
    const disc = [468, 473].flatMap((c) => {
      const r = Math.hypot(face[c + 1].x - face[c].x, face[c + 1].y - face[c].y)
      return [0.15, 0.3, 0.45].flatMap((f) => Array.from({ length: 12 }, (_, k) => {
        const a = (2 * Math.PI * (k + f)) / 12
        return { x: face[c].x + f * r * Math.cos(a), y: face[c].y + f * r * Math.sin(a) }
      }))
    })
    const vivid = texels(disc)
      .filter((c) => Math.max(c.r, c.g, c.b) > 0.03 && Math.hypot(c.r - skin.r, c.g - skin.g, c.b - skin.b) > 0.15)
      .sort((a, b) => chroma(b) - chroma(a))
    // "Branco" do olho, em volta da íris. Só vale quando NÃO é branco (criatura de olho
    // todo vermelho, por exemplo): o branco padrão é mais limpo que o da textura, que vem sombreado.
    // Anel logo fora da íris, só a metade de baixo (a de cima fica na sombra da sobrancelha).
    const between = [468, 473].flatMap((c) => {
      const r = Math.hypot(face[c + 1].x - face[c].x, face[c + 1].y - face[c].y)
      return [0.9, 1.2].flatMap((f) => Array.from({ length: 7 }, (_, k) => {
        const a = (Math.PI * (k + 1)) / 8
        return { x: face[c].x + f * r * Math.cos(a), y: face[c].y + f * r * Math.sin(a) }
      }))
    })
    const around = texels(between)
      .filter((c) => Math.max(c.r, c.g, c.b) > 0.03 && Math.hypot(c.r - skin.r, c.g - skin.g, c.b - skin.b) > 0.15)
    const tint = around.length >= 4 ? mean(around) : undefined
    const sclera = tint && chroma(tint) > 0.2 ? tint : undefined
    return {
      // Olho de uma cor só: a íris lida seria a mesma cor do globo e, iluminada, saía mais clara que
      // ele (rosada sobre vermelho). Fica um tom mais fundo da própria cor.
      iris: sclera ? `#${sclera.clone().multiplyScalar(0.45).getHexString()}`
        : vivid.length < 12 ? undefined : `#${mean(vivid.slice(0, vivid.length / 3)).getHexString()}`,
      sclera: sclera && `#${sclera.getHexString()}`,
    }
  } catch {
    return {} // textura de outra origem
  }
}
