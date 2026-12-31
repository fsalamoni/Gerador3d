import * as THREE from 'three'

/**
 * A pose da cabeça gira o modelo inteiro. Aqui os ombros voltam para o lugar e o pescoço dobra no meio, na placa de
 * vídeo: o corte de baixo do busto não entra mais no quadro e o corpo não balança com a cabeça.
 */
export interface NeckBend {
  /** Leva um ponto do mundo de volta para onde estaria com a cabeça parada. */
  uNeckUndo: { value: THREE.Matrix4 }
  /** O mesmo, com o corpo já girado por `body`. */
  uNeckBody: { value: THREE.Matrix4 }
  /** Quanto cada lugar do modelo (com a cabeça parada) acompanha a cabeça: 0 é ombro, 1 é cabeça. */
  uNeckMap: { value: THREE.Data3DTexture }
  uNeckMin: { value: THREE.Vector3 }
  uNeckSize: { value: THREE.Vector3 }
  /** Quanto a ponta da barba está atrasada em relação ao queixo. */
  uBeardLag: { value: THREE.Vector3 }
  /** Centro do pescoço e lugar da raiz, com a cabeça parada. */
  pivot: THREE.Vector3
  home: THREE.Vector3
  rest: THREE.Quaternion
  /** Quanto só o corpo gira em volta do pescoço, em radianos; o rosto não sai do lugar. */
  body: number
}

/** Onde está o rosto, no mundo, com a cabeça parada. */
export interface HeadSpot { eyes: THREE.Vector3; mouth: THREE.Vector3[] }

/** Nome do material que vai inteiro com a cabeça: a ponta do bigode cai na altura do ombro e dobrava. */
export const HEAD_ONLY = 'so-cabeca'

const bent = new WeakSet<THREE.Material>()

/** Chamar com a raiz na pose de repouso (`rest`), sem a pose da cabeça. */
export function bendNeck(scene: THREE.Scene, root: THREE.Object3D, rest: THREE.Quaternion, meshes: THREE.Mesh[], spot: HeadSpot, had?: NeckBend | null): NeckBend {
  root.updateWorldMatrix(true, true)
  const map = headMap(meshes, spot)
  const texture = new THREE.Data3DTexture(map.data, ...map.dim)
  texture.format = THREE.RedFormat
  texture.type = THREE.HalfFloatType
  texture.minFilter = texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  const neck: NeckBend = had ?? {
    uNeckUndo: { value: new THREE.Matrix4() }, uNeckBody: { value: new THREE.Matrix4() }, uNeckMap: { value: texture }, uNeckMin: { value: map.min }, uNeckSize: { value: map.size }, uBeardLag: { value: new THREE.Vector3() },
    pivot: map.pivot, home: new THREE.Vector3(), rest: new THREE.Quaternion(), body: 0,
  }
  if (had) had.uNeckMap.value.dispose()
  neck.uNeckMap.value = texture
  neck.uNeckMin.value = map.min
  neck.uNeckSize.value = map.size
  neck.pivot = map.pivot
  neck.home.copy(root.position)
  neck.rest.copy(rest)
  const { uNeckUndo, uNeckBody, uNeckMap, uNeckMin, uNeckSize, uBeardLag } = neck
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material
    for (const material of m ? [m].flat() : []) {
      if (bent.has(material) || material.name === HEAD_ONLY) continue
      bent.add(material)
      const own = material.onBeforeCompile // o pelo já tem o seu
      material.onBeforeCompile = (shader, renderer) => { own.call(material, shader, renderer); Object.assign(shader.uniforms, { uNeckUndo, uNeckBody, uNeckMap, uNeckMin, uNeckSize, uBeardLag }); shader.vertexShader = bentShader(shader.vertexShader) }
      material.needsUpdate = true
    }
  })
  const still = new THREE.Matrix4()
  const sway = beardSway(meshes, uBeardLag.value, 0.06 * map.size.length())
  // Logo antes de cada desenho, com a pose do quadro já na raiz.
  scene.onBeforeRender = () => { uNeckUndo.value.copy(root.matrixWorld).invert().premultiply(still.compose(neck.home, neck.rest, root.scale)); turnBody(neck); sway?.(performance.now() / 1000) }
  return neck
}

/** O corpo girado em volta do pescoço, a partir do lugar em que `uNeckUndo` o deixa. */
export function turnBody({ uNeckUndo, uNeckBody, pivot, body }: Pick<NeckBend, 'uNeckUndo' | 'uNeckBody' | 'pivot' | 'body'>): void {
  // Roda a cada quadro: nada de objeto novo aqui.
  const c = Math.cos(body)
  const s = Math.sin(body)
  uNeckBody.value.set(c, 0, s, pivot.x - c * pivot.x - s * pivot.z, 0, 1, 0, 0, -s, 0, c, pivot.z + s * pivot.x - c * pivot.z, 0, 0, 0, 1).multiply(uNeckUndo.value)
}

/**
 * Balanço da barba: a ponta é um peso preso ao queixo por uma mola, e fica para trás quando ele anda (cabeça, fala, riso).
 * Devolve o passo de cada quadro, ou nulo sem barba. Passos fixos de tempo: o balanço é o mesmo a 30 ou a 144 quadros.
 */
export function beardSway(meshes: THREE.Mesh[], lag: THREE.Vector3, reach: number): ((now: number) => void) | null {
  lag.set(0, 0, 0)
  let [skin, tip, most]: [THREE.Mesh | null, number, number] = [null, 0, 0]
  for (const m of meshes) {
    const hang = m.geometry.getAttribute('beard')
    if (hang) for (let i = 0; i < hang.count; i++) if (hang.getY(i) > most) [skin, tip, most] = [m, i, hang.getY(i)]
  }
  if (!skin) return null
  const mesh = skin
  const [at, was, point, speed] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  let last = -1
  return (now) => {
    mesh.getVertexPosition(tip, at).applyMatrix4(mesh.matrixWorld)
    const dt = now - last
    // Primeiro quadro, ou aba que ficou parada: começa do repouso.
    if (last < 0 || dt > 0.25) { was.copy(at); point.copy(at); speed.set(0, 0, 0) }
    last = now
    const steps = Math.ceil(dt * 240)
    if (dt <= 0.25) for (let k = 1; k <= steps; k++) {
      const h = dt / steps
      const t = k / steps
      speed.x += (STIFF * (was.x + (at.x - was.x) * t - point.x) - DRAG * speed.x) * h
      speed.y += (STIFF * (was.y + (at.y - was.y) * t - point.y) - DRAG * speed.y) * h
      speed.z += (STIFF * (was.z + (at.z - was.z) * t - point.z) - DRAG * speed.z) * h
      point.addScaledVector(speed, h)
    }
    was.copy(at)
    lag.copy(point).sub(at).clampLength(0, reach)
    // Para trás está o peito.
    if (lag.z < 0) lag.z *= 0.3
  }
}
const STIFF = 260
const DRAG = 15

/** Com a raiz já virada: ela gira em volta do pescoço, não do meio do peito (a cabeça escorregava para o lado, longe dos ombros). */
export function turnAtNeck(root: THREE.Object3D, neck: NeckBend): void {
  // Roda a cada quadro: nada de objeto novo aqui.
  root.position.copy(neck.home).sub(neck.pivot).applyQuaternion(_turn.copy(neck.rest).invert().premultiply(root.quaternion)).add(neck.pivot)
}
const _turn = new THREE.Quaternion()

/** Desfaz a pose da cabeça, para medir o modelo de novo. */
export function neckAtRest(root: THREE.Object3D, neck: NeckBend): void {
  root.position.copy(neck.home)
  root.quaternion.copy(neck.rest)
}

const CELLS = 56

/**
 * Só a altura não separa a cabeça do corpo: ombreira, aljava e capa sobem até a boca e giravam junto (tabaxis do dono).
 * Aqui quem decide é o caminho pela superfície, em cubinhos: o rosto vale 1, a base do busto vale 0 e cada cubo é a média
 * dos vizinhos. Orelha e chifre só chegam ao corpo passando pela cabeça e ficam com ela; a ombreira só chega à cabeça
 * passando pelo ombro e fica com ele. A mudança cai onde a ligação é mais estreita: o pescoço.
 */
export function headMap(meshes: THREE.Mesh[], spot: HeadSpot): { data: Uint16Array<ArrayBuffer>; dim: [number, number, number]; min: THREE.Vector3; size: THREE.Vector3; pivot: THREE.Vector3; at: (p: THREE.Vector3) => number } {
  const box = new THREE.Box3()
  const all = meshes.map((m) => {
    const pos = m.geometry.getAttribute('position')
    const out = new Float32Array(pos.count * 3)
    const v = new THREE.Vector3()
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); box.expandByPoint(v); v.toArray(out, i * 3) }
    return { out, index: m.geometry.index?.array ?? null, count: pos.count }
  })
  const span = box.getSize(new THREE.Vector3())
  const cell = Math.max(span.x, span.y, span.z, 1e-6) / CELLS
  const min = box.min.clone().addScalar(-1.5 * cell)
  const dim = [span.x, span.y, span.z].map((s) => Math.ceil(s / cell) + 3) as [number, number, number]
  const [nx, ny, nz] = dim
  const key = (x: number, y: number, z: number) => Math.floor((x - min.x) / cell) + nx * (Math.floor((y - min.y) / cell) + ny * Math.floor((z - min.z) / cell))
  // Um cubo por peça: a aljava encostada na bochecha não é cabeça.
  const slot = new Map<number, number>()
  const [cells, piece]: [number[], number[]] = [[], []]
  const links = new Set<number>()
  const join = (a: number, b: number) => { if (a !== b) links.add(Math.min(a, b) * 2 ** 26 + Math.max(a, b)) }
  let pieces = 0
  for (const { out, index, count } of all) {
    const n = index ? index.length : count
    const part = looseParts(out, index, n, box)
    for (let t = 0; t + 2 < n; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => (index ? index[t + k] : t + k) * 3)
      const own = pieces + part[a / 3]
      const long = Math.max(...[[a, b], [b, c], [c, a]].map(([p, q]) => Math.hypot(out[p] - out[q], out[p + 1] - out[q + 1], out[p + 2] - out[q + 2])))
      const s = Math.min(64, Math.max(1, Math.ceil((1.5 * long) / cell)))
      let before: number[] = []
      for (let i = 0; i <= s; i++) {
        const row: number[] = []
        for (let j = 0; i + j <= s; j++) {
          const [u, w] = [i / s, j / s], r = 1 - u - w
          const k = key(out[a] * r + out[b] * u + out[c] * w, out[a + 1] * r + out[b + 1] * u + out[c + 1] * w, out[a + 2] * r + out[b + 2] * u + out[c + 2] * w)
          let id = slot.get(own * nx * ny * nz + k)
          if (id === undefined) { id = cells.length; slot.set(own * nx * ny * nz + k, id); cells.push(k); piece.push(own) }
          if (j) join(id, row[j - 1])
          if (i) { join(id, before[j]); join(id, before[j + 1]) }
          row.push(id)
        }
        before = row
      }
    }
    pieces += count
  }
  const next: number[][] = cells.map(() => [])
  const link = (a: number, b: number) => { next[a].push(b); next[b].push(a) }
  for (const l of links) link(Math.floor(l / 2 ** 26), l % 2 ** 26)
  const at = cells.map((i) => new THREE.Vector3((i % nx) + 0.5, (Math.floor(i / nx) % ny) + 0.5, Math.floor(i / nx / ny) + 0.5).multiplyScalar(cell).add(min))
  // Do olho ao ponto mais longe da boca, em linha reta: num focinho comprido a altura entre os dois diz pouco do tamanho da cabeça.
  const face = Math.max(...spot.mouth.map((p) => p.distanceTo(spot.eyes)))
  const chin = Math.min(...spot.mouth.map((p) => p.y))
  const bottom = Math.max(box.min.y + Math.max(0.1 * face, 2 * cell), chin - 1.05 * face)
  // O rosto: em volta dos olhos, da boca e do caminho entre eles. E o crânio, dos olhos para cima.
  const lines = spot.mouth.map((p) => new THREE.Line3(spot.eyes, p))
  const foot = new THREE.Vector3()
  const nearFace = at.map((p) => p.y > bottom && lines.some((l) => l.closestPointToPoint(p, true, foot).distanceTo(p) < Math.max(0.45 * face, 2 * cell)))
  const main = new Set(piece.filter((_, i) => nearFace[i]))
  // Abaixo da boca e mais para o lado que a cabeça já é ombro: só com a base do busto presa, a pele que encosta na bochecha ia toda com a cabeça (minotauro).
  const wide = at.reduce((w, p, i) => (main.has(piece[i]) && Math.abs(p.y - spot.eyes.y) < 0.25 * face ? Math.max(w, Math.abs(p.x - spot.eyes.x)) : w), 1.1 * face)
  const aside = (p: THREE.Vector3) => p.y < chin && Math.abs(p.x - spot.eyes.x) > 1.15 * wide
  const fixed = at.map((p, i) => (nearFace[i] || (main.has(piece[i]) && p.y > spot.eyes.y && p.distanceTo(spot.eyes) < 2 * face) ? 1 : p.y < bottom || aside(p) ? 0 : -1))
  // Peça solta que cobre o alto da cabeça (cabelo, chapéu) ou não tem ponta fixa (óculos, brinco) vai com quem ela encosta.
  const crown = spot.eyes.y + 0.5 * face
  const [tied, tall] = [new Set<number>(), new Set<number>()]
  at.forEach((p, i) => { if (fixed[i] >= 0) tied.add(piece[i]); if (p.y > crown) tall.add(piece[i]) })
  const where = new Map<number, number[]>()
  cells.forEach((c, i) => { const w = where.get(c); if (w) w.push(i); else where.set(c, [i]) })
  const touches = (i: number) => { const o: number[] = []; for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) for (const j of where.get(cells[i] + x + nx * (y + ny * z)) ?? []) if (piece[j] !== piece[i]) o.push(j); return o }
  cells.forEach((_, i) => { if (!main.has(piece[i]) && (!tied.has(piece[i]) || tall.has(piece[i]))) for (const j of touches(i)) link(i, j) })
  // Começa pela distância até o rosto e até o corpo, já perto da resposta; peça que só chega a um dos dois é toda dele.
  const far = (seed: number) => {
    const d = fixed.map((f) => (f === seed ? 0 : Infinity))
    const queue = d.flatMap((v, i) => (v ? [] : [i]))
    for (let q = 0; q < queue.length; q++) for (const j of next[queue[q]]) if (d[j] === Infinity && fixed[j] < 0) { d[j] = d[queue[q]] + 1; queue.push(j) }
    return d
  }
  const [head, body] = [far(1), far(0)]
  const value = at.map((p, i) => (fixed[i] >= 0 ? fixed[i] : head[i] === Infinity ? (body[i] === Infinity ? Number(p.y > chin) : 0) : body[i] === Infinity ? 1 : body[i] / (head[i] + body[i])))
  for (let round = 0; round < 240; round++) {
    for (let k = 0; k < cells.length; k++) {
      const i = round % 2 ? cells.length - 1 - k : k
      if (fixed[i] >= 0 || !next[i].length) continue
      let sum = 0
      for (const j of next[i]) sum += value[j]
      value[i] += 1.85 * (sum / next[i].length - value[i])
    }
  }
  const turn = value.map((v) => THREE.MathUtils.smoothstep(v, 0.25, 0.75))
  const pivot = new THREE.Vector3()
  let weight = 0
  turn.forEach((t, i) => { const w = t * (1 - t); weight += w; pivot.addScaledVector(at[i], w) })
  if (weight > 0) pivot.divideScalar(weight)
  else pivot.set(spot.eyes.x, bottom, spot.eyes.z)
  // Os cubos vazios em volta copiam os vizinhos: a placa mistura os oito mais próximos, e os dentes e a língua ficam dentro.
  const filled = new Float32Array(nx * ny * nz).fill(-1)
  for (const [c, own] of where) filled[c] = own.reduce((sum, i) => sum + turn[i], 0) / own.length
  let edge = [...where.keys()]
  while (edge.length) {
    const sums = new Map<number, [number, number]>()
    for (const c of edge) {
      const x = c % nx, y = Math.floor(c / nx) % ny, z = Math.floor(c / nx / ny)
      for (const [ok, d] of [[x > 0, -1], [x < nx - 1, 1], [y > 0, -nx], [y < ny - 1, nx], [z > 0, -nx * ny], [z < nz - 1, nx * ny]] as [boolean, number][]) {
        if (!ok || filled[c + d] >= 0) continue
        const s = sums.get(c + d) ?? [0, 0]
        s[0] += filled[c]; s[1]++
        sums.set(c + d, s)
      }
    }
    for (const [c, [s, n]] of sums) filled[c] = s / n
    edge = [...sums.keys()]
  }
  const data = Uint16Array.from(filled, (v) => THREE.DataUtils.toHalfFloat(v))
  return { data, dim, min, size: new THREE.Vector3(...dim).multiplyScalar(cell), pivot, at: (p) => filled[key(p.x, p.y, p.z)] }
}

/** Número da peça de cada vértice: vértices no mesmo lugar ou no mesmo triângulo são da mesma peça. */
function looseParts(out: Float32Array, index: ArrayLike<number> | null, n: number, box: THREE.Box3): Int32Array {
  const up = Int32Array.from({ length: out.length / 3 }, (_, i) => i)
  const top = (i: number) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i] } return i }
  const tie = (a: number, b: number) => { up[top(a)] = top(b) }
  const s = box.getSize(new THREE.Vector3())
  const fine = 100000 / Math.max(s.x, s.y, s.z, 1e-6)
  const same = new Map<number, number>()
  for (let i = 0; i < up.length; i++) {
    const [x, y, z] = [0, 1, 2].map((k) => Math.round((out[i * 3 + k] - box.min.getComponent(k)) * fine))
    const k = (x * 2 ** 17 + y) * 2 ** 17 + z
    const j = same.get(k)
    if (j === undefined) same.set(k, i)
    else tie(i, j)
  }
  for (let t = 0; t + 2 < n; t += 3) {
    const [a, b, c] = index ? [index[t], index[t + 1], index[t + 2]] : [t, t + 1, t + 2]
    tie(a, b); tie(b, c)
  }
  return up.map((_, i) => top(i))
}

/** O peso sai da posição sem expressão: o queixo que desce ao falar não muda de lado. */
export function bentShader(vertex: string): string {
  return vertex
    .replace('#include <common>', `#include <common>
uniform mat4 uNeckUndo;
uniform mat4 uNeckBody;
uniform mediump sampler3D uNeckMap;
uniform vec3 uNeckMin;
uniform vec3 uNeckSize;
attribute vec2 beard;
uniform vec3 uBeardLag;
float neckTurn() { return max(beard.x, texture(uNeckMap, ((uNeckUndo * modelMatrix * vec4(position, 1.0)).xyz - uNeckMin) / uNeckSize).r); }`)
    .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>
transformedNormal = mix((viewMatrix * uNeckBody * vec4(inverseTransformDirection(transformedNormal, viewMatrix), 0.0)).xyz, transformedNormal, neckTurn());`)
    .replace('#include <project_vertex>', `vec4 neckAt = modelMatrix * vec4(transformed, 1.0);
vec4 mvPosition = viewMatrix * (mix(uNeckBody * neckAt, neckAt, neckTurn()) + vec4(uBeardLag * beard.y, 0.0));
gl_Position = projectionMatrix * mvPosition;`)
}
