import * as THREE from 'three'

/**
 * A pose da cabeça gira o modelo inteiro. Aqui os ombros voltam para o lugar e o pescoço dobra no meio, na placa de
 * vídeo: o corte de baixo do busto não entra mais no quadro e o corpo não balança com a cabeça.
 */
export interface NeckBend {
  /** Leva um ponto do mundo de volta para onde estaria com a cabeça parada. */
  uNeckUndo: { value: THREE.Matrix4 }
  /** Alturas, com a cabeça parada: abaixo da primeira nada se move, acima da segunda tudo acompanha a cabeça. */
  uNeckBand: { value: THREE.Vector2 }
  /** Meio da cabeça (x), meia largura dela, frente do rosto (z dos olhos) e distância entre os olhos. */
  uNeckHead: { value: THREE.Vector4 }
  /** Altura da boca e dos olhos. */
  uNeckFace: { value: THREE.Vector2 }
}

/** A cabeça, com ela parada, para separar dela o ombro que sobe ao lado do queixo (gato sem pescoço, ombreira alta). */
export interface HeadSpan { x: number; half: number; front: number; eyes: number; mouthY: number; eyesY: number }

/** Quanto pesa o que sai para o lado da cabeça: cada unidade de sobra conta como tantas de altura a menos. */
const SIDE = 3

/**
 * Quanto um ponto acompanha a cabeça (0 = ombro parado, 1 = cabeça). A mesma conta do shader, para testar.
 * Só a altura não basta: a ombreira de um busto sem pescoço fica acima do queixo. O que está ao lado da cabeça, atrás
 * do rosto e abaixo da boca é ombro. À frente (bigode, focinho, barba) e da boca para cima (orelha, chifre, cabelo) é cabeça.
 */
export function neckWeight(p: [number, number, number], band: [number, number], head?: HeadSpan): number {
  const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t) }
  let side = 0
  if (head) {
    side = Math.max(0, Math.abs(p[0] - head.x) - head.half)
    side *= 1 - smooth(head.front - head.eyes, head.front - 0.3 * head.eyes, p[2])
    side *= 1 - smooth(head.mouthY, head.eyesY, p[1])
  }
  return smooth(band[0], band[1], p[1] - SIDE * side)
}

const bent = new WeakSet<THREE.Material>()

export function bendNeck(scene: THREE.Scene, root: THREE.Object3D, rest: THREE.Quaternion, band: [number, number], had?: NeckBend | null, head?: HeadSpan): NeckBend {
  const neck = had ?? { uNeckUndo: { value: new THREE.Matrix4() }, uNeckBand: { value: new THREE.Vector2() }, uNeckHead: { value: new THREE.Vector4() }, uNeckFace: { value: new THREE.Vector2() } }
  neck.uNeckBand.value.set(...band)
  // Sem a cabeça medida, nada está "ao lado" dela: vale só a altura.
  neck.uNeckHead.value.set(head?.x ?? 0, head?.half ?? 1e9, head?.front ?? 0, head?.eyes ?? 1)
  neck.uNeckFace.value.set(head?.mouthY ?? 0, head?.eyesY ?? 1)
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material
    for (const material of m ? [m].flat() : []) {
      if (bent.has(material)) continue
      bent.add(material)
      material.onBeforeCompile = (shader) => { Object.assign(shader.uniforms, neck); shader.vertexShader = bentShader(shader.vertexShader) }
      material.needsUpdate = true
    }
  })
  const still = new THREE.Matrix4()
  // Logo antes de cada desenho, com a pose do quadro já na raiz.
  scene.onBeforeRender = () => { neck.uNeckUndo.value.copy(root.matrixWorld).invert().premultiply(still.compose(root.position, rest, root.scale)) }
  return neck
}

/** O peso sai da posição sem expressão: o queixo que desce ao falar não muda de lado. */
export function bentShader(vertex: string): string {
  return vertex
    .replace('#include <common>', `#include <common>
uniform mat4 uNeckUndo;
uniform vec2 uNeckBand;
uniform vec4 uNeckHead;
uniform vec2 uNeckFace;
float neckTurn() {
  vec3 p = (uNeckUndo * modelMatrix * vec4(position, 1.0)).xyz;
  float side = max(0.0, abs(p.x - uNeckHead.x) - uNeckHead.y);
  side *= 1.0 - smoothstep(uNeckHead.z - uNeckHead.w, uNeckHead.z - 0.3 * uNeckHead.w, p.z);
  side *= 1.0 - smoothstep(uNeckFace.x, uNeckFace.y, p.y);
  return smoothstep(uNeckBand.x, uNeckBand.y, p.y - ${SIDE}.0 * side);
}`)
    .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>
transformedNormal = mix((viewMatrix * uNeckUndo * vec4(inverseTransformDirection(transformedNormal, viewMatrix), 0.0)).xyz, transformedNormal, neckTurn());`)
    .replace('#include <project_vertex>', `vec4 neckAt = modelMatrix * vec4(transformed, 1.0);
vec4 mvPosition = viewMatrix * mix(uNeckUndo * neckAt, neckAt, neckTurn());
gl_Position = projectionMatrix * mvPosition;`)
}
