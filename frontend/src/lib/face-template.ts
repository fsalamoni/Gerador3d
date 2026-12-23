/**
 * Rosto de referência: malha humana com dentes, gengiva, língua, cavidade da boca e
 * 51 expressões ARKit, do ICT-FaceKit (USC Institute for Creative Technologies,
 * licença MIT — ver assets/ict-face.LICENSE.txt). Gerado por scripts/build-ict-face.py.
 *
 * Unidade: centímetros. x = direita da tela, y = cima, z = frente. "Left" é o lado −x
 * (o projeto espelha o usuário).
 */
import { reduceReady } from './mesh-reduce'
import url from '../assets/ict-face.bin?url'

export type V3 = [number, number, number]
export type TemplatePart = 'skin' | 'inner' | 'gums' | 'tongue' | 'teeth'

export interface FaceTemplate {
  positions: Float32Array
  /** Triângulos de cada parte. */
  parts: Record<TemplatePart, Uint16Array>
  /** 68 pontos faciais (ordem iBUG/Multi-PIE), índices de vértice. */
  landmarks: number[]
  /** Linha onde os lábios se tocam, de canto a canto. */
  seam: V3[]
  /** Vértices da pele acima e abaixo da costura. */
  upperLip: number[]
  lowerLip: number[]
  /** Borda das pálpebras [Left, Right], polígono fechado de vértices. */
  eyes: number[][]
  canines: number[][]
  /** Expressão → vértices que se movem e quanto. */
  shapes: Map<string, { idx: Uint16Array; d: Float32Array }>
}

export function parseFaceTemplate(buf: ArrayBuffer): FaceTemplate {
  const jsonLen = new DataView(buf).getUint32(0, true)
  const h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, jsonLen)))
  const base = 4 + jsonLen
  const u16 = ([at, n]: [number, number]) => new Uint16Array(buf, base + at, n)
  const shapes: FaceTemplate['shapes'] = new Map()
  for (const [name, [idx, d]] of Object.entries(h.shapes as Record<string, [[number, number], [number, number]]>)) {
    shapes.set(name, { idx: u16(idx), d: Float32Array.from(new Int16Array(buf, base + d[0], d[1]), (x) => x * h.scale) })
  }
  return {
    positions: new Float32Array(buf, base + h.positions[0], h.positions[1]),
    parts: Object.fromEntries(Object.entries(h.parts).map(([k, v]) => [k, u16(v as [number, number])])) as FaceTemplate['parts'],
    landmarks: h.landmarks,
    seam: h.seam,
    upperLip: h.upperLip,
    lowerLip: h.lowerLip,
    eyes: h.eyes,
    canines: h.canines,
    shapes,
  }
}

let cached: Promise<FaceTemplate> | null = null

/** Carrega uma vez por página. Uma falha de rede não fica guardada. */
export function loadFaceTemplate(): Promise<FaceTemplate> {
  cached ??= fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return r.arrayBuffer()
    })
    .then(parseFaceTemplate)
    // O rig é síncrono e pode precisar do simplificador: ele fica pronto junto com o molde.
    .then((t) => reduceReady.then(() => t))
    .catch((e) => {
      cached = null
      throw new Error(`Não consegui carregar o rosto de referência (${e instanceof Error ? e.message : e}).`)
    })
  return cached
}
