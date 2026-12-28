/**
 * BroadcastCard — como levar o personagem do Estúdio para a transmissão, em três situações.
 * Só texto, endereços e botões: não toca na câmera nem no desenho do personagem.
 */
import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, Copy, ExternalLink, MonitorUp, Radio, Users, Video } from 'lucide-react'
import { parseRoom } from '../lib/mesa'

const MODE_KEY = 'gr3d.studio.transmitir'
const MODES = [
  ['obs', 'Eu transmito', Radio],
  ['chamada', 'Estou numa chamada', MonitorUp],
  ['mesa', 'Outra pessoa transmite', Users],
] as const
type Mode = (typeof MODES)[number][0]

/** Qual explicação abrir: a última usada, se ainda existe. */
export function savedMode(raw: string | null): Mode {
  return MODES.some(([id]) => id === raw) ? (raw as Mode) : 'obs'
}

export default function BroadcastCard({ obsPath, hasBackground }: { obsPath: string; hasBackground: boolean }) {
  const navigate = useNavigate()
  const [mode, setMode] = useState<Mode>(() => { try { return savedMode(localStorage.getItem(MODE_KEY)) } catch { return 'obs' } })
  const [invite, setInvite] = useState('')
  const room = parseRoom(invite)
  const address = `${location.origin}${obsPath}`
  const pick = (m: Mode) => { setMode(m); try { localStorage.setItem(MODE_KEY, m) } catch { /* só nesta sessão */ } }

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-white"><Video className="h-4 w-4 text-brand-300" /> Levar para a transmissão</h2>
      <p className="mt-1 text-[11px] text-slate-500">Escolha a sua situação. Em todas, só o personagem aparece; a sua imagem real não sai do computador.</p>

      <div role="tablist" aria-label="Como você vai transmitir" className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-slate-900/60 p-1">
        {MODES.map(([id, label, Icon]) => (
          <button
            key={id} type="button" role="tab" aria-selected={mode === id} onClick={() => pick(id)}
            className={`flex flex-col items-center gap-1 rounded-md px-1 py-2 text-center text-[11px] leading-tight transition ${mode === id ? 'bg-brand-600/25 font-semibold text-brand-100' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'}`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {mode === 'obs' && (
        <Steps intro="Você mesmo faz a transmissão no OBS (Twitch, YouTube).">
          <Step n={1}>
            Copie o endereço do personagem.
            <CopyButton label="Copiar endereço" value={address} />
          </Step>
          <Step n={2}>No OBS, em Fontes, clique em + e escolha <b>Navegador</b>. Cole o endereço em URL e use 1280 de largura e 720 de altura.</Step>
          <Step n={3}>{hasBackground ? 'O personagem aparece com o fundo que você escolheu.' : 'O personagem aparece com fundo transparente, por cima da sua cena.'} Aproximar, mover e trocar o fundo se faz aqui no Estúdio.</Step>
          <Note>
            Este endereço só funciona neste computador. Se o personagem ficar parado no OBS, é o OBS sem acesso à câmera: nesse caso use
            a janela do passo abaixo com a fonte <b>Captura de janela</b>.
          </Note>
          <OpenWindow href={obsPath} />
        </Steps>
      )}

      {mode === 'chamada' && (
        <Steps intro="Você joga por Discord, Meet ou Zoom e quer aparecer como o personagem.">
          <Step n={1}>
            Abra o personagem numa janela só dele.
            <OpenWindow href={obsPath} />
          </Step>
          <Step n={2}>No Discord, clique em <b>Compartilhar tela</b> e escolha essa janela. Deixe-a aberta durante a sessão.</Step>
          <Step n={3}>Para aparecer no lugar da sua câmera, e não como tela compartilhada, use o OBS: monte como em "Eu transmito", clique em <b>Iniciar câmera virtual</b> e escolha "OBS Virtual Camera" na chamada.</Step>
          {!hasBackground && <Note>Fora do OBS o fundo transparente aparece preto. Escolha um fundo em "Fundo", mais abaixo nesta tela.</Note>}
        </Steps>
      )}

      {mode === 'mesa' && (
        <Steps intro="Quem transmite é o mestre ou outro jogador. Você não precisa de OBS.">
          <Step n={1}>Peça a quem transmite o <b>convite da mesa</b> e cole aqui.</Step>
          <div className="flex gap-2">
            <input
              value={invite} onChange={(e) => setInvite(e.target.value)} aria-label="Convite da mesa" placeholder="Cole o convite"
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-slate-200 placeholder:text-slate-600"
            />
            <button
              type="button" disabled={!room} onClick={() => navigate(`/mesa#sala=${room}`)}
              className="rounded-lg bg-brand-600/30 px-3 py-2 text-sm font-semibold text-brand-100 transition hover:bg-brand-600/40 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Entrar
            </button>
          </div>
          {invite.trim() && !room && <p role="alert" className="text-[11px] text-amber-300">Isto não parece um convite. Ele termina em "sala=" seguido de letras e números.</p>}
          <Step n={2}>Escolha o personagem e ligue a câmera. Ele aparece na transmissão de quem convidou, com as suas expressões.</Step>
          <Note>
            É você quem transmite e quer reunir os jogadores? Abra a{' '}
            <button type="button" onClick={() => navigate('/app/mesa')} className="underline hover:text-white">Mesa ao vivo</button>, copie o convite e mande ao grupo.
          </Note>
        </Steps>
      )}
    </div>
  )
}

function Steps({ intro, children }: { intro: string; children: ReactNode }) {
  return (
    <div role="tabpanel" className="mt-3 space-y-2.5">
      <p className="text-xs text-slate-300">{intro}</p>
      {children}
    </div>
  )
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <div className="flex gap-2 text-xs text-slate-300">
      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-brand-600/30 text-[10px] font-bold text-brand-100">{n}</span>
      <div className="min-w-0 flex-1 space-y-2">{children}</div>
    </div>
  )
}

function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-slate-900/60 px-2.5 py-2 text-[11px] text-slate-400">{children}</p>
}

function OpenWindow({ href }: { href: string }) {
  return (
    <a
      href={href} target="_blank" rel="noreferrer"
      className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-slate-800/40 px-3 py-2 text-sm text-slate-200 transition hover:bg-slate-800/70"
    >
      Abrir o personagem numa janela
      <ExternalLink className="h-3.5 w-3.5" />
    </a>
  )
}

function CopyButton({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')
  const copy = () => {
    navigator.clipboard.writeText(value).then(() => setState('done'), () => setState('failed'))
    setTimeout(() => setState('idle'), 2500)
  }
  return (
    <>
      <button
        type="button" onClick={copy}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600/30 px-3 py-2.5 text-sm font-semibold text-brand-100 transition hover:bg-brand-600/40"
      >
        {state === 'done' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        {state === 'done' ? 'Copiado' : label}
      </button>
      {/* Sem permissão para copiar: o endereço fica à mão para selecionar. */}
      {state === 'failed' && <input readOnly aria-label={label} value={value} onFocus={(e) => e.target.select()} className="w-full rounded-lg border border-white/10 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-200" />}
    </>
  )
}
