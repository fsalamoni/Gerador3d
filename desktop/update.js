/**
 * Aviso de versão nova. Uma consulta por abertura do app ao Release público do GitHub;
 * nada do usuário vai junto. Sem internet ou com erro: fica quieto.
 * Conferir a comparação: `node desktop/update.js`.
 */
const LATEST = 'https://api.github.com/repos/fsalamoni/Gerador3d/releases/latest'

/** true quando a versão `a` é maior que `b` ("0.7.101" > "0.7.99"). */
function newer(a, b) {
  const x = String(a).split('.').map(Number)
  const y = String(b).split('.').map(Number)
  if (x.concat(y).some((n) => !Number.isInteger(n))) return false // tag estranha: não avisa
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0)
  }
  return false
}

/** Devolve { version, url } do Release mais novo, ou null se não há nada novo. */
async function latest(current) {
  try {
    const r = await fetch(LATEST, { headers: { 'user-agent': 'Gerador3D' }, signal: AbortSignal.timeout(8000) })
    if (!r.ok) return null
    const j = await r.json()
    const version = String(j.tag_name || '').replace(/^desktop-v/, '')
    // Só o endereço do próprio Release: o que a rede devolve não escolhe o que o app abre.
    const url = `https://github.com/fsalamoni/Gerador3d/releases/tag/desktop-v${version}`
    return newer(version, current) ? { version, url } : null
  } catch (_) { return null }
}

module.exports = { newer, latest }

if (require.main === module) {
  const assert = require('assert')
  assert(newer('0.7.101', '0.7.99'))
  assert(newer('0.8', '0.7.101'))
  assert(!newer('0.7.99', '0.7.101'))
  assert(!newer('0.7.101', '0.7.101'))
  assert(!newer('abc', '0.7.1') && !newer('', '0.7.1') && !newer('1.x', '0.7.1'))
  const real = global.fetch
  const answer = (ok, tag) => { global.fetch = async () => ({ ok, json: async () => ({ tag_name: tag }) }) }
  ;(async () => {
    answer(true, 'desktop-v0.7.100')
    assert.deepStrictEqual(await latest('0.7.99'), { version: '0.7.100', url: 'https://github.com/fsalamoni/Gerador3d/releases/tag/desktop-v0.7.100' })
    assert.strictEqual(await latest('0.7.100'), null)
    answer(false, 'desktop-v9.9.9') // 403, 404, limite da API
    assert.strictEqual(await latest('0.7.99'), null)
    global.fetch = async () => { throw new Error('sem internet') }
    assert.strictEqual(await latest('0.7.99'), null)
    global.fetch = real
    console.log('update.js: 9 de 9')
  })()
}
