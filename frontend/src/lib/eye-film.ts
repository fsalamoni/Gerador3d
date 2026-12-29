import * as THREE from 'three'

/** Membrana do olho do réptil: uma casca sobre cada olho. `film`: de 0 no canto de dentro a 1 no de fora, altura de −1 a 1 e qual olho. `rise`: onde as pálpebras se encontram. */
export interface Film { position: Float32Array; normal: Float32Array; film: Float32Array; index: Uint16Array; color: number[]; rise: number }
/** A membrana de cada malha de pálpebras. À parte dela: num arquivo exportado viraria uma casca maciça sobre o olho. */
export const filmOf = new WeakMap<THREE.BufferGeometry, Film>()

export interface Sweep { cover: number; on: boolean; was: number }
/**
 * Quanto a membrana cobre: avança numa piscada rápida e recolhe um pouco depois de o olho abrir. Fechar devagar, ou olhar para baixo, não a
 * chama: parada no meio do olho ela é sinal de bicho doente.
 */
export function sweep(s: Sweep, blink: number, dt: number): void {
  if (dt <= 0) return
  const rate = (blink - s.was) / dt
  s.was = blink
  if (rate > 2.5 && blink > 0.25) s.on = true
  else if (rate < 0.5 && blink < 0.8) s.on = false
  s.cover = Math.max(0, Math.min(1, s.cover + (s.on ? dt / 0.07 : -dt / 0.22)))
}

/** Liga a membrana às pálpebras: só está na cena enquanto passa pelo olho. */
export function wakeFilm(lids: THREE.Mesh): void {
  const from = filmOf.get(lids.geometry)
  if (!from) return
  filmOf.delete(lids.geometry)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(from.position, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(from.normal, 3))
  geo.setAttribute('film', new THREE.BufferAttribute(from.film, 3))
  geo.setIndex(new THREE.BufferAttribute(from.index, 1))
  const uCover = { value: new THREE.Vector2() }
  const uShut = { value: new THREE.Vector2() }
  const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color().fromArray(from.color), roughness: 0.25, transparent: true, depthWrite: false, side: THREE.DoubleSide })
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uCover, uShut })
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 film;\nvarying vec3 vFilm;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFilm = film;')
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec2 uCover;\nuniform vec2 uShut;\nvarying vec3 vFilm;')
      .replace('#include <map_fragment>', `// Só na fresta entre as pálpebras: por baixo delas, vazava onde o olho é mais saltado.
float lid = vFilm.z < 0.5 ? uShut.x : uShut.y;
if (vFilm.y > mix(1.15, ${(2 * from.rise - 0.96).toFixed(3)}, lid) || vFilm.y < mix(-1.15, ${(2 * from.rise - 1.12).toFixed(3)}, lid)) discard;
float reach = 1.3 * (vFilm.z < 0.5 ? uCover.x : uCover.y) - 0.15 + 0.1 * vFilm.y * vFilm.y;
float rim = smoothstep(reach - 0.14, reach - 0.03, vFilm.x);
diffuseColor.a = (1.0 - smoothstep(reach - 0.03, reach, vFilm.x)) * mix(0.5, 0.85, rim);
if (diffuseColor.a < 0.01) discard;
// Sombra da órbita: sem ela a membrana acendia no meio da pele escura.
float brink = min(min(vFilm.x, 1.0 - vFilm.x), 0.5 - 0.5 * abs(vFilm.y));
diffuseColor.rgb *= (1.0 - 0.35 * rim) * mix(0.25, 1.0, smoothstep(-0.05, 0.3, brink));`)
  }
  mat.customProgramCacheKey = () => `film${from.rise}` // a altura do encontro está escrita no desenho e muda por espécie
  const film = new THREE.Mesh(geo, mat)
  film.name = 'GR3D_EyeFilm'
  lids.geometry.addEventListener('dispose', () => { geo.dispose(); mat.dispose() })
  const eyes: Sweep[] = [0, 1].map(() => ({ cover: 0, on: false, was: 0 }))
  let last = performance.now()
  lids.add(film) // no primeiro desenho, ainda sem cobrir nada: montar o desenho dela na primeira piscada travava a imagem
  lids.onBeforeRender = () => {
    const now = performance.now()
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now
    eyes.forEach((eye, e) => sweep(eye, lids.morphTargetInfluences?.[lids.morphTargetDictionary?.[e ? 'eyeBlinkRight' : 'eyeBlinkLeft'] ?? -1] ?? 0, dt))
    uCover.value.set(eyes[0].cover, eyes[1].cover)
    uShut.value.set(eyes[0].was, eyes[1].was)
    if (eyes.some((eye) => eye.on || eye.cover)) { if (!film.parent) lids.add(film) } else film.removeFromParent()
  }
}
