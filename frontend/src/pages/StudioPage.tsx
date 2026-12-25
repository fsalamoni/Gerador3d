/**
 * StudioPage — live, in-browser avatar driven by the webcam (MediaPipe →
 * AvatarCanvas), with an avatar source selector and an OBS-capture link.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Camera,
  CameraOff,
  Upload,
  Video,
  ExternalLink,
  Info,
  ScanFace,
  Check,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import AvatarCanvas, { type AvatarCanvasHandle } from '../components/AvatarCanvas'
import FaceRigPanel from '../components/FaceRigPanel'
import ModelHeadPanel, { CreatureTint } from '../components/ModelHeadPanel'
import { useFaceTracking } from '../hooks/useFaceTracking'
import { subscribeJobs } from '../lib/jobs-store'
import { DEFAULT_RECIPE, DEFAULT_VIEW, loadRecipe, obsPath, saveView, type AvatarView } from '../lib/avatar-recipe'
import { upload3DModel } from '../lib/upload-service'
import { IS_LOCAL } from '../lib/runtime'
import type { GenerationJob } from '../lib/firestore-types'

/** Gerado por scripts/build-model-head.py; arquivo do próprio app, então o /obs também o abre. */
const MODEL_HEAD = '/models/rosto-modelo.glb'
// Criaturas esculpidas do zero (scripts/build-creature-heads.py): o rig de focinho monta ao abrir.
const CREATURES = [['Lobo', '/models/lobo.glb'], ['Dragão', '/models/dragao.glb'], ['Onça', '/models/onca.glb'], ['Águia', '/models/ave.glb']]

type Source =
  | { kind: 'none' }
  | { kind: 'vrm'; url: string; label: string }
  | { kind: 'glb'; url: string; label: string }

export default function StudioPage() {
  const { t } = useTranslation()
  const avatarRef = useRef<AvatarCanvasHandle>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const {
    videoRef,
    status,
    error,
    start,
    stop,
    calibrate,
    calibrating,
    calibrated,
  } = useFaceTracking((frame) => avatarRef.current?.applyFrame(frame))

  const [searchParams] = useSearchParams()
  const [source, setSource] = useState<Source>(() => {
    const m = searchParams.get('model')
    const k = searchParams.get('kind')
    if (m && (k === 'vrm' || k === 'glb')) return { kind: k, url: m, label: 'Da biblioteca' }
    return { kind: 'none' }
  })
  const [jobs, setJobs] = useState<GenerationJob[]>([])
  const [rigMode, setRigMode] = useState(false)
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
  }, [source])

  const generated = useMemo(
    () => jobs.filter((j) => j.status === 'succeeded' && (j.outputs?.glbUrl || j.outputs?.vrmUrl)),
    [jobs],
  )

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
  const [view, setView] = useState<AvatarView>(DEFAULT_VIEW)
  useEffect(() => {
    let stale = false
    setView(DEFAULT_VIEW)
    void loadRecipe(modelUrl).then((r) => { if (!stale && r?.view) setView(r.view) })
    return () => { stale = true }
  }, [modelUrl])
  const frame = (next: AvatarView, keep = false) => {
    setView(next)
    avatarRef.current?.setView(next)
    if (keep) void saveView(modelUrl, next, { ...DEFAULT_RECIPE, hair: modelUrl === MODEL_HEAD }).then(() => setEdits((n) => n + 1))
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
          <div className="relative h-[28rem] overflow-hidden rounded-2xl border border-white/10 bg-slate-900">
            <AvatarCanvas
              ref={avatarRef}
              modelUrl={source.kind === 'none' ? undefined : source.url}
              modelKind={source.kind === 'none' ? undefined : source.kind}
              interactive={rigMode}
            />

            {rigMode && (
              <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
                <span className="rounded-full bg-black/60 px-3 py-1 text-xs text-slate-200">
                  Arraste para girar · clique para marcar os pontos
                </span>
              </div>
            )}

            {/* Webcam preview */}
            <div className="absolute bottom-3 right-3 w-32 overflow-hidden rounded-lg border border-white/20 bg-black/60">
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
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-slate-500/20 text-slate-300'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    running ? 'bg-emerald-400' : 'bg-slate-400'
                  }`}
                />
                {status === 'loading'
                  ? t('studio.loadingModel')
                  : running
                    ? t('studio.tracking')
                    : t('studio.notTracking')}
              </span>
            </div>
          </div>

          {error && (
            <p className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">
              {t('studio.cameraError')}
            </p>
          )}
        </div>

        {/* Controls */}
        <div className="space-y-4">
          {rigMode ? (
            <FaceRigPanel
              avatar={avatarRef}
              modelUrl={source.kind === 'none' ? '' : source.url}
              onClose={() => setRigMode(false)}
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
                disabled={calibrating}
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
            <p className="mt-2 text-center text-[11px] text-slate-500">
              {running ? t('studio.calibrateHint') : t('studio.permissionHint')}
            </p>
          </div>

          {modelUrl && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">Enquadramento</p>
                <button type="button" onClick={() => frame(DEFAULT_VIEW, true)} className="text-xs text-slate-400 hover:text-white">
                  Centralizar
                </button>
              </div>
              {([['zoom', 'Aproximar', 0.4, 2.5], ['x', 'Esquerda / direita', -1, 1], ['y', 'Baixo / cima', -1, 1]] as const).map(([key, label, min, max]) => (
                <label key={key} className="mt-1 block text-xs text-slate-300">
                  {label}
                  <input
                    type="range" min={min} max={max} step={0.01} value={view[key]} className="w-full"
                    onChange={(e) => frame({ ...view, [key]: Number(e.target.value) })}
                    onPointerUp={() => frame(view, true)}
                    onKeyUp={() => frame(view, true)}
                  />
                </label>
              ))}
              <p className="mt-1 text-[11px] text-slate-500">O OBS mostra o mesmo enquadramento.</p>
            </div>
          )}

          {/* Avatar source */}
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <p className="mb-3 text-xs font-medium uppercase tracking-wider text-slate-500">
              {t('studio.source')}
            </p>

            <div className="space-y-2">
              <SourceButton
                active={source.kind === 'none'}
                label={t('studio.sourceNone')}
                onClick={() => setSource({ kind: 'none' })}
              />
              {/* Cabeça humana do ICT-FaceKit, com as expressões de fábrica: não passa pelo rig. */}
              <SourceButton
                active={source.kind === 'glb' && source.url === MODEL_HEAD}
                label="Rosto humano modelo"
                onClick={() => setSource({ kind: 'glb', url: MODEL_HEAD, label: 'Rosto humano modelo' })}
              />
              {source.kind === 'glb' && source.url === MODEL_HEAD && (
                <ModelHeadPanel avatar={avatarRef} modelUrl={MODEL_HEAD} onChange={() => setEdits((n) => n + 1)} />
              )}
              {CREATURES.map(([label, url]) => (
                <Fragment key={url}>
                  <SourceButton
                    label={label} active={source.kind === 'glb' && source.url === url}
                    onClick={() => setSource({ kind: 'glb', url, label })}
                  />
                  {source.kind === 'glb' && source.url === url && (
                    <CreatureTint avatar={avatarRef} modelUrl={url} onChange={() => setEdits((n) => n + 1)} />
                  )}
                </Fragment>
              ))}

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-sm transition ${
                  source.kind === 'vrm'
                    ? 'border-brand-500/50 bg-brand-600/15 text-brand-100'
                    : 'border-white/10 bg-slate-800/40 text-slate-200 hover:bg-slate-800/70'
                }`}
              >
                <Upload className="h-4 w-4" />
                {source.kind === 'vrm' ? source.label : t('studio.uploadVrm')}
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

              {generated.length > 0 && (
                <div className="pt-2">
                  <p className="mb-1.5 text-[11px] text-slate-500">
                    {t('studio.generatedModels')}
                  </p>
                  <div className="space-y-1.5">
                    {generated.map((job) => {
                      const url = job.outputs?.vrmUrl || job.outputs?.glbUrl || ''
                      const isVrm = Boolean(job.outputs?.vrmUrl) || url.toLowerCase().endsWith('.vrm')
                      return (
                        <SourceButton
                          key={job.id}
                          active={source.kind === (isVrm ? 'vrm' : 'glb') && source.url === url}
                          label={
                            (job.params?.prompt as string)?.slice(0, 28) ||
                            t(`capabilities.${job.task}`)
                          }
                          onClick={() =>
                            setSource({
                              kind: isVrm ? 'vrm' : 'glb',
                              url,
                              label: (job.params?.prompt as string) ?? job.id,
                            })
                          }
                        />
                      )
                    })}
                  </div>
                </div>
              )}
            </div>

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

            <div className="mt-3 flex items-start gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-300">
              <Info className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{t('studio.blendshapeNote')}</span>
            </div>
          </div>

          {/* OBS */}
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <a
              href={obsUrl}
              target="_blank"
              rel="noreferrer"
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600/20 px-4 py-2.5 text-sm font-semibold text-brand-100 transition hover:bg-brand-600/30"
            >
              <Video className="h-4 w-4" />
              {t('studio.openObs')}
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <p className="mt-2 text-[11px] text-slate-500">{t('studio.obsHint')}</p>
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
  onClick,
}: {
  active: boolean
  label: string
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
      <span className="truncate">{label}</span>
    </button>
  )
}
