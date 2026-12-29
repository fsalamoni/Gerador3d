/**
 * Creature presets — bundle eye/mouth/hair anatomy options so a humanoid can be
 * adapted from human toward a species in one click ("humano primeiro, criaturas
 * depois", per CLAUDE.md). Each preset only sets the anatomy *options*; the
 * geometry builders (face-rig, hair-anatomy) do the work.
 */
import type { EyeOptions, MouthOptions } from './face-rig'
import type { HairOptions } from './hair-anatomy'

export interface CreaturePreset {
  id: string
  label: string
  eye?: EyeOptions
  mouth?: MouthOptions
  hair?: HairOptions
  /** Pelo em camadas por cima da pele pintada. */
  fur?: boolean
  /** Escamas com relevo, tirado da própria pintura. */
  scales?: boolean
}

export const CREATURE_PRESETS: CreaturePreset[] = [
  {
    id: 'human',
    label: 'Humano',
    eye: { pupilShape: 'round' },
    mouth: {},
  },
  {
    id: 'feline',
    label: 'Felino (gato)',
    eye: { pupilShape: 'slit-vertical', pupilNarrow: 0.3, irisColor: 0x9ac24a, keepPainted: true, irisFrac: 0.74, pupilFrac: 0.3 },
    mouth: { fangs: true, incisors: 0.3, gumColor: 0xb87772, tongueColor: 0xc9807e, throat: 'sink', cat: true },
    fur: true,
  },
  {
    id: 'reptile',
    label: 'Réptil / Dragão',
    eye: { pupilShape: 'slit-vertical', pupilNarrow: 0.18, irisColor: 0xc9a227, keepPainted: true, lowerLid: 0.55 },
    mouth: { fangs: true },
    scales: true,
  },
  {
    id: 'canine',
    label: 'Canino (lobo)',
    eye: { irisColor: 0x7a5a2a, keepPainted: true },
    mouth: { fangs: true, toothScale: 1.6 },
  },
  {
    id: 'bird',
    label: 'Ave (bico)',
    eye: { pupilShape: 'round', irisColor: 0xd9901a },
    mouth: { beak: true },
  },
  {
    id: 'bigeye',
    label: 'Olhos grandes (anime)',
    eye: { size: 1.4, irisFrac: 0.55, pupilFrac: 0.3 },
    mouth: {},
  },
]

export function presetById(id: string | undefined | null): CreaturePreset | undefined {
  if (!id) return undefined
  return CREATURE_PRESETS.find((p) => p.id === id)
}
