/**
 * Recorte dos ombros para cima numa imagem de corpo inteiro.
 *
 * O gerador divide a mesma malha e a mesma textura pela figura toda: num corpo inteiro o rosto fica com um
 * pedacinho e sai borrado. Aqui o rosto é achado na imagem e o recorte vai do alto da figura até os ombros.
 */
import type { NormalizedLandmark } from '@mediapipe/tasks-vision'
import { createImageLandmarker } from './face-tracking'

export interface CropBox { x: number; y: number; w: number; h: number }
/** Rosto na imagem, em pixels: centro, alto da testa, queixo. */
export interface ImageFace { x: number; top: number; chin: number }

/** Alto da testa e queixo na malha do MediaPipe. */
const [TOP, CHIN] = [10, 152]
/** Só vale recortar quando o rosto ocupa menos que isto da altura da imagem. */
const SMALL = 0.3

/** `null` quando a imagem já é dos ombros para cima. */
export function boxAround(face: ImageFace, width: number, height: number): CropBox | null {
  const h = face.chin - face.top
  if (h > SMALL * height) return null
  const y = Math.max(0, face.top - 2.5 * h)
  const bottom = Math.min(height, face.chin + 1.1 * h)
  const x = Math.max(0, face.x - 2.2 * h)
  const right = Math.min(width, face.x + 2.2 * h)
  if (bottom - y > 0.85 * height) return null
  return { x: Math.round(x), y: Math.round(y), w: Math.round(right - x), h: Math.round(bottom - y) }
}

/**
 * Rosto na imagem, ou `null`. O detector não vê rosto miúdo: procura também em janelas menores, e só vale o
 * que duas janelas acham no mesmo lugar e continua lá em 5 de 6 outros enquadramentos (medido em 83 imagens:
 * enfeite, dobra de roupa e máscara ficam em 3 ou menos; rosto de verdade, quase sempre 5 ou 6).
 */
export async function findImageFace(image: HTMLImageElement): Promise<ImageFace | null> {
  const detector = await createImageLandmarker()
  try {
    const [W, H] = [image.naturalWidth, image.naturalHeight]
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 512
    const ctx = canvas.getContext('2d')!
    const look = (x: number, y: number, side: number, mirror = false): ImageFace | null => {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, 512, 512)
      if (mirror) ctx.setTransform(-1, 0, 0, 1, 512, 0)
      ctx.drawImage(image, x, y, side, side, 0, 0, 512, 512)
      const p: NormalizedLandmark[] | undefined = detector.detect(canvas).faceLandmarks[0]
      if (!p) return null
      const across = (p[TOP].x + p[CHIN].x) / 2
      return { x: x + (mirror ? 1 - across : across) * side, top: y + p[TOP].y * side, chin: y + p[CHIN].y * side }
    }
    const same = (a: ImageFace, b: ImageFace) => {
      const h = a.chin - a.top
      return Math.hypot(a.x - b.x, a.chin - b.chin) < 0.25 * h && Math.abs(b.chin - b.top - h) < 0.3 * h
    }
    // Rosto de verdade continua lá em outros enquadramentos e no espelho; enfeite some ou muda de lugar.
    const steady = (f: ImageFace) => {
      const [h, y] = [f.chin - f.top, (f.top + f.chin) / 2]
      let seen = 0
      for (const k of [1.8, 2.4, 3.2]) for (const mirror of [false, true]) {
        const o = look(f.x - (k * h) / 2, y - (k * h) / 2, k * h, mirror)
        if (o && same(f, o)) seen++
      }
      return seen
    }
    for (const k of [1, 0.65, 0.45, 0.32]) {
      const side = Math.max(W, H) * k
      const found: ImageFace[] = []
      const step = side / 3
      for (let y = -0.1 * side; y < Math.min(H * 0.6, H - side * 0.4); y += step) {
        for (let x = Math.min(0, (W - side) / 2); x <= Math.max(0, W - side * 0.8); x += step) {
          const f = look(x, y, side)
          if (!f || f.chin - f.top < 0.08 * side) continue
          const twin = found.find((o) => same(o, f))
          const face = twin && { x: (twin.x + f.x) / 2, top: Math.min(twin.top, f.top), chin: Math.max(twin.chin, f.chin) }
          if (face && steady(face) >= 5) return face
          found.push(f)
        }
      }
    }
    return null
  } finally {
    detector.close()
  }
}

/** A imagem dos ombros para cima (PNG), ou `null` quando já é assim ou não há rosto certo. */
export async function shouldersUp(dataUrl: string): Promise<string | null> {
  try {
    const image = new Image()
    image.src = dataUrl
    await image.decode()
    const face = await findImageFace(image)
    const box = face && boxAround(face, image.naturalWidth, image.naturalHeight)
    if (!box) return null
    const canvas = document.createElement('canvas')
    canvas.width = box.w
    canvas.height = box.h
    canvas.getContext('2d')!.drawImage(image, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h)
    return canvas.toDataURL('image/png')
  } catch (e) {
    console.warn('Recorte dos ombros indisponível; usando a imagem inteira.', e)
    return null
  }
}
