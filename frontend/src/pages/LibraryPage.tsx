/**
 * LibraryPage — grid of generated 3D models with live status + 3D preview.
 */
import { useEffect, useState, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Download, Sparkles, Video, UploadCloud, Trash2, Pencil, SlidersHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { subscribeJobs, deleteJob, jobName, renameJob } from '../lib/jobs-store'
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

export default function LibraryPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [jobs, setJobs] = useState<GenerationJob[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Renomear no próprio card: qual está aberto e o texto digitado.
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null)
  const saveName = (id: string, text: string) => {
    setRenaming(null)
    if (!text.trim()) return
    setJobs((list) => list.map((j) => (j.id === id ? { ...j, name: text.trim().slice(0, 80) } : j)))
    void renameJob(id, text).catch(() => alert('Não consegui salvar o nome.'))
  }

  useEffect(() => subscribeJobs(setJobs), [])
  const [query, setQuery] = useState('')
  const shown = query.trim() ? jobs.filter((j) => jobName(j).toLowerCase().includes(query.trim().toLowerCase())) : jobs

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

  const handleDelete = async (jobId: string) => {
    if (confirm(t('library.confirmDelete') || 'Tem certeza que deseja excluir este modelo da sua biblioteca?')) {
      try {
        await deleteJob(jobId)
      } catch (err) {
        console.error('Delete failed:', err)
        alert(t('library.deleteFailed') || 'Falha ao excluir o modelo.')
      }
    }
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
        <input
          type="search" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder={`Buscar pelo nome entre ${jobs.length} personagens`} aria-label="Buscar personagem pelo nome"
          className="mb-5 w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-slate-200 placeholder:text-slate-500"
        />
      )}
      {shown.length === 0 && <p className="text-sm text-slate-400">Nenhum personagem com esse nome.</p>}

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
                  onClick={() => handleDelete(job.id)}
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
    </div>
  )
}
