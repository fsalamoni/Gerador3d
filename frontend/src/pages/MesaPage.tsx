/**
 * MesaPage — painel de quem transmite: convite para os jogadores, endereços para o OBS e quem está
 * na sala. Não desenha os personagens (isso é da `MesaScreen`, dentro do OBS), então pode ficar aberto
 * sem pesar na transmissão.
 */
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Check, Copy, Video } from 'lucide-react'
import { IS_LOCAL } from '../lib/runtime'
import { inviteUrl, joinAsViewer, MAX_PLAYERS, myRoom, newRoom, parseRoom, screenUrl, type Seat } from '../lib/mesa'

export default function MesaPage() {
  const navigate = useNavigate()
  const [room, setRoom] = useState(myRoom)
  const [seats, setSeats] = useState<Seat[]>([])
  const [rates, setRates] = useState<Record<string, number>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [names, setNames] = useState(true)
  const [remote, setRemote] = useState(false)
  const [confirmNew, setConfirmNew] = useState(false)
  const [invite, setInvite] = useState('')
  const latest = useRef<Seat[]>([])
  latest.current = seats

  useEffect(() => {
    setSeats([])
    setProblem(null)
    return joinAsViewer(room, 'painel', { seats: setSeats, problem: setProblem }).leave
  }, [room])

  // Capturas por segundo que chegam de cada jogador: mostra na hora quem está com a rede ou a câmera ruim.
  useEffect(() => {
    const before = new Map<string, number>()
    const timer = setInterval(() => {
      const next: Record<string, number> = {}
      for (const s of latest.current) {
        next[s.info.id] = Math.round((s.received - (before.get(s.info.id) ?? s.received)) / 2)
        before.set(s.info.id, s.received)
      }
      setRates(next)
    }, 2000)
    return () => clearInterval(timer)
  }, [])

  const otherRoom = parseRoom(invite)

  return (
    <div className="mx-auto max-w-4xl">
      <header className="mb-6">
        <h1 className="text-2xl font-bold text-white">Mesa ao vivo</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-400">
          Reúna os personagens de todos os jogadores no seu OBS. Cada um abre o convite no navegador e liga a câmera.
          Chegam aqui só o arquivo do personagem e os números da expressão. A imagem da câmera de ninguém é enviada.
        </p>
      </header>

      {problem && <p role="alert" className="mb-4 rounded-lg bg-red-500/10 px-4 py-3 text-sm text-red-300">{problem}</p>}

      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
        <h2 className="text-lg font-semibold text-white">1. Mande o convite aos jogadores</h2>
        <p className="mb-3 mt-1 text-sm text-slate-400">Mande este endereço para o grupo. O mesmo convite serve para todos, em todas as sessões.</p>
        <CopyLine label="Copiar convite" value={inviteUrl(room)} />
        {confirmNew ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-slate-300">
            O convite atual e os endereços no OBS deixam de funcionar.
            <button type="button" onClick={() => { setRoom(newRoom()); setConfirmNew(false) }} className="rounded-lg border border-red-500/40 px-3 py-1.5 text-red-200 hover:bg-red-500/10">Trocar convite</button>
            <button type="button" onClick={() => setConfirmNew(false)} className="rounded-lg px-3 py-1.5 hover:bg-white/5">Manter</button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmNew(true)} className="mt-3 text-sm text-slate-400 underline hover:text-white">
            Trocar o convite, se ele foi parar em mãos erradas
          </button>
        )}
      </section>

      <section className="mt-5 rounded-2xl border border-white/10 bg-white/[0.03] p-5">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-white"><Video className="h-5 w-5 text-brand-300" /> 2. Coloque a mesa no OBS</h2>
        <p className="mb-3 mt-1 text-sm text-slate-400">
          No OBS: Fontes, botão +, "Navegador". Cole este endereço em URL, com largura 1920 e altura 1080. O fundo é transparente.
        </p>
        {IS_LOCAL && (
          <fieldset className="mb-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-300">
            <legend className="sr-only">Onde está o OBS</legend>
            {([[false, 'O OBS está neste computador'], [true, 'O OBS está em outro computador']] as const).map(([value, text]) => (
              <label key={text} className="flex items-center gap-2">
                <input type="radio" name="onde-obs" checked={remote === value} onChange={() => setRemote(value)} className="h-4 w-4" />
                {text}
              </label>
            ))}
          </fieldset>
        )}
        <CopyLine label="Copiar tela da mesa" value={screenUrl(room, names, undefined, remote)} />
        <label className="mt-3 flex w-fit items-center gap-2 text-sm text-slate-300">
          <input type="checkbox" checked={names} onChange={(e) => setNames(e.target.checked)} className="h-4 w-4" />
          Mostrar o nome embaixo de cada personagem
        </label>
      </section>

      <section className="mt-5 rounded-2xl border border-white/10 bg-white/[0.03] p-5">
        <h2 className="text-lg font-semibold text-white">3. Veja quem entrou</h2>
        {seats.length === 0 ? (
          <p className="mt-2 text-sm text-slate-400">
            Ninguém entrou ainda. Cada jogador aparece aqui assim que abre o convite. Cabem até {MAX_PLAYERS}. Para você
            aparecer também, abra o <Link to="/app/studio" className="text-brand-300 underline hover:text-brand-200">Estúdio</Link> e clique em Transmitir.
          </p>
        ) : (
          <>
            <p className="mt-1 text-sm text-slate-400">
              Para posicionar cada um separadamente no OBS, use o endereço de cada jogador, uma fonte por pessoa, no lugar da tela da mesa.
            </p>
            <ul className="mt-3 divide-y divide-white/10">
              {seats.map((s) => {
                const rate = rates[s.info.id] ?? 0
                const [tone, text] = !s.online ? ['bg-slate-500', 'Saiu. O personagem fica em repouso.']
                  : !s.info.character ? ['bg-amber-400', 'Ainda não escolheu o personagem']
                    : s.hasFace ? ['bg-emerald-400', `Ao vivo, ${rate} capturas por segundo`]
                      : rate > 0 ? ['bg-amber-400', 'Rosto fora da câmera'] : ['bg-amber-400', 'Câmera desligada']
                return (
                  <li key={s.info.id} className="flex flex-wrap items-center gap-3 py-3">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${tone}`} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-white">{s.info.name}</p>
                      <p className="text-sm text-slate-400">{text}</p>
                    </div>
                    <CopyButton label="Copiar endereço deste jogador" value={screenUrl(room, names, s.info.id, remote)} />
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </section>

      <form
        onSubmit={(e) => { e.preventDefault(); if (otherRoom) navigate(`/mesa#sala=${otherRoom}`) }}
        className="mt-5 rounded-2xl border border-white/10 bg-white/[0.03] p-5"
      >
        <h2 className="text-lg font-semibold text-white">Vai jogar na mesa de outra pessoa?</h2>
        <label className="mt-1 block text-sm text-slate-400">
          Cole aqui o convite de quem transmite para entrar com um personagem da sua biblioteca.
          <span className="mt-3 flex gap-2">
            <input value={invite} onChange={(e) => setInvite(e.target.value)} className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-white" />
            <button type="submit" disabled={!otherRoom} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-500 disabled:opacity-50">Entrar</button>
          </span>
        </label>
      </form>
    </div>
  )
}

function CopyLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <input readOnly aria-label={label} value={value} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-slate-200" />
      <CopyButton label={label} value={value} />
    </div>
  )
}

function CopyButton({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(value).then(() => {
          setDone(true)
          setTimeout(() => setDone(false), 2000)
        }).catch(() => { /* sem permissão: o campo ao lado pode ser selecionado */ })
      }}
      className="flex items-center gap-2 rounded-lg border border-brand-500/40 bg-brand-600/15 px-3 py-2 text-sm font-medium text-brand-100 transition hover:bg-brand-600/25"
    >
      {done ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
      {done ? 'Copiado' : label}
    </button>
  )
}
