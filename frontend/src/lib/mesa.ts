/**
 * Mesa — vários jogadores num único OBS, como alternativa ao modo de um jogador só (`/obs`).
 *
 * Cada jogador rastreia o próprio rosto no navegador dele (`/mesa`). Pela internet passam só o
 * arquivo do personagem, uma vez, e os números da expressão, 62 bytes por captura. A imagem da
 * câmera nunca é enviada. Quem transmite abre `/mesa/tela` no OBS e desenha todo mundo.
 *
 * Não há servidor nosso: a biblioteca Trystero (MIT) apresenta os navegadores uns aos outros por
 * relés públicos Nostr, com as mensagens cifradas pelo código da sala, e depois os dados vão
 * direto de um navegador para o outro por WebRTC.
 *
 * Tudo que chega de outro computador é conferido aqui antes de ser usado.
 */
import * as THREE from 'three'
import type { Room } from 'trystero'
import type { FaceFrame } from './face-tracking'
import { parseRecipe, type AvatarRecipe } from './avatar-recipe'
import { IS_LOCAL } from './runtime'

// ── Sala e links ──────────────────────────────────────────────────────────────

const PUBLIC_SITE = 'https://antonov3d.web.app'
const ROOM_KEY = 'gr3d.mesa.sala'
const PLAYER_KEY = 'gr3d.mesa.jogador'

/** Texto aleatório sem caracteres parecidos (0/o, 1/l/i). */
export function randomCode(length: number): string {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789'
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => abc[b % abc.length]).join('')
}

const isRoom = (s: unknown): boolean => typeof s === 'string' && /^[a-z0-9]{20}$/.test(s)
const isPlayerId = (s: unknown): boolean => typeof s === 'string' && /^[a-z0-9]{12}$/.test(s)

/** Código da sala dentro de um convite inteiro, do `#sala=…` ou do código puro. */
export function parseRoom(text: string): string | null {
  const code = /sala=([a-z0-9]+)/.exec(text)?.[1] ?? text.trim()
  return isRoom(code) ? code : null
}

function stored(key: string, make: () => string, valid: (s: unknown) => boolean): string {
  try {
    const old = localStorage.getItem(key)
    if (old && valid(old)) return old
  } catch { /* sem armazenamento: vale só nesta página */ }
  const fresh = make()
  try { localStorage.setItem(key, fresh) } catch { /* idem */ }
  return fresh
}

/** A sala de quem transmite. Fica guardada, para o endereço no OBS ser sempre o mesmo. */
export const myRoom = (): string => stored(ROOM_KEY, () => randomCode(20), isRoom)
export function newRoom(): string {
  try { localStorage.removeItem(ROOM_KEY) } catch { /* sem armazenamento */ }
  return myRoom()
}
/** Identidade estável do jogador: o link "só este jogador" sobrevive a ele recarregar a página. */
export const myPlayerId = (): string => stored(PLAYER_KEY, () => randomCode(12), isPlayerId)

/** O código vai depois do `#`, que o navegador não manda para nenhum servidor. */
export const inviteUrl = (room: string): string => `${IS_LOCAL ? PUBLIC_SITE : location.origin}/mesa#sala=${room}`
/** `remote`: endereço para o OBS de outro computador, que não enxerga o 127.0.0.1 deste. */
export function screenUrl(room: string, names: boolean, player?: string, remote = false): string {
  const query = new URLSearchParams({ ...(player && { j: player }), ...(names && { nomes: '1' }) }).toString()
  return `${remote && IS_LOCAL ? PUBLIC_SITE : location.origin}/mesa/tela${query && `?${query}`}#sala=${room}`
}

// ── Números da expressão ──────────────────────────────────────────────────────

/** Ordem fixa no pacote. Mudar esta lista exige mudar `APP_ID`. */
export const SHAPES = [
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
  'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight',
  'eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight',
  'eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight',
  'eyeSquintLeft', 'eyeSquintRight', 'eyeWideLeft', 'eyeWideRight',
  'jawForward', 'jawLeft', 'jawOpen', 'jawRight',
  'mouthClose', 'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel',
  'mouthLeft', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight', 'mouthPucker',
  'mouthRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper',
  'mouthSmileLeft', 'mouthSmileRight', 'mouthStretchLeft', 'mouthStretchRight',
  'mouthUpperUpLeft', 'mouthUpperUpRight', 'noseSneerLeft', 'noseSneerRight',
] as const

const HEAD = 3 // ordem do pacote (2 bytes) + "tem rosto" (1 byte)
export const FRAME_BYTES = HEAD + SHAPES.length + 8

const _m = new THREE.Matrix4()
const _p = new THREE.Vector3()
const _q = new THREE.Quaternion()
const _s = new THREE.Vector3()
const ORIGIN = new THREE.Vector3()
const ONE = new THREE.Vector3(1, 1, 1)

/** Escreve um quadro em `out` (reutilizado: nada é alocado por captura). */
export function encodeFrame(frame: FaceFrame, seq: number, out: DataView): void {
  const matrix = frame.matrix
  const face = matrix !== null && matrix.length >= 16 && frame.blendshapes.jawOpen !== undefined
  out.setUint16(0, seq & 0xffff)
  out.setUint8(2, face ? 1 : 0)
  for (let i = 0; i < SHAPES.length; i++) {
    out.setUint8(HEAD + i, face ? Math.round(Math.min(1, Math.max(0, frame.blendshapes[SHAPES[i]] || 0)) * 255) : 0)
  }
  _q.identity()
  if (face) _m.fromArray(matrix).decompose(_p, _q, _s)
  const at = HEAD + SHAPES.length
  out.setInt16(at, Math.round(_q.x * 32767))
  out.setInt16(at + 2, Math.round(_q.y * 32767))
  out.setInt16(at + 4, Math.round(_q.z * 32767))
  out.setInt16(at + 6, Math.round(_q.w * 32767))
}

/** Rosto neutro, cabeça de frente. */
export function toRest(frame: FaceFrame): FaceFrame {
  for (const k of SHAPES) frame.blendshapes[k] = 0
  frame.matrix = _m.identity().toArray(frame.matrix ?? [])
  return frame
}
export const restFrame = (): FaceFrame => toRest({ blendshapes: {}, matrix: null })

/** Escreve em `into` (um `restFrame()`) o quadro recebido. Sem rosto no pacote, fica em repouso. */
export function decodeFrame(view: DataView, into: FaceFrame): boolean {
  for (let i = 0; i < SHAPES.length; i++) into.blendshapes[SHAPES[i]] = view.getUint8(HEAD + i) / 255
  const at = HEAD + SHAPES.length
  _q.set(view.getInt16(at), view.getInt16(at + 2), view.getInt16(at + 4), view.getInt16(at + 6))
  if (_q.lengthSq() === 0) _q.identity()
  into.matrix = _m.compose(ORIGIN, _q.normalize(), ONE).toArray(into.matrix ?? [])
  return view.getUint8(2) === 1
}

/** O canal rápido não garante ordem: um quadro atrasado não pode passar por cima de um novo. */
export function isNewer(seq: number, last: number): boolean {
  const ahead = (seq - last) & 0xffff
  return last < 0 || (ahead > 0 && ahead < 0x8000)
}

// ── Personagem ────────────────────────────────────────────────────────────────

export interface Character {
  kind: 'vrm' | 'glb'
  /** Modelo que já vem no app: viaja só o caminho. */
  path?: string
  /** Arquivo do jogador: SHA-256 em hexadecimal, também a chave da cópia guardada. */
  hash?: string
  recipe: AvatarRecipe | null
}
export interface PlayerInfo { id: string; name: string; character: Character | null }

export const MAX_FILE = 200 * 1024 * 1024
/** Cada personagem usa um contexto WebGL e o Chromium derruba o mais antigo acima de 16. */
export const MAX_PLAYERS = 8

export function parsePlayer(raw: unknown): PlayerInfo | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (!isPlayerId(o.id)) return null
  const name = (typeof o.name === 'string' && o.name.trim().slice(0, 40)) || 'Jogador'
  const c = (o.character ?? {}) as Record<string, unknown>
  let character: Character | null = null
  if (c.kind === 'vrm' || c.kind === 'glb') {
    const path = typeof c.path === 'string' && /^\/models\/[a-z0-9-]+\.glb$/.test(c.path) ? c.path : undefined
    const hash = !path && typeof c.hash === 'string' && /^[0-9a-f]{64}$/.test(c.hash) ? c.hash : undefined
    if (path || hash) character = { kind: c.kind, path, hash, recipe: parseRecipe(c.recipe) }
  }
  return { id: o.id as string, name, character }
}

/**
 * Um .glb pode apontar para arquivos de fora, e abrir um desses faria o computador de quem
 * transmite buscar endereços escolhidos por outra pessoa. Só passa arquivo que traz tudo dentro.
 * Devolve o motivo da recusa, ou null se está bom.
 */
export function glbProblem(bytes: ArrayBuffer): string | null {
  const invalid = 'O arquivo não é um .glb ou .vrm válido.'
  if (bytes.byteLength > MAX_FILE) return 'O arquivo passa de 200 MB.'
  const v = new DataView(bytes)
  if (bytes.byteLength < 20 || v.getUint32(0, true) !== 0x46546c67 || v.getUint32(16, true) !== 0x4e4f534a) return invalid
  const size = v.getUint32(12, true)
  if (20 + size > bytes.byteLength) return 'O arquivo está incompleto.'
  try {
    const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, size)))
    const outside = [...(gltf.buffers ?? []), ...(gltf.images ?? [])].some((x: { uri?: unknown }) =>
      x.uri !== undefined && !(typeof x.uri === 'string' && x.uri.startsWith('data:')))
    return outside ? 'O arquivo depende de outros arquivos. Exporte como .glb único.' : null
  } catch {
    return invalid
  }
}

export async function sha256(bytes: ArrayBuffer): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('')
}

// Cópia guardada no navegador: reabrir a página ou o OBS não manda o arquivo de novo.
const CACHE = 'gr3d-mesa'
const KEEP = 12
const cacheKey = (hash: string) => `/mesa-arquivo/${hash}`

export async function readFile(hash: string): Promise<ArrayBuffer | null> {
  try {
    const hit = await (await caches.open(CACHE)).match(cacheKey(hash))
    return hit ? await hit.arrayBuffer() : null
  } catch {
    return null
  }
}

export async function keepFile(hash: string, bytes: ArrayBuffer): Promise<void> {
  try {
    const cache = await caches.open(CACHE)
    await cache.put(cacheKey(hash), new Response(bytes))
    const keys = await cache.keys() // em ordem de chegada
    for (const old of keys.slice(0, Math.max(0, keys.length - KEEP))) await cache.delete(old)
  } catch { /* disco cheio: o arquivo é pedido de novo da próxima vez */ }
}

/** Confere o arquivo, guarda a cópia que será enviada e devolve a ficha do personagem. */
export async function packCharacter(bytes: ArrayBuffer, kind: Character['kind'], recipe: Character['recipe']): Promise<Character> {
  const why = glbProblem(bytes)
  if (why) throw new Error(why)
  const hash = await sha256(bytes)
  await keepFile(hash, bytes)
  if (!(await readFile(hash))) throw new Error('Não foi possível guardar o arquivo do personagem (disco cheio ou janela anônima).')
  return { kind, hash, recipe }
}

// ── Conexão ───────────────────────────────────────────────────────────────────

/** Muda junto com o formato do pacote ou das mensagens: versões diferentes não se misturam. */
const APP_ID = 'gerador3d-mesa-1'
/** Fixos aqui, e não os da biblioteca: app e site atualizados em datas diferentes têm de usar os
 * mesmos. Basta um deles funcionar. */
const RELAYS = import.meta.env?.VITE_MESA_RELAYS?.split(',') ?? [
  'wss://relay.primal.net', 'wss://relay.nostr.net', 'wss://nostr-pub.wellorder.net',
  'wss://relay.snort.social', 'wss://nostr.data.haus', 'wss://relay.ditto.pub',
]
// Números dos canais combinados dos dois lados; a biblioteca usa os baixos.
const FAST_CHANNEL = 500
const FILE_CHANNEL = 501

export type Role = 'jogador' | 'tela' | 'painel'

const BLOCKED = 'A rede de um dos lados bloqueou a conexão direta. Trocar de rede (por exemplo, usar a do celular) costuma resolver.'
const OFFLINE = 'Não foi possível abrir a sala. Confira a internet e recarregue a página.'

/**
 * Dois canais à parte, na mesma conexão. `fast` não reenvia: um quadro perdido é trocado pelo
 * próximo, e o arquivo (dezenas de MB) não segura a expressão. `file` existe porque o envio da
 * biblioteca espera a cada 64 KB: medido na mesma máquina, 0,9 MB/s.
 */
function openChannels(room: Room, peerId: string): { fast: RTCDataChannel; file: RTCDataChannel } | null {
  const pc = room.getPeers()[peerId]?.connection
  if (!pc) return null
  const fast = pc.createDataChannel('rosto', { negotiated: true, id: FAST_CHANNEL, ordered: false, maxRetransmits: 0 })
  const file = pc.createDataChannel('arquivo', { negotiated: true, id: FILE_CHANNEL })
  fast.binaryType = file.binaryType = 'arraybuffer'
  return { fast, file }
}

const CHUNK = 64 * 1024
const HIGH_WATER = 4 * 1024 * 1024

/** Cabeçalho em texto e depois o arquivo em pedaços. `keep` falso interrompe (trocou de personagem). */
async function sendFile(ch: RTCDataChannel, hash: string, bytes: ArrayBuffer, keep: () => boolean, onProgress: (p: number) => void) {
  ch.bufferedAmountLowThreshold = HIGH_WATER / 4
  ch.send(JSON.stringify({ hash, size: bytes.byteLength }))
  for (let at = 0; at < bytes.byteLength && keep(); at += CHUNK) {
    if (ch.readyState !== 'open') return
    ch.send(new Uint8Array(bytes, at, Math.min(CHUNK, bytes.byteLength - at)))
    if (ch.bufferedAmount < HIGH_WATER) continue
    onProgress(Math.max(0, at - ch.bufferedAmount) / bytes.byteLength)
    await new Promise<void>((done) => { ch.onbufferedamountlow = ch.onclose = () => done() })
  }
}

/** O outro lado de `sendFile`: só aceita o arquivo que `wanted` diz ter sido pedido. */
function receiveFile(ch: RTCDataChannel, wanted: () => string | undefined, onProgress: (p: number) => void, onDone: (bytes: ArrayBuffer) => void) {
  let buf: Uint8Array<ArrayBuffer> | null = null
  let at = 0
  let shown = 0
  ch.onmessage = ({ data }) => {
    if (typeof data === 'string') {
      buf = null
      try {
        const { hash, size } = JSON.parse(data)
        if (hash === wanted() && Number.isSafeInteger(size) && size > 0 && size <= MAX_FILE) buf = new Uint8Array(size)
      } catch { /* cabeçalho estragado: os pedaços são ignorados */ }
      at = shown = 0
      return
    }
    if (!buf || !(data instanceof ArrayBuffer) || at + data.byteLength > buf.byteLength) { buf = null; return }
    buf.set(new Uint8Array(data), at)
    at += data.byteLength
    if (at === buf.byteLength) {
      const whole = buf.buffer
      buf = null
      onDone(whole)
    } else if (at / buf.byteLength - shown > 0.02) {
      shown = at / buf.byteLength
      onProgress(shown)
    }
  }
}

const actions = (room: Room) => ({
  who: room.makeAction<string>('sou'), // jogador → quem assiste: PlayerInfo em JSON
  want: room.makeAction<string>('quero'), // tela → jogador: hash do arquivo que falta
  seen: room.makeAction<string>('vejo'), // tela → jogador: "pronto" ou "erro:…"
})

/**
 * Entra na sala e devolve a função de sair. `setup` liga as mensagens; `onRole` avisa o papel de
 * cada um que chega. Sair antes de a sala abrir também funciona.
 */
function connect(
  code: string,
  role: Role,
  onProblem: (msg: string) => void,
  setup: (room: Room, onRole: (fn: (peerId: string, role: Role) => void) => void) => void,
): () => void {
  let gone = false
  let room: Room | null = null
  void import('trystero').then(({ joinRoom }) => {
    if (gone) return
    // As 8 primeiras letras acham a sala; as outras 12 cifram a apresentação e nunca são enviadas.
    room = joinRoom(
      { appId: APP_ID, password: code.slice(8), relayConfig: { urls: RELAYS, redundancy: RELAYS.length } },
      code.slice(0, 8),
    )
    const hello = room.makeAction<string>('oi')
    room.onError((e) => { if (e.code === 'peer-connect-failed') onProblem(BLOCKED) })
    setup(room, (fn) => {
      hello.onMessage((r, { peerId }) => {
        if (r === 'jogador' || r === 'tela' || r === 'painel') fn(peerId, r)
      })
    })
    room.onPeerJoin(({ peerId }) => { hello.send(role, { target: peerId }).catch(() => {}) })
  }).catch((e) => {
    console.error(e)
    onProblem(OFFLINE)
  })
  return () => {
    gone = true
    void room?.leave()
  }
}

// ── Lado do jogador ───────────────────────────────────────────────────────────

export interface PlayerStatus {
  /** Telas de transmissão conectadas e quantas já mostram o personagem. */
  screens: number
  ready: number
  /** Envio do personagem em andamento, 0 a 1. */
  sending: number | null
}

export interface PlayerLink {
  sendFrame: (packet: DataView<ArrayBuffer>) => void
  setInfo: (info: PlayerInfo) => void
  leave: () => void
}

interface Viewer { role: Role; fast?: RTCDataChannel; file?: RTCDataChannel; ready: boolean; wanted: string | null; sending: number | null }

export function joinAsPlayer(
  code: string,
  on: { status: (s: PlayerStatus) => void; problem: (msg: string) => void },
): PlayerLink {
  let info: PlayerInfo | null = null
  let announce = () => {}
  const viewers = new Map<string, Viewer>()
  const report = () => {
    const screens = [...viewers.values()].filter((v) => v.role === 'tela')
    on.status({
      screens: screens.length,
      ready: screens.filter((v) => v.ready).length,
      sending: screens.find((v) => v.sending !== null)?.sending ?? null,
    })
  }

  const leave = connect(code, 'jogador', on.problem, (room, onRole) => {
    const { who, want, seen } = actions(room)
    const introduce = (peerId: string) => {
      if (info) who.send(JSON.stringify(info), { target: peerId }).catch(() => {})
    }
    announce = () => { for (const id of viewers.keys()) introduce(id) }

    onRole((peerId, role) => {
      if (role === 'jogador' || viewers.has(peerId)) return // jogadores não trocam nada entre si
      viewers.set(peerId, { role, ...openChannels(room, peerId), ready: false, wanted: null, sending: null })
      introduce(peerId)
      report()
    })

    want.onMessage(async (hash, { peerId }) => {
      const v = viewers.get(peerId)
      if (!v?.file || v.role !== 'tela') return
      v.wanted = hash
      if (v.sending !== null) return // o laço em andamento atende este pedido em seguida
      // Só sai daqui o personagem escolhido agora.
      while (v.wanted && v.wanted === info?.character?.hash) {
        const next = v.wanted
        v.wanted = null
        v.sending = 0
        report()
        const bytes = await readFile(next)
        if (!bytes) {
          on.problem('O arquivo do personagem sumiu deste navegador. Escolha-o de novo.')
          break
        }
        await sendFile(v.file, next, bytes, () => v.wanted === null, (p) => { v.sending = p; report() })
          .catch(() => { /* a tela saiu no meio */ })
      }
      v.sending = null
      report()
    })

    seen.onMessage((state, { peerId }) => {
      const v = viewers.get(peerId)
      if (!v || typeof state !== 'string') return
      v.ready = state === 'pronto'
      if (state.startsWith('erro:')) on.problem(`Na transmissão: ${state.slice(5, 200)}`)
      report()
    })
    room.onPeerLeave(({ peerId }) => { if (viewers.delete(peerId)) report() })
  })

  return {
    sendFrame: (packet) => {
      for (const { fast } of viewers.values()) {
        // Com a rede entupida, pular quadros é melhor do que atrasar todos.
        if (fast?.readyState === 'open' && fast.bufferedAmount < FRAME_BYTES * 4) fast.send(packet)
      }
    },
    setInfo: (next) => {
      info = next
      for (const v of viewers.values()) v.ready = false
      announce()
      report()
    },
    leave,
  }
}

// ── Lado de quem transmite ────────────────────────────────────────────────────

/** Um personagem com o arquivo já em mãos. `key` muda quando é preciso montar de novo. */
export interface Look { key: string; url: string; kind: Character['kind']; recipe: Character['recipe']; hash?: string }

export interface Seat {
  info: PlayerInfo
  online: boolean
  /** O que o jogador escolheu, sendo montado ou já no ar; null enquanto o arquivo não chegou. */
  look: Look | null
  /** O que está no ar. Só dá lugar a `look` quando ele está montado. */
  onAir: Look | null
  progress: number | null
  /** Último quadro, sempre o mesmo objeto; volta ao repouso se os dados param. */
  frame: FaceFrame
  hasFace: boolean
  lastAt: number
  received: number
}

/**
 * `tela` baixa e mostra os personagens; `painel` só acompanha quem está na sala. Quem cai continua
 * no lugar, em repouso, para a mesa não mudar de arranjo no ar.
 */
export function joinAsViewer(
  code: string,
  role: 'tela' | 'painel',
  on: { seats: (seats: Seat[]) => void; frame?: (seat: Seat) => void; problem: (msg: string) => void },
  only?: string | null,
): { leave: () => void; drawn: (player: string, look: Look, ok: boolean) => void } {
  const seats = new Map<string, Seat>() // por jogador
  const peers = new Map<string, { player: string | null }>() // por conexão
  const seatOf = (peerId: string) => seats.get(peers.get(peerId)?.player ?? '')
  const report = () => on.seats([...seats.values()])
  let tell = (_peerId: string, _state: string) => {}
  const release = (look: Look | null) => { if (look?.url.startsWith('blob:')) URL.revokeObjectURL(look.url) }
  const drawn = (player: string, look: Look, ok: boolean) => {
    const s = seats.get(player)
    if (!s || s.look !== look) return // já trocou de novo enquanto montava
    if (ok) {
      if (s.onAir?.url !== look.url) release(s.onAir)
      s.onAir = look
    } else {
      if (s.onAir?.url !== look.url) release(look)
      s.look = s.onAir
    }
    for (const [id, p] of peers) if (p.player === player) tell(id, ok ? 'pronto' : 'erro:o arquivo do personagem não abriu.')
    report()
  }
  const rest = (s: Seat) => {
    toRest(s.frame)
    s.hasFace = false
    on.frame?.(s)
    report()
  }
  const watchdog = setInterval(() => {
    for (const s of seats.values()) if (s.hasFace && performance.now() - s.lastAt > 1500) rest(s)
  }, 500)

  const leave = connect(code, role, on.problem, (room, onRole) => {
    const { who, want, seen } = actions(room)
    tell = (peerId, state) => { seen.send(state, { target: peerId }).catch(() => {}) }

    const show = (peerId: string, s: Seat, url: string) => {
      const { kind, recipe, hash } = s.info.character!
      const key = `${url} ${kind} ${JSON.stringify(recipe)}`
      s.progress = null
      if (s.look?.key !== key) {
        if (s.look !== s.onAir && s.look?.url !== url && s.look?.url !== s.onAir?.url) release(s.look)
        s.look = s.onAir?.key === key ? s.onAir : { key, url, kind, recipe, hash }
      }
      if (s.look === s.onAir) tell(peerId, 'pronto')
      report()
    }

    onRole((peerId, r) => {
      if (r !== 'jogador' || peers.has(peerId)) return
      peers.set(peerId, { player: null })
      const ch = openChannels(room, peerId)
      if (!ch) return
      let last = -1
      ch.fast.onmessage = ({ data }) => {
        const s = seatOf(peerId)
        if (!s || !(data instanceof ArrayBuffer) || data.byteLength !== FRAME_BYTES) return
        const view = new DataView(data)
        const seq = view.getUint16(0)
        if (!isNewer(seq, last)) return
        last = seq
        const had = s.hasFace
        s.hasFace = decodeFrame(view, s.frame)
        s.lastAt = performance.now()
        s.received++
        on.frame?.(s)
        if (had !== s.hasFace) report()
      }
      if (role !== 'tela') return
      receiveFile(ch.file, () => {
        const s = seatOf(peerId)
        return s && s.progress !== null ? s.info.character?.hash : undefined
      }, (p) => {
        const s = seatOf(peerId)
        if (s && s.progress !== null) { s.progress = p; report() }
      }, async (bytes) => {
        const s = seatOf(peerId)
        const hash = await sha256(bytes)
        if (!s || s.info.character?.hash !== hash) return // é de um personagem que ele já trocou
        const why = glbProblem(bytes)
        if (why) {
          s.progress = null
          tell(peerId, `erro:${why}`)
          return report()
        }
        await keepFile(hash, bytes)
        if (s.info.character?.hash === hash) show(peerId, s, URL.createObjectURL(new Blob([bytes])))
      })
    })

    who.onMessage(async (raw, { peerId }) => {
      const peer = peers.get(peerId)
      let info: PlayerInfo | null = null
      try { info = parsePlayer(JSON.parse(raw)) } catch { /* mensagem estragada */ }
      if (!peer || !info || (only && info.id !== only)) return
      let s = seats.get(info.id)
      if (!s) {
        if (seats.size >= MAX_PLAYERS) return tell(peerId, `erro:a mesa já tem ${MAX_PLAYERS} jogadores.`)
        s = {
          info, online: true, look: null, onAir: null, progress: null,
          frame: restFrame(), hasFace: false, lastAt: 0, received: 0,
        }
        seats.set(info.id, s)
      }
      // O mesmo jogador abriu outra página: a mais nova assume o lugar.
      for (const [id, p] of peers) if (id !== peerId && p.player === info.id) p.player = null
      peer.player = info.id
      s.info = info
      s.online = true
      report()
      if (role !== 'tela' || !info.character) return
      const { path, hash } = info.character
      if (path) return show(peerId, s, path)
      if (!hash) return
      const have = [s.look, s.onAir].find((l) => l?.hash === hash)
      if (have) return show(peerId, s, have.url)
      const kept = await readFile(hash)
      if (s.info !== info) return // trocou de personagem enquanto lia
      if (kept) return show(peerId, s, URL.createObjectURL(new Blob([kept])))
      s.progress = 0
      report()
      want.send(hash, { target: peerId }).catch(() => {})
    })

    room.onPeerLeave(({ peerId }) => {
      const s = seatOf(peerId)
      peers.delete(peerId)
      if (!s) return
      s.online = false
      s.progress = null
      rest(s)
    })
  })

  return {
    drawn,
    leave: () => {
      clearInterval(watchdog)
      leave()
      for (const s of seats.values()) { release(s.look); release(s.onAir) }
    },
  }
}
