// Desfazer as mudanças de um personagem. Rodar em frontend/:
//   npx esbuild tests/desfazer.ts --bundle --platform=node --define:import.meta.env={} --log-level=error | node
const store = new Map<string, string>()
let room = Infinity // quantos caracteres cabem ao todo, para simular armazenamento cheio
const used = (but: string) => [...store].reduce((n, [k, v]) => n + (k === but ? 0 : k.length + v.length), 0)
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { if (used(k) + k.length + v.length > room) throw new Error('cheio'); store.set(k, v) },
    get length() { return store.size },
    key: (i: number) => [...store.keys()][i] ?? null,
    removeItem: (k: string) => void store.delete(k),
  },
  location: { href: 'http://localhost/' },
})

import { DEFAULT_LIVE, DEFAULT_RECIPE, DEFAULT_VIEW, UNDO_GAP_MS, keepVersion, loadRecipe, redoCount, redoRecipe, saveRecipe, stepRecipe, undoCount, undoGroup, undoRecipe } from '../src/lib/avatar-recipe'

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

// Gravar a mesma coisa (abrir e concluir um painel) e mudar logo em seguida: a mudança é um passo.
now += 10_000
step(3)
step(4, 800)
ok('mudança logo depois de uma gravação igual também se desfaz', undoRecipe(url)?.gain === 3, current())

// Refazer
now += 10_000
step(3.5)
step(3.6)
ok('desfazer e refazer voltam ao mesmo lugar', undoRecipe(url)?.gain === 3.5 && redoCount(url) === 1 && redoRecipe(url)?.gain === 3.6 && redoCount(url) === 0 && current() === 3.6, current())
ok('depois de refazer, o desfazer segue valendo', undoRecipe(url)?.gain === 3.5 && undoRecipe(url)?.gain === 3, current())
step(3.7)
ok('mudança nova depois de desfazer: não há mais o que refazer', redoCount(url) === 0 && redoRecipe(url) === null && current() === 3.7)

// Painel do rosto: tudo entre abrir e fechar é um passo; cancelar não deixa passo vazio.
now += 10_000
let steps = undoCount(url)
let end = undoGroup(url)
step(3.8)
step(3.9)
step(4.1)
end()
ok('painel: três gravações espaçadas viram um passo', undoCount(url) === steps + 1 && undoRecipe(url)?.gain === 3.7, [undoCount(url), current()])
steps = undoCount(url)
end = undoGroup(url)
step(3.8)
step(3.7) // cancelar: volta ao que estava ao abrir
end()
ok('painel cancelado: o desfazer pula o passo que não muda nada', undoRecipe(url)?.gain !== 3.7 && undoCount(url) === steps - 1, [undoCount(url), current()])
step(4.2, 100)
ok('depois de fechar o painel, a próxima mudança é um passo novo', undoRecipe(url) !== null && current() !== 4.2)

// Personagem sem nada a desfazer: mexer e cancelar não pode deixar um botão que não faz nada.
store.clear()
const fresh = '/models/novo.glb'
const set = (gain: number) => { now += 5000; saveRecipe(fresh, { ...DEFAULT_RECIPE, gain, savedAt: now }) }
end = undoGroup(fresh)
set(2)
set(DEFAULT_RECIPE.gain)
end()
ok('painel cancelado sem nada antes: não oferece desfazer', undoCount(fresh) === 0 && undoRecipe(fresh) === null, undoCount(fresh))
set(3)
ok('e a mudança seguinte se desfaz em um clique', undoCount(fresh) > 0 && undoRecipe(fresh)?.gain === DEFAULT_RECIPE.gain && undoCount(fresh) === 0, undoCount(fresh))

// Só o enquadramento mudou: a tela aplica e não recarrega o personagem (levava uns 6 s com o rosto desmontado).
store.clear()
const framed = '/models/enquadrado.glb'
const frame = (gain: number, body: number) => { now += 5000; saveRecipe(framed, { ...DEFAULT_RECIPE, gain, view: { ...DEFAULT_VIEW, turn: 0, body }, savedAt: now }) }
now += 5000
saveRecipe(framed, { ...DEFAULT_RECIPE, gain: 2, savedAt: now })
frame(2, 30)
frame(2, -20)
frame(3, -20)
ok('desfazer mais do que o enquadramento recarrega o personagem', stepRecipe(framed, undoRecipe)?.view === undefined)
ok('desfazer só o enquadramento não recarrega', stepRecipe(framed, undoRecipe)?.view?.body === 30)
ok('desfazer o primeiro enquadramento volta ao de fábrica', stepRecipe(framed, undoRecipe)?.view?.zoom === 1 && !(redoCount(framed) < 3))
ok('refazer só o enquadramento também não recarrega', stepRecipe(framed, redoRecipe)?.view?.body === 30)
ok('sem nada a refazer ou desfazer, nada acontece', stepRecipe('/models/nunca.glb', redoRecipe) === null && stepRecipe('/models/nunca.glb', undoRecipe) === null)

// Fundos com imagem grande em dois personagens, no limite do navegador (5 Mi caracteres).
store.clear()
room = 5 * 1024 * 1024
const image = (i: number) => 'data:image/jpeg;base64,' + String.fromCharCode(65 + i).repeat(400_000)
const paint = (who: string, i: number) => { now += 5000; saveRecipe(who, { ...DEFAULT_RECIPE, live: { ...DEFAULT_LIVE, bg: image(i) }, savedAt: now }) }
const saved = (who: string) => JSON.parse([...store].find(([k]) => k.startsWith('gr3d.recipe') && k.includes(who))?.[1] ?? 'null')?.live?.bg
const [one, two] = ['/models/um.glb', '/models/dois.glb']
for (let i = 0; i < 20; i++) paint(one, i)
paint(two, 1)
paint(two, 2)
paint(two, 3)
ok('histórico cheio de um personagem não impede gravar outro', saved('um') === image(19) && saved('dois') === image(3))
ok('histórico cheio de um personagem: o outro desfaz para o fundo certo', undoRecipe(two)?.live?.bg === image(2))

void keepVersion(two, 'com fundo').then(async (kept) => {
  ok('histórico cheio não impede salvar uma versão', kept)
  const r = await loadRecipe(two)
  ok('a receita lida é a que ficou', r?.live?.bg === image(2), r?.live?.bg?.slice(0, 30))
  console.log(fail ? `${fail} FAIL` : 'tudo certo')
  process.exit(fail ? 1 : 0)
})
