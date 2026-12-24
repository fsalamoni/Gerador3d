import * as THREE from 'three'

/**
 * Modelo sem normais (é o caso do que o gerador com cor exporta): o GLTFLoader liga o
 * sombreamento facetado e o personagem aparece todo em triângulos. Calcula normais suaves uma
 * vez, na carga. Vértices na mesma posição somam as mesmas faces, para a costura do mapa UV
 * (vértices duplicados) não virar um vinco.
 */
export function addMissingNormals(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    const geo = mesh.geometry as THREE.BufferGeometry | undefined
    const pos = geo?.getAttribute('position')
    if (!mesh.isMesh || !geo || !pos || geo.getAttribute('normal')) return
    const n = pos.count
    const index = geo.getIndex()
    const corners = index ? index.count : n
    const at = (c: number) => (index ? index.getX(c) : c)

    const group = new Uint32Array(n) // vértice → primeiro vértice na mesma posição
    const seen = new Map<string, number>()
    for (let i = 0; i < n; i++) {
      const key = `${pos.getX(i)},${pos.getY(i)},${pos.getZ(i)}`
      const first = seen.get(key)
      if (first === undefined) seen.set(key, i)
      group[i] = first ?? i
    }

    const sum = new Float32Array(n * 3)
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()
    for (let t = 0; t + 2 < corners; t += 3) {
      const ia = at(t), ib = at(t + 1), ic = at(t + 2)
      a.fromBufferAttribute(pos, ia)
      b.fromBufferAttribute(pos, ib).sub(a)
      c.fromBufferAttribute(pos, ic).sub(a)
      b.cross(c) // comprimento = 2 × área: faces maiores pesam mais
      for (const v of [ia, ib, ic]) {
        const g = group[v] * 3
        sum[g] += b.x
        sum[g + 1] += b.y
        sum[g + 2] += b.z
      }
    }
    const out = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      const g = group[i] * 3
      const len = Math.hypot(sum[g], sum[g + 1], sum[g + 2])
      // Vértice sem face ou só com faces degeneradas: normal qualquer, nunca NaN.
      if (len > 0 && Number.isFinite(len)) out.set([sum[g] / len, sum[g + 1] / len, sum[g + 2] / len], i * 3)
      else out[i * 3 + 1] = 1
    }
    geo.setAttribute('normal', new THREE.BufferAttribute(out, 3))
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const mat = m as THREE.MeshStandardMaterial
      if (mat?.flatShading) {
        mat.flatShading = false
        mat.needsUpdate = true
      }
    }
  })
}
