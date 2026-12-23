/**
 * Construtor do rosto humano modelo: formato (combinações dos modos de identidade do ICT-FaceKit, morphs
 * "id0"… do próprio arquivo), tom de pele, cor dos olhos e cabelo. Tudo vai na receita, então o
 * /obs mostra o mesmo rosto. Como o modelo é do app e não do motor local, a receita viaja
 * no link do OBS: depois de mexer aqui, o link muda.
 */
import { useEffect, useState, type RefObject } from 'react'
import type { AvatarCanvasHandle } from './AvatarCanvas'
import { DEFAULT_RECIPE, loadRecipe, saveRecipe, type AvatarRecipe } from '../lib/avatar-recipe'

// Mesma ordem dos morphs "id0"… gravados por scripts/build-model-head.py.
const SHAPE_LABELS = [
  'Cabeça (tamanho)', 'Rosto (largura)', 'Rosto (comprimento)', 'Mandíbula (largura)',
  'Queixo (comprimento)', 'Queixo (para a frente)', 'Nariz (projeção)', 'Nariz (largura)',
  'Nariz (comprimento)', 'Boca (largura)', 'Lábios (grossura)', 'Olhos (distância)',
  'Olhos (tamanho)', 'Sobrancelhas (altura)', 'Testa (altura)', 'Pescoço (largura)',
]
const MODES = SHAPE_LABELS.length
const SKIN = '#deac94'
const IRIS = '#704e2e'
const HAIR = '#342116'

export default function ModelHeadPanel({ avatar, modelUrl, onChange }: {
  avatar: RefObject<AvatarCanvasHandle>
  modelUrl: string
  onChange: () => void
}) {
  const [recipe, setRecipe] = useState<AvatarRecipe>({ ...DEFAULT_RECIPE, hair: true }) // o arquivo vem com cabelo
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
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={recipe.hair} onChange={(e) => set({ hair: e.target.checked })} className="accent-brand-500" />
          <span>Cabelo curto</span>
        </label>
        <label className="flex items-center justify-between gap-2">
          <span>Cor do cabelo</span>
          <input
            type="color" value={recipe.hairColor ?? HAIR}
            onChange={(e) => set({ hairColor: e.target.value })}
            className="h-6 w-10 cursor-pointer rounded border border-white/10 bg-transparent"
          />
        </label>
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer text-slate-400">Formato do rosto ({MODES} controles)</summary>
        <div className="mt-1 grid grid-cols-2 gap-x-3">
          {shape.map((w, i) => (
            <label key={i} className="block">
              <span className="text-slate-400">{SHAPE_LABELS[i]}</span>
              <input
                type="range" min={-3} max={3} step={0.05} value={w}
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
