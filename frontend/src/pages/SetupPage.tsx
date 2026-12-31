/**
 * SetupPage (app local) — configuração com um botão só.
 *
 * O app olha o PC (placa, driver, disco, o que já existe), mostra o plano, pede
 * permissão uma vez e instala tudo em sequência. Depois a tela diz o que ficou
 * instalado e o que não ficou, com o motivo. Escolhas manuais ficam no Avançado.
 */
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Wrench, CheckCircle2, XCircle, AlertTriangle, Loader2, Download, ExternalLink, Clock } from 'lucide-react'
import { IS_LOCAL } from '../lib/runtime'
import {
  localDiagnostics, localProvision, localProvisionStatus, localSetup,
  localGetConfig, localSetBackend,
  type LocalDiagnostics, type ProvisionStatus, type SetupInfo, type SetupItem,
} from '../lib/local-api'
import ConnectionsCard from '../components/ConnectionsCard'
import AiKeysCard from '../components/AiKeysCard'

const BACKEND_LABELS: Record<string, string> = {
  triposr: 'TripoSR',
  'hunyuan-mini': 'Hunyuan3D-2mini',
  hunyuan: 'Hunyuan3D-2.1',
  trellis: 'TRELLIS',
}

const PARTS: Record<string, { name: string; about: string }> = {
  blender: { name: 'Rosto e expressões', about: 'Monta boca, olhos e expressões, para o personagem seguir o seu rosto na câmera.' },
  generation: { name: 'Criação em 3D', about: 'Cria o personagem 3D a partir de uma imagem, na placa de vídeo deste PC.' },
  hunyuan: { name: 'Cor e alta qualidade', about: 'Forma muito mais fiel e com cor. É ela que reconhece criaturas.' },
  text: { name: 'Criar a partir de texto', about: 'Transforma a sua descrição em imagem antes de criar o 3D.' },
}

const DRIVER_URL = 'https://www.nvidia.com/Download/index.aspx'

/** Tempo de download, de 100 até 20 Mbps, em palavras. */
function downloadTime(gb: number): string {
  const text = (mbps: number) => {
    const min = (gb * 8000) / mbps / 60
    return min < 60 ? `${Math.max(5, Math.ceil(min / 5) * 5)} min` : `${Math.round(min / 60)} h`
  }
  return `cerca de ${text(100)} com internet de 100 Mbps, ou ${text(20)} com 20 Mbps`
}

export default function SetupPage() {
  const [diag, setDiag] = useState<LocalDiagnostics | null>(null)
  const [info, setInfo] = useState<SetupInfo | null>(null)
  const [prov, setProv] = useState<ProvisionStatus | null>(null)
  const [asking, setAsking] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [backend, setBackend] = useState<string>('')
  const [backends, setBackends] = useState<string[]>([])
  const logRef = useRef<HTMLPreElement>(null)

  async function check() {
    setChecking(true)
    try {
      setInfo(await localSetup())
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não consegui examinar este PC.')
    }
    setChecking(false)
    void localDiagnostics().then(setDiag).catch(() => {})
    void localGetConfig().then((c) => { setBackend(c.backend); setBackends(c.backends) }).catch(() => {})
  }

  useEffect(() => {
    if (!IS_LOCAL) return
    void check()
    let lastActive = false
    const timer = setInterval(() => {
      void localProvisionStatus().then((s) => {
        setProv(s)
        if (lastActive && !s.active) void check() // acabou de terminar
        lastActive = s.active
      }).catch(() => {})
    }, 1500)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [prov?.log])

  async function install(target: 'setup' | 'generation' | 'hunyuan' | 'blender') {
    setError(null)
    setAsking(false)
    try {
      await localProvision(target)
      setProv({ active: true, target: null, progress: 0, done: false, ok: false, error: null, log: [] })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao iniciar a instalação.')
    }
  }

  if (!IS_LOCAL) {
    return (
      <div className="mx-auto max-w-3xl py-10">
        <ConnectionsCard diag={null} />
        <AiKeysCard />
        <p className="mt-4 text-center text-sm text-slate-400">
          A instalação de recursos locais (GPU, Blender) é exclusiva do aplicativo desktop.
        </p>
      </div>
    )
  }

  const busy = Boolean(prov?.active)
  const todo = info?.items.filter((i) => i.state === 'install') ?? []
  const installed = info?.items.filter((i) => i.state === 'installed') ?? []
  const missing = info?.items.filter((i) => i.state !== 'installed') ?? []
  const failed = todo.some((i) => i.error)
  const yours = missing.some((i) => i.yours)
  const download = todo.reduce((sum, i) => sum + i.downloadGb, 0)
  const need = todo.reduce((sum, i) => sum + i.needGb, 0)
  const catalog = diag?.generation.catalog
  const vram = info?.gpu?.vramGb ?? diag?.generation.vramGb ?? 0

  return (
    <div className="mx-auto max-w-3xl">
      <header className="mb-6 flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-600/15">
          <Wrench className="h-6 w-6 text-brand-400" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-white">Configuração</h1>
          <p className="text-sm text-slate-400">
            O app examina este PC, instala sozinho o que ele aguenta e mostra aqui o que ficou pronto. Tudo roda no seu PC.
          </p>
        </div>
      </header>

      {error && (
        <div role="alert" className="mb-4 rounded-lg bg-red-500/10 px-4 py-2 text-sm text-red-300">{error}</div>
      )}

      {!info && !error && (
        <p className="flex items-center gap-2 text-sm text-slate-300">
          <Loader2 className="h-4 w-4 animate-spin text-brand-300" /> Examinando este PC…
        </p>
      )}

      {/* INSTALANDO */}
      {busy && prov && (
        <section className="mb-4 rounded-2xl border border-brand-500/40 bg-brand-600/10 p-5">
          <h2 className="flex items-center gap-2 font-semibold text-white">
            <Loader2 className="h-4 w-4 animate-spin text-brand-300" />
            Instalando{prov.target && PARTS[prov.target] ? `: ${PARTS[prov.target].name}` : ''}
          </h2>
          <p className="mt-1 text-sm text-slate-300">
            {prov.steps ? `Parte ${prov.step} de ${prov.steps} · ` : ''}{prov.progress}%
          </p>
          <div
            role="progressbar" aria-label="Progresso desta parte" aria-valuenow={prov.progress} aria-valuemin={0} aria-valuemax={100}
            className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/10"
          >
            <div className="h-full bg-brand-500 transition-all" style={{ width: `${prov.progress}%` }} />
          </div>
          <p className="mt-3 text-sm text-slate-400">
            Deixe o app aberto e o PC ligado. Você pode usar as outras telas. O número pode ficar parado enquanto um arquivo grande baixa.
          </p>
          <details className="mt-3">
            <summary className="cursor-pointer text-xs text-slate-400">Ver detalhes técnicos</summary>
            <pre ref={logRef} className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg bg-black/40 p-3 text-[11px] leading-relaxed text-slate-400">
              {prov.log.join('\n')}
            </pre>
          </details>
        </section>
      )}

      {/* O BOTÃO E O PEDIDO DE PERMISSÃO */}
      {info && !busy && todo.length > 0 && (
        <section className="mb-4 rounded-2xl border border-brand-500/40 bg-brand-600/10 p-5">
          {!asking ? (
            <>
              <h2 className="font-semibold text-white">{failed ? 'A instalação parou antes do fim' : 'Falta configurar este PC'}</h2>
              <p className="mt-1 text-sm text-slate-300">
                {failed
                  ? 'O motivo está na lista abaixo. O que já foi baixado é aproveitado.'
                  : 'Um botão só. Antes de baixar qualquer coisa, o app mostra o que vai instalar e pede a sua permissão.'}
              </p>
              <button
                onClick={() => { setAsking(true); void check() }}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-500"
              >
                <Download className="h-4 w-4" /> {failed ? 'Tentar de novo' : 'Iniciar configuração'}
              </button>
            </>
          ) : (
            <>
              <h2 className="font-semibold text-white">Posso instalar isto?</h2>
              <p className="mt-1 text-sm text-slate-300">
                Este PC tem {info.gpu ? `a placa ${info.gpu.name}, com ${info.gpu.vramGb} GB de memória,` : 'placa sem suporte à criação em 3D'} e {Math.round(info.freeGb)} GB livres em disco.
              </p>
              <ul className="mt-3 space-y-2">
                {todo.map((i) => (
                  <li key={i.id} className="flex items-start justify-between gap-4 text-sm">
                    <span><b className="text-white">{PARTS[i.id].name}</b> <span className="text-slate-400">{PARTS[i.id].about}</span></span>
                    <span className="shrink-0 text-slate-300">{i.downloadGb < 1 ? 'menos de 1' : i.downloadGb} GB</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-slate-300">
                Baixa até {Math.ceil(download)} GB: {downloadTime(download)}. Usa até {need} GB do disco durante a instalação.
              </p>
              <p className="mt-1 text-sm text-slate-400">
                Os arquivos vêm da internet (PyTorch, PyPI, GitHub e Hugging Face) e nada seu é enviado.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  onClick={() => void install('setup')}
                  disabled={checking}
                  className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-500 disabled:opacity-50"
                >
                  <Download className="h-4 w-4" /> Sim, instalar tudo
                </button>
                <button
                  onClick={() => setAsking(false)}
                  className="rounded-lg border border-white/15 px-4 py-2.5 text-sm text-slate-300 transition hover:bg-white/5"
                >
                  Agora não
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {info && !busy && todo.length === 0 && (
        <p className={`mb-4 flex items-start gap-2 rounded-2xl border p-4 text-sm ${yours ? 'border-amber-500/30 bg-amber-500/10 text-amber-200' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'}`}>
          {yours ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
          <span>
            {yours ? 'Falta uma coisa que só você pode fazer: veja o motivo na lista abaixo. Depois clique em "Verificar de novo". ' : missing.some((i) => i.state === 'blocked')
              ? 'Tudo o que este PC aguenta está instalado. '
              : 'Configuração concluída. '}
            {info.items.some((i) => i.id === 'generation' && i.state === 'installed')
              ? <Link to="/app/generate" className="underline">Criar um personagem</Link>
              : <Link to="/app/library" className="underline">Inserir um 3D pronto na Biblioteca</Link>}
          </span>
        </p>
      )}

      {/* O QUE FICOU INSTALADO E O QUE NÃO */}
      {info && (
        <>
          <PartList title="Instalado" items={installed} empty="Nada instalado ainda." />
          <PartList title="Não instalado" items={missing} empty="Nada ficou de fora." />
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-400">
            <span>
              {info.gpu
                ? `${info.gpu.name} · ${info.gpu.vramGb} GB · driver ${info.gpu.driver}`
                : info.cards.length ? info.cards.join(', ') : 'Placa de vídeo não identificada'}
              {` · ${Math.round(info.freeGb)} GB livres em disco`}
            </span>
            {!busy && (
              <button onClick={() => void check()} disabled={checking} className="rounded-lg border border-white/15 px-3 py-1.5 text-slate-300 transition hover:bg-white/5 disabled:opacity-50">
                {checking ? 'Verificando…' : 'Verificar de novo'}
              </button>
            )}
          </div>
        </>
      )}

      <details className="mt-4 rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-4">
        <summary className="cursor-pointer text-sm font-medium text-white">Avançado: modelo de criação, reinstalar e chaves de IA</summary>
        <div className="mt-4">
          {backends.length > 1 && (
            <div className="mb-5">
              <p className="mb-1.5 text-sm font-medium text-slate-200">Modelo de criação</p>
              <p className="mb-2 text-xs text-slate-400">O app já escolhe o melhor para a sua placa. Troque só se souber o que está fazendo.</p>
              <div className="flex flex-wrap gap-2">
                {backends.map((b) => {
                  const model = catalog?.[b]
                  const label = model?.label ?? BACKEND_LABELS[b] ?? b
                  return (
                    <button
                      key={b}
                      aria-pressed={backend === b}
                      onClick={() => {
                        if (b !== backend && model?.installable === false && !window.confirm(`O app não instala o ${label}. Ele só funciona se você mesmo o instalou neste PC. Trocar mesmo assim?`)) return
                        void localSetBackend(b).then(() => setBackend(b))
                      }}
                      className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        backend === b
                          ? 'border-brand-500/50 bg-brand-600/15 text-brand-100'
                          : 'border-white/10 bg-slate-800/40 text-slate-300 hover:bg-slate-800/70'
                      }`}
                    >
                      {label}
                      {model?.installable === false && <span className="rounded bg-slate-500/20 px-1 text-[10px] text-slate-300">manual</span>}
                      {!!model && vram > 0 && model.minVramGb > Math.ceil(vram) && <span className="rounded bg-amber-500/20 px-1 text-[10px] text-amber-300">pede {model.minVramGb} GB</span>}
                    </button>
                  )
                })}
              </div>
              {catalog?.[backend] && <p className="mt-2 text-xs text-slate-400">{catalog[backend].note}</p>}
            </div>
          )}
          <div className="mb-5">
            <p className="mb-1.5 text-sm font-medium text-slate-200">Reinstalar uma parte</p>
            <p className="mb-2 text-xs text-slate-400">Só se der erro. O app já repara as bibliotecas sozinho ao abrir.</p>
            <div className="flex flex-wrap gap-2">
              {installed.filter((i) => i.id !== 'text').map((i) => (
                <button
                  key={i.id}
                  disabled={busy}
                  onClick={() => { if (window.confirm(`Reinstalar "${PARTS[i.id].name}"? O que já está no PC é aproveitado.`)) void install(i.id as 'generation') }}
                  className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-slate-300 transition hover:bg-white/5 disabled:opacity-50"
                >
                  {PARTS[i.id].name}
                </button>
              ))}
            </div>
            {!busy && !!prov?.log.length && (
              <details className="mt-3">
                <summary className="cursor-pointer text-xs text-slate-400">Detalhes técnicos da última instalação</summary>
                <pre className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg bg-black/40 p-3 text-[11px] leading-relaxed text-slate-400">{prov.log.join('\n')}</pre>
              </details>
            )}
          </div>
          <AiKeysCard />
        </div>
      </details>
    </div>
  )
}

function PartList({ title, items, empty }: { title: string; items: SetupItem[]; empty: string }) {
  return (
    <section className="mb-4 rounded-2xl border border-white/10 bg-white/[0.03] p-5">
      <h2 className="font-semibold text-white">{title}</h2>
      {items.length === 0 && <p className="mt-2 text-sm text-slate-400">{empty}</p>}
      <ul className="mt-3 space-y-4">
        {items.map((i) => (
          <li key={i.id} className="flex items-start gap-3">
            {i.state === 'installed'
              ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
              : i.error || i.state === 'blocked'
                ? <XCircle className={`mt-0.5 h-5 w-5 shrink-0 ${i.error ? 'text-red-400' : 'text-amber-400'}`} />
                : <Clock className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" />}
            <div className="min-w-0 text-sm">
              <p className="font-medium text-white">{PARTS[i.id].name}</p>
              <p className="text-slate-400">{PARTS[i.id].about}</p>
              {i.state !== 'installed' && (
                <p className={`mt-1 break-words ${i.error ? 'text-red-300' : 'text-amber-200'}`}>
                  {i.error ? `Não terminou: ${i.error} ` : ''}
                  {i.reason || (i.error ? '' : 'Ainda não instalado. Entra com o botão acima.')}
                </p>
              )}
              {i.driver && (
                <a href={DRIVER_URL} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-brand-300 underline">
                  Baixar o driver da NVIDIA <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
