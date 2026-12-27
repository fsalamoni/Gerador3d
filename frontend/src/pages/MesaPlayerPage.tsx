/**
 * MesaPlayerPage — a página do jogador convidado (`/mesa#sala=…`), sem login e sem OBS.
 *
 * A câmera é lida e rastreada aqui. Para a transmissão vão o personagem, uma vez, e os números da
 * expressão. O que o jogador vê na prévia passou pelo mesmo pacote que é enviado, então é o que a
 * transmissão recebe. O rastreio continua com a aba coberta, porque durante a partida o jogador
 * está olhando para outra janela.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, CameraOff, Check, ScanFace, ShieldCheck, Upload } from 'lucide-react'
import AvatarCanvas, { type AvatarCanvasHandle } from '../components/AvatarCanvas'
import { useFaceTracking } from '../hooks/useFaceTracking'
import { DEFAULT_RECIPE, loadRecipe } from '../lib/avatar-recipe'
import { subscribeJobs } from '../lib/jobs-store'
import {
  decodeFrame, encodeFrame, FRAME_BYTES, glbProblem, joinAsPlayer, keepFile, myPlayerId, parsePlayer,
  parseRoom, readFile, restFrame, sha256, toRest, type Character, type PlayerLink, type PlayerStatus,
} from '../lib/mesa'
import type { GenerationJob } from '../lib/firestore-types'

const READY_MADE = [
  ['Rosto humano', '/models/rosto-modelo.glb'], ['Lobo', '/models/lobo.glb'], ['Dragão', '/models/dragao.glb'],
  ['Onça', '/models/onca.glb'], ['Águia', '/models/ave.glb'],
]
const SAVED = 'gr3d.mesa.ficha'

interface Saved { name: string; character: Character | null; label: string }

function loadSaved(): Saved {
  try {
    const o = JSON.parse(localStorage.getItem(SAVED) ?? '{}')
    const ok = parsePlayer({ id: myPlayerId(), name: o.name, character: o.character })
    return { name: String(o.name ?? '').slice(0, 40), character: ok?.character ?? null, label: String(o.label ?? '') }
  } catch {
    return { name: '', character: null, label: '' }
  }
}

export default function MesaPlayerPage() {
  const [room, setRoom] = useState(() => parseRoom(window.location.hash))
  const [saved, setSaved] = useState(loadSaved)
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [link, setLink] = useState<PlayerStatus>({ screens: 0, ready: 0, sending: null })
  const [jobs, setJobs] = useState<GenerationJob[]>([])
  const [faceLost, setFaceLost] = useState(false)
  // Arquivo cujo rosto já foi procurado: sem isso, um modelo ainda sem expressões entraria na mesa parado.
  const [checked, setChecked] = useState<string | null>(null)
  const avatar = useRef<AvatarCanvasHandle>(null)
  const conn = useRef<PlayerLink | null>(null)

  // Um pacote e um quadro, reaproveitados a cada captura.
  const wire = useRef({ packet: new DataView(new ArrayBuffer(FRAME_BYTES)), seq: 0, frame: restFrame(), face: true })
  const { videoRef, status, start, stop, calibrate, resetCalibration, calibrating, calibrated } =useFaceTracking((frame) => {
    const w = wire.current
    encodeFrame(frame, w.seq++, w.packet)
    conn.current?.sendFrame(w.packet)
    const face = decodeFrame(w.packet, w.frame)
    avatar.current?.applyFrame(w.frame)
    if (face !== w.face) { w.face = face; setFaceLost(!face) }
  }, true)
  const running = status === 'running'

  useEffect(() => {
    const onHash = () => setRoom(parseRoom(window.location.hash))
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => subscribeJobs(setJobs), [])

  useEffect(() => {
    if (!room) return
    const c = joinAsPlayer(room, { status: setLink, problem: setProblem })
    conn.current = c
    return () => { conn.current = null; c.leave() }
  }, [room])

  const character = saved.character
  const faceless = !!character?.hash && !character.recipe?.landmarks && checked !== character.hash

  // Apresenta o jogador (nome e personagem) e guarda a ficha. Espera ele parar de digitar.
  useEffect(() => {
    try { localStorage.setItem(SAVED, JSON.stringify(saved)) } catch { /* sem armazenamento */ }
    const t = setTimeout(() => conn.current?.setInfo({ id: myPlayerId(), name: saved.name, character: faceless ? null : saved.character }), 400)
    return () => clearTimeout(t)
  }, [saved, room, faceless])

  // Endereço da prévia: caminho do app, ou a cópia guardada neste navegador.
  useEffect(() => {
    setUrl(null)
    if (!character) return
    if (character.path) return setUrl(character.path)
    let blob: string | null = null
    let gone = false
    void readFile(character.hash!).then((bytes) => {
      if (gone) return
      if (!bytes) {
        setSaved((s) => ({ ...s, character: null, label: '' }))
        return setProblem('O arquivo do personagem não está mais neste navegador. Escolha-o de novo.')
      }
      blob = URL.createObjectURL(new Blob([bytes]))
      setUrl(blob)
    })
    return () => { gone = true; if (blob) URL.revokeObjectURL(blob) }
  }, [character?.path, character?.hash]) // e não a receita: o rosto achado depois é do mesmo arquivo

  /** Personagem que nunca passou pelo Estúdio: acha o rosto aqui e só então o apresenta à mesa. */
  async function findFace() {
    const a = avatar.current
    if (!a || !character?.hash || !faceless) return
    try {
      if (a.hasArkitMorphs()) return
      const g = await a.guessLandmarks()
      if (!g?.detected) {
        return setProblem('Não reconheci o rosto deste personagem, então ele só acompanha a cabeça. No Estúdio dá para marcar os olhos e a boca à mão.')
      }
      const recipe = {
        ...(character.recipe ?? DEFAULT_RECIPE), landmarks: g.landmarks, meshIndex: a.getFaceMeshIndex(), savedAt: Date.now(),
        ...(g.iris && { irisColor: g.iris, irisSeen: true }), scleraColor: g.sclera,
        ...(g.beak && (character.recipe ?? DEFAULT_RECIPE).presetId === 'human' && { presetId: 'bird' }),
      }
      setSaved((s) => (s.character === character ? { ...s, character: { ...character, recipe } } : s))
    } catch (e) {
      console.error(e)
      setProblem('Não consegui montar o rosto deste personagem. Tente abri-lo no Estúdio.')
    } finally {
      setChecked(character.hash)
    }
  }

  // Parou a câmera: a transmissão volta ao repouso (o pacote sem rosto diz isso).
  const stopCamera = useCallback(() => {
    stop()
    const w = wire.current
    encodeFrame({ blendshapes: {}, matrix: null }, w.seq++, w.packet)
    conn.current?.sendFrame(w.packet)
    avatar.current?.applyFrame(toRest(w.frame))
    w.face = true
    setFaceLost(false)
  }, [stop])

  async function choose(label: string, make: () => Promise<Character>) {
    setBusy(true)
    setProblem(null)
    try {
      const next = await make()
      setSaved((s) => ({ ...s, character: next, label }))
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Não foi possível abrir o personagem.')
    } finally {
      setBusy(false)
    }
  }
  async function fromBytes(bytes: ArrayBuffer, kind: 'vrm' | 'glb', recipe: Character['recipe']): Promise<Character> {
    const why = glbProblem(bytes)
    if (why) throw new Error(why)
    const hash = await sha256(bytes)
    await keepFile(hash, bytes)
    if (!(await readFile(hash))) throw new Error('Este navegador não conseguiu guardar o arquivo (disco cheio ou janela anônima).')
    return { kind, hash, recipe }
  }
  const fromFile = (file: File) => choose(file.name, async () =>
    fromBytes(await file.arrayBuffer(), file.name.toLowerCase().endsWith('.vrm') ? 'vrm' : 'glb', null))
  const fromApp = (label: string, path: string) => choose(label, async () => ({ kind: 'glb', path, recipe: await loadRecipe(path) }))
  const fromLibrary = (label: string, src: string, kind: 'vrm' | 'glb') => choose(label, async () => {
    const res = await fetch(src)
    if (!res.ok) throw new Error('Não foi possível abrir esse modelo da biblioteca.')
    return fromBytes(await res.arrayBuffer(), kind, await loadRecipe(src))
  })

  const library = jobs.flatMap((j) => {
    const src = j.status === 'succeeded' ? j.outputs?.vrmUrl || j.outputs?.glbUrl : undefined
    if (!src) return []
    const kind: 'vrm' | 'glb' = j.outputs?.vrmUrl || src.toLowerCase().endsWith('.vrm') ? 'vrm' : 'glb'
    return [{ id: j.id, src, kind, label: String(j.params?.prompt || 'Modelo').slice(0, 40) }]
  })

  if (!room) return <EnterCode onRoom={(r) => { window.location.hash = `sala=${r}` }} />

  const live = running && link.ready > 0
  const stage = faceless ? 'Criando o rosto do seu personagem. Pode levar até um minuto.'
    : link.sending !== null ? `Enviando seu personagem: ${Math.round(link.sending * 100)}%`
    : link.screens === 0 ? 'Procurando a transmissão. Pode deixar esta página aberta.'
      : !character ? 'Transmissão encontrada. Escolha seu personagem.'
        : link.ready === 0 ? 'Transmissão encontrada. Preparando seu personagem…'
          : running ? 'Você está na mesa. A transmissão recebe seu personagem.'
            : 'Tudo pronto. Ligue a câmera para dar vida ao personagem.'

  const choice = (label: string, active: boolean, onClick: () => void, key: string) => (
    <button
      key={key} type="button" disabled={busy} onClick={onClick} aria-pressed={active}
      className={`truncate rounded-lg border px-3 py-2 text-left text-sm transition disabled:opacity-60 ${
        active ? 'border-brand-500/50 bg-brand-600/15 text-brand-100' : 'border-white/10 bg-slate-800/40 text-slate-200 hover:bg-slate-800/70'}`}
    >
      {label}
    </button>
  )

  return (
    <div className="min-h-screen bg-slate-950 p-4 text-slate-100 sm:p-6">
      <div className="mx-auto max-w-5xl">
        <h1 className="text-2xl font-bold text-white">Entrar na mesa</h1>
        <p className="mt-1 text-sm text-slate-400">Seu personagem aparece na transmissão com as suas expressões.</p>

        <p role="status" className={`mt-4 rounded-lg px-4 py-3 text-sm font-medium ${live ? 'bg-emerald-500/15 text-emerald-200' : 'bg-white/5 text-slate-200'}`}>
          {stage}
          {running && faceLost && ' Seu rosto saiu da câmera, então o personagem está em repouso.'}
        </p>
        {problem && <p role="alert" className="mt-3 rounded-lg bg-red-500/10 px-4 py-3 text-sm text-red-300">{problem}</p>}

        <div className="mt-4 grid gap-6 lg:grid-cols-3">
          <div className="relative h-80 overflow-hidden rounded-2xl border border-white/10 bg-slate-900 lg:col-span-2 lg:h-[30rem]">
            {url && character ? (
              <AvatarCanvas key={url + JSON.stringify(character.recipe)} ref={avatar} modelUrl={url} modelKind={character.kind} recipe={character.recipe}
                onReady={(ok) => {
                  if (ok) return void findFace()
                  setChecked(character.hash ?? null)
                  setProblem('Não foi possível abrir este personagem. Escolha outro arquivo.')
                }}
              />
            ) : (
              <p className="flex h-full items-center justify-center p-6 text-center text-sm text-slate-400">Escolha um personagem para ver a prévia.</p>
            )}
            <div className={`absolute bottom-3 right-3 w-32 overflow-hidden rounded-lg border border-white/20 bg-black/60 ${running ? '' : 'invisible'}`}>
              <video ref={videoRef} className="h-auto w-full -scale-x-100" playsInline muted />
              <p className="px-1.5 py-1 text-center text-[11px] text-slate-300">só você vê</p>
            </div>
          </div>

          <div className="space-y-4">
            <label className="block rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm font-medium text-slate-200">
              Seu nome na mesa
              <input
                value={saved.name} maxLength={40} placeholder="Jogador"
                onChange={(e) => setSaved((s) => ({ ...s, name: e.target.value }))}
                className="mt-2 w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 font-normal text-white placeholder:text-slate-500"
              />
            </label>

            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <h2 className="mb-3 text-sm font-medium text-slate-200">Personagem</h2>
              <label className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition focus-within:ring-2 focus-within:ring-brand-400 ${
                character?.hash ? 'border-brand-500/50 bg-brand-600/15 text-brand-100' : 'border-white/10 bg-slate-800/40 text-slate-200 hover:bg-slate-800/70'}`}
              >
                <Upload className="h-4 w-4 shrink-0" />
                <span className="truncate">{busy ? 'Abrindo…' : character?.hash ? saved.label : 'Abrir arquivo .glb ou .vrm'}</span>
                <input
                  type="file" accept=".glb,.vrm" className="sr-only" disabled={busy}
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = '' // permite escolher o mesmo arquivo de novo
                    if (file) void fromFile(file)
                  }}
                />
              </label>
              <p className="mt-2 text-xs text-slate-400">
                Se o arquivo ainda não tiver as expressões, o rosto é montado sozinho.
              </p>
              {library.length > 0 && (
                <>
                  <h3 className="mb-1.5 mt-4 text-xs text-slate-400">Da sua biblioteca</h3>
                  <div className="grid max-h-40 gap-1.5 overflow-y-auto">
                    {library.map((m) => choice(m.label, false, () => void fromLibrary(m.label, m.src, m.kind), m.id))}
                  </div>
                </>
              )}
              <h3 className="mb-1.5 mt-4 text-xs text-slate-400">Prontos para usar</h3>
              <div className="grid grid-cols-2 gap-1.5">
                {READY_MADE.map(([label, path]) => choice(label, character?.path === path, () => void fromApp(label, path), path))}
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <button
                type="button" disabled={status === 'loading'} onClick={running ? stopCamera : () => void start()}
                className={`flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition disabled:opacity-60 ${
                  running ? 'border border-white/10 text-slate-200 hover:bg-white/5' : 'bg-brand-600 text-white hover:bg-brand-500'}`}
              >
                {running ? <CameraOff className="h-4 w-4" /> : <Camera className="h-4 w-4" />}
                {running ? 'Desligar câmera' : status === 'loading' ? 'Ligando câmera…' : 'Ligar câmera'}
              </button>
              {running && (
                <button
                  type="button" disabled={calibrating} onClick={calibrate}
                  className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-sm text-slate-200 transition hover:bg-white/5 disabled:opacity-60"
                >
                  {calibrated && !calibrating ? <Check className="h-4 w-4" /> : <ScanFace className="h-4 w-4" />}
                  {calibrating ? 'Fique com o rosto relaxado…' : calibrated ? 'Calibrar de novo' : 'Calibrar rosto relaxado'}
                </button>
              )}
              {running && calibrated && !calibrating && (
                <button type="button" onClick={resetCalibration} className="mt-1 w-full text-center text-[11px] text-slate-400 hover:text-white">
                  Desfazer calibração
                </button>
              )}
              {status === 'error' && (
                <p role="alert" className="mt-2 text-sm text-red-300">
                  Não foi possível ligar a câmera. Confira se o navegador tem permissão e se outro programa não está usando a câmera.
                </p>
              )}
              <p className="mt-3 flex gap-2 text-xs text-slate-400">
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
                A imagem da câmera não sai deste computador. A transmissão recebe só o personagem e os números da expressão.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function EnterCode({ onRoom }: { onRoom: (room: string) => void }) {
  const [text, setText] = useState('')
  const room = parseRoom(text)
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4 text-slate-100">
      <form onSubmit={(e) => { e.preventDefault(); if (room) onRoom(room) }} className="w-full max-w-md rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <h1 className="text-xl font-bold text-white">Entrar na mesa</h1>
        <label className="mt-4 block text-sm text-slate-300">
          Cole o convite que você recebeu de quem transmite
          <input
            autoFocus value={text} onChange={(e) => setText(e.target.value)}
            className="mt-2 w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-white"
          />
        </label>
        {text && !room && <p className="mt-2 text-sm text-red-300">Esse convite está incompleto. Copie o endereço inteiro.</p>}
        <button type="submit" disabled={!room} className="mt-4 w-full rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-500 disabled:opacity-50">
          Entrar
        </button>
      </form>
    </div>
  )
}
