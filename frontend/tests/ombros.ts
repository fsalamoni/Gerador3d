// Confere o recorte dos ombros para cima (só a conta; o detector precisa de navegador).
// Rodar em frontend/:  npx esbuild tests/ombros.ts --bundle --platform=node --define:import.meta.env={} | node
import { boxAround } from '../src/lib/shoulder-crop'

let failed = 0
const ok = (name: string, good: boolean) => { console.log(good ? 'PASS' : 'FAIL', name); if (!good) failed++ }

// Corpo inteiro: rosto de 100 px numa imagem de 1000.
const b = boxAround({ x: 500, top: 200, chin: 300 }, 1000, 1000)!
ok('corpo inteiro vira ombros para cima', b.y === 0 && b.y + b.h === 410 && b.x === 280 && b.w === 440)
ok('rosto fica com pelo menos um quinto do recorte', 100 / b.h > 0.2)
const low = boxAround({ x: 500, top: 500, chin: 600 }, 1000, 1000)!
ok('sobra lugar para chapéu e chifre', low.y === 250)
const edge = boxAround({ x: 50, top: 100, chin: 200 }, 1000, 1000)!
ok('não sai da imagem', edge.x === 0 && edge.y === 0 && edge.w === 270)
ok('busto fica como está', boxAround({ x: 500, top: 300, chin: 700 }, 1000, 1000) === null)
ok('recorte que não tira quase nada não vale', boxAround({ x: 500, top: 400, chin: 600 }, 1000, 900) === null)

process.exit(failed ? 1 : 0)
