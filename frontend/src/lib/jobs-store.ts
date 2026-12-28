/**
 * Jobs store — CRUD for generation jobs.
 *
 * Firebase mode → Firestore `/users/{uid}/jobs/{jobId}`.
 * Demo mode     → localStorage array keyed by uid.
 */
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  deleteDoc,
} from 'firebase/firestore'
import { IS_FIREBASE, db } from './firebase'
import { IS_LOCAL } from './runtime'
import { localListJobs, localGetJob, localDeleteJob, localRenameJob, localListTrash, localRestoreJob } from './local-api'
import { getCurrentUserId } from './firestore-service'
import type { GenerationJob } from './firestore-types'

const DEMO_JOBS_PREFIX = 'gerador3d_jobs_'

function demoKey(uid: string): string {
  return `${DEMO_JOBS_PREFIX}${uid}`
}

function readDemoJobs(uid: string): GenerationJob[] {
  try {
    const raw = localStorage.getItem(demoKey(uid))
    return raw ? (JSON.parse(raw) as GenerationJob[]) : []
  } catch {
    return []
  }
}

function writeDemoJobs(uid: string, jobs: GenerationJob[]): void {
  try {
    localStorage.setItem(demoKey(uid), JSON.stringify(jobs))
  } catch {
    // ignore
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(JOBS_UPDATED_EVENT))
  }
}

export const JOBS_UPDATED_EVENT = 'gerador3d:jobs_updated'

/** Create a new job document. */
export async function createJob(job: GenerationJob, uid?: string): Promise<void> {
  if (IS_LOCAL) return // the local engine owns job creation
  const resolved = uid ?? getCurrentUserId()
  if (!resolved) return

  if (IS_FIREBASE && db) {
    await setDoc(doc(db, 'users', resolved, 'jobs', job.id), job)
    return
  }

  const jobs = readDemoJobs(resolved)
  writeDemoJobs(resolved, [job, ...jobs])
}

/** Patch an existing job document. */
export async function updateJob(
  jobId: string,
  patch: Partial<GenerationJob>,
  uid?: string,
): Promise<void> {
  if (IS_LOCAL) return // the local engine owns job updates
  const resolved = uid ?? getCurrentUserId()
  if (!resolved) return

  if (IS_FIREBASE && db) {
    await updateDoc(doc(db, 'users', resolved, 'jobs', jobId), patch)
    return
  }

  const jobs = readDemoJobs(resolved)
  const next = jobs.map((j) => (j.id === jobId ? { ...j, ...patch } : j))
  writeDemoJobs(resolved, next)
}

/** O nome que as listas mostram: o dado pelo usuário, senão o texto do pedido. */
export function jobName(job: GenerationJob): string {
  // Arquivo enviado chega como "Upload: nome.glb": o prefixo e a extensão só ocupam a linha.
  return job.name || (typeof job.params?.prompt === 'string' ? job.params.prompt.replace(/^Upload: /, '').replace(/\.(glb|gltf|vrm)$/i, '') : '')
}

/** Dá um nome ao modelo. No desktop é o motor quem guarda. */
export async function renameJob(jobId: string, name: string): Promise<void> {
  const clean = name.trim().slice(0, 80)
  if (!clean) return
  if (IS_LOCAL) return localRenameJob(jobId, clean)
  return updateJob(jobId, { name: clean })
}

/** Delete a job document. */
export async function deleteJob(jobId: string, uid?: string): Promise<void> {
  if (IS_LOCAL) return localDeleteJob(jobId)
  const resolved = uid ?? getCurrentUserId()
  if (!resolved) return

  if (IS_FIREBASE && db) {
    await deleteDoc(doc(db, 'users', resolved, 'jobs', jobId))
    return
  }

  const jobs = readDemoJobs(resolved)
  writeDemoJobs(resolved, jobs.filter((j) => j.id !== jobId))
}

/** Dias que um personagem excluído fica na lixeira (o motor apaga de vez depois disso: TRASH_DAYS). */
export const TRASH_DAYS = 30

/** Lixeira: só o app do computador tem (é o motor quem guarda os arquivos). */
export async function listTrash(): Promise<GenerationJob[]> {
  return IS_LOCAL ? localListTrash() : []
}

export async function restoreJob(jobId: string): Promise<void> {
  if (IS_LOCAL) return localRestoreJob(jobId)
}

/** Fetch a single job. */
export async function getJob(jobId: string, uid?: string): Promise<GenerationJob | null> {
  if (IS_LOCAL) return localGetJob(jobId)
  const resolved = uid ?? getCurrentUserId()
  if (!resolved) return null

  if (IS_FIREBASE && db) {
    const snap = await getDoc(doc(db, 'users', resolved, 'jobs', jobId))
    return snap.exists() ? (snap.data() as GenerationJob) : null
  }

  return readDemoJobs(resolved).find((j) => j.id === jobId) ?? null
}

/** List all jobs (newest first). */
export async function listJobs(uid?: string): Promise<GenerationJob[]> {
  const resolved = uid ?? getCurrentUserId()
  if (!resolved) return []

  if (IS_FIREBASE && db) {
    const q = query(
      collection(db, 'users', resolved, 'jobs'),
      orderBy('created_at', 'desc'),
    )
    const snap = await getDocs(q)
    return snap.docs.map((d) => d.data() as GenerationJob)
  }

  return readDemoJobs(resolved)
}

/** Subscribe to job changes. Returns an unsubscribe function. */
export function subscribeJobs(
  onChange: (jobs: GenerationJob[]) => void,
  uid?: string,
): () => void {
  // Local desktop engine — poll the local store (no Firestore realtime).
  if (IS_LOCAL) {
    let stop = false
    const tick = () => {
      void localListJobs()
        .then((jobs) => { if (!stop) onChange(jobs) })
        .catch(() => {})
    }
    tick()
    const timer = setInterval(tick, 2000)
    return () => { stop = true; clearInterval(timer) }
  }

  const resolved = uid ?? getCurrentUserId()
  if (!resolved) return () => {}

  if (IS_FIREBASE && db) {
    const q = query(
      collection(db, 'users', resolved, 'jobs'),
      orderBy('created_at', 'desc'),
    )
    return onSnapshot(q, (snap) => {
      onChange(snap.docs.map((d) => d.data() as GenerationJob))
    })
  }

  // Demo mode — poll-free: listen to our custom event + storage events.
  const handler = () => onChange(readDemoJobs(resolved))
  handler()
  window.addEventListener(JOBS_UPDATED_EVENT, handler)
  window.addEventListener('storage', handler)
  return () => {
    window.removeEventListener(JOBS_UPDATED_EVENT, handler)
    window.removeEventListener('storage', handler)
  }
}

/** Para buscar por nome: sem acento e sem diferença de maiúsculas ("anao" acha "Anão"). */
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
