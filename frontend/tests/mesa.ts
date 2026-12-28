// Confere o que a mesa troca pela rede (pacote de expressão, ficha do jogador, arquivo recebido).
// Rodar em frontend/:  npx esbuild tests/mesa.ts --bundle --platform=node --define:import.meta.env={} --external:trystero | node
import * as THREE from 'three'
import {
  decodeFrame, encodeFrame, FRAME_BYTES, glbProblem, isNewer, parsePlayer, parseRoom, randomCode, restFrame, SHAPES,
} from '../src/lib/mesa'
import { streamState } from '../src/hooks/useStudioStream'

let failed = 0
const ok = (name: string, good: boolean) => { console.log(good ? 'PASS' : 'FAIL', name); if (!good) failed++ }

// Pacote: vai e volta dentro do erro de 1 byte por expressão; o giro da cabeça, em 0,01 rad.
const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, -0.5, 0.1, 'YXZ'))
const matrix = new THREE.Matrix4().compose(new THREE.Vector3(3, 4, -40), q, new THREE.Vector3(1, 1, 1)).toArray()
const blendshapes = Object.fromEntries(SHAPES.map((k, i) => [k, i / 50]))
const packet = new DataView(new ArrayBuffer(FRAME_BYTES))
encodeFrame({ blendshapes, matrix }, 70000, packet)
const got = restFrame()
ok('pacote tem 62 bytes', FRAME_BYTES === 62)
ok('tem rosto', decodeFrame(packet, got))
ok('expressões chegam iguais', SHAPES.every((k) => Math.abs(got.blendshapes[k] - blendshapes[k]) <= 0.5 / 255 + 1e-9))
const q2 = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().fromArray(got.matrix!))
ok('giro da cabeça chega igual', q.angleTo(q2) < 0.01)

// Sem rosto, valores estragados e pacote zerado viram repouso, nunca NaN.
encodeFrame({ blendshapes: {}, matrix: null }, 1, packet)
ok('sem rosto = repouso', !decodeFrame(packet, got) && JSON.stringify(got) === JSON.stringify(restFrame()))
encodeFrame({ blendshapes: { jawOpen: NaN, mouthSmileLeft: 9 }, matrix }, 1, packet)
decodeFrame(packet, got)
ok('NaN e excesso são contidos', got.blendshapes.jawOpen === 0 && got.blendshapes.mouthSmileLeft === 1)
decodeFrame(new DataView(new ArrayBuffer(FRAME_BYTES)), got)
ok('pacote zerado não gera NaN', got.matrix!.every(Number.isFinite))
ok('ordem dos pacotes', isNewer(0, -1) && isNewer(5, 4) && !isNewer(4, 5) && !isNewer(5, 5) && isNewer(2, 65534) && !isNewer(65534, 2))

// Sala
const room = randomCode(20)
ok('convite', parseRoom(`https://x/mesa#sala=${room}`) === room && parseRoom(` ${room} `) === room
  && parseRoom('#sala=curto') === null && parseRoom('') === null)

// Aviso do Estúdio: só diz "No ar" com o personagem montado na tela, câmera ligada e rosto à vista.
const air = { on: true, hasCharacter: true, link: { screens: 1, ready: 1, sending: null }, cameraOn: true, faceSeen: true }
ok('no ar', streamState(air).tone === 'live')
ok('fora do ar', streamState({ ...air, on: false }).tone === 'off')
ok('falta algo = espera', [
  { hasCharacter: false }, { cameraOn: false }, { faceSeen: false }, { link: { screens: 0, ready: 0, sending: null } },
  { link: { screens: 1, ready: 0, sending: null } }, { link: { screens: 1, ready: 0, sending: 0.4 } },
].every((change) => streamState({ ...air, ...change }).tone === 'wait'))

// Ficha do jogador vinda de fora
const id = randomCode(12)
const file = 'a'.repeat(64)
ok('ficha válida', parsePlayer({ id, name: ' Ana ', character: { kind: 'glb', hash: file } })?.name === 'Ana')
ok('ficha sem id é recusada', parsePlayer({ name: 'x' }) === null && parsePlayer(null) === null && parsePlayer('x') === null)
for (const path of ['https://mal.example/a.glb', '//mal.example/a.glb', '/models/../api/local/jobs', '/files/x/model.glb']) {
  ok(`caminho de fora é ignorado: ${path}`, parsePlayer({ id, character: { kind: 'glb', path } })!.character === null)
}

// Arquivo recebido
const glb = (json: unknown) => {
  const body = new TextEncoder().encode(typeof json === 'string' ? json : JSON.stringify(json))
  const out = new Uint8Array(20 + body.length), v = new DataView(out.buffer)
  v.setUint32(0, 0x46546c67, true); v.setUint32(12, body.length, true); v.setUint32(16, 0x4e4f534a, true)
  out.set(body, 20)
  return out.buffer
}
ok('glb inteiro passa', glbProblem(glb({ buffers: [{ byteLength: 4 }], images: [{ bufferView: 0 }, { uri: 'data:image/png;base64,' }] })) === null)
ok('glb com endereço de fora é recusado', glbProblem(glb({ images: [{ uri: 'http://127.0.0.1:8765/api/local/jobs' }] })) !== null)
ok('glb com buffer de fora é recusado', glbProblem(glb({ buffers: [{ uri: 'x.bin' }] })) !== null)
ok('lixo é recusado', glbProblem(new ArrayBuffer(3)) !== null && glbProblem(new ArrayBuffer(64)) !== null && glbProblem(glb('{')) !== null && glbProblem(glb('null')) !== null)

process.exit(failed ? 1 : 0)
