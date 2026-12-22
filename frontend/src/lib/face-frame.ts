/**
 * Pontos do rosto e o referencial que eles definem (direita/cima/frente). Compartilhado
 * por todas as peças do rig, para que concordem por construção.
 */
import * as THREE from 'three'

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
  /** Os 68 pontos detectados (ordem iBUG), quando houver: encaixe bem mais fiel. */
  points?: V3[]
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
  const right = mouthR.clone().sub(mouthL).normalize()
  const up = eyeMid.clone().sub(mouthC)
  up.addScaledVector(right, -up.dot(right)).normalize()
  const fwd = new THREE.Vector3().crossVectors(right, up).normalize()
  if (centroid && mouthC.clone().sub(centroid).dot(fwd) < 0) fwd.negate()
  return {
    right, up, fwd, mouthC, eyeMid,
    mouthW: Math.max(1e-5, mouthL.distanceTo(mouthR)),
    mouthH: Math.max(mouthL.distanceTo(mouthR) * 0.18, upLip.distanceTo(loLip)),
    eyeW: Math.max(1e-5, eyeL.distanceTo(eyeR)),
    faceH: Math.max(1e-5, eyeMid.distanceTo(mouthC)),
  }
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
