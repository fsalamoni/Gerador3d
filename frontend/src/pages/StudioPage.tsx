/**
 * StudioPage — live, in-browser avatar driven by the webcam (MediaPipe →
 * AvatarCanvas), with an avatar source selector and an OBS-capture link.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Camera,
  CameraOff,
  Upload,
  Info,
  ScanFace,
  Check,
  Undo2,
  Redo2,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import AvatarCanvas, { type AvatarCanvasHandle } from '../components/AvatarCanvas'
import FaceRigPanel from '../components/FaceRigPanel'
import ModelHeadPanel, { CreatureTint } from '../components/ModelHeadPanel'
import LookFields from '../components/LookFields'
import { useFaceTracking } from '../hooks/useFaceTracking'
import BroadcastCard from '../components/BroadcastCard'
import { jobName, subscribeJobs, fold } from '../lib/jobs-store'
import { BACKGROUNDS, DEFAULT_LIVE, DEFAULT_RECIPE, DEFAULT_VIEW, VIEW_BODY, VIEW_REACH, VIEW_TURN, dropVersion, keepVersion, listVersions, loadRecipe, obsPath, putVersion, redoCount, redoRecipe, restoreVersion, saveRecipe, saveView, stepRecipe, undoCount, undoRecipe, type AvatarLive, type AvatarLook, type AvatarView, type NamedRecipe } from '../lib/avatar-recipe'
import { upload3DModel } from '../lib/upload-service'
import { IS_LOCAL } from '../lib/runtime'
import type { FaceFrame } from '../lib/face-tracking'
import type { GenerationJob } from '../lib/firestore-types'

/** Gerado por scripts/build-model-head.py; arquivo do próprio app, então o /obs também o abre. */
const MODEL_HEAD = '/models/rosto-modelo.glb'
// Criaturas esculpidas do zero (scripts/build-creature-heads.py): o rig de focinho monta ao abrir.
const CREATURES = [['Lobo', '/models/lobo.glb'], ['Dragão', '/models/dragao.glb'], ['Onça', '/models/onca.glb'], ['Águia', '/models/ave.glb']]

/** Usados por último, do mais recente ao mais antigo. Só a lista do Estúdio lê isto; o OBS não precisa. */
const RECENT = 'studio.recent'
const RECENT_SHOWN = 'studio.recentShown'
function readRecent(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(RECENT) ?? '[]')
    return Array.isArray(list) ? list.filter((u): u is string => typeof u === 'string').slice(0, 20) : []
  } catch {
    return []
  }
}

type Source =
  | { kind: 'none' }
  | { kind: 'vrm'; url: string; label: string }
  | { kind: 'glb'; url: string; label: string }

export default function StudioPage() {
  const { t } = useTranslation()
  const avatarRef = useRef<AvatarCanvasHandle>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const streamRef = useRef<((frame: FaceFrame) => void) | null>(null)

  const {
    videoRef,
    status,
    error,
    start,
    stop,
    calibrate,
    resetCalibration,
    calibrating,
    calibrated,
    cameras,
    cameraId,
    chooseCamera,
    faceSeen,
  } = useFaceTracking((frame) => {
    avatarRef.current?.applyFrame(frame)
    streamRef.current?.(frame)
  }, true) // segue lendo o rosto com o app coberto pelo OBS ou pelo jogo

  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const [source, setSource] = useState<Source>(() => {
    const m = searchParams.get('model')
    const k = searchParams.get('kind')
    if (m && (k === 'vrm' || k === 'glb')) return { kind: k, url: m, label: 'Da biblioteca' }
    return { kind: 'none' }
  })
  const [jobs, setJobs] = useState<GenerationJob[]>([])
  const [rigMode, setRigMode] = useState(false)
  // Lista de avatares recolhível: aberta, ela empurra os outros controles para longe.
  const [listOpen, setListOpen] = useState(source.kind === 'none')
  const firstSourceChange = useRef(true)

  useEffect(() => subscribeJobs(setJobs), [])

  // Library "Preparar rig" deep-links here (?model=…&rig=1): open rig mode once.
  useEffect(() => {
    if (searchParams.get('rig') === '1' && source.kind !== 'none') setRigMode(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Changing the model (after mount) leaves rig mode (the panel targets one model).
  useEffect(() => {
    if (firstSourceChange.current) {
      firstSourceChange.current = false
      return
    }
    setRigMode(false)
    // O endereço acompanha a escolha: recarregar a página volta no mesmo personagem.
    if (source.kind === 'none') setSearchParams({}, { replace: true })
    else if (!source.url.startsWith('blob:')) setSearchParams({ model: source.url, kind: source.kind }, { replace: true })
    // Escolhido o personagem, a lista se recolhe e os botões sobem.
    setListOpen(source.kind === 'none')
  }, [source])

  const generated = useMemo(
    () => jobs.filter((j) => j.status === 'succeeded' && (j.outputs?.glbUrl || j.outputs?.vrmUrl)),
    [jobs],
  )

  // Uma lista só: os de fábrica e os gerados ou enviados, cada um com a etiqueta do que é.
  const items = useMemo(() => [
    { kind: 'glb' as const, url: MODEL_HEAD, label: 'Rosto humano modelo', made: false },
    ...CREATURES.map(([label, url]) => ({ kind: 'glb' as const, url, label, made: false })),
    ...generated.map((job) => {
      const url = job.outputs?.vrmUrl || job.outputs?.glbUrl || ''
      const isVrm = Boolean(job.outputs?.vrmUrl) || url.toLowerCase().endsWith('.vrm')
      return { kind: isVrm ? 'vrm' as const : 'glb' as const, url, label: jobName(job) || t(`capabilities.${job.task}`), made: true }
    }),
  ], [generated, t])
  const [recent, setRecent] = useState(readRecent)
  const [recentShown, setRecentShown] = useState(() => Number(localStorage.getItem(RECENT_SHOWN)) || 5)
  useEffect(() => {
    // blob: só existe nesta janela: não serve para reabrir depois.
    if (source.kind === 'none' || source.url.startsWith('blob:')) return
    setRecent((list) => {
      const next = [source.url, ...list.filter((u) => u !== source.url)].slice(0, 20)
      try { localStorage.setItem(RECENT, JSON.stringify(next)) } catch { /* sem espaço: vale só nesta sessão */ }
      return next
    })
  }, [source])
  // Sem personagem no endereço, o Estúdio reabre o último usado: abrir e transmitir ficam a dois cliques.
  // Os gerados chegam depois da lista de fábrica, então espera até o último usado aparecer nela.
  const reopened = useRef(searchParams.get('model') !== null)
  useEffect(() => {
    if (source.kind !== 'none') reopened.current = true
    if (reopened.current) return
    const last = items.find((i) => i.url === recent[0])
    if (!last) return
    reopened.current = true
    setSource({ kind: last.kind, url: last.url, label: last.label })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, source])
  const [query, setQuery] = useState('')
  const shownItems = fold(query) ? items.filter((i) => fold(i.label).includes(fold(query))) : items
  const recentItems = recent.flatMap((u) => items.filter((i) => i.url === u).slice(0, 1)).slice(0, recentShown)
  const isActive = (i: { kind: string; url: string }) => source.kind !== 'none' && source.kind === i.kind && source.url === i.url
  // Quem chega pela biblioteca traz só o endereço: o nome vem da lista.
  const sourceLabel = source.kind === 'none' ? '' : items.find(isActive)?.label ?? source.label

  // Track the last object URL we created from an uploaded .vrm so we can revoke
  // it (uploaded VRMs are tens of MB — without this each upload leaks until reload).
  const lastBlobUrlRef = useRef<string | null>(null)
  async function onPickVrm(file: File) {
    // No desktop o arquivo vai para a biblioteca: um blob: só existe nesta janela,
    // então o OBS não conseguiria abri-lo e a configuração se perderia ao fechar.
    if (IS_LOCAL) {
      try {
        const stored = (await upload3DModel(file)).outputs?.vrmUrl
        if (stored) {
          setSource({ kind: 'vrm', url: stored, label: file.name })
          return
        }
      } catch { /* motor indisponível: usa só nesta sessão */ }
    }
    if (lastBlobUrlRef.current) URL.revokeObjectURL(lastBlobUrlRef.current)
    const url = URL.createObjectURL(file)
    lastBlobUrlRef.current = url
    setSource({ kind: 'vrm', url, label: file.name })
  }
  useEffect(() => () => { if (lastBlobUrlRef.current) URL.revokeObjectURL(lastBlobUrlRef.current) }, [])

  // rigMode entra na conta porque sair do painel é quando a receita acabou de mudar.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const [edits, setEdits] = useState(0) // o link do OBS carrega a receita: refaz a cada ajuste
  const obsUrl = useMemo(() => obsPath(source.kind === 'none' ? null : source), [source, rigMode, edits])

  const running = status === 'running'

  // Enquadramento: vale na hora no Studio e vai na receita, para o OBS mostrar igual.
  const modelUrl = source.kind === 'none' ? '' : source.url
  // Versões salvas com nome: voltar a uma delas troca a receita e recarrega o personagem.
  const [reload, setReload] = useState(0)
  // Personagem que ganhou a cabeça inteira ao abrir: o painel aberto relê os pontos.
  const [wholes, setWholes] = useState(0)
  const [versions, setVersions] = useState<NamedRecipe[]>([])
  const [versionName, setVersionName] = useState('')
  const [versionNote, setVersionNote] = useState('')
  useEffect(() => { setVersions(listVersions(modelUrl)); setVersionNote('') }, [modelUrl])
  const [view, setView] = useState<AvatarView>(DEFAULT_VIEW)
  const [live, setLive] = useState<AvatarLive>(DEFAULT_LIVE)
  // Dentes, língua e íris: mudam a geometria, então o rosto é remontado (meio segundo depois do último ajuste).
  const [look, setLook] = useState<AvatarLook>({})
  const [lookNote, setLookNote] = useState('')
  const lookTimer = useRef<ReturnType<typeof setTimeout>>()
  const urlNow = useRef(modelUrl)
  urlNow.current = modelUrl
  // O ajuste que ainda espera o meio segundo, com o personagem a que pertence.
  const lookDue = useRef<{ url: string; look: AvatarLook } | null>(null)
  /** Grava o ajuste pendente na receita do personagem dele. Antes de remontar: quem saía da página ou trocava de
   * personagem durante a espera ou a remontagem (5 s num tabaxi) perdia o ajuste sem aviso. */
  const keepLook = useRef(async () => {
    const due = lookDue.current
    lookDue.current = null
    const r = due && await loadRecipe(due.url)
    if (!due || !r?.landmarks) return null
    const recipe = { ...r, look: due.look, savedAt: Date.now() }
    saveRecipe(due.url, recipe)
    return { url: due.url, before: r, recipe }
  }).current
  useEffect(() => () => { clearTimeout(lookTimer.current); void keepLook() }, [modelUrl, keepLook])
  const relook = (next: AvatarLook) => {
    setLook(next)
    lookDue.current = { url: modelUrl, look: next }
    clearTimeout(lookTimer.current)
    lookTimer.current = setTimeout(() => void (async () => {
      const kept = await keepLook()
      const a = avatarRef.current
      // Trocou de personagem no meio: gravado está, mas a remontagem não pode ir para o novo.
      if (!kept || !a || urlNow.current !== kept.url) return
      setLookNote('Remontando o rosto…')
      try {
        await a.buildFaceRig(kept.recipe)
        setLookNote('')
        setEdits((n) => n + 1)
      } catch {
        saveRecipe(kept.url, kept.before, undefined, false)
        setLookNote('Não consegui remontar o rosto com esse ajuste. Nada foi gravado.')
      }
    })(), 500)
  }
  useEffect(() => {
    let stale = false
    setView(DEFAULT_VIEW)
    setLive(DEFAULT_LIVE)
    void loadRecipe(modelUrl).then((r) => {
      if (stale) return
      if (r?.view) setView(r.view)
      if (r?.live) setLive(r.live)
      setLook(r?.look ?? {})
    })
    return () => { stale = true }
  }, [modelUrl, reload])
  // Rosto já montado? Sem isso o aviso de "o rosto não se mexe" ficava na tela para todo personagem.
  const [faceSet, setFaceSet] = useState(true)
  useEffect(() => {
    let stale = false
    const timers: ReturnType<typeof setTimeout>[] = []
    void loadRecipe(modelUrl).then((r) => {
      if (stale) return
      setFaceSet(!!r?.landmarks)
      // Arquivo exportado daqui traz o rosto dentro, sem receita: vale o que o modelo carregado tem.
      // ponytail: duas olhadas com hora marcada, porque a tela não avisa quando o modelo termina de carregar; trocar por um aviso do AvatarCanvas se falhar em arquivo grande.
      if (!r?.landmarks) for (const ms of [1500, 6000]) timers.push(setTimeout(() => { if (!stale && avatarRef.current?.hasArkitMorphs()) setFaceSet(true) }, ms))
    })
    return () => { stale = true; timers.forEach(clearTimeout) }
  }, [modelUrl, reload, edits, rigMode])
  // Desfazer: quantos passos há guardados para este personagem (muda a cada ajuste).
  const [undos, setUndos] = useState(0)
  const [redos, setRedos] = useState(0)
  useEffect(() => { setUndos(undoCount(modelUrl)); setRedos(redoCount(modelUrl)) }, [modelUrl, reload, edits, rigMode])
  // Versão apagada ou substituída: fica à mão para voltar até a próxima ação nas versões.
  const [versionBack, setVersionBack] = useState<NamedRecipe | null>(null)
  useEffect(() => setVersionBack(null), [modelUrl])
  const keepAll = (v: AvatarView, l: AvatarLive) =>
    void saveView(modelUrl, v, { ...DEFAULT_RECIPE, hair: modelUrl === MODEL_HEAD }, l).then(() => setEdits((n) => n + 1))
  const frame = (next: AvatarView, keep = false) => {
    setView(next)
    avatarRef.current?.setView(next)
    if (keep) keepAll(next, live)
  }
  const tune = (next: AvatarLive, keep = false) => {
    setLive(next)
    avatarRef.current?.setLive(next)
    if (keep) keepAll(view, next)
  }
  // Roda do mouse aproxima, arrastar move: o mesmo enquadramento dos controles, guardado ao soltar.
  const drag = useRef<{ x: number; y: number; view: AvatarView } | null>(null)
  const wheelSave = useRef<ReturnType<typeof setTimeout>>()
  const stage = useRef<HTMLDivElement>(null)
  // O botão do rosto fica lá embaixo: ao abrir o modo de rosto, o personagem volta para a vista, senão os cliques caem fora dele.
  useEffect(() => { if (rigMode) stage.current?.scrollIntoView({ block: 'center' }) }, [rigMode])
  const latest = useRef({ view, live, frame })
  latest.current = { view, live, frame }
  useEffect(() => {
    const el = stage.current
    if (!el || rigMode || !modelUrl) return
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const v = latest.current.view
      const next = { ...v, zoom: clamp(v.zoom * Math.exp(-e.deltaY * 0.001), 0.4, 2.5) }
      latest.current.frame(next)
      clearTimeout(wheelSave.current)
      wheelSave.current = setTimeout(() => latest.current.frame(latest.current.view, true), 400)
    }
    const down = (e: PointerEvent) => { if ((e.target as Element).closest('button')) return; drag.current = { x: e.clientX, y: e.clientY, view: latest.current.view }; el.setPointerCapture(e.pointerId) }
    const move = (e: PointerEvent) => {
      const d = drag.current
      if (!d) return
      const half = el.clientHeight / 2
      latest.current.frame({ ...d.view, x: clamp(d.view.x + (e.clientX - d.x) / half / (el.clientWidth / el.clientHeight), -1, 1), y: clamp(d.view.y - (e.clientY - d.y) / half, -1, 1) })
    }
    const up = () => { if (drag.current) latest.current.frame(latest.current.view, true); drag.current = null }
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    return () => {
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
    }
  }, [rigMode, modelUrl])
  const bgInput = useRef<HTMLInputElement>(null)
  const [bgError, setBgError] = useState(false)
  /** Imagem de fundo enviada: reduzida a 1920 px, com a maior qualidade que cabe na receita (ver parseLive). */
  async function onPickBackground(file: File) {
    setBgError(false)
    const bitmap = await createImageBitmap(file)
    const k = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * k)
    canvas.height = Math.round(bitmap.height * k)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.92, 0.85, 0.75, 0.6, 0.4, 0.2]) {
      const bg = canvas.toDataURL('image/jpeg', quality)
      if (bg.length < 900_000) return tune({ ...live, bg }, true)
    }
    throw new Error('imagem grande demais')
  }

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-6">
        <h1 className="text-2xl font-bold text-white">{t('studio.title')}</h1>
        <p className="mt-1 text-sm text-slate-400">{t('studio.subtitle')}</p>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Avatar viewport */}
        <div className="lg:col-span-2">
          <div ref={stage} className={`relative h-[28rem] overflow-hidden rounded-2xl border border-white/10 bg-slate-900 ${rigMode ? 'lg:sticky lg:top-0 lg:z-10' : modelUrl ? 'cursor-grab touch-none' : ''}`}>
            <AvatarCanvas
              key={reload}
              ref={avatarRef}
              modelUrl={source.kind === 'none' ? undefined : source.url}
              modelKind={source.kind === 'none' ? undefined : source.kind}
              interactive={rigMode}
              onWhole={() => { setEdits((n) => n + 1); setWholes((n) => n + 1) }}
            />

            {rigMode && (
              <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
                <span className="rounded-full bg-black/60 px-3 py-1 text-xs text-slate-200">
                  Arraste para girar · clique para marcar os pontos
                </span>
              </div>
            )}

            {!rigMode && (undos > 0 || redos > 0) && (
              <div className="absolute right-3 top-3 z-10 flex gap-2">
                {([['Desfazer', undos, undoRecipe, Undo2, 'Volta a última mudança feita neste personagem (rosto, cores, olhos, boca, fundo ou enquadramento).'],
                  ['Refazer', redos, redoRecipe, Redo2, 'Traz de volta a mudança que você acabou de desfazer.']] as const).map(([label, count, run, Icon, title]) => count > 0 && (
                  <button
                    key={label} type="button" title={title}
                    onClick={() => {
                      const step = stepRecipe(modelUrl, run)
                      if (!step) return
                      if (step.view) frame(step.view)
                      else setReload((n) => n + 1)
                      setEdits((n) => n + 1)
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1 text-xs font-medium text-slate-100 hover:bg-black/80"
                  >
                    <Icon className="h-3.5 w-3.5" /> {label}
                  </button>
                ))}
              </div>
            )}

            {/* Webcam preview */}
            <div className={`absolute bottom-3 right-3 w-32 overflow-hidden rounded-lg border border-white/20 bg-black/60 ${running ? '' : 'hidden'}`}>
              <video
                ref={videoRef}
                className="h-auto w-full -scale-x-100"
                playsInline
                muted
              />
            </div>

            {/* Status pill */}
            <div className="absolute left-3 top-3">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                  running
                    ? faceSeen ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                    : 'bg-slate-500/20 text-slate-300'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    running ? (faceSeen ? 'bg-emerald-400' : 'bg-amber-400') : 'bg-slate-400'
                  }`}
                />
                {status === 'loading'
                  ? t('studio.loadingModel')
                  : running
                    ? faceSeen ? t('studio.tracking') : 'Câmera ligada, nenhum rosto à vista'
                    : t('studio.notTracking')}
              </span>
            </div>
          </div>

          {error && (
            <p className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">
              {t('studio.cameraError')}
            </p>
          )}

          {/* Ajustes do personagem: aqui embaixo, para a coluna ao lado ficar curta e o botão do OBS à vista. */}
          {!rigMode && modelUrl && (
          <div className="mt-4 grid items-start gap-4 md:grid-cols-2">
          {modelUrl && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">Enquadramento</p>
                <button type="button" onClick={() => frame(DEFAULT_VIEW, true)} className="text-xs text-slate-400 hover:text-white">
                  Centralizar
                </button>
              </div>
              {([['zoom', 'Aproximar', 0.4, 2.5], ['x', 'Esquerda / direita', -VIEW_REACH, VIEW_REACH], ['y', 'Baixo / cima', -VIEW_REACH, VIEW_REACH], ['turn', 'Girar o personagem inteiro', -VIEW_TURN, VIEW_TURN], ['body', 'Girar só o corpo', -VIEW_BODY, VIEW_BODY]] as const).map(([key, label, min, max]) => (
                <label key={key} className="mt-1 block text-xs text-slate-300">
                  {label} <span className="text-slate-500">{key === 'turn' || key === 'body' ? `${Math.round(view[key] ?? 0)}°` : `${Math.round((key === 'zoom' ? view.zoom : view[key] / VIEW_REACH) * 100)}%`}</span>
                  <input
                    type="range" min={min} max={max} step={key === 'turn' || key === 'body' ? 1 : 0.01} value={view[key] ?? 0} className="w-full"
                    onChange={(e) => frame({ ...view, [key]: Number(e.target.value) })}
                    onPointerUp={() => frame(view, true)}
                    onKeyUp={() => frame(view, true)}
                  />
                </label>
              ))}
              <p className="mt-1 text-[11px] text-slate-500">Também com o mouse sobre o personagem: a roda aproxima, arrastar move. "Girar o personagem inteiro" vira a cabeça junto; "Girar só o corpo" acerta os ombros e deixa o rosto onde está. O OBS mostra igual.</p>
            </div>
          )}

          {modelUrl && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">Olhos e boca</p>
                <button type="button" onClick={() => tune({ ...DEFAULT_LIVE, bg: live.bg }, true)} className="text-xs text-slate-400 hover:text-white">
                  Padrão
                </button>
              </div>
              {([['blink', 'Fechar dos olhos', 0.5, 2], ['jaw', 'Abertura da boca', 0.5, 2], ['expr', 'Força das expressões', 0.5, 2.5], ['shine', 'Brilho dos olhos', 0, 2]] as const).map(([key, label, min, max]) => (
                <label key={key} className="mt-1 block text-xs text-slate-300">
                  {label} <span className="text-slate-500">{Math.round(live[key] * 100)}%</span>
                  <input
                    type="range" min={min} max={max} step={0.05} value={live[key]} className="w-full"
                    onChange={(e) => tune({ ...live, [key]: Number(e.target.value) })}
                    onPointerUp={() => tune(live, true)}
                    onKeyUp={() => tune(live, true)}
                  />
                </label>
              ))}
              <label className="block text-xs text-slate-300">
                Língua ao abrir bem a boca <span className="text-slate-500">{Math.round((live.tongue ?? 0) * 100)}%</span>
                <input
                  type="range" min={0} max={1} step={0.05} value={live.tongue ?? 0} className="w-full"
                  onChange={(e) => tune({ ...live, tongue: Number(e.target.value) })}
                  onPointerUp={() => tune(live, true)}
                  onKeyUp={() => tune(live, true)}
                />
              </label>
              <label className="mt-1 flex items-center gap-2 text-xs text-slate-300">
                Cor do brilho
                <input
                  type="color" value={live.shineColor ?? '#ffffff'} className="h-6 w-10 bg-transparent"
                  onChange={(e) => tune({ ...live, shineColor: e.target.value })}
                  onBlur={() => tune(live, true)}
                />
                {live.shineColor && (
                  <button type="button" onClick={() => tune({ ...live, shineColor: undefined }, true)} className="text-slate-400 hover:text-white">
                    branco
                  </button>
                )}
              </label>
              <p className="mt-1 text-[11px] text-slate-500">Vale na hora e fica guardado com o personagem. O OBS mostra igual.</p>
            </div>
          )}

          {modelUrl && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">Fundo</p>
              <label className="mt-2 block text-xs text-slate-300">
                O que aparece atrás do personagem
                <select
                  value={live.bg ? (live.bg in BACKGROUNDS ? live.bg : 'imagem') : ''}
                  onChange={(e) => (e.target.value === 'imagem' || e.target.value === 'trocar' ? bgInput.current?.click() : tune({ ...live, bg: e.target.value || undefined }, true))}
                  className="mt-1 w-full rounded-lg border border-white/10 bg-slate-800 px-2 py-1.5 text-sm text-slate-200"
                >
                  <option value="">Sem fundo (transparente no OBS)</option>
                  {Object.entries(BACKGROUNDS).map(([id, b]) => <option key={id} value={id}>{b.label}</option>)}
                  <option value="imagem">{live.bg && !(live.bg in BACKGROUNDS) ? 'Sua imagem' : 'Enviar imagem…'}</option>
                  {live.bg && !(live.bg in BACKGROUNDS) && <option value="trocar">Trocar imagem…</option>}
                </select>
              </label>
              <input
                ref={bgInput} type="file" accept="image/*" className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) void onPickBackground(file).catch(() => setBgError(true))
                }}
              />
              {bgError && <p role="alert" className="mt-1 text-[11px] text-red-300">Não consegui abrir essa imagem. Tente em JPG ou PNG.</p>}
              <p className="mt-1 text-[11px] text-slate-500">Sem fundo, o OBS mostra só o personagem sobre a sua cena. Fica guardado com o personagem.</p>
            </div>
          )}

          {modelUrl && faceSet && modelUrl !== MODEL_HEAD && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">Dentes, língua e íris</p>
              <LookFields look={look} onChange={relook} />
              <p className="mt-2 text-[11px] text-slate-500" role="status">
                {lookNote || 'O rosto é remontado sozinho a cada ajuste, sem mexer nos pontos. Fica guardado e o OBS mostra igual.'}
              </p>
            </div>
          )}

          {modelUrl && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <p className="mb-2 text-xs font-medium uppercase tracking-wider text-slate-500">Versões salvas</p>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  const old = versions.find((v) => v.name === versionName.trim().slice(0, 60)) ?? null
                  void keepVersion(modelUrl, versionName).then((done) => {
                    setVersionBack(done ? old : null)
                    setVersionNote(done ? `"${versionName.trim()}" ${old ? 'substituída' : 'salva'}.` : 'Não deu para salvar: dê um nome e configure o personagem antes (ou falta espaço).')
                    if (done) setVersionName('')
                    setVersions(listVersions(modelUrl))
                  })
                }}
              >
                <input
                  value={versionName} onChange={(e) => setVersionName(e.target.value)} maxLength={60} placeholder="Nome desta versão" aria-label="Nome desta versão"
                  className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-800 px-2 py-1.5 text-sm text-slate-200 placeholder:text-slate-500"
                />
                <button type="submit" disabled={!versionName.trim()} className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">
                  Salvar
                </button>
              </form>
              {versions.map((v) => (
                <div key={v.name} className="mt-2 flex items-center gap-2 text-sm text-slate-200">
                  <span className="min-w-0 flex-1 truncate">{v.name}</span>
                  <button
                    type="button" className="text-xs text-brand-200 hover:text-white"
                    onClick={() => { if (restoreVersion(modelUrl, v.name)) { setReload((n) => n + 1); setEdits((n) => n + 1); setVersionNote(`Usando "${v.name}".`) } }}
                  >
                    Usar
                  </button>
                  <button
                    type="button" className="text-xs text-slate-400 hover:text-red-300" aria-label={`Apagar a versão ${v.name}`}
                    onClick={() => { dropVersion(modelUrl, v.name); setVersions(listVersions(modelUrl)); setVersionBack(v); setVersionNote(`"${v.name}" apagada.`) }}
                  >
                    Apagar
                  </button>
                </div>
              ))}
              <p className="mt-2 text-[11px] text-slate-500" role="status">
                {versionNote || 'Guarda tudo deste personagem (rosto, cores, olhos, boca, fundo e enquadramento) para voltar depois.'}
                {versionBack && (
                  <button
                    type="button" className="ml-2 font-semibold text-brand-200 hover:text-white"
                    onClick={() => { putVersion(modelUrl, versionBack); setVersions(listVersions(modelUrl)); setVersionNote(`"${versionBack.name}" voltou como era.`); setVersionBack(null) }}
                  >
                    Voltar "{versionBack.name}"
                  </button>
                )}
              </p>
            </div>
          )}
          </div>
          )}
        </div>

        {/* Controls */}
        <div className="flex flex-col gap-4">
          {rigMode ? (
            <FaceRigPanel
              key={wholes}
              avatar={avatarRef}
              modelUrl={source.kind === 'none' ? '' : source.url}
              auto={searchParams.get('rig') === '1'}
              onClose={() => setRigMode(false)}
              // Quem veio da biblioteca ou da geração (rig=1 no endereço) volta para lá; senão, para o Estúdio.
              onBack={() => (searchParams.get('rig') === '1' ? navigate(-1) : setRigMode(false))}
              onCancel={() => { setRigMode(false); setReload((n) => n + 1); setEdits((n) => n + 1) }}
              onBuilt={() => {}}
            />
          ) : (
          <>
          {/* Camera */}
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            {running ? (
              <button
                type="button"
                onClick={stop}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:bg-white/5"
              >
                <CameraOff className="h-4 w-4" />
                {t('studio.stopCamera')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void start()}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-500"
              >
                <Camera className="h-4 w-4" />
                {t('studio.startCamera')}
              </button>
            )}
            {running && (
              <button
                type="button"
                onClick={calibrate}
                disabled={calibrating || !faceSeen}
                className={`mt-2 flex w-full items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition disabled:opacity-60 ${
                  calibrated
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                    : 'border-white/10 text-slate-200 hover:bg-white/5'
                }`}
              >
                {calibrating ? (
                  <>
                    <ScanFace className="h-4 w-4 animate-pulse" />
                    {t('studio.calibrating')}
                  </>
                ) : calibrated ? (
                  <>
                    <Check className="h-4 w-4" />
                    {t('studio.recalibrate')}
                  </>
                ) : (
                  <>
                    <ScanFace className="h-4 w-4" />
                    {t('studio.calibrate')}
                  </>
                )}
              </button>
            )}
            {running && calibrated && !calibrating && (
              <button type="button" onClick={resetCalibration} className="mt-1 w-full text-center text-[11px] text-slate-400 hover:text-white">
                Desfazer calibração
              </button>
            )}
            {cameras.length > 1 && (
              <label className="mt-2 block text-xs text-slate-300">
                Câmera
                <select
                  value={cameraId} onChange={(e) => chooseCamera(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-white/10 bg-slate-800 px-2 py-1.5 text-sm text-slate-200"
                >
                  {cameras.map((c, n) => <option key={c.deviceId} value={c.deviceId}>{c.label || `Câmera ${n + 1}`}</option>)}
                </select>
              </label>
            )}
            {running && !faceSeen ? (
              <p role="alert" className="mt-2 rounded-lg bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-300">
                A câmera está ligada, mas não vejo um rosto. Confira no quadrinho se é a câmera certa{cameras.length > 1 ? ' (dá para trocar acima)' : ''}, se a tampa está aberta e se outro programa não está usando.
              </p>
            ) : (
              <p className="mt-2 text-center text-[11px] text-slate-500">
                {running ? t('studio.calibrateHint') : IS_LOCAL ? 'A câmera só é lida neste computador. A sua imagem não é enviada nem gravada.' : t('studio.permissionHint')}
              </p>
            )}
          </div>

          </>
          )}
          {/* No modo de rosto só se esconde: desmontar tiraria o personagem do ar. */}
          <div className={rigMode ? 'hidden' : ''}>
            <BroadcastCard
              obsPath={obsUrl} hasBackground={!!live.bg} sink={streamRef} source={source.kind === 'none' ? null : source} label={sourceLabel}
              version={`${reload} ${edits} ${rigMode}`} cameraOn={running} faceSeen={faceSeen} onNeedCamera={() => void start()}
            />
          </div>
          {!rigMode && (
          <>
          {/* Avatar source */}
          <div className="order-first rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <button
              type="button" aria-expanded={listOpen} onClick={() => setListOpen((o) => !o)}
              className="flex w-full items-center justify-between gap-2 text-left text-xs font-medium uppercase tracking-wider text-slate-500 hover:text-slate-300"
            >
              <span className="truncate">
                {t('studio.source')}
                {!listOpen && source.kind !== 'none' && <span className="ml-2 normal-case tracking-normal text-slate-300">{sourceLabel}</span>}
              </span>
              <span aria-hidden>{listOpen ? '▾' : '▸'}</span>
            </button>

            {recentItems.length > 0 && (
              <div className="mt-3 rounded-lg border border-white/10 bg-slate-900/40 p-2">
                <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500">
                  <span>Usados recentemente</span>
                  <label className="flex items-center gap-1">
                    Mostrar
                    <select
                      value={recentShown} aria-label="Quantos usados recentemente mostrar"
                      onChange={(e) => { setRecentShown(Number(e.target.value)); try { localStorage.setItem(RECENT_SHOWN, e.target.value) } catch { /* só nesta sessão */ } }}
                      className="rounded border border-white/10 bg-slate-800 px-1 py-0.5 text-slate-200"
                    >
                      {[5, 10, 20].map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </label>
                </div>
                <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                  {recentItems.map((i) => (
                    <SourceButton key={i.url} active={isActive(i)} label={i.label} tag={i.made ? 'Seu' : 'Pronto'} onClick={() => setSource({ kind: i.kind, url: i.url, label: i.label })} />
                  ))}
                </div>
              </div>
            )}

            {/* Rolagem própria: a lista cresce sem empurrar os botões de baixo para fora da tela. */}
            {listOpen && items.length > 8 && (
              <input
                type="search" value={query} onChange={(e) => setQuery(e.target.value)}
                placeholder={`Buscar entre ${items.length} personagens`} aria-label="Buscar personagem pelo nome"
                className="mt-3 w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-1.5 text-sm text-slate-200 placeholder:text-slate-500"
              />
            )}
            <div className={listOpen ? 'mt-3 max-h-72 space-y-2 overflow-y-auto pr-1' : 'hidden'}>
              {fold(query) ? shownItems.length === 0 && <p className="text-sm text-slate-400">Nenhum personagem com esse nome.</p> : (
                <SourceButton
                  active={source.kind === 'none'}
                  label={t('studio.sourceNone')}
                  tag="Pronto"
                  onClick={() => setSource({ kind: 'none' })}
                />
              )}
              {shownItems.map((i) => (
                <SourceButton key={i.url} active={isActive(i)} label={i.label} tag={i.made ? 'Seu' : 'Pronto'} onClick={() => setSource({ kind: i.kind, url: i.url, label: i.label })} />
              ))}

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-sm transition ${
                  source.kind === 'vrm' && !items.some(isActive)
                    ? 'border-brand-500/50 bg-brand-600/15 text-brand-100'
                    : 'border-white/10 bg-slate-800/40 text-slate-200 hover:bg-slate-800/70'
                }`}
              >
                <Upload className="h-4 w-4" />
                {source.kind === 'vrm' && !items.some(isActive) ? source.label : t('studio.uploadVrm')}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".vrm"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void onPickVrm(file)
                }}
              />
            </div>

            {/* Ajustes dos personagens de fábrica: fora da lista, para aparecerem com ela recolhida. */}
            {/* Cabeça humana do ICT-FaceKit, com as expressões de fábrica: não passa pelo rig. */}
            {source.kind === 'glb' && source.url === MODEL_HEAD && (
              <div className="mt-3"><ModelHeadPanel key={reload} avatar={avatarRef} modelUrl={MODEL_HEAD} onChange={() => setEdits((n) => n + 1)} /></div>
            )}
            {source.kind === 'glb' && CREATURES.some(([, url]) => url === source.url) && (
              <div className="mt-3"><CreatureTint key={`${source.url} ${reload}`} avatar={avatarRef} modelUrl={source.url} onChange={() => setEdits((n) => n + 1)} /></div>
            )}

            {source.kind !== 'none' && (
              <button
                type="button"
                onClick={() => { stop(); setRigMode(true) }}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-brand-500/40 bg-brand-600/15 px-4 py-2 text-sm font-semibold text-brand-100 transition hover:bg-brand-600/25"
              >
                <ScanFace className="h-4 w-4" />
                Configurar expressões faciais
              </button>
            )}

            {source.kind === 'glb' && source.url !== MODEL_HEAD && !faceSet && (
              <div className="mt-3 flex items-start gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-300">
                <Info className="mt-0.5 h-3 w-3 shrink-0" />
                <span>{t('studio.blendshapeNote')}</span>
              </div>
            )}
          </div>

          </>
          )}
        </div>
      </div>
    </div>
  )
}

function SourceButton({
  active,
  label,
  tag,
  onClick,
}: {
  active: boolean
  label: string
  tag: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-2 truncate rounded-lg border px-3 py-2 text-left text-sm transition ${
        active
          ? 'border-brand-500/50 bg-brand-600/15 text-brand-100'
          : 'border-white/10 bg-slate-800/40 text-slate-200 hover:bg-slate-800/70'
      }`}
    >
      <span className="min-w-0 flex-1 truncate" title={label}>{label}</span>
      {/* "Seu": gerado ou enviado por você. "Pronto": já vem com o app. */}
      <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${tag === 'Seu' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-sky-500/15 text-sky-300'}`}>{tag}</span>
    </button>
  )
}
