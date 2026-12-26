// Confere o recorte dos ombros para cima (só a conta; o detector precisa de navegador).
// Rodar em frontend/:  npx esbuild tests/ombros.ts --bundle --platform=node --define:import.meta.env={} | node
import * as THREE from 'three'
import { bendNeck, bentShader } from '../src/lib/neck-bend'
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

// Pescoço: a cabeça vira e os ombros ficam. O desenho é da placa de vídeo; aqui, os encaixes no shader e a matriz que desfaz a pose.
const bent = bentShader(THREE.ShaderLib.standard.vertexShader)
ok('o pescoço encaixa no shader do three', ['float neckTurn()', 'inverseTransformDirection(transformedNormal', 'vec4 mvPosition = viewMatrix * mix('].every((t) => bent.includes(t)))
const [scene, root, base] = [new THREE.Scene(), new THREE.Group(), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.6, 0))]
root.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()))
root.position.set(0.1, 1.2, -0.3); root.scale.setScalar(1.7); root.quaternion.copy(base)
scene.add(root); scene.updateMatrixWorld(true)
const shoulder = new THREE.Vector3(0.3, -0.5, 0.1), stood = root.localToWorld(shoulder.clone())
const neck = bendNeck(scene, root, base, [0.4, 0.8])
root.quaternion.setFromEuler(new THREE.Euler(0.3, -0.2, 0.25)).multiply(base); scene.updateMatrixWorld(true)
;(scene.onBeforeRender as () => void)()
const turned = root.localToWorld(shoulder.clone())
ok('com a cabeça virada, o ombro volta ao lugar', turned.distanceTo(stood) > 0.1 && turned.applyMatrix4(neck.uNeckUndo.value).distanceTo(stood) < 1e-6)

process.exit(failed ? 1 : 0)
