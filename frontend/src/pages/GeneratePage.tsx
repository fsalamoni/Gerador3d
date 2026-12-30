/**
 * GeneratePage — text→3D and image→3D generation with live job progress.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Type, Image as ImageIcon, Sparkles, Upload, ArrowRight, Settings, Wrench, Cpu } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useCatalogModels } from '../lib/model-catalog'
import { resolveTaskModel, startGeneration } from '../lib/generation-client'
import { subscribeJobs } from '../lib/jobs-store'
import { useJobPolling } from '../lib/job-poller'
import { IS_LOCAL } from '../lib/runtime'
import { shouldersUp } from '../lib/shoulder-crop'
import { useLocalReadiness } from '../lib/use-local-readiness'
import type { GenerationJob, ModelOption } from '../lib/firestore-types'
import type { TaskKey } from '../lib/tasks-3d'
import ModelViewer from '../components/ModelViewer'

type Mode = 'text' | 'image'

export default function GeneratePage() {
  const { t } = useTranslation()
  const catalog = useCatalogModels()

  const [mode, setMode] = useState<Mode>('image')
  const [prompt, setPrompt] = useState('')
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null)
  // Recorte dos ombros para cima da imagem escolhida (`null`: já é assim ou não achou rosto).
  const [bust, setBust] = useState<string | null>(null)
  // Desligado de saída: medido em 14 pares, o recorte ganha em uns e perde em outros (pescador, macaco de desenho).
  const [onlyBust, setOnlyBust] = useState(false)
  const bustJob = useRef<Promise<string | null>>(Promise.resolve(null))
  // Optional extra angle images (multi-view): [back, left, right].
  const [extraImages, setExtraImages] = useState<(string | null)[]>([null, null, null])
  const [pendingSlot, setPendingSlot] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [genError, setGenError] = useState<string | null>(null)
  const [activeJob, setActiveJob] = useState<GenerationJob | null>(null)
  const [modelId, setModelId] = useState<string>('')
  // Quality preset (local mode) → marching-cubes resolution.
  const [quality, setQuality] = useState<256 | 384 | 512>(384)
  const [withColor, setWithColor] = useState(true)

  const task: TaskKey = mode === 'text' ? 'text_to_3d' : 'image_to_3d'

  // Desktop app: know whether the local generation engine is installed.
  const diag = useLocalReadiness(IS_LOCAL ? 4000 : 0)
  const genReady = !IS_LOCAL || Boolean(diag?.generation.ready)

  // Active generation backend + whether a better installable one is recommended.
  const activeBackend = diag?.backend ?? 'triposr'
  // A cor (Hunyuan3D-Paint 2.0) só existe para os Hunyuan3D-2 de forma.
  const canColor = activeBackend === 'hunyuan-mini' || activeBackend === 'hunyuan-mini-mv'
  const backendLabel =
    diag?.generation.catalog?.[activeBackend]?.label ?? activeBackend
  const recommended = diag?.generation.recommendedBackend
  const recommendLabel = recommended
    ? (diag?.generation.catalog?.[recommended]?.label ?? recommended)
    : ''
  const suggestUpgrade =
    IS_LOCAL && genReady && recommended && recommended !== activeBackend

  useEffect(() => {
    void resolveTaskModel(task).then(setModelId)
  }, [task])

  const model = useMemo<ModelOption | undefined>(
    () => catalog.find((m) => m.id === modelId),
    [catalog, modelId],
  )

  // Follow the active job's progress.
  useEffect(() => {
    if (!activeJob) return
    const unsub = subscribeJobs((jobs) => {
      const updated = jobs.find((j) => j.id === activeJob.id)
      if (updated) setActiveJob(updated)
    })
    return unsub
  }, [activeJob?.id])

  // Drive the server-side poll so the proxy actually advances the job.
  useJobPolling(activeJob ? [activeJob] : [])

  const fileInputRef = useRef<HTMLInputElement>(null)
  const extraInputRef = useRef<HTMLInputElement>(null)

  function onPickImage(file: File) {
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result)
      setImageDataUrl(url)
      setBust(null)
      const job = shouldersUp(url)
      bustJob.current = job
      void job.then((b) => bustJob.current === job && setBust(b))
    }
    reader.readAsDataURL(file)
  }

  function onPickExtra(slot: number, file: File) {
    const reader = new FileReader()
    reader.onload = () =>
      setExtraImages((prev) => {
        const next = [...prev]
        next[slot] = String(reader.result)
        return next
      })
    reader.readAsDataURL(file)
  }

  const EXTRA_LABELS = ['Costas', 'Lado esq.', 'Lado dir.']

  // As fotos extras são da figura inteira: com elas, a da frente também vai inteira.
  const canCrop = onlyBust && !extraImages.some(Boolean)

  async function handleGenerate() {
    if (!IS_LOCAL && !model) return // cloud needs a catalog model; local doesn't
    setBusy(true)
    setGenError(null)
    try {
      const cropped = mode === 'image' && canCrop ? await bustJob.current : null
      const jobId = await startGeneration({
        task,
        prompt: mode === 'text' ? prompt : undefined,
        imageDataUrl: mode === 'image' ? cropped ?? imageDataUrl ?? undefined : undefined,
        imageDataUrls:
          mode === 'image'
            ? extraImages.filter((x): x is string => Boolean(x))
            : undefined,
        extra: IS_LOCAL
          ? {
              mcResolution: quality,
              texture: withColor && canColor && mode === 'image',
              // Mesma ordem do filtro acima: o lado de cada foto extra que foi enviada.
              imageSides: ['back', 'left', 'right'].filter((_, i) => extraImages[i]),
            }
          : undefined,
      })
      setActiveJob({
        id: jobId,
        uid: '',
        task: task === 'text_to_3d' ? 'text-to-3d' : 'image-to-3d',
        providerId: IS_LOCAL ? 'local' : (model?.providerId ?? ''),
        modelId: model?.id ?? 'local',
        status: 'pending',
        progress: 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
    } catch (e) {
      // Sem isto o usuário clicava em "Gerar" e nada acontecia (erro só no console):
      // chave de provedor faltando, worker fora do ar, provider não configurado, etc.
      setGenError(e instanceof Error ? e.message : 'Falha ao iniciar a geração.')
    } finally {
      setBusy(false)
    }
  }

  const canGenerate =
    (IS_LOCAL ? genReady : Boolean(model)) &&
    (mode === 'text' ? prompt.trim().length > 0 : Boolean(imageDataUrl))

  return (
    <div className="mx-auto max-w-5xl">
      <header className="mb-6">
        <h1 className="text-2xl font-bold text-white">{t('generate.title')}</h1>
        <p className="mt-1 text-sm text-slate-400">{t('generate.subtitle')}</p>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Form */}
        <div className="space-y-4">
          {/* Mode tabs */}
          <div className="inline-flex rounded-xl border border-white/10 bg-white/5 p-1">
            <button
              type="button"
              onClick={() => setMode('image')}
              className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
                mode === 'image' ? 'bg-brand-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              <ImageIcon className="h-4 w-4" />
              {t('generate.tabImage')}
            </button>
            <button
              type="button"
              onClick={() => setMode('text')}
              className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
                mode === 'text' ? 'bg-brand-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Type className="h-4 w-4" />
              {t('generate.tabText')}
            </button>
          </div>

          {mode === 'text' ? (
            <div>
              <label className="mb-1 block text-sm text-slate-300">
                {t('generate.promptLabel')}
              </label>
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={5}
                placeholder={t('generate.promptPlaceholder')}
                className="w-full resize-none rounded-lg border border-white/10 bg-slate-800/60 px-3 py-2 text-sm text-white outline-none focus:border-brand-500"
              />
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-sm text-slate-300">
                {t('generate.imageLabel')}
              </label>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  const file = e.dataTransfer.files?.[0]
                  if (file && file.type.startsWith('image/')) onPickImage(file)
                }}
                className="flex w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-white/15 bg-slate-800/40 px-4 py-10 text-sm text-slate-400 transition hover:border-brand-500/50 hover:text-slate-200"
              >
                {imageDataUrl ? (
                  <>
                    <img
                      src={(canCrop && bust) || imageDataUrl}
                      alt="reference"
                      className="max-h-40 rounded-lg object-contain"
                    />
                    <span>{t('generate.changeImage')}</span>
                  </>
                ) : (
                  <>
                    <Upload className="h-6 w-6" />
                    <span>{t('generate.dropImage')}</span>
                  </>
                )}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) onPickImage(file)
                }}
              />

              {bust && !extraImages.some(Boolean) && (
                <label className="mt-3 flex cursor-pointer items-start gap-2 text-sm text-slate-300">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={onlyBust}
                    onChange={(e) => setOnlyBust(e.target.checked)}
                  />
                  <span>
                    Só dos ombros para cima
                    <span className="block text-[11px] text-slate-500">
                      O modelo inteiro vai para a cabeça: o rosto ganha forma e detalhe. Desmarque para gerar o corpo todo.
                    </span>
                  </span>
                </label>
              )}

              {/* Optional extra angles (multi-view) */}
              {imageDataUrl && (
                <div className="mt-3">
                  <p className="mb-1.5 text-[11px] text-slate-500">
                    Opcional: foto das costas. Com cor ligada, ela é aplicada nas costas do modelo
                    (objeto inteiro, mesma pose, câmera reta, luz parecida, sem marca d&apos;água). Se
                    o ângulo ficar em dúvida, a foto é ignorada. As de lado só valem no modelo
                    multi-imagem.
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {EXTRA_LABELS.map((label, i) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => { setPendingSlot(i); extraInputRef.current?.click() }}
                        className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-white/15 bg-slate-800/40 p-1 text-[10px] text-slate-400 transition hover:border-brand-500/50"
                      >
                        {extraImages[i] ? (
                          <img src={extraImages[i] as string} alt={label} className="h-full w-full rounded object-contain" />
                        ) : (
                          <>
                            <Upload className="h-4 w-4" />
                            <span>{label}</span>
                          </>
                        )}
                      </button>
                    ))}
                  </div>
                  <input
                    ref={extraInputRef}
                    type="file"
                    accept="image/png,image/jpeg"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file && pendingSlot !== null) onPickExtra(pendingSlot, file)
                      e.target.value = ''
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {/* Engine / model indicator */}
          {IS_LOCAL ? (
            genReady ? (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-slate-300">
                  <Cpu className="h-3.5 w-3.5 text-brand-300" />
                  Geração local · {backendLabel} (na sua GPU)
                  {diag?.generation.vramGb ? (
                    <span className="ml-auto text-slate-500">{diag.generation.vramGb} GB VRAM</span>
                  ) : null}
                </div>
                {suggestUpgrade && (
                  <Link
                    to="/app/setup"
                    className="flex items-center gap-1.5 rounded-lg border border-brand-500/30 bg-brand-600/10 px-3 py-1.5 text-[11px] text-brand-200 transition hover:bg-brand-600/20"
                  >
                    <Sparkles className="h-3 w-3" />
                    Sua GPU comporta {recommendLabel} (mais qualidade). Instalar na Configuração →
                  </Link>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                <span>A geração 3D ainda não está instalada neste PC.</span>
                <Link
                  to="/app/setup"
                  className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 px-2 py-1 font-medium text-amber-200"
                >
                  <Wrench className="h-3 w-3" />
                  Configurar
                </Link>
              </div>
            )
          ) : model ? (
            <div className="flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs">
              <span className="text-slate-400">{t('generate.modelUsed')}</span>
              <span className="font-medium text-slate-200">
                {model.label} · {model.provider}
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
              <span>{t('generate.noModelForTask')}</span>
              <Link
                to="/app/settings"
                className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 px-2 py-1 font-medium text-amber-200"
              >
                <Settings className="h-3 w-3" />
                {t('generate.configure')}
              </Link>
            </div>
          )}

          {IS_LOCAL && genReady && (
            <div>
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-500">
                Qualidade
              </label>
              <div className="inline-flex rounded-xl border border-white/10 bg-white/5 p-1">
                {([['Rápido', 256], ['Equilibrado', 384], ['Alto', 512]] as const).map(
                  ([label, res]) => (
                    <button
                      key={res}
                      type="button"
                      onClick={() => setQuality(res)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                        quality === res ? 'bg-brand-600 text-white' : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ),
                )}
              </div>
              <p className="mt-1 text-[11px] text-slate-500">
                Mais qualidade = mais detalhe, porém mais lento e mais VRAM.
              </p>
              {canColor && mode === 'image' && (
                <label className="mt-3 flex items-start gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={withColor}
                    onChange={(e) => setWithColor(e.target.checked)}
                  />
                  <span>
                    Pintar com as cores da imagem
                    <span className="block text-[11px] text-slate-500">
                      Cerca de 2 minutos a mais; funciona em placa de 8 GB. Na primeira vez baixa os
                      modelos de cor (cerca de 10 GB) e demora bem mais. Se a cor falhar, o modelo sai só com a forma.
                    </span>
                  </span>
                </label>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={handleGenerate}
            disabled={!canGenerate || busy}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-500 disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4" />
            {busy ? t('generate.generating') : t('generate.generate')}
          </button>
          {!canGenerate && !busy && (IS_LOCAL ? genReady : Boolean(model)) && (
            <p className="text-center text-[11px] text-slate-500">
              {mode === 'text' ? 'Escreva a descrição do personagem para gerar.' : 'Envie uma imagem do personagem para gerar.'}
            </p>
          )}
          {genError && (
            <p className="mt-2 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{genError}</p>
          )}
        </div>

        {/* Preview / progress */}
        <div className="flex flex-col">
          <div className="relative h-80 overflow-hidden rounded-2xl border border-white/10 bg-slate-900">
            {activeJob ? <ModelViewer url={activeJob.outputs?.glbUrl} /> : (
              <p className="flex h-full items-center justify-center p-6 text-center text-sm text-slate-400">
                O personagem aparece aqui quando ficar pronto. Depois, um clique leva para a câmera.
              </p>
            )}
            {activeJob && activeJob.status !== 'succeeded' && (
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/90 to-transparent p-4">
                <div className="mb-1 flex items-center justify-between text-xs text-slate-300">
                  <span>{t(`jobStatus.${activeJob.status}`)}</span>
                  <span>{activeJob.progress}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full bg-brand-500 transition-all"
                    style={{ width: `${activeJob.progress}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {activeJob?.status === 'failed' && (
            <p className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">
              {(activeJob.error as string) || 'A geração falhou.'}
            </p>
          )}

          {activeJob?.warning ? (
            <p className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
              {String(activeJob.warning)}
            </p>
          ) : null}
          {activeJob?.status === 'succeeded' && activeJob.fallback && (activeJob.fallback === 'missing' ? (
            <Link to="/app/setup" className="mt-2 inline-flex items-center justify-center rounded-lg border border-amber-400/40 px-4 py-2 text-sm font-medium text-amber-200 transition hover:bg-amber-500/10">
              Abrir a Configuração
            </Link>
          ) : (
            <button
              type="button"
              onClick={handleGenerate}
              disabled={!canGenerate || busy}
              className="mt-2 inline-flex items-center justify-center rounded-lg border border-amber-400/40 px-4 py-2 text-sm font-medium text-amber-200 transition hover:bg-amber-500/10 disabled:opacity-50"
            >
              Tentar de novo em alta qualidade
            </button>
          ))}

          {activeJob?.status === 'succeeded' && activeJob.outputs?.glbUrl && (
            <Link
              to={`/app/studio?model=${encodeURIComponent(activeJob.outputs.glbUrl)}&kind=glb&rig=1`}
              className="mt-3 inline-flex items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-500"
            >
              {t('generate.useLive')}
              <ArrowRight className="h-4 w-4" />
            </Link>
          )}
          {activeJob?.status === 'succeeded' && (
            <Link
              to="/app/library"
              className="mt-3 inline-flex items-center justify-center gap-2 rounded-lg border border-white/10 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:bg-white/5"
            >
              {t('generate.viewInLibrary')}
              <ArrowRight className="h-4 w-4" />
            </Link>
          )}
        </div>
      </div>
    </div>
  )
}
