/**
 * Construtor do rosto humano modelo: formato (modos de identidade do ICT-FaceKit, morphs
 * "id0"… do próprio arquivo), tom de pele e cor dos olhos. Tudo vai na receita, então o
 * /obs mostra o mesmo rosto. Como o modelo é do app e não do motor local, a receita viaja
 * no link do OBS: depois de mexer aqui, o link muda.
 */
import { useEffect, useState, type RefObject } from 'react'
import type { AvatarCanvasHandle } from './AvatarCanvas'
import { DEFAULT_RECIPE, loadRecipe, saveRecipe, type AvatarRecipe } from '../lib/avatar-recipe'

const MODES = 16
const SKIN = '#deac94'
const IRIS = '#704e2e'

export default function ModelHeadPanel({ avatar, modelUrl, onChange }: {
  avatar: RefObject<AvatarCanvasHandle>
  modelUrl: string
  onChange: () => void
}) {
  const [recipe, setRecipe] = useState<AvatarRecipe>(DEFAULT_RECIPE)
  useEffect(() => {
    void loadRecipe(modelUrl).then((r) => r && setRecipe(r))
  }, [modelUrl])

  const shape = Array.from({ length: MODES }, (_, i) => recipe.shape?.[i] ?? 0)
  const set = (patch: Partial<AvatarRecipe>) => {
    const next = { ...recipe, ...patch, savedAt: Date.now() }
    setRecipe(next)
    avatar.current?.tintFaceRig(next)
    saveRecipe(modelUrl, next)
    onChange()
  }

  return (
    <div className="rounded-lg border border-white/10 bg-slate-900/40 p-3 text-[11px] text-slate-300">
      <div className="flex gap-2">
        <button
          type="button"
          className="flex-1 rounded border border-white/10 bg-slate-800/60 px-2 py-1 hover:bg-slate-800"
          // Soma de três sorteios: perto de uma curva em sino, rostos extremos ficam raros.
          onClick={() => set({ shape: shape.map(() => (Math.random() + Math.random() + Math.random() - 1.5) * 1.6) })}
        >
          Sortear rosto
        </button>
        <button
          type="button"
          className="rounded border border-white/10 bg-slate-800/60 px-2 py-1 hover:bg-slate-800"
          onClick={() => set({ shape: shape.map(() => 0) })}
        >
          Rosto médio
        </button>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="flex items-center justify-between gap-2">
          <span>Pele</span>
          <input
            type="color" value={recipe.material?.color ?? SKIN}
            onChange={(e) => set({ material: { ...recipe.material, color: e.target.value } })}
            className="h-6 w-10 cursor-pointer rounded border border-white/10 bg-transparent"
          />
        </label>
        <label className="flex items-center justify-between gap-2">
          <span>Olhos</span>
          <input
            type="color" value={recipe.irisColor ?? IRIS}
            onChange={(e) => set({ irisColor: e.target.value })}
            className="h-6 w-10 cursor-pointer rounded border border-white/10 bg-transparent"
          />
        </label>
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer text-slate-400">Formato do rosto ({MODES} controles)</summary>
        <div className="mt-1 grid grid-cols-2 gap-x-3">
          {shape.map((w, i) => (
            <label key={i} className="flex items-center gap-1.5">
              <span className="w-4 text-slate-500">{i + 1}</span>
              <input
                type="range" min={-2.5} max={2.5} step={0.05} value={w}
                onChange={(e) => set({ shape: shape.map((v, j) => (j === i ? Number(e.target.value) : v)) })}
                className="w-full accent-brand-500"
              />
            </label>
          ))}
        </div>
      </details>
    </div>
  )
}
