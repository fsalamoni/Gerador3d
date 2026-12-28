/**
 * useStudioStream — põe no ar o personagem do Estúdio, pela mesa (`lib/mesa.ts`).
 *
 * O Estúdio entra numa sala como jogador e o OBS abre `/mesa/tela`, que só desenha. A câmera fica
 * aqui: a página dentro do OBS não consegue abri-la (medido no OBS 32: NotAllowedError).
 */
import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { loadRecipe } from '../lib/avatar-recipe'
import type { FaceFrame } from '../lib/face-tracking'
import { encodeFrame, FRAME_BYTES, joinAsPlayer, myPlayerId, packCharacter, type Character, type PlayerLink, type PlayerStatus } from '../lib/mesa'

/** O Estúdio chama isto a cada leitura do rosto; null quando não está transmitindo. */
export type StreamSink = MutableRefObject<((frame: FaceFrame) => void) | null>

export interface StreamInput {
  sink: StreamSink
  source: { kind: 'vrm' | 'glb'; url: string } | null
  /** Nome que a mesa mostra. */
  name: string
  /** Muda quando os ajustes do personagem mudam: a transmissão recebe os novos. */
  version: string
  cameraOn: boolean
}

const IDLE: PlayerStatus = { screens: 0, ready: 0, sending: null }

export function useStudioStream({ sink, source, name, version, cameraOn }: StreamInput) {
  /** Sala em que o personagem está no ar; null = fora do ar. */
  const [room, setRoom] = useState<string | null>(null)
  const [link, setLink] = useState<PlayerStatus>(IDLE)
  const [problem, setProblem] = useState<string | null>(null)
  const conn = useRef<PlayerLink | null>(null)
  // Um pacote só, reaproveitado a cada leitura.
  const wire = useRef({ packet: new DataView(new ArrayBuffer(FRAME_BYTES)), seq: 0 })
  const packed = useRef<{ url: string; character: Character } | null>(null)

  useEffect(() => {
    if (!room) return
    setProblem(null)
    const c = joinAsPlayer(room, { status: setLink, problem: setProblem })
    const w = wire.current
    conn.current = c
    sink.current = (frame) => {
      encodeFrame(frame, w.seq++, w.packet)
      c.sendFrame(w.packet)
    }
    return () => { conn.current = null; sink.current = null; setLink(IDLE); c.leave() }
  }, [room, sink])

  // Apresenta o personagem. O arquivo só é lido quando o personagem muda; um ajuste manda só a receita.
  const url = source?.url
  const kind = source?.kind
  useEffect(() => {
    if (!room || !url || !kind) return
    let stale = false
    const present = async () => {
      const recipe = await loadRecipe(url)
      let character: Character
      if (/^\/models\/[a-z0-9-]+\.glb$/.test(url)) character = { kind, path: url, recipe }
      else {
        if (packed.current?.url !== url) {
          const res = await fetch(url)
          if (!res.ok) throw new Error('Não foi possível ler o arquivo deste personagem.')
          const fresh = await packCharacter(await res.arrayBuffer(), kind, recipe)
          if (stale) return
          packed.current = { url, character: fresh }
        }
        character = { ...packed.current.character, recipe }
      }
      if (stale) return
      setProblem(null)
      conn.current?.setInfo({ id: myPlayerId(), name, character })
    }
    const timer = setTimeout(() => {
      present().catch((e) => { if (!stale) setProblem(e instanceof Error ? e.message : 'Não foi possível enviar o personagem.') })
    }, 400)
    return () => { stale = true; clearTimeout(timer) }
  }, [room, url, kind, version, name])

  // Câmera desligada: o personagem volta ao repouso no ar, em vez de congelar numa careta.
  useEffect(() => { if (!cameraOn) sink.current?.({ blendshapes: {}, matrix: null }) }, [cameraOn, sink])

  return { room, link, problem, start: setRoom, stop: () => setRoom(null) }
}

/** Frase e cor do aviso: diz sempre o que falta para o personagem estar no ar. */
export function streamState(s: { on: boolean; hasCharacter: boolean; link: PlayerStatus; cameraOn: boolean; faceSeen: boolean }): { tone: 'off' | 'wait' | 'live'; text: string } {
  if (!s.on) return { tone: 'off', text: 'Fora do ar' }
  if (!s.hasCharacter) return { tone: 'wait', text: 'Escolha um personagem na lista de avatares.' }
  if (s.link.sending !== null) return { tone: 'wait', text: `Enviando o personagem: ${Math.round(s.link.sending * 100)}%` }
  if (s.link.screens === 0) return { tone: 'wait', text: 'Esperando o OBS abrir o endereço…' }
  if (s.link.ready === 0) return { tone: 'wait', text: 'O OBS abriu o endereço. Preparando o personagem…' }
  if (!s.cameraOn) return { tone: 'wait', text: 'No ar, mas parado: ligue a câmera.' }
  if (!s.faceSeen) return { tone: 'wait', text: 'No ar, mas parado: seu rosto saiu da câmera.' }
  return { tone: 'live', text: 'No ar' }
}
