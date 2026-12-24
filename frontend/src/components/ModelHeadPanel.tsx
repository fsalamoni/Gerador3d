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
// Traços de criatura: morphs "id16"… do mesmo arquivo, na ordem de CREATURE em build-model-head.py.
const CREATURE_LABELS = [
  'Orelhas pontudas', 'Orelhas (tamanho)', 'Arcada da testa', 'Mandíbula (para a frente)',
  'Presas', 'Nariz largo e chato', 'Nariz comprido', 'Focinho curto', 'Orelhas no alto', 'Chifres',
]
const ALL = MODES + CREATURE_LABELS.length
/** Raças prontas: pesos de formato (índice → peso) e cores. O que não está na lista volta a zero. */
const RACES: { name: string; shape: Record<number, number>; skin: string; iris: string; hair: string }[] = [
  { name: 'Humano', shape: {}, skin: '#deac94', iris: '#704e2e', hair: '#342116' },
  { name: 'Elfo', shape: { 16: 2.2, 1: -0.8, 4: 0.5, 12: 0.8 }, skin: '#ecd2bd', iris: '#4f8a5b', hair: '#d9c48a' },
  { name: 'Orc', shape: { 16: 0.8, 18: 2.2, 19: 2, 20: 2.2, 21: 1.8, 3: 1.5, 15: 1.5 }, skin: '#6f8a4a', iris: '#b3541e', hair: '#14110f' },
  { name: 'Tiefling', shape: { 25: 2.4, 16: 1.6, 18: 0.8, 20: 0.6 }, skin: '#a8443c', iris: '#e0b423', hair: '#14110f' },
  { name: 'Goblin', shape: { 16: 1.6, 17: 2.4, 22: 2, 4: -1, 0: -0.6, 20: 0.8 }, skin: '#8fa353', iris: '#d1a81f', hair: '#1c1a12' },
]
const SKIN = '#deac94'
const IRIS = '#704e2e'
const HAIR = '#342116'

/** Criatura pronta: só o tom da pelagem (multiplica a cor pintada; branco = original). */
export function CreatureTint({ avatar, modelUrl, onChange }: {
  avatar: RefObject<AvatarCanvasHandle>
  modelUrl: string
  onChange: () => void
}) {
  const [recipe, setRecipe] = useState<AvatarRecipe | null>(null)
  useEffect(() => {
    setRecipe(null)
    void loadRecipe(modelUrl).then(setRecipe)
  }, [modelUrl])
  if (!recipe) return null
  const set = (color: string) => {
    const next = { ...recipe, material: { ...recipe.material, color }, savedAt: Date.now() }
    setRecipe(next)
    avatar.current?.tintFaceRig(next)
    saveRecipe(modelUrl, next)
    onChange()
  }
  return (
    <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-slate-900/40 p-2 text-[11px] text-slate-300">
      <span className="flex-1">Tom da pelagem</span>
      <input
        type="color" value={recipe.material?.color ?? '#ffffff'} onChange={(e) => set(e.target.value)}
        className="h-6 w-10 cursor-pointer rounded border border-white/10 bg-transparent"
      />
      <button type="button" className="rounded border border-white/10 bg-slate-800/60 px-2 py-1 hover:bg-slate-800" onClick={() => set('#ffffff')}>
        Original
      </button>
    </div>
  )
}

export default function ModelHeadPanel({ avatar, modelUrl, onChange }: {
  avatar: RefObject<AvatarCanvasHandle>
  modelUrl: string
  onChange: () => void
}) {
  const [recipe, setRecipe] = useState<AvatarRecipe>({ ...DEFAULT_RECIPE, hair: true }) // o arquivo vem com cabelo
  useEffect(() => {
    void loadRecipe(modelUrl).then((r) => r && setRecipe(r))
  }, [modelUrl])

  const shape = Array.from({ length: ALL }, (_, i) => recipe.shape?.[i] ?? 0)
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
          onClick={() => set({ shape: shape.map((w, i) => (i < MODES ? (Math.random() + Math.random() + Math.random() - 1.5) * 1.6 : w)) })}
        >
          Sortear rosto
        </button>
        <button
          type="button"
          className="rounded border border-white/10 bg-slate-800/60 px-2 py-1 hover:bg-slate-800"
          onClick={() => set({ shape: shape.map((w, i) => (i < MODES ? 0 : w)) })}
        >
          Rosto médio
        </button>
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {RACES.map((race) => (
          <button
            key={race.name} type="button"
            className="rounded border border-white/10 bg-slate-800/60 px-2 py-1 hover:bg-slate-800"
            onClick={() => set({
              shape: shape.map((_, i) => race.shape[i] ?? 0),
              material: { ...recipe.material, color: race.skin }, irisColor: race.iris, hairColor: race.hair,
            })}
          >
            {race.name}
          </button>
        ))}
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
        <summary className="cursor-pointer text-slate-400">Formato do rosto e traços de criatura ({ALL} controles)</summary>
        <div className="mt-1 grid grid-cols-2 gap-x-3">
          {shape.map((w, i) => (
            <label key={i} className="block">
              <span className="text-slate-400">{i < MODES ? SHAPE_LABELS[i] : `Criatura: ${CREATURE_LABELS[i - MODES]}`}</span>
              <input
                type="range" min={i < MODES ? -3 : 0} max={3} step={0.05} value={w}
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
