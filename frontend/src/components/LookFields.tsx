/** Dentes, língua e íris: os mesmos campos no painel do rosto e na tela principal do Estúdio. */
import type { AvatarLook } from '../lib/avatar-recipe'

type Teeth = NonNullable<AvatarLook['teeth']>

export default function LookFields({ look, onChange }: { look: AvatarLook; onChange: (next: AvatarLook) => void }) {
  const teeth = (patch: Partial<Teeth>) => onChange({ ...look, teeth: { ...look.teeth, ...patch } })
  const select = 'mt-0.5 w-full rounded-md border border-white/10 bg-slate-800/60 px-1.5 py-1 text-xs text-slate-100'
  return (
    <div className="mt-1.5 grid grid-cols-2 gap-2 text-[11px] text-slate-300">
      <label>
        Tipo de dente
        <select value={look.teeth?.kind ?? ''} onChange={(e) => teeth({ kind: (e.target.value || undefined) as Teeth['kind'] })} className={select}>
          <option value="">Do personagem</option>
          <option value="normal">Normal</option>
          <option value="vampire">Vampiro</option>
          <option value="serrated">Serrilhado</option>
          <option value="orc">Orc</option>
          <option value="flat">Retos (herbívoro)</option>
          <option value="none">Sem dentes</option>
        </select>
      </label>
      <label>
        Tamanho
        <select value={look.teeth?.size ?? 'medium'} onChange={(e) => teeth({ size: e.target.value as Teeth['size'] })} className={select}>
          <option value="short">Curto</option>
          <option value="medium">Médio</option>
          <option value="long">Longo</option>
        </select>
      </label>
      <label className="flex items-center justify-between gap-2">
        <span>Cor dos dentes</span>
        <span className="flex items-center gap-1">
          {look.teeth?.color && (
            <button type="button" onClick={() => teeth({ color: undefined })} className="text-slate-500 hover:text-white">
              original
            </button>
          )}
          <input
            type="color" value={look.teeth?.color ?? '#f3eee4'} onChange={(e) => teeth({ color: e.target.value })}
            className="h-6 w-10 cursor-pointer rounded border border-white/10 bg-transparent"
          />
        </span>
      </label>
      <label>
        Sombra dos dentes
        <input
          type="range" min={0} max={1} step={0.05} value={look.teeth?.shade ?? 0.5}
          onChange={(e) => teeth({ shade: Number(e.target.value) })} className="w-full accent-brand-500"
        />
      </label>
      <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={look.tongue !== false} onChange={(e) => onChange({ ...look, tongue: e.target.checked ? undefined : false })} />
        Língua
      </label>
      <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={look.iris !== false} onChange={(e) => onChange({ ...look, iris: e.target.checked ? undefined : false })} />
        Íris e pupila
      </label>
      <label className="flex items-center gap-1.5" title="Para personagem que já veio de óculos: a armação não entorta quando ele ri ou franze o nariz. Vale em rosto sem focinho.">
        <input type="checkbox" checked={look.glasses === true} onChange={(e) => onChange({ ...look, glasses: e.target.checked ? true : undefined })} />
        Usa óculos
      </label>
      <label className="flex items-center gap-1.5" title="Fios de pelo em 3D por cima da pele, só na espécie Felino. Desmarque se a transmissão engasgar numa placa de vídeo fraca.">
        <input type="checkbox" checked={look.fur !== false} onChange={(e) => onChange({ ...look, fur: e.target.checked ? undefined : false })} />
        Pelo em 3D (felinos)
      </label>
    </div>
  )
}
