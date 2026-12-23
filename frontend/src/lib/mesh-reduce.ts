/**
 * Reduz malha densa demais para o rig (meshoptimizer, MIT, de Arseny Kapoulkine).
 *
 * Modelo esculpido ou gerado por IA chega com centenas de milhares de vértices; cada expressão
 * guarda um deslocamento por vértice, então 52 expressões num modelo de 1 milhão de vértices
 * não cabem na memória nem montam em tempo aceitável. O simplificador só escolhe quais
 * vértices ficam (não cria vértice novo), então UV, cor, normal e ossos seguem valendo.
 */
import * as THREE from 'three'
import { MeshoptSimplifier } from 'meshoptimizer'

/** Esperar antes de chamar `reduceGeometry` (o simplificador é WebAssembly). */
export const reduceReady: Promise<void> = MeshoptSimplifier.ready.catch(() => undefined)

const done = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>()

/**
 * A mesma geometria com cerca de `target` vértices, ou ela mesma se já for menor, se tiver
 * vários materiais (grupos) ou se o navegador não tiver WebAssembly. O resultado fica guardado
 * por geometria: montar de novo não simplifica de novo.
 */
export function reduceGeometry(geo: THREE.BufferGeometry, target: number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute | undefined
  // ponytail: malha com grupos de material não é reduzida; refazer os grupos se aparecer esse caso.
  if (!pos || pos.count <= target || geo.groups.length > 1 || !MeshoptSimplifier.supported) return geo
  const kept = done.get(geo)
  if (kept) return kept

  const index = geo.index
    ? Uint32Array.from(geo.index.array)
    : Uint32Array.from({ length: pos.count - (pos.count % 3) }, (_, i) => i)
  const xyz = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) xyz.set([pos.getX(i), pos.getY(i), pos.getZ(i)], i * 3)
  // O erro permitido é folgado (5% do tamanho): quem manda é a contagem pedida.
  const want = Math.max(3, Math.floor((index.length * target) / pos.count / 3) * 3)
  const [tris] = MeshoptSimplifier.simplify(index, xyz, 3, want, 0.05)
  // Renumera `tris` no lugar; `remap` vai só até o maior índice que sobrou.
  const [remap, count] = MeshoptSimplifier.compactMesh(tris)

  const pick = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute => {
    const n = a.itemSize
    const out = new THREE.BufferAttribute(new (a.array.constructor as Float32ArrayConstructor)(count * n), n, a.normalized)
    for (let i = 0; i < remap.length; i++) {
      const to = remap[i]
      if (to === 0xffffffff) continue
      for (let k = 0; k < n; k++) out.setComponent(to, k, a.getComponent(i, k))
    }
    return out
  }
  const out = new THREE.BufferGeometry()
  for (const name in geo.attributes) out.setAttribute(name, pick(geo.attributes[name]))
  const morphs = geo.morphAttributes as Record<string, THREE.BufferAttribute[]>
  for (const name in morphs) (out.morphAttributes as typeof morphs)[name] = morphs[name].map(pick)
  out.morphTargetsRelative = geo.morphTargetsRelative
  out.setIndex(new THREE.BufferAttribute(tris, 1))
  if (geo.groups.length) out.addGroup(0, tris.length, geo.groups[0].materialIndex)
  done.set(geo, out)
  return out
}
