import * as THREE from 'three'
import type { AvatarRecipe } from './avatar-recipe'
import { presetById } from './creature-presets'
import { filmOf, wakeFilm } from './eye-film'
import { GRAIN_TOP, grainOf, type Grain } from './twin-skin'

/**
 * Acabamento do focinho e da boca do felino, só no desenho: a malha, os pontos e o arquivo do personagem não mudam. Chamar com o rosto montado.
 * Escama com relevo (a própria pintura serve de altura: o meio dela é claro e o sulco, escuro) e boca molhada por dentro.
 */
export function finishHide(mesh: THREE.Mesh, r: AvatarRecipe): void {
  const on = !!r.landmarks && !!presetById(r.presetId)?.scales
  for (const m of [mesh.material].flat() as THREE.MeshStandardMaterial[]) {
    if (!m.isMeshStandardMaterial || !m.map) continue
    const plain = (m.userData.plain ??= { bumpMap: m.bumpMap, bumpScale: m.bumpScale, roughness: m.roughness }) as Pick<THREE.MeshStandardMaterial, 'bumpMap' | 'bumpScale' | 'roughness'>
    if (!!m.bumpMap !== !!(on || plain.bumpMap)) m.needsUpdate = true
    m.bumpMap = on ? m.map : plain.bumpMap
    m.bumpScale = on ? 3 : plain.bumpScale
    // O brilho escolhido por quem usa manda.
    m.roughness = r.material?.roughness ?? (on ? Math.min(plain.roughness, 0.62) : plain.roughness)
    lend(m, on ? grainOf.get(mesh.geometry) : undefined)
  }
  const films: THREE.Mesh[] = []
  const cat = !!presetById(r.presetId)?.mouth?.cat
  mesh.traverse((o) => { if (filmOf.has((o as THREE.Mesh).geometry)) films.push(o as THREE.Mesh); if (o.name.endsWith('_muzzle') || (cat && /_(tongue|gums|inner)$/.test(o.name))) wet(o as THREE.Mesh) })
  films.forEach(wakeFilm)
}

const lent = new WeakMap<THREE.Material, { value: THREE.DataTexture | null }>()

/** Onde a pintura saiu borrada, o grão vem do mesmo ponto do outro lado do rosto (`twinSkin`): só o claro e escuro fino, a cor é a daqui. */
function lend(m: THREE.MeshStandardMaterial, grain?: Grain): void {
  const had = lent.get(m)
  if (!had && !grain) return
  const uGrain = had ?? { value: null }
  uGrain.value?.dispose()
  const { side, data } = grain ?? { side: 1, data: new Uint8Array([Math.round(255 / GRAIN_TOP)]) }
  const map = new THREE.DataTexture(data, side, side, THREE.RedFormat)
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  uGrain.value = map
  if (had) return
  lent.set(m, uGrain)
  const own = m.onBeforeCompile
  m.onBeforeCompile = (shader, renderer) => {
    own.call(m, shader, renderer)
    shader.uniforms.uGrain = uGrain
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_pars_fragment>', '#include <map_pars_fragment>\nuniform sampler2D uGrain;')
      .replace('#include <map_fragment>', `#include <map_fragment>\ndiffuseColor.rgb *= texture2D(uGrain, vMapUv).r * ${GRAIN_TOP.toFixed(1)};`)
      .replace('#include <bumpmap_pars_fragment>', THREE.ShaderChunk.bumpmap_pars_fragment
        .replace(/texture2D\( bumpMap, ([^)]+) \)\.x/g, `(texture2D( bumpMap, $1 ).x * texture2D( uGrain, $1 ).r * ${GRAIN_TOP.toFixed(1)})`))
  }
  m.customProgramCacheKey = () => 'grain' + m.onBeforeCompile
  m.needsUpdate = true
}

/** Língua e gengiva com grão de carne e saliva; dente liso. O fundo escuro continua fosco: liso, refletia a luz e virava cinza de plástico. */
function wet(mouth: THREE.Mesh): void {
  const material = mouth.material as THREE.MeshStandardMaterial
  mouth.geometry.computeBoundingBox()
  const wide = mouth.geometry.boundingBox!.getSize(new THREE.Vector3()).length() || 1
  const uniforms = { uWetFine: { value: 90 / wide }, uWetDeep: { value: 0.006 * wide } }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying vec3 vWetAt;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWetAt = position;')
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `uniform float uWetFine;
uniform float uWetDeep;
varying vec3 vWetAt;
float wetDice(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float wetNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 o = vec2(0.0, 1.0);
  return mix(mix(mix(wetDice(i), wetDice(i + o.yxx), f.x), mix(wetDice(i + o.xyx), wetDice(i + o.yyx), f.x), f.y),
    mix(mix(wetDice(i + o.xxy), wetDice(i + o.yxy), f.x), mix(wetDice(i + o.xyy), wetDice(i + 1.0), f.x), f.y), f.z);
}
void main() {`)
      .replace('#include <roughnessmap_fragment>', `float wetTooth = smoothstep(0.35, 0.6, diffuseColor.g) * step(diffuseColor.r, 1.6 * diffuseColor.g);
float wetHere = smoothstep(0.02, 0.12, dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)));
float wetSwell = wetNoise(vWetAt * uWetFine * 0.35);
float wetGrain = 0.65 * wetNoise(vWetAt * uWetFine) + 0.35 * wetNoise(vWetAt * uWetFine * 2.7);
diffuseColor.rgb *= mix(0.8 + 0.4 * wetGrain, 0.94 + 0.12 * wetGrain, wetTooth);
float roughnessFactor = mix(roughness, mix(0.34, 0.2, wetTooth), wetHere);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  float h = (wetSwell + 0.06 * wetGrain) * (1.0 - wetTooth) * uWetDeep;
  vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition), r1 = cross(dy, normal), r2 = cross(normal, dx);
  float det = dot(dx, r1) * faceDirection;
  normal = normalize(abs(det) * normal - sign(det) * (dFdx(h) * r1 + dFdy(h) * r2));
}`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
// Prega apertada da língua: ali o brilho virava um risco branco (minotauro).
material.specularColor = mix(material.specularColor, vec3(0.1), wetHere * (1.0 - smoothstep(0.02, 0.12, length(fwidth(nonPerturbedNormal)))));`)
  }
  material.customProgramCacheKey = () => 'wet' + material.onBeforeCompile // com e sem o pescoço dobrado são desenhos diferentes
}
