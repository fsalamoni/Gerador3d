/**
 * LibraryPage — grid of generated 3D models with live status + 3D preview.
 */
import { useEffect, useState, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Download, Sparkles, Video, UploadCloud, Trash2, Pencil, SlidersHorizontal, Undo2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { subscribeJobs, deleteJob, jobName, renameJob, fold, listTrash, restoreJob, TRASH_DAYS } from '../lib/jobs-store'
import { IS_LOCAL } from '../lib/runtime'
import { loadRecipe } from '../lib/avatar-recipe'
import { useJobPolling } from '../lib/job-poller'
import type { GenerationJob } from '../lib/firestore-types'
import ModelViewer from '../components/ModelViewer'
import { upload3DModel } from '../lib/upload-service'

const STATUS_STYLES: Record<string, string> = {
  pending: 'bg-slate-500/20 text-slate-300',
  in_progress: 'bg-amber-500/20 text-amber-300',
  succeeded: 'bg-emerald-500/20 text-emerald-300',
  failed: 'bg-red-500/20 text-red-300',
  canceled: 'bg-slate-500/20 text-slate-400',
}

const when = (t: string | number) => {
  const d = new Date(t)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
}

/** Data e hora de criação e da última mudança salva no rosto (a receita), quando houver. */
function Stamp({ created, url }: { created?: string; url?: string }) {
  const [saved, setSaved] = useState(0)
  useEffect(() => {
    let on = true
    if (url) void loadRecipe(url).then((r) => { const t = r?.savedAt ?? 0
      // Quem entrou na biblioteca já com receita tem revisão anterior à criação: só a criação aparece.
      if (on) setSaved(t > new Date(created ?? 0).getTime() ? t : 0)
    })
    return () => { on = false }
  }, [url])
  const made = created ? when(created) : ''
  if (!made && !saved) return null
  return (
    <p className="mt-1 text-[11px] text-slate-500">
      {made && <>Criado em {made}</>}
      {made && saved > 0 && ' · '}
      {saved > 0 && <>Última revisão em {when(saved)}</>}
    </p>
  )
}

type Undo = { id: number; text: string; back: () => void; done?: () => void }

export default function LibraryPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [jobs, setJobs] = useState<GenerationJob[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Renomear no próprio card: qual está aberto e o texto digitado.
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null)
  // Desfazer: um aviso por 10 s depois de excluir ou renomear. `done` é o que só acontece quando o aviso some.
  // Cada ação tem o seu aviso e os seus 10 s: excluir dois seguidos não apaga o primeiro antes da hora.
  const [undos, setUndos] = useState<Undo[]>([])
  const live = useRef(new Map<number, Undo & { timer: ReturnType<typeof setTimeout> }>())
  const close = (id: number, how: 'back' | 'done') => {
    const u = live.current.get(id)
    if (!u) return
    clearTimeout(u.timer)
    live.current.delete(id)
    setUndos((list) => list.filter((o) => o.id !== id))
    if (how === 'back') u.back()
    else u.done?.()
  }
  const offer = (next: Omit<Undo, 'id'> | null) => {
    if (!next) return
    const u = { ...next, id: Date.now() + Math.random() }
    live.current.set(u.id, { ...u, timer: setTimeout(() => close(u.id, 'done'), 10_000) })
    setUndos((list) => [...list, u])
  }
  useEffect(() => () => { for (const id of [...live.current.keys()]) close(id, 'done') }, []) // sair da página conclui as exclusões pendentes
  const [hidden, setHidden] = useState<string[]>([])

  const putName = (id: string, text: string) => {
    setJobs((list) => list.map((j) => (j.id === id ? { ...j, name: text.trim().slice(0, 80) } : j)))
    void renameJob(id, text).catch(() => alert('Não consegui salvar o nome.'))
  }
  const saveName = (id: string, text: string) => {
    setRenaming(null)
    const job = jobs.find((j) => j.id === id)
    const old = job ? jobName(job) : ''
    if (!text.trim() || text.trim() === old) return
    putName(id, text)
    offer(old ? { text: `Nome trocado para "${text.trim().slice(0, 80)}".`, back: () => putName(id, old) } : null)
  }

  useEffect(() => subscribeJobs(setJobs), [])
  const [query, setQuery] = useState('')
  const kept = jobs.filter((j) => !hidden.includes(j.id))
  // Ordem da lista: escolha de tela, guardada neste navegador (não vai ao OBS nem muda o personagem).
  const [order, setOrder] = useState(() => localStorage.getItem('library.order') ?? 'new')
  const found = query.trim() ? kept.filter((j) => fold(jobName(j)).includes(fold(query))) : kept
  const age = (j: GenerationJob) => new Date(j.created_at ?? 0).getTime() || 0
  const shown = [...found].sort(order === 'name'
    ? (a, b) => Number(!jobName(a)) - Number(!jobName(b)) || fold(jobName(a)).localeCompare(fold(jobName(b)), 'pt-BR', { numeric: true })
    : (a, b) => (order === 'old' ? age(a) - age(b) : age(b) - age(a)))

  // Advance any in-progress job (generation or rigging) until it completes.
  useJobPolling(jobs)

  const handleUploadClick = () => {
    fileInputRef.current?.click()
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    
    e.target.value = ''

    try {
      await upload3DModel(file)
    } catch (err) {
      console.error('Upload failed:', err)
      alert(t('library.uploadFailed') || 'Upload failed')
    }
  }

  // "Preparar rig" → open the Studio's facial-rig flow on this model: the user
  // marks eyes/mouth/jaw and we synthesize expressions + a downloadable VRM. This
  // works for ANY topology (humans and creatures), unlike the old human-template
  // transfer, and lets the user verify/test the result live.
  const handleRigging = (job: GenerationJob) => {
    const url = job.outputs?.vrmUrl || job.outputs?.glbUrl
    if (!url) return
    const kind = job.outputs?.vrmUrl || url.toLowerCase().endsWith('.vrm') ? 'vrm' : 'glb'
    navigate(`/app/studio?model=${encodeURIComponent(url)}&kind=${kind}&rig=1`)
  }

  // Lixeira: o que foi excluído fica TRASH_DAYS dias no motor e pode voltar.
  const [trash, setTrash] = useState<GenerationJob[]>([])
  const loadTrash = () => void listTrash().then(setTrash).catch(() => {})
  useEffect(loadTrash, [])
  const restore = (job: GenerationJob) => void restoreJob(job.id).then(() => {
    setHidden((list) => list.filter((id) => id !== job.id))
    setJobs((list) => (list.some((j) => j.id === job.id) ? list : [{ ...job, deleted_at: undefined }, ...list]))
    loadTrash()
  }).catch(() => alert('Não consegui restaurar o personagem.'))
  const daysLeft = (job: GenerationJob) => {
    const gone = Math.floor((Date.now() - new Date(job.deleted_at ?? '').getTime()) / 86_400_000)
    return Number.isFinite(gone) ? Math.min(TRASH_DAYS, Math.max(1, TRASH_DAYS - gone)) : TRASH_DAYS
  }
  const trashBox = trash.length > 0 && (
    <details className="mt-10 w-full rounded-2xl border border-white/10 bg-white/[0.02] p-4 text-left">
      <summary className="cursor-pointer text-sm font-medium text-slate-200">
        Lixeira ({trash.length}) <span className="font-normal text-slate-400">· o que você excluiu fica {TRASH_DAYS} dias aqui e pode voltar</span>
      </summary>
      <ul className="mt-3 divide-y divide-white/5">
        {trash.map((job) => (
          <li key={job.id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="min-w-0 truncate text-slate-300">{jobName(job) || 'Personagem'}</span>
            <span className="flex shrink-0 items-center gap-3">
              <span className="text-xs text-slate-500">some em {daysLeft(job)} {daysLeft(job) === 1 ? 'dia' : 'dias'}</span>
              <button
                type="button" onClick={() => restore(job)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-slate-200 transition hover:bg-white/5"
              >
                <Undo2 className="h-3.5 w-3.5" /> Restaurar
              </button>
            </span>
          </li>
        ))}
      </ul>
    </details>
  )

  // Excluir: o card some na hora e vai para a lixeira quando o aviso de "Desfazer" some.
  const handleDelete = (job: GenerationJob) => {
    const show = () => setHidden((list) => list.filter((id) => id !== job.id))
    setHidden((list) => [...list, job.id])
    offer({
      text: IS_LOCAL ? `"${jobName(job) || 'Personagem'}" foi para a Lixeira.` : `"${jobName(job) || 'Personagem'}" excluído.`,
      back: show,
      done: () => void deleteJob(job.id).then(loadTrash).catch((err) => {
        console.error('Delete failed:', err)
        show()
        alert(t('library.deleteFailed') || 'Falha ao excluir o modelo.')
      }),
    })
  }

  if (jobs.length === 0) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col items-center justify-center py-24 text-center">
        <input 
          type="file" 
          ref={fileInputRef} 
          accept=".glb,.gltf,.vrm" 
          className="hidden" 
          onChange={handleFileChange} 
        />
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-600/15">
          <Sparkles className="h-8 w-8 text-brand-400" />
        </div>
        <h1 className="mt-6 text-2xl font-bold text-white">{t('library.title')}</h1>
        <p className="mt-2 text-sm text-slate-400">{t('library.empty')}</p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-4">
          <Link
            to="/app/generate"
            className="rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-500"
          >
            {t('library.emptyCta')}
          </Link>
          <button
            onClick={handleUploadClick}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-white/10"
          >
            <UploadCloud className="h-4 w-4" />
            {t('library.uploadCta') || 'Upload Model'}
          </button>
        </div>
        {trashBox}
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">{t('library.title')}</h1>
          <p className="mt-1 text-sm text-slate-400">{t('library.subtitle')}</p>
        </div>
        <div className="flex items-center gap-3">
          <input 
            type="file" 
            ref={fileInputRef} 
            accept=".glb,.gltf,.vrm" 
            className="hidden" 
            onChange={handleFileChange} 
          />
          <button
            onClick={handleUploadClick}
            title="Arquivos .glb ou .vrm"
            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-white/10 px-4 py-2 text-sm font-medium text-white transition hover:bg-white/20"
          >
            <UploadCloud className="h-4 w-4" />
            {t('library.uploadModel') || 'Upload Model'}
          </button>
        </div>
      </header>

      {jobs.length > 6 && (
        <div className="mb-5 flex flex-col gap-2 sm:flex-row">
          <input
            type="search" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={`Buscar pelo nome entre ${jobs.length} personagens`} aria-label="Buscar personagem pelo nome"
            className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-slate-200 placeholder:text-slate-500"
          />
          <select
            value={order} aria-label="Ordem dos personagens"
            onChange={(e) => { setOrder(e.target.value); localStorage.setItem('library.order', e.target.value) }}
            className="shrink-0 rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-slate-200"
          >
            <option value="new">Criados por último primeiro</option>
            <option value="old">Criados primeiro</option>
            <option value="name">Por nome, de A a Z</option>
          </select>
        </div>
      )}
      {shown.length === 0 && query.trim() && <p className="text-sm text-slate-400">Nenhum personagem com esse nome.</p>}

      {undos.length > 0 && (
        <div role="status" className="fixed inset-x-0 bottom-6 z-50 flex flex-col items-center gap-2 px-4">
          {undos.map((u) => (
            <div key={u.id} className="flex items-center gap-4 rounded-xl border border-white/10 bg-slate-800 px-4 py-3 text-sm text-slate-100 shadow-lg">
              <span>{u.text}</span>
              <button
                type="button" className="inline-flex items-center gap-1.5 font-semibold text-brand-200 hover:text-white"
                onClick={() => close(u.id, 'back')}
              >
                <Undo2 className="h-4 w-4" /> Desfazer
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((job) => (
          <div
            key={job.id}
            className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03]"
          >
            <div className="group relative h-52 bg-slate-900">
              <ModelViewer url={job.outputs?.vrmUrl || job.outputs?.glbUrl} autoRotate />
              
              <div className="absolute right-2 top-2 flex flex-col items-end gap-2">
                {job.status !== 'succeeded' && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      STATUS_STYLES[job.status] ?? STATUS_STYLES.pending
                    }`}
                  >
                    {t(`jobStatus.${job.status}`)}
                    {job.status === 'in_progress' ? ` · ${job.progress}%` : ''}
                  </span>
                )}

                <button
                  onClick={() => handleDelete(job)}
                  className="rounded-full bg-red-500/20 p-1.5 text-red-300 transition hover:bg-red-500/40"
                  title={t('library.delete') || 'Excluir'} aria-label={t('library.delete') || 'Excluir'}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="p-4">
              {job.task !== 'upload' && (
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span className="rounded bg-brand-600/10 px-1.5 py-0.5 text-brand-300">
                    {t(`capabilities.${job.task}`)}
                  </span>
                </div>
              )}
              {renaming?.id === job.id ? (
                <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); saveName(job.id, renaming.text) }}>
                  <input
                    autoFocus value={renaming.text} maxLength={80} aria-label="Nome do personagem"
                    onChange={(e) => setRenaming({ id: job.id, text: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Escape') setRenaming(null) }}
                    className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-800 px-2 py-1 text-sm text-slate-200"
                  />
                  <button type="submit" className="rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-medium text-white">Salvar</button>
                  <button type="button" onClick={() => setRenaming(null)} className="text-xs text-slate-400 hover:text-white">Cancelar</button>
                </form>
              ) : jobName(job) && (
                <p className="mt-2 line-clamp-2 text-sm text-slate-300">{jobName(job)}</p>
              )}
              <Stamp created={job.created_at} url={job.outputs?.vrmUrl || job.outputs?.glbUrl} />

              {job.status === 'failed' && job.error && (
                <p className="mt-2 line-clamp-3 text-xs text-red-300/90">
                  {job.error}
                </p>
              )}

              {job.status === 'succeeded' && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {(job.outputs?.vrmUrl || job.outputs?.glbUrl) && (
                    <Link
                      to={`/app/studio?model=${encodeURIComponent(job.outputs.vrmUrl || job.outputs.glbUrl || '')}&kind=${job.outputs.vrmUrl ? 'vrm' : 'glb'}`}
                      className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-500"
                    >
                      <Video className="h-3.5 w-3.5" />
                      {t('library.openStudio')}
                    </Link>
                  )}
                  {(job.outputs?.vrmUrl || job.outputs?.glbUrl) && (
                    <button
                      onClick={() => handleRigging(job)}
                      title="Ajustar rosto, dentes, língua, olhos e cores"
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-slate-200 transition hover:bg-white/5"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      Editar rosto
                    </button>
                  )}
                  <button
                    onClick={() => setRenaming({ id: job.id, text: jobName(job) })}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-slate-200 transition hover:bg-white/5"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Renomear
                  </button>
                  {(job.outputs?.vrmUrl || job.outputs?.glbUrl) && (
                    <a
                      href={job.outputs.vrmUrl || job.outputs.glbUrl}
                      download
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-slate-200 transition hover:bg-white/5"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {t('library.download')}
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      {trashBox}
    </div>
  )
}
