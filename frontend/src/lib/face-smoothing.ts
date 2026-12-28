/**
 * Face-tracking stabilization: One-Euro adaptive smoothing + neutral-face
 * calibration. Turns raw MediaPipe output into a stable, personalized signal.
 *
 * Two problems this solves, both very visible on a live avatar:
 *
 *  1. Jitter. MediaPipe blendshape coefficients and the head-pose matrix are
 *     noisy frame-to-frame. A fixed lerp either lags (when strong) or shakes
 *     (when weak). The One-Euro filter is adaptive: it smooths hard when the
 *     face is still (killing jitter) and barely at all when it moves fast
 *     (keeping it responsive). This is the same filter used by pro VTuber rigs.
 *
 *  2. A wrong "rest" pose. Nobody's resting face reads as all-zeros: people sit
 *     with a faint smile, a raised brow, a tilted head. Without calibration the
 *     avatar permanently wears that offset. Capturing a neutral baseline and
 *     subtracting it re-centers every expression on the user's real rest face.
 */
import * as THREE from 'three'
import type { FaceFrame } from './face-tracking'

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

/**
 * One-Euro low-pass filter (Casiez et al., 2012). `minCutoff` sets the baseline
 * smoothing (lower = smoother/laggier at rest); `beta` sets how aggressively the
 * cutoff opens up with speed (higher = snappier on fast motion).
 */
export class OneEuroFilter {
  private xPrev: number | null = null
  private dxPrev = 0
  private tPrev = 0

  constructor(
    private minCutoff = 1.4,
    private beta = 0.25,
    private dCutoff = 1.0,
  ) {}

  private alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * cutoff)
    return 1 / (1 + tau / dt)
  }

  /** Filter sample `x` taken at time `tMs` (ms, monotonic). */
  filter(x: number, tMs: number): number {
    if (this.xPrev === null || !Number.isFinite(this.xPrev)) {
      this.xPrev = x
      this.tPrev = tMs
      return x
    }
    const dt = Math.min(0.1, Math.max(1e-3, (tMs - this.tPrev) / 1000))
    this.tPrev = tMs

    const dx = (x - this.xPrev) / dt
    const aD = this.alpha(this.dCutoff, dt)
    const dxHat = aD * dx + (1 - aD) * this.dxPrev
    this.dxPrev = dxHat

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat)
    const a = this.alpha(cutoff, dt)
    const xHat = a * x + (1 - a) * this.xPrev
    this.xPrev = xHat
    return xHat
  }

  reset(): void {
    this.xPrev = null
    this.dxPrev = 0
  }
}

/**
 * Filtro das expressões. Elas vão de 0 a 1, e uma fala muda a boca umas 5 unidades por segundo: com o
 * `beta` de 0,25 o filtro mal abria e engolia a fala. Parado, o corte baixo ainda segura o tremor.
 */
// 2,5 e 10 (eram 1,5 e 6): em `tests/resposta.ts` a fala a 5 por segundo passa de 68% para 83% do movimento e o
// tremor parado vai de 0,002 para 0,003 (ruído de leitura de ±0,012).
const HEAD_BETA = 5
const BS_MIN_CUTOFF = 2.5
const BS_BETA = 10

interface PoseEuler {
  pitch: number
  yaw: number
  roll: number
}

/**
 * A piscada lida com a cabeça erguida, trazida ao que seria com a cabeça reta. Medido no rosto modelo
 * (renders, `eyeBlink` do MediaPipe, cabeça 0 a 35° para cima olhando a câmera): o olho aberto lê 0,10 até
 * uns 3° e sobe 0,0115 por grau (0,38 a 25°); o fechado fica em 0,67 até 20° e cai para 0,59 a 25°. Sem isto,
 * a 25° o olho aberto saía meio fechado e o fechado deixava fresta. De 30° em diante aberto e fechado leem
 * quase igual (0,41 e 0,47): não há o que corrigir, a conta para em 25°. `rest` é a leitura de repouso.
 */
export function blinkAtLevel(blink: number, up: number, rest = 0.1): number {
  const t = Math.min(Math.max(up, 0), 25)
  const rise = 0.0115 * Math.max(0, t - 3)
  const span = 0.57 - rise - 0.016 * Math.max(0, t - 20)
  const b = blink - rise
  return b + (0.57 / span - 1) * Math.max(0, b - rest)
}

/**
 * Formas da boca que o MediaPipe lê fraco. Medido em renders do rosto modelo com cada forma a 100%
 * (leitura entre parênteses); o ganho leva a forma inteira perto de 0,9, sem passar de 2 porque é um rosto só.
 * Bico (0,95) e queixo (0,81) já chegam inteiros e ficam de fora; o sorriso (0,91) tem a curva dele, `smileFull`.
 */
const WEAK: [string, number][] = [
  ['mouthFunnel', 2], // 0,18: o "o" da fala
  ['mouthFrown', 2], // 0,18
  ['mouthStretch', 1.8], // 0,49
  ['mouthUpperUp', 1.5], // 0,61
  ['mouthLowerDown', 2], // 0,01
  ['mouthShrugUpper', 2], // 0,26
  ['mouthShrugLower', 1.8], // 0,50
  ['mouthPress', 2], // 0,08
  ['mouthRollLower', 2], // 0,14
  ['mouthRollUpper', 2], // 0,02
]
export const READ_GAIN: Record<string, number> = Object.fromEntries(
  WEAK.flatMap(([n, g]) => (n === 'mouthFunnel' || n.startsWith('mouthShrug') || n.startsWith('mouthRoll') ? [[n, g]] : [[n + 'Left', g], [n + 'Right', g]])),
)
/**
 * Quem sorri aperta os olhos, e a câmera lê isso como piscada: nas fotos do dono rindo de olhos abertos,
 * `eyeBlink` deu 0,52 a 0,58 com o sorriso em 0,8 a 0,9, e o personagem fechava os olhos. O aperto já vai
 * por `eyeSquint` e pela bochecha; da piscada sai a parte que o sorriso explica. Olho fechado de verdade na
 * gargalhada leu 0,79 com sorriso 0,52 e continua fechando. (Quatro fotos pequenas de uma pessoa só.)
 */
export const SMILE_SQUINT = 0.45
export function blinkWhileSmiling(blink: number, smile: number): number {
  const c = SMILE_SQUINT * clamp01(smile)
  return Math.max(0, (blink - c) / (1 - c))
}

/**
 * Os dois olhos andam juntos, salvo piscadela. A câmera lê um lado diferente do outro sem que o rosto esteja
 * (rindo, nas fotos do dono: aperto 0,78 e 0,65; olhar para baixo 0,53 e 0,71), e com a piscada do sorriso
 * já descontada essa diferença aparecia inteira: um olho bem mais aberto que o outro. Diferença de até 0,15
 * vira a média dos dois; de 0,35 em diante (piscadela) cada olho segue o seu.
 */
const OTHER_EYE: Record<string, string> = {}
for (const n of ['eyeBlink', 'eyeSquint', 'eyeLookDown', 'eyeLookUp']) {
  OTHER_EYE[n + 'Left'] = n + 'Right'
  OTHER_EYE[n + 'Right'] = n + 'Left'
}
export function eyesTogether(v: number, other: number | undefined): number {
  if (other === undefined) return v
  const mean = (v + other) / 2
  return mean + (v - mean) * clamp01((Math.abs(v - other) - 0.15) / 0.2)
}

/**
 * Na risada o `jawOpen` da câmera cai: boca aberta com sorriso leu 0,20 e 0,11 onde a distância entre os
 * lábios era de boca bem aberta, e o personagem ria de boca fechada. Com sorriso, a abertura vem também
 * dessa distância. No rosto modelo a mandíbula toda aberta dá 0,164 da altura do rosto (meia: 0,089); os
 * primeiros 0,015 ficam com os lábios, que o sorriso sozinho já afasta.
 */
export function jawWhileSmiling(jaw: number, smile: number, lipGap: number | undefined): number {
  if (lipGap === undefined) return jaw
  return Math.max(jaw, clamp01(smile * 2) * clamp01((lipGap - 0.015) / 0.164))
}

/**
 * Sorriso de boca fechada: a câmera lê o meio sorriso abaixo do que ele é. Em renders de 4 personagens humanos com a
 * forma a 25, 50, 75 e 100%, `mouthSmile` leu 0,08, 0,39, 0,65 e 0,80. A curva sobe o meio e quase não mexe na ponta;
 * perto do zero ela multiplica por 1,5 no máximo, para o tremor da leitura não virar sorriso.
 */
export function smileFull(v: number): number {
  return v * (1.5 - 0.5 * v)
}

/** Acima disto o "o" da fala vira bico no lábio de cima e mostra os dentes (visto em 4 personagens a 0,7). */
export const FUNNEL_MAX = 0.45
/** A bochecha sobe com o sorriso; a câmera nunca a lê (0 com a forma a 100%), e sem ela a risada fica só na boca. */
export const CHEEK_WITH_SMILE = 0.6

/**
 * Stabilizes a stream of {@link FaceFrame}s: per-channel One-Euro smoothing,
 * neutral-face calibration, and an optional expression gain. Stateful — keep
 * one instance per tracking session.
 */
export class FaceStabilizer {
  enabled = true
  /** Multiplies calibrated expression strength (1 = as tracked). */
  gain = 1.15

  private bsFilters = new Map<string, OneEuroFilter>()
  private poseFilters = {
    // Ângulos em radianos: um giro rápido de cabeça anda 1,5 rad/s, e com beta 0,2 o corte mal saía de 1,2 Hz
    // (90% do giro com 118 ms de atraso em `tests/resposta.ts`). Com 5 ele abre; parado, o corte é o mesmo.
    pitch: new OneEuroFilter(1.2, HEAD_BETA),
    yaw: new OneEuroFilter(1.2, HEAD_BETA),
    roll: new OneEuroFilter(1.2, HEAD_BETA),
    px: new OneEuroFilter(1.0, 0.1),
    py: new OneEuroFilter(1.0, 0.1),
    pz: new OneEuroFilter(1.0, 0.1),
  }

  private neutralBlend: Record<string, number> | null = null
  private neutralPose: PoseEuler | null = null
  /** Graus que a cabeça está erguida neste quadro. */
  private lift = 0
  /** Distância entre os lábios neste quadro (`FaceFrame.lipGap`). */
  private lipGap: number | undefined

  // Calibration sampling state.
  private sampling = false
  private samplesLeft = 0
  private bsAccum: Record<string, number> = {}
  private poseAccum: PoseEuler = { pitch: 0, yaw: 0, roll: 0 }
  private sampleCount = 0
  private onCalibrated: (() => void) | null = null

  // Reusable THREE temporaries (avoid per-frame allocation).
  private readonly _m = new THREE.Matrix4()
  private readonly _pos = new THREE.Vector3()
  private readonly _quat = new THREE.Quaternion()
  private readonly _scale = new THREE.Vector3()
  private readonly _euler = new THREE.Euler()

  get isCalibrating(): boolean {
    return this.sampling
  }

  get isCalibrated(): boolean {
    return this.neutralBlend !== null
  }

  /**
   * Start capturing the neutral baseline over the next `frames` tracking frames.
   * The user should hold a relaxed, forward-facing face while it samples.
   */
  beginCalibration(frames = 30, onDone?: () => void): void {
    this.sampling = true
    this.samplesLeft = Math.max(1, frames)
    this.sampleCount = 0
    this.bsAccum = {}
    this.poseAccum = { pitch: 0, yaw: 0, roll: 0 }
    this.onCalibrated = onDone ?? null
  }

  /** Drop calibration and smoothing history. */
  reset(): void {
    this.neutralBlend = null
    this.neutralPose = null
    this.sampling = false
    this.bsFilters.clear()
    for (const f of Object.values(this.poseFilters)) f.reset()
  }

  /** Transform one raw frame into a calibrated, smoothed frame. */
  process(frame: FaceFrame, tMs: number): FaceFrame {
    if (!this.enabled) return frame
    const pose = this.decodePose(frame.matrix)
    // Cabeça para cima dá inclinação negativa; conta a partir da pose de repouso, quando calibrada.
    this.lipGap = frame.lipGap
    this.lift = pose ? (-(pose.pitch - (this.neutralPose?.pitch ?? 0)) * 180) / Math.PI : 0

    // Quadro sem rosto não conta: senão "Calibrar" diante de uma câmera vazia guardava um repouso zerado.
    if (this.sampling && pose) {
      this.accumulate(frame.blendshapes, pose)
      // While calibrating, pass through lightly smoothed values so the avatar
      // keeps moving but no calibration is applied yet.
      return {
        blendshapes: this.smoothBlend(frame.blendshapes, tMs, false),
        matrix: frame.matrix,
      }
    }

    return {
      blendshapes: this.smoothBlend(frame.blendshapes, tMs, true),
      matrix: this.smoothPose(pose, frame.matrix, tMs),
    }
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private filterFor(name: string): OneEuroFilter {
    let f = this.bsFilters.get(name)
    if (!f) {
      f = new OneEuroFilter(BS_MIN_CUTOFF, BS_BETA)
      this.bsFilters.set(name, f)
    }
    return f
  }

  private smoothBlend(
    raw: Record<string, number>,
    tMs: number,
    calibrate: boolean,
  ): Record<string, number> {
    const out: Record<string, number> = {}
    const smile = ((raw.mouthSmileLeft ?? 0) + (raw.mouthSmileRight ?? 0)) / 2
    for (const name in raw) {
      let v = raw[name]
      const pair = OTHER_EYE[name]
      if (pair) v = eyesTogether(v, raw[pair])
      if (name === 'eyeBlinkLeft' || name === 'eyeBlinkRight') v = blinkAtLevel(blinkWhileSmiling(v, smile), this.lift, this.neutralBlend?.[name])
      else if (name === 'jawOpen') v = jawWhileSmiling(v, smile, this.lipGap)
      if (calibrate && this.neutralBlend) {
        const base = this.neutralBlend[name] ?? 0
        // Re-center on the user's rest face and rescale the remaining range so
        // a full expression still reaches ~1.0.
        v = (v - base) / Math.max(1e-3, 1 - base)
        v = clamp01(v * this.gain)
      }
      v *= READ_GAIN[name] ?? 1
      if (name === 'mouthFunnel' && v > FUNNEL_MAX) v = FUNNEL_MAX
      else if (name === 'mouthSmileLeft' || name === 'mouthSmileRight') v = smileFull(v)
      out[name] = clamp01(this.filterFor(name).filter(v, tMs))
    }
    if ('mouthSmileLeft' in out) out.cheekSquintLeft = Math.max(out.cheekSquintLeft ?? 0, CHEEK_WITH_SMILE * out.mouthSmileLeft)
    if ('mouthSmileRight' in out) out.cheekSquintRight = Math.max(out.cheekSquintRight ?? 0, CHEEK_WITH_SMILE * out.mouthSmileRight)
    return out
  }

  private decodePose(matrix: number[] | null): PoseEuler | null {
    if (!matrix || matrix.length < 16) return null
    this._m.fromArray(matrix)
    this._m.decompose(this._pos, this._quat, this._scale)
    this._euler.setFromQuaternion(this._quat, 'YXZ')
    return { pitch: this._euler.x, yaw: this._euler.y, roll: this._euler.z }
  }

  private smoothPose(
    pose: PoseEuler | null,
    rawMatrix: number[] | null,
    tMs: number,
  ): number[] | null {
    if (!pose || !rawMatrix) return rawMatrix
    let { pitch, yaw, roll } = pose
    if (this.neutralPose) {
      pitch -= this.neutralPose.pitch
      yaw -= this.neutralPose.yaw
      roll -= this.neutralPose.roll
    }
    pitch = this.poseFilters.pitch.filter(pitch, tMs)
    yaw = this.poseFilters.yaw.filter(yaw, tMs)
    roll = this.poseFilters.roll.filter(roll, tMs)

    // Recompose a matrix from the smoothed rotation; keep the original
    // translation/scale (decomposed into the temporaries by decodePose).
    this._pos.set(
      this.poseFilters.px.filter(this._pos.x, tMs),
      this.poseFilters.py.filter(this._pos.y, tMs),
      this.poseFilters.pz.filter(this._pos.z, tMs),
    )
    this._euler.set(pitch, yaw, roll, 'YXZ')
    this._quat.setFromEuler(this._euler)
    this._m.compose(this._pos, this._quat, this._scale)
    return this._m.toArray()
  }

  private accumulate(blend: Record<string, number>, pose: PoseEuler | null): void {
    for (const name in blend) {
      this.bsAccum[name] = (this.bsAccum[name] ?? 0) + blend[name]
    }
    if (pose) {
      this.poseAccum.pitch += pose.pitch
      this.poseAccum.yaw += pose.yaw
      this.poseAccum.roll += pose.roll
    }
    this.sampleCount += 1
    this.samplesLeft -= 1
    if (this.samplesLeft <= 0) this.finalizeCalibration()
  }

  private finalizeCalibration(): void {
    const n = Math.max(1, this.sampleCount)
    const blend: Record<string, number> = {}
    for (const name in this.bsAccum) blend[name] = this.bsAccum[name] / n
    this.neutralBlend = blend
    this.neutralPose = {
      pitch: this.poseAccum.pitch / n,
      yaw: this.poseAccum.yaw / n,
      roll: this.poseAccum.roll / n,
    }
    this.sampling = false
    for (const f of Object.values(this.poseFilters)) f.reset()
    const cb = this.onCalibrated
    this.onCalibrated = null
    if (cb) cb()
  }
}
