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
}

const bent = new WeakSet<THREE.Material>()

export function bendNeck(scene: THREE.Scene, root: THREE.Object3D, rest: THREE.Quaternion, band: [number, number], had?: NeckBend | null): NeckBend {
  const neck = had ?? { uNeckUndo: { value: new THREE.Matrix4() }, uNeckBand: { value: new THREE.Vector2() } }
  neck.uNeckBand.value.set(...band)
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
float neckTurn() { return smoothstep(uNeckBand.x, uNeckBand.y, (uNeckUndo * modelMatrix * vec4(position, 1.0)).y); }`)
    .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>
transformedNormal = mix((viewMatrix * uNeckUndo * vec4(inverseTransformDirection(transformedNormal, viewMatrix), 0.0)).xyz, transformedNormal, neckTurn());`)
    .replace('#include <project_vertex>', `vec4 neckAt = modelMatrix * vec4(transformed, 1.0);
vec4 mvPosition = viewMatrix * mix(uNeckUndo * neckAt, neckAt, neckTurn());
gl_Position = projectionMatrix * mvPosition;`)
}
