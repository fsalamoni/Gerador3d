/**
 * Dashboard — porta de entrada: o caminho do personagem até a transmissão, na ordem, com o que cada tela faz.
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Sparkles, Library, Video, ArrowRight, Wrench, CheckCircle2, Users, Radio } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import { IS_LOCAL } from '../lib/runtime'
import { useLocalReadiness } from '../lib/use-local-readiness'
import { subscribeJobs } from '../lib/jobs-store'
import { localSetup } from '../lib/local-api'

/** O caminho, na ordem em que se usa. */
const STEPS = [
  { to: '/app/generate', icon: Sparkles, title: 'Criar o personagem', body: 'Descreva em texto ou envie uma imagem, e o app monta o busto em 3D. Também aceita um arquivo 3D que você já tem.', go: 'Criar' },
  { to: '/app/library', icon: Library, title: 'Conferir na biblioteca', body: 'Todos os seus personagens ficam aqui. Dê nome, veja de perto e abra o que quiser usar.', go: 'Abrir a biblioteca' },
  { to: '/app/studio', icon: Video, title: 'Dar vida no Estúdio', body: 'A câmera lê o seu rosto e o personagem pisca, fala e sorri com você. Ajuste olhos, boca, dentes, fundo e enquadramento.', go: 'Abrir o Estúdio' },
  { to: '/app/studio', icon: Radio, title: 'Transmitir', body: 'No Estúdio, clique em Transmitir. O personagem aparece no OBS, o programa de transmissão, seu ou de quem conduz a sessão.', go: 'Ir transmitir' },
] as const

export default function DashboardPage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const diag = useLocalReadiness(IS_LOCAL ? 5000 : 0)
  const [count, setCount] = useState<number | null>(null)
  useEffect(() => subscribeJobs((jobs) => setCount(jobs.filter((j) => j.status === 'succeeded').length)), [])

  // O aviso só vale quando há o que instalar ou algo que a pessoa resolve (driver, disco): em PC sem
  // placa NVIDIA a criação nunca fica pronta, e o aviso não sumia. null = ainda não sei (mostra como antes).
  const [todo, setTodo] = useState<boolean | null>(null)
  useEffect(() => {
    if (IS_LOCAL) void localSetup().then((i) => setTodo(i.items.some((x) => x.state === 'install' || x.yours))).catch(() => {})
  }, [])

  const rigReady = Boolean(diag?.rigging.ready)
  const genReady = Boolean(diag?.generation.ready)
  const allReady = rigReady && genReady
  // Quem já tem personagem começa pelo Estúdio; quem não tem, por criar.
  const next = count ? 2 : 0

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-2xl font-bold text-white">{t('dashboard.title')}</h1>
      <p className="mt-1 max-w-2xl text-sm text-slate-400">
        {IS_LOCAL ? 'Apareça na transmissão como o seu personagem. Tudo roda no seu PC, e a sua imagem real não sai dele.' : `${t('dashboard.welcome')}, ${user?.displayName ?? user?.email}.`}
      </p>

      {IS_LOCAL && diag && !allReady && todo !== false && (
        <div className="mt-6 flex flex-col gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold text-amber-100">Falta instalar uma parte</h2>
            <p className="mt-1 text-sm text-amber-200/90">
              Rosto e expressões: {rigReady ? 'pronto' : 'falta instalar'}. Criação em 3D: {genReady ? 'pronto' : 'falta instalar'}.
              A tela Configuração mostra o que falta e instala com um clique.
            </p>
          </div>
          <Link
            to="/app/setup"
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-amber-500/20 px-4 py-2 text-sm font-semibold text-amber-100 transition hover:bg-amber-500/30"
          >
            <Wrench className="h-4 w-4" /> Abrir Configuração
          </Link>
        </div>
      )}

      {IS_LOCAL && diag && allReady && (
        <p className="mt-6 flex items-center gap-2 text-sm text-emerald-300">
          <CheckCircle2 className="h-4 w-4" /> Tudo instalado.{count ? ` Você tem ${count} ${count === 1 ? 'personagem' : 'personagens'} na biblioteca.` : ''}
        </p>
      )}

      <ol className="mt-6 grid gap-4 sm:grid-cols-2">
        {STEPS.map((s, i) => (
          <li key={s.title}>
            <Link
              to={s.to}
              className={`group flex h-full gap-4 rounded-2xl border p-5 transition hover:border-brand-500/50 hover:bg-white/[0.05] ${i === next ? 'border-brand-500/40 bg-brand-600/10' : 'border-white/10 bg-white/[0.03]'}`}
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-600/25 text-sm font-bold text-brand-100">{i + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 font-semibold text-white">
                  <s.icon className="h-4 w-4 text-brand-300" /> {s.title}
                  {i === next && <span className="rounded bg-brand-600/30 px-1.5 py-0.5 text-[10px] font-medium text-brand-100">Comece aqui</span>}
                </span>
                <span className="mt-1 block text-sm text-slate-400">{s.body}</span>
                <span className="mt-3 flex items-center gap-1 text-sm font-medium text-brand-200">
                  {s.go} <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ol>

      <Link
        to="/app/mesa"
        className="group mt-4 flex gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-5 transition hover:border-brand-500/50 hover:bg-white/[0.05]"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/5"><Users className="h-4 w-4 text-brand-300" /></span>
        <span className="min-w-0 flex-1">
          <span className="font-semibold text-white">Mesa: vários jogadores na mesma transmissão</span>
          <span className="mt-1 block text-sm text-slate-400">
            Para quem conduz a sessão. Mande um convite ao grupo, e o personagem de cada jogador aparece no seu OBS. Os jogadores não precisam instalar nada.
          </span>
          <span className="mt-3 flex items-center gap-1 text-sm font-medium text-brand-200">
            Abrir a Mesa <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
          </span>
        </span>
      </Link>
    </div>
  )
}
