/**
 * Face tracking via MediaPipe FaceLandmarker (runs fully in the browser).
 *
 * Produces the 52 ARKit-style blendshape coefficients plus a facial
 * transformation matrix (head pose), which we map onto a VRM (or a procedural
 * head) in AvatarCanvas. The WASM runtime and model are loaded from a CDN.
 */
import {
  FaceLandmarker,
  FilesetResolver,
  type FaceLandmarkerResult,
} from '@mediapipe/tasks-vision'

const WASM_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.20/wasm'
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'

export interface FaceFrame {
  /** Map of ARKit blendshape name → weight (0..1). */
  blendshapes: Record<string, number>
  /** 4x4 column-major facial transformation matrix, or null if unavailable. */
  matrix: number[] | null
  /** Distância entre os lábios (por dentro) sobre a altura do rosto, pelos pontos do rosto. */
  lipGap?: number
}

export type FaceFrameHandler = (frame: FaceFrame) => void

/** Detector para uma imagem parada (localizar o rosto no próprio modelo 3D). */
export async function createImageLandmarker(): Promise<FaceLandmarker> {
  return FaceLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(WASM_CDN), {
    baseOptions: { modelAssetPath: MODEL_URL },
    runningMode: 'IMAGE',
    numFaces: 1,
    minFaceDetectionConfidence: 0.3,
  })
}

export class FaceTracker {
  private landmarker: FaceLandmarker | null = null
  private rafId = 0
  private running = false
  private lastVideoTime = -1

  /** Whether the underlying model has been initialized. */
  get ready(): boolean {
    return this.landmarker !== null
  }

  async init(): Promise<void> {
    if (this.landmarker) return
    const fileset = await FilesetResolver.forVisionTasks(WASM_CDN)
    this.landmarker = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
      runningMode: 'VIDEO',
      numFaces: 1,
    })
  }

  /** Relógio num worker: o navegador para o requestAnimationFrame (e atrasa os timers da página)
   * quando a aba fica coberta, mas não os timers de um worker. */
  private clock: Worker | null = null
  private video: HTMLVideoElement | null = null
  private frameId = 0

  /** Begin the detection loop against a playing <video> element. `background` keeps detecting
   * while the page is hidden or covered by another window. */
  start(video: HTMLVideoElement, onFrame: FaceFrameHandler, background = false): void {
    if (!this.landmarker) throw new Error('FaceTracker not initialized.')
    // Cancel any prior loop first, so calling start() twice doesn't leave two
    // requestAnimationFrame loops running on the same tracker.
    this.stop()
    this.running = true

    const tick = () => {
      if (!this.running || !this.landmarker) return
      if (video.readyState >= 2 && video.currentTime !== this.lastVideoTime) {
        this.lastVideoTime = video.currentTime
        const result = this.landmarker.detectForVideo(video, performance.now())
        onFrame(toFaceFrame(result, video.videoWidth / (video.videoHeight || 1)))
      }
      if (this.clock) this.clock.postMessage(0)
      else next()
    }
    // Onde existe, a leitura acorda com o quadro da câmera, sem esperar o próximo quadro da tela.
    const next = () => {
      if (video.requestVideoFrameCallback) { this.video = video; this.frameId = video.requestVideoFrameCallback(tick) }
      else this.rafId = requestAnimationFrame(tick)
    }
    if (!background) {
      next()
      return
    }
    // O worker só marca a próxima batida depois de receber a resposta desta: detecção lenta não faz fila.
    const code = URL.createObjectURL(new Blob(['onmessage=()=>setTimeout(()=>postMessage(0),8)'], { type: 'text/javascript' }))
    this.clock = new Worker(code)
    URL.revokeObjectURL(code)
    this.clock.onmessage = tick
    this.clock.postMessage(0)
  }

  stop(): void {
    this.running = false
    if (this.rafId) cancelAnimationFrame(this.rafId)
    this.rafId = 0
    if (this.frameId) this.video?.cancelVideoFrameCallback(this.frameId)
    this.frameId = 0
    this.video = null
    this.clock?.terminate()
    this.clock = null
  }

  dispose(): void {
    this.stop()
    this.landmarker?.close()
    this.landmarker = null
  }
}

function toFaceFrame(result: FaceLandmarkerResult, aspect = 1): FaceFrame {
  const blendshapes: Record<string, number> = {}
  const categories = result.faceBlendshapes?.[0]?.categories
  if (categories) {
    for (const c of categories) {
      if (c.categoryName) blendshapes[c.categoryName] = c.score
    }
  }
  const matrix = result.facialTransformationMatrixes?.[0]?.data
  // Pontos 13 e 14: meio dos lábios por dentro; 10 e 152: alto da testa e queixo. x e y vêm em frações do quadro.
  const p = result.faceLandmarks?.[0]
  const far = (i: number, j: number) => Math.hypot((p[i].x - p[j].x) * aspect, p[i].y - p[j].y)
  const lipGap = p && p.length > 152 ? far(13, 14) / Math.max(1e-6, far(10, 152)) : undefined
  return { blendshapes, matrix: matrix ? Array.from(matrix) : null, lipGap }
}

/**
 * Acquire a webcam stream and bind it to a <video> element.
 * Returns the MediaStream so callers can stop tracks on teardown.
 */
export async function startWebcam(video: HTMLVideoElement, deviceId = ''): Promise<MediaStream> {
  // `ideal`: a câmera que não chega a 60 quadros entrega o que tem. A 60 a fala chega mais inteira e mais cedo.
  const base = { width: 640, height: 480, frameRate: { ideal: 60 } }
  const open = (video: MediaTrackConstraints) => navigator.mediaDevices.getUserMedia({ video, audio: false })
  // A câmera escolhida pode ter sido desligada do PC: cai na padrão em vez de falhar.
  let stream = deviceId
    ? await open({ ...base, deviceId: { exact: deviceId } }).catch(() => open({ ...base, facingMode: 'user' }))
    : await open({ ...base, facingMode: 'user' })
  // Sem escolha do usuário, o sistema pode entregar a câmera virtual de outro programa (OBS, OBSBOT,
  // Animaze), que sem sinal mostra só uma tela de espera. Havendo uma câmera física, é ela que vale.
  // ponytail: reconhece pelo nome ("virtual"); quem usa uma virtual de propósito escolhe no seletor.
  if (!deviceId && /virtual/i.test(stream.getVideoTracks()[0]?.label ?? '')) {
    const real = (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === 'videoinput' && d.label && !/virtual/i.test(d.label))
    if (real) {
      stopWebcam(stream)
      stream = await open({ ...base, deviceId: { exact: real.deviceId } }).catch(() => open({ ...base, facingMode: 'user' }))
    }
  }
  video.srcObject = stream
  await video.play()
  return stream
}

export function stopWebcam(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop())
}
