// Confere o recorte dos ombros para cima (só a conta; o detector precisa de navegador).
// Rodar em frontend/:  npx esbuild tests/ombros.ts --bundle --platform=node --define:import.meta.env={} | node
import * as THREE from 'three'
import { beardSway, bendNeck, bentShader, headMap, turnAtNeck } from '../src/lib/neck-bend'
import { faceYaw, isSnout } from '../src/lib/face-frame'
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
ok('o pescoço encaixa no shader do three', ['float neckTurn()', 'inverseTransformDirection(transformedNormal', 'vec4 mvPosition = viewMatrix * (mix(', 'attribute vec2 beard'].every((t) => bent.includes(t)))
const [scene, root, base] = [new THREE.Scene(), new THREE.Group(), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.6, 0))]
root.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()))
root.position.set(0.1, 1.2, -0.3); root.scale.setScalar(1.7); root.quaternion.copy(base)
scene.add(root); scene.updateMatrixWorld(true)
const shoulder = new THREE.Vector3(0.3, -0.5, 0.1), stood = root.localToWorld(shoulder.clone())
const m0 = root.children[0] as THREE.Mesh
const neck = bendNeck(scene, root, base, [m0], { eyes: root.localToWorld(new THREE.Vector3(0, 0.4, 0.5)), mouth: [root.localToWorld(new THREE.Vector3(0, 0.2, 0.5))] })
root.quaternion.setFromEuler(new THREE.Euler(0.3, -0.2, 0.25)).multiply(base)
const middle = root.worldToLocal(neck.pivot.clone())
turnAtNeck(root, neck); scene.updateMatrixWorld(true)
;(scene.onBeforeRender as () => void)()
const turned = root.localToWorld(shoulder.clone())
ok('com a cabeça virada, o ombro volta ao lugar', turned.distanceTo(stood) > 0.1 && turned.applyMatrix4(neck.uNeckUndo.value).distanceTo(stood) < 1e-6)
const still = neck.uNeckBody.value.equals(neck.uNeckUndo.value)
neck.body = 0.5
;(scene.onBeforeRender as () => void)()
const aside = stood.clone().sub(neck.pivot).applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.5).add(neck.pivot)
ok('girar só o corpo: o ombro gira em volta do pescoço, com a cabeça em qualquer pose', still && aside.distanceTo(stood) > 0.1 && root.localToWorld(shoulder.clone()).applyMatrix4(neck.uNeckBody.value).distanceTo(aside) < 1e-6)
ok('girar só o corpo: quem é cabeça se decide no lugar de antes do giro', bent.includes('uNeckMap, ((uNeckUndo *') && bent.includes('mix(uNeckBody * neckAt, neckAt, neckTurn())'))
neck.body = 0
ok('a cabeça gira em volta do pescoço', middle.length() > 0 && root.localToWorld(neck.pivot.clone().sub(neck.home).applyQuaternion(neck.rest.clone().invert()).divide(root.scale)).distanceTo(neck.pivot) < 1e-6)

// Tabaxi: cabeça larga sem pescoço à vista, ombreira que sobe até os olhos e aljava solta encostada na bochecha.
const block = (w: number, h: number, d: number, x: number, y: number, z: number) => { const g = new THREE.BoxGeometry(w, h, d, 12, 12, 12); g.translate(x, y, z); return g }
const joined = (gs: THREE.BufferGeometry[]) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(gs.flatMap((q) => [...q.toNonIndexed().getAttribute('position').array]), 3)); return new THREE.Mesh(g) }
// Peças que dividem vértices são uma malha só: tronco, pescoço, cabeça, ombreira e orelha. A aljava não divide nenhum.
const cat = joined([block(1.2, 0.6, 0.6, 0, -0.7, 0), block(0.4, 0.2, 0.4, 0, -0.3, 0), block(0.8, 0.8, 0.8, 0, 0.2, 0), block(0.3, 0.8, 0.3, -0.75, 0, 0), block(0.4 / 3, 0.6, 0.4 / 3, 0.8 / 3, 0.9, 0), block(0.1, 1.2, 0.1, 0.46, -0.2, 0)])
const spot = { eyes: new THREE.Vector3(0, 0.3, 0.4), mouth: [new THREE.Vector3(0, 0, 0.4)] }
const follow = (x: number, y: number, z: number) => headMap([cat], spot).at(new THREE.Vector3(x, y, z))
const near = (v: number, w: number) => Math.abs(v - w) < 0.02
ok('rosto, têmpora e ponta da orelha acompanham a cabeça', near(follow(0, 0, 0.39), 1) && near(follow(0.39, 0.35, -0.2), 1) && near(follow(0.8 / 3, 1.19, 0), 1))
ok('ombreira na altura dos olhos fica parada', near(follow(-0.85, 0.38, 0), 0) && near(follow(-0.65, 0.2, 0), 0))
ok('aljava solta encostada na bochecha fica parada', near(follow(0.5, 0.3, 0), 0))
ok('entre o rosto e o tronco a dobra é aos poucos', [-0.18, -0.1, 0, 0.1].some((y) => follow(0, y, -0.39) > 0.1 && follow(0, y, -0.39) < 0.9) && near(follow(0, -0.5, 0.29), 0))
const hat = joined([block(1.2, 0.6, 0.6, 0, -0.7, 0), block(0.4, 0.2, 0.4, 0, -0.3, 0), block(0.8, 0.8, 0.8, 0, 0.2, 0), block(0.9, 0.31, 0.9, 0, 0.77, 0)])
ok('chapéu solto vai com a cabeça', near(headMap([hat], spot).at(new THREE.Vector3(0.44, 0.9, 0)), 1))

// Minotauro: a pele do ombro encosta na bochecha e está presa nela; o lado de fora dela ia junto com a cabeça.
/** Pele única em volta dos cubinhos de 0,1 em que `solid` vale. */
const oneSkin = (solid: (x: number, y: number, z: number) => boolean) => {
  const at: number[] = []
  const full = (c: number[]) => solid(c[0] / 10 + 0.05, c[1] / 10 + 0.05, c[2] / 10 + 0.05)
  for (let x = -15; x < 15; x++) for (let y = -15; y < 8; y++) for (let z = -5; z < 5; z++) if (full([x, y, z])) for (let k = 0; k < 3; k++) for (const s of [0, 1]) {
    const c = [x, y, z]
    if (full(c.map((q, i) => q + (i === k ? 2 * s - 1 : 0)))) continue
    const corner = (u: number, v: number) => c.map((q, i) => (q + (i === k ? s : i === (k + 1) % 3 ? u : v)) / 10)
    const quad = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 0), corner(1, 1), corner(0, 1)]
    at.push(...(s ? quad : quad.reverse()).flat())
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3))
  return new THREE.Mesh(g)
}
const bull = oneSkin((x, y, z) => { const [w, d] = [Math.abs(x), Math.abs(z)]; return (y > -0.5 && w < 0.4 && d < 0.4) || (y < 0 && y > -0.5 && w < 1.2 && d < 0.3) })
const hide = headMap([bull], { eyes: new THREE.Vector3(0, 0.4, 0.4), mouth: [new THREE.Vector3(0, 0, 0.4)] })
ok('pele do ombro presa na bochecha: o lado de fora fica parado', [-0.6, 0.6].every((x) => hide.at(new THREE.Vector3(x, -0.02, 0.25)) < 0.05))
ok('e a cabeça dele continua virando', near(hide.at(new THREE.Vector3(0.39, 0.45, 0.39)), 1))

// Kobold do dono: um ponto marcado fora do lugar virava o personagem inteiro (a frente saía só do lábio de cima).
type Points = Record<'eyeLeft' | 'eyeRight' | 'mouthLeft' | 'mouthRight' | 'upperLip' | 'lowerLip', [number, number, number]>
const yawOf = (lm: Points) => {
  const p = (k: keyof Points) => new THREE.Vector3(...lm[k])
  const from = (k: keyof Points) => p(k).sub(p('eyeLeft').add(p('eyeRight')).multiplyScalar(0.5))
  return THREE.MathUtils.radToDeg(faceYaw([from('upperLip'), from('lowerLip')], [p('eyeRight').sub(p('eyeLeft')), p('mouthRight').sub(p('mouthLeft'))]))
}
const kobold: Points = { eyeLeft: [0.26, 0.445, 0.452], eyeRight: [0.495, 0.452, 0.129], mouthLeft: [0.071, 0.333, 0.405], mouthRight: [0.389, 0.333, -0.035], upperLip: [0.701, 0.138, 0.486], lowerLip: [0.667, 0.091, 0.468] }
const close = (a: number, b: number, by: number) => Math.abs(THREE.MathUtils.euclideanModulo(a - b + 180, 360) - 180) < by
const straight = yawOf(kobold)
ok('focinho comprido de lado: a frente sai certa', close(straight, 54, 2))
ok('lábio marcado de lado não vira o personagem', close(yawOf({ ...kobold, upperLip: [0.819, 0.142, 0.325] }), straight, 2))
ok('lábio marcado baixo num rosto chato não é focinho', !isSnout(new THREE.Vector3(0, -1.1, 0.12), new THREE.Vector3(0, 0, 1), 1))
ok('focinho que avança continua focinho', isSnout(new THREE.Vector3(0, -0.6, 1), new THREE.Vector3(0, 0, 1), 1))
ok('olho marcado fora do lugar quase não vira o personagem', close(yawOf({ ...kobold, eyeLeft: [0.307, 0.446, 0.387] }), straight, 6))
ok('clique que pegou a capa atrás não põe o personagem de costas', close(yawOf({ ...kobold, upperLip: [0.272, 0.061, -0.033] }), straight, 15))
ok('esquerda e direita trocadas: a frente continua certa', close(yawOf({ ...kobold, eyeLeft: kobold.eyeRight, eyeRight: kobold.eyeLeft, mouthLeft: kobold.mouthRight, mouthRight: kobold.mouthLeft }), straight, 2))
ok('de costas para o mundo, a frente continua certa', close(yawOf(Object.fromEntries(Object.entries(kobold).map(([k, [x, y, z]]) => [k, [-x, y, -z]])) as Points), straight + 180, 2))

// Balanço da barba: a ponta atrasa quando o queixo anda, volta sozinha e não depende de quantos quadros a placa faz.
{
  const swing = (fps: number) => {
    const geo = new THREE.BoxGeometry(1, 1, 1)
    geo.setAttribute('beard', new THREE.BufferAttribute(Float32Array.from({ length: 48 }, (_, i) => Number(geo.getAttribute('position').getY(i >> 1) < 0)), 2))
    const [head, lag] = [new THREE.Mesh(geo), new THREE.Vector3()]
    const step = beardSway([head], lag, 0.5)!
    let [still, most] = [0, 0]
    for (let f = 0; f < 3 * fps; f++) {
      const t = f / fps
      head.position.x = Math.min(1, Math.max(0, (t - 1) / 0.25))
      head.updateMatrixWorld()
      step(t)
      if (t < 1) still = Math.max(still, lag.length()); else most = Math.min(most, lag.x)
    }
    return { still, most, end: lag.length() }
  }
  const [slow, fast] = [swing(30), swing(144)]
  ok('barba: parada não treme, atrasa quando a cabeça anda e assenta', [slow, fast].every((s) => s.still === 0 && s.most < -0.1 && s.most > -0.5 && s.end < 0.002))
  ok('barba: o mesmo balanço a 30 e a 144 quadros', near(slow.most / fast.most, 1))
  ok('sem barba não há balanço', beardSway([new THREE.Mesh(new THREE.BoxGeometry())], new THREE.Vector3(), 1) === null)
}
process.exit(failed ? 1 : 0)
