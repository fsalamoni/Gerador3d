/**
 * Malha editável: divide arestas (interpolando UV, cor, pesos e morphs que já existam),
 * separa vértices e remove triângulos. É o que permite ABRIR boca e olhos em um rosto
 * que veio como uma pele fechada.
 */
import * as THREE from 'three'

interface Channel {
  name: string
  /** Índice do morph já existente no modelo; ausente = atributo comum. */
  morph?: { kind: 'position' | 'normal'; at: number; name: string }
  size: number
  data: number[]
  /** Índices de osso não se interpolam: copiam o extremo mais próximo. */
  discrete: boolean
}

export class EditMesh {
  /** Posição no referencial do rosto (x, y, z em sequência). */
  p: number[] = []
  tri: number[] = []
  /** Grupo de material de cada triângulo. */
  group: number[] = []
  private channels: Channel[] = []
  private readonly hasGroups: boolean

  constructor(geo: THREE.BufferGeometry, toFace: (x: number, y: number, z: number) => [number, number, number], skipMorph: Set<string>) {
    const pos = geo.getAttribute('position')
    const read = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
      const out = new Array<number>(a.count * a.itemSize)
      for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c)
      return out
    }
    for (const [name, a] of Object.entries(geo.attributes)) {
      if (name === 'position' || name === 'tangent') continue
      this.channels.push({ name, size: a.itemSize, data: read(a), discrete: /^skin(Index|Weight)/.test(name) })
    }
    for (const kind of ['position', 'normal'] as const) {
      ;(geo.morphAttributes[kind] ?? []).forEach((a, at) => {
        const name = (geo.morphAttributes.position?.[at] as THREE.BufferAttribute | undefined)?.name ?? ''
        if (skipMorph.has(name)) return
        this.channels.push({ name: `${kind}#${at}`, morph: { kind, at, name }, size: 3, data: read(a), discrete: false })
      })
    }
    for (let i = 0; i < pos.count; i++) this.p.push(...toFace(pos.getX(i), pos.getY(i), pos.getZ(i)))
    const idx = geo.index
    const n = idx ? idx.count : pos.count
    for (let i = 0; i + 2 < n; i += 3) {
      this.tri.push(idx ? idx.getX(i) : i, idx ? idx.getX(i + 1) : i + 1, idx ? idx.getX(i + 2) : i + 2)
      this.group.push(0)
    }
    this.hasGroups = geo.groups.length > 0
    for (const g of geo.groups) {
      for (let t = Math.floor(g.start / 3); t < Math.min(this.group.length, Math.floor((g.start + g.count) / 3)); t++) {
        this.group[t] = g.materialIndex ?? 0
      }
    }
  }

  get count(): number {
    return this.p.length / 3
  }

  /** Novo vértice em a + (b − a)·t. */
  lerp(a: number, b: number, t: number): number {
    for (let c = 0; c < 3; c++) this.p.push(this.p[a * 3 + c] + (this.p[b * 3 + c] - this.p[a * 3 + c]) * t)
    for (const ch of this.channels) {
      const near = t < 0.5 ? a : b
      for (let c = 0; c < ch.size; c++) {
        const va = ch.data[a * ch.size + c]
        ch.data.push(ch.discrete ? ch.data[near * ch.size + c] : va + (ch.data[b * ch.size + c] - va) * t)
      }
    }
    return this.count - 1
  }

  clone(v: number): number {
    return this.lerp(v, v, 0)
  }

  /** Um vértice novo dentro de um triângulo, com o peso de cada canto. */
  blend(v: [number, number, number], k: [number, number, number]): number {
    const mix = (data: number[], size: number, c: number) => v.reduce((s, q, i) => s + data[q * size + c] * k[i], 0)
    const main = v[k.indexOf(Math.max(...k))]
    for (let c = 0; c < 3; c++) this.p.push(mix(this.p, 3, c))
    for (const ch of this.channels) for (let c = 0; c < ch.size; c++) ch.data.push(ch.discrete ? ch.data[main * ch.size + c] : mix(ch.data, ch.size, c))
    return this.count - 1
  }

  /**
   * Divide toda aresta em que `cut` devolve 0 < t < 1 e retriangula sem deixar frestas.
   * Com até dois cortes por triângulo, nenhum pedaço fica dos dois lados do corte.
   */
  split(cut: (a: number, b: number) => number): number {
    const made = new Map<string, number>()
    const mid = (a: number, b: number): number => {
      const [lo, hi] = a < b ? [a, b] : [b, a]
      const key = `${lo}_${hi}`
      let v = made.get(key)
      if (v === undefined) {
        const t = cut(lo, hi)
        v = t > 0 && t < 1 ? this.lerp(lo, hi, t) : -1
        made.set(key, v)
      }
      return v
    }
    const tri: number[] = []
    const group: number[] = []
    let n = 0
    for (let t = 0; t < this.group.length; t++) {
      let [a, b, c] = [this.tri[t * 3], this.tri[t * 3 + 1], this.tri[t * 3 + 2]]
      let [ab, bc, ca] = [mid(a, b), mid(b, c), mid(c, a)]
      const k = Number(ab >= 0) + Number(bc >= 0) + Number(ca >= 0)
      const out: number[] = []
      if (k) n++
      if (k === 0) out.push(a, b, c)
      else if (k === 3) out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca)
      else {
        // Gira até o caso canônico: 1 corte em ab, ou 2 cortes em ab e ca.
        while (!(k === 1 ? ab >= 0 : ab >= 0 && ca >= 0)) [a, b, c, ab, bc, ca] = [b, c, a, bc, ca, ab]
        if (k === 1) out.push(a, ab, c, ab, b, c)
        else out.push(a, ab, ca, ab, b, c, ab, c, ca)
      }
      for (const v of out) tri.push(v)
      for (let i = 0; i < out.length / 3; i++) group.push(this.group[t])
    }
    this.tri = tri
    this.group = group
    return n
  }

  removeTriangles(drop: (a: number, b: number, c: number) => boolean): void {
    const tri: number[] = []
    const group: number[] = []
    for (let t = 0; t < this.group.length; t++) {
      const [a, b, c] = [this.tri[t * 3], this.tri[t * 3 + 1], this.tri[t * 3 + 2]]
      if (drop(a, b, c)) continue
      tri.push(a, b, c)
      group.push(this.group[t])
    }
    this.tri = tri
    this.group = group
  }

  addTriangle(a: number, b: number, c: number, group: number): void {
    this.tri.push(a, b, c)
    this.group.push(group)
  }

  /** Volta a BufferGeometry, no espaço original. Morphs novos entram depois dos do modelo. */
  toGeometry(
    toMesh: (x: number, y: number, z: number) => [number, number, number],
    morphs: { name: string; position: Float32Array; normal?: Float32Array }[],
    normals: Float32Array,
    /** Vértices a partir daqui são superfície nova: a normal copiada da pele não vale. */
    fresh: number,
  ): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry()
    const n = this.count
    const pos = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) pos.set(toMesh(this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]), i * 3)
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    const kept: Record<'position' | 'normal', THREE.BufferAttribute[]> = { position: [], normal: [] }
    for (const ch of this.channels) {
      const a = new THREE.BufferAttribute(ch.discrete ? Uint16Array.from(ch.data) : Float32Array.from(ch.data), ch.size)
      if (ch.morph) {
        a.name = ch.morph.name
        kept[ch.morph.kind].push(a)
      } else geo.setAttribute(ch.name, a)
    }
    const own = geo.getAttribute('normal')
    if (!own) geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
    else for (let i = fresh; i < n; i++) own.setXYZ(i, normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2])

    const named = (d: Float32Array, name: string) => {
      const a = new THREE.BufferAttribute(d, 3)
      a.name = name
      return a
    }
    geo.morphTargetsRelative = true
    geo.morphAttributes.position = [...kept.position, ...morphs.map((m) => named(m.position, m.name))]
    if (morphs.some((m) => m.normal)) {
      const zero = new Float32Array(n * 3)
      geo.morphAttributes.normal = [
        ...kept.position.map((a, i) => kept.normal[i] ?? named(zero, a.name)),
        ...morphs.map((m) => named(m.normal ?? zero, m.name)),
      ]
    }

    const order = this.hasGroups ? this.group.map((_, t) => t).sort((x, y) => this.group[x] - this.group[y]) : null
    const index = new Uint32Array(this.tri.length)
    for (let t = 0; t < this.group.length; t++) {
      const s = order ? order[t] : t
      for (let c = 0; c < 3; c++) index[t * 3 + c] = this.tri[s * 3 + c]
    }
    geo.setIndex(new THREE.BufferAttribute(index, 1))
    if (order) {
      let start = 0
      for (let t = 1; t <= order.length; t++) {
        if (t === order.length || this.group[order[t]] !== this.group[order[start]]) {
          geo.addGroup(start * 3, (t - start) * 3, this.group[order[start]])
          start = t
        }
      }
    }
    geo.computeBoundingBox()
    geo.computeBoundingSphere()
    return geo
  }
}
