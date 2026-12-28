/**
 * ObsView — a minimal, transparent, full-screen avatar render meant to be
 * captured by an OBS Browser Source (with "transparent background" enabled).
 *
 * It runs its own webcam + face tracking independently of the Studio, and
 * reads the model to display from the query string (?model=URL&kind=vrm|glb).
 * The face setup (recipe) comes from the link hash or from the local engine, since
 * OBS cannot see the app's localStorage.
 * Falls back to the procedural head when no model URL is provided.
 */
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import AvatarCanvas, { type AvatarCanvasHandle } from '../components/AvatarCanvas'
import { useFaceTracking } from '../hooks/useFaceTracking'
import { recipeFromHash } from '../lib/avatar-recipe'

export default function ObsView() {
  const [params] = useSearchParams()
  const model = params.get('model') ?? undefined
  const kindParam = params.get('kind')
  const kind = kindParam === 'vrm' || kindParam === 'glb' ? kindParam : undefined

  const [recipe] = useState(() => recipeFromHash(window.location.hash))

  const avatarRef = useRef<AvatarCanvasHandle>(null)
  const { videoRef, status, start } = useFaceTracking((frame) =>
    avatarRef.current?.applyFrame(frame),
  )

  // Auto-start tracking when the OBS source loads.
  useEffect(() => {
    void start()
  }, [start])

  // Medidor: `&fps=1` no link mostra os quadros por segundo desta página (o navegador chama o
  // desenho do personagem no mesmo passo), para medir na máquina real. Escreve na tela 1 vez por segundo.
  const fpsRef = useRef<HTMLDivElement>(null)
  const showFps = params.get('fps') === '1'
  useEffect(() => {
    if (!showFps) return
    let frames = 0, since = performance.now(), raf = 0
    const tick = (now: number) => {
      frames++
      if (now - since >= 1000) {
        if (fpsRef.current) fpsRef.current.textContent = `${Math.round((frames * 1000) / (now - since))} fps`
        frames = 0
        since = now
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [showFps])

  return (
    <div className="h-screen w-screen bg-transparent">
      <AvatarCanvas ref={avatarRef} modelUrl={model} modelKind={kind} recipe={recipe} transparent />
      {showFps && <div ref={fpsRef} className="absolute right-2 top-2 rounded bg-black/70 px-2 py-1 text-sm text-white" />}
      {/* Hidden webcam element (tracking input only). */}
      <video ref={videoRef} className="hidden" playsInline muted />
      {/* Sem câmera, o personagem fica em repouso. O aviso só aparece no modo de medição: no ar ele iria para a transmissão. */}
      {showFps && status === 'error' && (
        <div className="absolute left-2 top-2 rounded bg-red-600/80 px-2 py-1 text-xs text-white">
          camera error
        </div>
      )}
    </div>
  )
}
