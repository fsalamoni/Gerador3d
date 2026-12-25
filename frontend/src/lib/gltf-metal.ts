import * as THREE from 'three'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'

/**
 * No glTF, material sem `metallicFactor` é 100% metal, e é assim que saem os modelos pintados pelo
 * gerador: a pele aparecia escura e contrastada, como bronze. Valor escrito no arquivo ou mapa de
 * metal ficam como estão.
 */
export function undoDefaultMetal({ scene, parser }: Pick<GLTF, 'scene' | 'parser'>): void {
  // Só nos arquivos escritos pelo trimesh (o gerador): em modelo de fora, omitir o valor pode ser metal de propósito.
  if (!/trimesh/i.test((parser.json as { asset?: { generator?: string } }).asset?.generator ?? '')) return
  const defs = (parser.json as { materials?: { pbrMetallicRoughness?: { metallicFactor?: number; metallicRoughnessTexture?: unknown } }[] }).materials
  scene.traverse((o) => {
    const own = (o as THREE.Mesh).material
    for (const m of own ? [own].flat() : []) {
      if (!(m as THREE.MeshStandardMaterial).isMeshStandardMaterial) continue
      const pbr = defs?.[parser.associations.get(m)?.materials ?? -1]?.pbrMetallicRoughness
      if (pbr?.metallicFactor === undefined && !pbr?.metallicRoughnessTexture) (m as THREE.MeshStandardMaterial).metalness = 0
    }
  })
}
