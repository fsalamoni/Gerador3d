/**
 * BroadcastCard — como levar o personagem do Estúdio para a transmissão, em três situações.
 * "Transmitir" leva o personagem pela mesa (`hooks/useStudioStream.ts`), sem câmera dentro do OBS.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, Copy, ExternalLink, MonitorUp, Radio, Square, Users, Video } from 'lucide-react'
import { streamState, useStudioStream, type StreamInput } from '../hooks/useStudioStream'
import { myPlayerId, myRoom, parseRoom, screenUrl } from '../lib/mesa'

const MODE_KEY = 'gr3d.studio.transmitir'
const FORM_KEY = 'gr3d.studio.convite'
/** Situações em que já esteve no ar: nelas os passos vêm recolhidos e o botão Transmitir fica à vista. */
const LEARNED_KEY = 'gr3d.studio.jaTransmitiu'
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

/** Convite e nome guardados: na próxima sessão da mesma mesa, basta clicar em Transmitir. */
function savedForm(): { invited: boolean; invite: string; name: string } {
  try {
    const o = JSON.parse(localStorage.getItem(FORM_KEY) ?? '{}')
    return { invited: o.invited === true, invite: typeof o.invite === 'string' ? o.invite : '', name: typeof o.name === 'string' ? o.name.slice(0, 40) : '' }
  } catch {
    return { invited: false, invite: '', name: '' }
  }
}

export default function BroadcastCard({ hasBackground, label, faceSeen, onNeedCamera, ...input }: Omit<StreamInput, 'name'> & {
  obsPath: string
  hasBackground: boolean
  label: string
  faceSeen: boolean
  onNeedCamera: () => void
}) {
  const { source, cameraOn } = input
  const navigate = useNavigate()
  const [mode, setMode] = useState<Mode>(() => { try { return savedMode(localStorage.getItem(MODE_KEY)) } catch { return 'obs' } })
  const [form, setForm] = useState(savedForm)
  const { invited, invite, name } = form
  const save = (change: Partial<typeof form>) => {
    const next = { ...form, ...change }
    setForm(next)
    try { localStorage.setItem(FORM_KEY, JSON.stringify(next)) } catch { /* só nesta sessão */ }
  }
  const stream = useStudioStream({ ...input, name: name.trim() || label || 'Jogador' })
  const on = stream.room !== null
  const state = streamState({ on, hasCharacter: !!source, link: stream.link, cameraOn, faceSeen })
  const [learned] = useState(() => { try { return localStorage.getItem(LEARNED_KEY) ?? '' } catch { return '' } })
  const live = state.tone === 'live'
  useEffect(() => {
    if (live && !learned.includes(mode)) try { localStorage.setItem(LEARNED_KEY, `${learned} ${mode}`) } catch { /* os passos seguem abertos */ }
    // Só na hora em que entra no ar: olhar outra situação durante a transmissão não conta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live])
  const room = mode === 'mesa' && invited ? parseRoom(invite) : myRoom()
  const air = ' Aproximar, mover e trocar o fundo aqui no Estúdio muda também no ar.'
  const start = () => {
    if (!cameraOn) onNeedCamera()
    stream.start(room)
  }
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

      {(mode !== 'chamada' || on) && (
        <div className="mt-3">
          <button
            type="button" disabled={!on && (!source || !room)}
            onClick={() => (on ? stream.stop() : start())}
            className={`flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${on ? 'border border-white/10 text-slate-200 hover:bg-white/5' : 'bg-brand-600 text-white hover:bg-brand-500'}`}
          >
            {on ? <Square className="h-4 w-4" /> : <Radio className="h-4 w-4" />}
            {on ? 'Parar de transmitir' : 'Transmitir'}
          </button>
          <p role="status" className="mt-2 flex items-center gap-2 text-xs text-slate-300">
            <span className={`h-2 w-2 shrink-0 rounded-full ${{ off: 'bg-slate-500', wait: 'bg-amber-400', live: 'bg-emerald-400' }[state.tone]}`} />
            {on ? state.text : !source ? 'Escolha um personagem na lista abaixo para transmitir.' : !room ? 'Cole o convite abaixo para transmitir.' : state.text}
          </p>
          {stream.problem && <p role="alert" className="mt-2 rounded-lg bg-red-500/10 px-2.5 py-2 text-[11px] text-red-300">{stream.problem}</p>}
          {!on && !cameraOn && !!source && !!room && <p className="mt-2 text-[11px] text-slate-400">Transmitir também liga a câmera.</p>}
          {on && <p className="mt-2 text-[11px] text-slate-400">Deixe o Estúdio aberto. Pode ficar atrás de outras janelas.</p>}
        </div>
      )}

      {mode === 'obs' && (
        <Steps folded={learned.includes('obs')} intro="Você mesmo faz a transmissão no OBS (Twitch, YouTube).">
          <Step n={1}>
            Copie o endereço do personagem.
            <CopyButton label="Copiar endereço para o OBS" value={screenUrl(myRoom(), false, myPlayerId())} />
          </Step>
          <Step n={2}>No OBS, em Fontes, clique em + e escolha <b>Navegador</b>. Cole o endereço em URL e use 1920 de largura e 1080 de altura.</Step>
          <Step n={3}>Clique em <b>Transmitir</b>. {hasBackground ? 'O personagem aparece com o fundo que você escolheu.' : 'O personagem aparece com fundo transparente, por cima da sua cena.'}{air}</Step>
          <Note>O endereço não muda: nas próximas vezes, basta clicar em Transmitir. Ele só funciona neste computador.</Note>
        </Steps>
      )}

      {mode === 'chamada' && (
        <Steps intro="Você joga por Discord, Meet ou Zoom e quer aparecer como o personagem.">
          <Step n={1}>
            Abra o personagem numa janela só dele. A transmissão para ela começa junto.
            {/* A janela só desenha: a câmera continua aberta uma vez só, aqui no Estúdio. */}
            <OpenWindow href={screenUrl(stream.room ?? myRoom(), false, myPlayerId())} disabled={!source} onOpen={() => { if (!on) start() }} />
          </Step>
          <Step n={2}>No Discord, clique em <b>Compartilhar tela</b> e escolha essa janela. Deixe um pedaço dela à vista: minimizada ou toda coberta, o personagem pode parar.</Step>
          <Step n={3}>Para aparecer no lugar da sua câmera, e não como tela compartilhada, use o OBS: monte como em "Eu transmito", clique em <b>Iniciar câmera virtual</b> e escolha "OBS Virtual Camera" na chamada.</Step>
          {!hasBackground && <Note>Fora do OBS o fundo transparente aparece preto. Escolha um fundo em "Fundo", mais abaixo nesta tela.</Note>}
        </Steps>
      )}

      {mode === 'mesa' && (
        <Steps folded={learned.includes('mesa') && !!room} intro="Quem transmite é o mestre ou outro jogador. Você não precisa de OBS, e essa pessoa não precisa deste app.">
          <div className="grid gap-1.5">
            {([[false, 'Vou mandar o meu link'], [true, 'Recebi um convite da mesa']] as const).map(([value, text]) => (
              <label key={text} className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                <input type="radio" name="como-entrar" checked={invited === value} disabled={on} onChange={() => save({ invited: value })} />
                {text}
              </label>
            ))}
          </div>
          {invited ? (
            <>
              <Step n={1}>
                Cole o convite que você recebeu.
                <input
                  value={invite} disabled={on} onChange={(e) => save({ invite: e.target.value })} aria-label="Convite da mesa" placeholder="Cole o convite"
                  className="mt-1.5 w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-slate-200 placeholder:text-slate-500 disabled:opacity-60"
                />
                {invite.trim() && !room && <p role="alert" className="text-[11px] text-amber-300">Isto não parece um convite. Ele termina em "sala=" seguido de letras e números.</p>}
              </Step>
              <Step n={2}>
                Escreva o nome que aparece embaixo do personagem.
                <input
                  value={name} maxLength={40} onChange={(e) => save({ name: e.target.value })} aria-label="Seu nome na mesa" placeholder={label || 'Jogador'}
                  className="mt-1.5 w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-slate-200 placeholder:text-slate-500"
                />
              </Step>
              <Step n={3}>Clique em <b>Transmitir</b>.{air}</Step>
            </>
          ) : (
            <>
              <Step n={1}>
                Copie o link e mande para quem transmite.
                <CopyButton label="Copiar link para mandar" value={screenUrl(myRoom(), false, myPlayerId(), true)} />
              </Step>
              <Step n={2}>Essa pessoa cola o link no OBS: Fontes, +, <b>Navegador</b>, no campo URL, com 1920 de largura e 1080 de altura.</Step>
              <Step n={3}>Clique em <b>Transmitir</b>.{air}</Step>
              <Note>O link não muda: nas próximas sessões, basta clicar em Transmitir. Mande só para quem você confia, porque quem o tem vê o seu personagem ao vivo.</Note>
            </>
          )}
          <Note>
            É você quem transmite e quer reunir os jogadores? Abra a{' '}
            <button type="button" disabled={on} title={on ? 'Pare de transmitir antes de sair do Estúdio' : undefined} onClick={() => navigate('/app/mesa')} className="underline hover:text-white disabled:opacity-50">Mesa ao vivo</button>, copie o convite e mande ao grupo.
          </Note>
        </Steps>
      )}
    </div>
  )
}

function Steps({ intro, folded = false, children }: { intro: string; folded?: boolean; children: ReactNode }) {
  return (
    <details role="tabpanel" open={!folded} className="mt-3">
      <summary className="cursor-pointer text-xs font-medium text-slate-200 hover:text-white">Passo a passo</summary>
      <div className="mt-2 space-y-2.5">
        <p className="text-xs text-slate-300">{intro}</p>
        {children}
      </div>
    </details>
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

function OpenWindow({ href, disabled, onOpen }: { href: string; disabled: boolean; onOpen: () => void }) {
  return (
    <a
      href={disabled ? undefined : href} aria-disabled={disabled} onClick={disabled ? undefined : onOpen} target="_blank" rel="noreferrer"
      className="mt-1.5 flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-3 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-500 aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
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
        className="mt-1.5 flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600/30 px-3 py-2.5 text-sm font-semibold text-brand-100 transition hover:bg-brand-600/40"
      >
        {state === 'done' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        {state === 'done' ? 'Copiado' : label}
      </button>
      {/* Sem permissão para copiar: o endereço fica à mão para selecionar. */}
      {state === 'failed' && <input readOnly aria-label={label} value={value} onFocus={(e) => e.target.select()} className="w-full rounded-lg border border-white/10 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-200" />}
    </>
  )
}
