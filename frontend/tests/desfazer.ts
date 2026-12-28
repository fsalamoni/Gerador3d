// Desfazer as mudanças de um personagem. Rodar em frontend/:
//   npx esbuild tests/desfazer.ts --bundle --platform=node --define:import.meta.env={} --log-level=error | node
const store = new Map<string, string>()
let room = Infinity // quantos caracteres cabem, para simular armazenamento cheio
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { if (v.length > room) throw new Error('cheio'); store.set(k, v) },
    removeItem: (k: string) => void store.delete(k),
  },
  location: { href: 'http://localhost/' },
})

import { DEFAULT_RECIPE, UNDO_GAP_MS, loadRecipe, saveRecipe, undoCount, undoRecipe } from '../src/lib/avatar-recipe'

let fail = 0
const ok = (name: string, cond: boolean, extra?: unknown) => {
  if (!cond) fail++
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' ' + JSON.stringify(extra)}`)
}

const url = '/models/teste.glb'
let now = 1_000_000
Date.now = () => now
const step = (gain: number, wait = UNDO_GAP_MS + 1) => { now += wait; saveRecipe(url, { ...DEFAULT_RECIPE, gain, savedAt: now }) }
const current = () => JSON.parse(store.get([...store.keys()].find((k) => k.startsWith('gr3d.recipe'))!)!).gain as number

ok('sem mudança, nada a desfazer', undoCount(url) === 0 && undoRecipe(url) === null)
step(1.1)
ok('a primeira mudança guarda o personagem como estava', undoCount(url) === 1)
step(1.2)
step(1.3, 100)
step(1.4, 100)
ok('mudanças seguidas (arrastar um controle) contam como um passo', undoCount(url) === 2, undoCount(url))
ok('desfazer volta ao estado antes do arrasto', undoRecipe(url)?.gain === 1.1 && current() === 1.1, current())
ok('desfazer de novo volta ao personagem sem ajuste', undoRecipe(url)?.gain === DEFAULT_RECIPE.gain && undoCount(url) === 0)
ok('desfazer não cria passo novo', undoRecipe(url) === null)

step(2)
step(2)
ok('gravar a mesma coisa não cria passo', undoCount(url) === 1, undoCount(url))

for (let g = 0; g < 30; g++) step(1 + g / 100)
ok('guarda no máximo 20 passos', undoCount(url) === 20, undoCount(url))

room = 5 * store.get([...store.keys()].find((k) => k.startsWith('gr3d.recipe'))!)!.length // cabe a receita, não cabem 20 passos
step(3)
ok('armazenamento cheio: larga os passos mais velhos e segue gravando', current() === 3 && undoCount(url) > 0 && undoCount(url) < 20, undoCount(url))
room = Infinity

void loadRecipe(url).then((r) => {
  ok('a receita lida é a que ficou', r?.gain === 3, r?.gain)
  console.log(fail ? `${fail} FAIL` : 'tudo certo')
  process.exit(fail ? 1 : 0)
})
