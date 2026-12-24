import * as THREE from 'three'

/**
 * Troca cada malha com esqueleto por uma malha comum na pose em que o arquivo chega.
 *
 * O caminho ao vivo não usa os ossos de um .glb (a pose da cabeça gira o modelo inteiro), e tudo
 * que monta o rosto lê a geometria: numa malha com esqueleto a geometria está na pose de ligação,
 * muitas vezes deitada e em outra escala (visto em personagens do Mixamo e do Ready Player Me, que
 * não montavam). Assados, os vértices ficam onde aparecem. Formas (morphs) e normais são levadas
 * pela parte linear da mesma matriz de cada vértice.
 */
export function bakeSkinnedMeshes(root: THREE.Object3D): void {
  root.updateWorldMatrix(true, true)
  const skinned: THREE.SkinnedMesh[] = []
  root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned.push(o as THREE.SkinnedMesh) })
  for (const mesh of skinned) {
    const from = mesh.geometry
    const [index, weight] = [from.getAttribute('skinIndex'), from.getAttribute('skinWeight')]
    if (!index || !weight || !from.getAttribute('position') || !mesh.parent) continue
    mesh.skeleton.update()
    const bones = mesh.skeleton.boneMatrices
    if (!bones) continue
    const geo = from.clone()
    geo.deleteAttribute('skinIndex')
    geo.deleteAttribute('skinWeight')
    const pos = geo.getAttribute('position')
    const nrm = geo.getAttribute('normal')
    const morphs = [...(geo.morphAttributes.position ?? []), ...(geo.morphAttributes.normal ?? [])]
    const [m, bone, sum, v] = [new THREE.Matrix4(), new THREE.Matrix4(), new Float64Array(16), new THREE.Vector3()]
    for (let i = 0; i < pos.count; i++) {
      sum.fill(0)
      let total = 0
      for (let k = 0; k < 4; k++) {
        const w = weight.getComponent(i, k)
        if (!w) continue
        total += w
        const at = index.getComponent(i, k) * 16
        for (let e = 0; e < 16; e++) sum[e] += w * bones[at + e]
      }
      if (total < 1e-6) continue // vértice sem osso: fica onde está
      for (let e = 0; e < 16; e++) m.elements[e] = sum[e] / total
      m.multiply(mesh.bindMatrix).premultiply(mesh.bindMatrixInverse)
      // Um osso com NaN (arquivo quebrado) não pode estragar a malha inteira.
      if (!m.elements.every(Number.isFinite)) continue
      v.fromBufferAttribute(pos, i).applyMatrix4(m)
      pos.setXYZ(i, v.x, v.y, v.z)
      bone.copy(m).setPosition(0, 0, 0)
      if (nrm) {
        v.fromBufferAttribute(nrm, i).applyMatrix4(bone).normalize()
        nrm.setXYZ(i, v.x, v.y, v.z)
      }
      for (const delta of morphs) {
        v.fromBufferAttribute(delta, i).applyMatrix4(bone)
        delta.setXYZ(i, v.x, v.y, v.z)
      }
    }
    geo.computeBoundingBox()
    geo.computeBoundingSphere()
    const still = new THREE.Mesh(geo, mesh.material)
    still.name = mesh.name
    still.userData = mesh.userData
    still.position.copy(mesh.position)
    still.quaternion.copy(mesh.quaternion)
    still.scale.copy(mesh.scale)
    still.renderOrder = mesh.renderOrder
    if (mesh.morphTargetDictionary) still.morphTargetDictionary = { ...mesh.morphTargetDictionary }
    if (mesh.morphTargetInfluences) still.morphTargetInfluences = [...mesh.morphTargetInfluences]
    const parent = mesh.parent
    const slot = parent.children.indexOf(mesh)
    parent.remove(mesh)
    parent.add(still)
    // No mesmo lugar da lista: o índice da peça vai na receita.
    parent.children.splice(slot, 0, parent.children.pop()!)
    for (const child of [...mesh.children]) still.add(child)
  }
}
