/**
 * MesaScreen — a tela da mesa, para uma fonte de navegador no OBS (fundo transparente).
 *
 * `/mesa/tela#sala=…` mostra todos os jogadores; `?j=<jogador>` mostra só um, para quem prefere uma
 * fonte por jogador. `nomes=1` escreve o nome embaixo e `fps=1` mostra os quadros por segundo.
 * Não usa câmera: só recebe números e desenha, com o mesmo AvatarCanvas do Studio e do `/obs`.
 */
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import AvatarCanvas, { type AvatarCanvasHandle } from '../components/AvatarCanvas'
import { joinAsViewer, parseRoom, type Seat } from '../lib/mesa'

const inObs = 'obsstudio' in window

/** Colunas que deixam o maior quadrado possível para cada jogador. */
function columns(n: number, w: number, h: number): number {
  let best = 1
  for (let c = 1; c <= n; c++) {
    const side = (k: number) => Math.min(w / k, h / Math.ceil(n / k))
    if (side(c) > side(best)) best = c
  }
  return best
}

export default function MesaScreen() {
  const [params] = useSearchParams()
  const [room] = useState(() => parseRoom(window.location.hash))
  const only = params.get('j')
  const [seats, setSeats] = useState<Seat[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight })
  const canvases = useRef(new Map<string, AvatarCanvasHandle>())

  useEffect(() => {
    if (!room) return
    return joinAsViewer(room, 'tela', {
      seats: setSeats,
      frame: (s) => canvases.current.get(s.info.id)?.applyFrame(s.frame),
      problem: setProblem,
    }, only)
  }, [room, only])

  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const shown = seats.filter((s) => s.url && s.info.character)
  const cols = columns(shown.length, size.w, size.h)
  // Dentro do OBS nada de texto vai ao ar: os avisos aparecem no painel da mesa.
  const notice = inObs || shown.length > 0 ? null
    : !room ? 'Este endereço está sem o código da sala. Copie de novo no painel da mesa.'
      : problem ?? 'Esperando os jogadores entrarem…'

  return (
    <div className="flex h-screen w-screen flex-wrap content-center justify-center overflow-hidden bg-transparent">
      {shown.map((s) => (
        <div
          key={s.info.id}
          data-player={s.info.id}
          className="relative"
          style={{ width: `${100 / cols}%`, height: `${100 / Math.ceil(shown.length / cols)}%` }}
        >
          <AvatarCanvas
            // Outro arquivo ou outra receita: monta do zero, o AvatarCanvas só lê a receita ao carregar.
            key={s.url + JSON.stringify(s.info.character!.recipe)}
            ref={(h) => {
              if (!h) { canvases.current.delete(s.info.id); return }
              canvases.current.set(s.info.id, h)
              h.applyFrame(s.frame)
            }}
            modelUrl={s.url!}
            modelKind={s.info.character!.kind}
            recipe={s.info.character!.recipe}
            transparent
          />
          {params.get('nomes') === '1' && (
            <span className="absolute inset-x-0 bottom-3 mx-auto w-fit max-w-[90%] truncate rounded-lg bg-black/70 px-4 py-1.5 text-xl font-semibold text-white">
              {s.info.name}
            </span>
          )}
        </div>
      ))}
      {notice && <p className="self-center rounded-lg bg-slate-900 px-4 py-3 text-sm text-slate-200">{notice}</p>}
      {params.get('fps') === '1' && <Fps />}
    </div>
  )
}

function Fps() {
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let frames = 0, since = performance.now(), raf = 0
    const tick = (now: number) => {
      frames++
      if (now - since >= 1000) {
        if (el.current) el.current.textContent = `${Math.round((frames * 1000) / (now - since))} fps`
        frames = 0
        since = now
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return <div ref={el} className="absolute right-2 top-2 rounded bg-black/70 px-2 py-1 text-sm text-white" />
}
