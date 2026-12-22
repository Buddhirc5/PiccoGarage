import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { liveryTexture, type LiveryId } from './livery';

/**
 * Loads the generated vehicle models (GLB), and normalises them: length along
 * +z (front), wheels on y = 0, scaled to a real-world length in metres.
 */
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, Promise<THREE.Object3D>>();

/** Models come out of image-to-3D with the length along x; flip says the nose points to -x. */
export const MODEL_INFO: Record<string, { length: number; flip: boolean }> = {
  '/assets/models/pbus.glb': { length: 10.6, flip: false },
  '/assets/models/sltb.glb': { length: 10.8, flip: false },
  '/assets/models/tuk.glb': { length: 2.7, flip: false },
  '/assets/models/pink.glb': { length: 12.2, flip: false },
  '/assets/models/leyland.glb': { length: 10.8, flip: false },
  '/assets/models/ashok.glb': { length: 11, flip: false },
  '/assets/models/tukking.glb': { length: 2.75, flip: false },
  '/assets/models/tukneon.glb': { length: 2.75, flip: false },
  '/assets/models/police.glb': { length: 4.6, flip: false },
  '/assets/models/car.glb': { length: 3.9, flip: false },
  '/assets/models/lorry.glb': { length: 6.4, flip: false },
};

/** Lighter versions made offline with meshoptimizer: 1 = near AI (~6k tris), 2 = far AI. */
const lodUrl = (url: string, n: 1 | 2) => url.replace('/models/', '/models/lod/').replace('.glb', `_${n}.glb`);

function prepare(url: string, infoKey = url): Promise<THREE.Object3D> {
  let p = cache.get(url);
  if (!p) {
    p = loader.loadAsync(url).then((gltf) => {
      const info = MODEL_INFO[infoKey];
      const inner = gltf.scene;
      inner.rotation.y = info.flip ? Math.PI / 2 : -Math.PI / 2; // length x -> z
      inner.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(inner);
      const size = box.getSize(new THREE.Vector3());
      const s = info.length / size.z;
      const c = box.getCenter(new THREE.Vector3());
      inner.position.set(-c.x * s, -box.min.y * s, -c.z * s);
      inner.scale.setScalar(s);
      const root = new THREE.Group();
      root.add(inner);
      root.userData.size = size.multiplyScalar(s);
      inner.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.castShadow = true;
        const mat = m.material as THREE.MeshStandardMaterial;
        mat.envMapIntensity = 1;
        if (mat.map) mat.map.anisotropy = 4;
      });
      return root;
    });
    cache.set(url, p);
  }
  return p;
}

export interface LoadedModel { root: THREE.Object3D; size: THREE.Vector3; setTint(hex: string): void; setFinish(f: 'gloss' | 'metallic' | 'matte'): void; dispose(): void; lod: boolean }

let blob: THREE.Texture | null = null;
/** Soft contact shadow for AI vehicles, far cheaper than a shadow-map caster. */
function blobShadow(size: THREE.Vector3): THREE.Mesh {
  if (!blob) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d')!, gr = g.createRadialGradient(32, 32, 4, 32, 32, 32);
    gr.addColorStop(0, 'rgba(0,0,0,0.85)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    blob = new THREE.CanvasTexture(c);
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size.x * 1.35, size.z * 1.12), new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false, opacity: 0.7, color: 0x000000 }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.04; m.renderOrder = 1;
  return m;
}

/**
 * Where a design may go on each body. wheels: the two axles along the body
 * (fraction from the middle), hub height and tyre radius in metres. panel:
 * bottom and top of the flat side panel, then the height below which the rear
 * and the front keep their own look (fractions of body height). dyed: 1 when
 * the body colour itself has to be painted over (the red route bus); on white
 * bodies warm colours are lamps.
 */
const ART_KIT: Record<string, { wheels: THREE.Vector4; panel: THREE.Vector4; dyed: number }> = {
  '/assets/models/pbus.glb': { wheels: new THREE.Vector4(-0.22, 0.31, 0.72, 0.68), panel: new THREE.Vector4(0.2, 0.535, 0.2, 0.25), dyed: 0 },
  '/assets/models/sltb.glb': { wheels: new THREE.Vector4(-0.225, 0.315, 0.6, 0.56), panel: new THREE.Vector4(0.16, 0.555, 0.2, 0.4), dyed: 1 },
  '/assets/models/tuk.glb': { wheels: new THREE.Vector4(-0.32, 0.42, 0.21, 0.2), panel: new THREE.Vector4(2, 2, 0, 0), dyed: 0 },
};

/**
 * Looks up the livery atlas (see livery.ts) for this bit of bodywork: side,
 * front, rear or roof by which way it faces. Gradients come from the body
 * position so there is no seam where two panels meet.
 */
const ART_GLSL = `
uniform sampler2D uArt; uniform vec3 uSize; uniform vec4 uWheels, uPanel; uniform float uDyed; varying vec3 vBodyP, vBodyN;
vec3 bodyArt() {
  vec3 n = normalize(vBodyN), q = vBodyP / uSize + vec3(0.5, 0.0, 0.5), dx = dFdx(q), dy = dFdy(q);
  q = clamp(q, 0.004, 0.996);
  vec2 uv, gx, gy; // panel coordinates 0..1, then moved into the atlas
  vec4 cell;
  if (n.y > 0.8) { uv = q.zx; gx = dx.zx; gy = dy.zx; cell = vec4(0.5, 0.0, 0.5, 1.0 / 3.0); }
  else if (abs(n.z) > 0.72) {
    float s = n.z > 0.0 ? 1.0 : -1.0;
    uv = vec2(s > 0.0 ? q.x : 1.0 - q.x, q.y); gx = dx.xy; gy = dy.xy; cell = vec4(s > 0.0 ? 0.0 : 0.25, 0.0, 0.25, 1.0 / 3.0);
  } else {
    bool left = n.x < 0.0;
    uv = vec2(left ? q.z : 1.0 - q.z, q.y); gx = dx.zy; gy = dy.zy; cell = vec4(0.0, left ? 2.0 / 3.0 : 1.0 / 3.0, 1.0, 1.0 / 3.0);
  }
  return textureGrad(uArt, cell.xy + uv * cell.zw, gx * cell.zw, gy * cell.zw).rgb;
}`;

/**
 * Returns an independent instance (own material, shared geometry/textures).
 * lod: AI vehicles get near/far simplified meshes, no shadow-map casting and a blob shadow.
 * livery: a painted design projected onto the bodywork instead of a tint.
 */
export async function loadModel(url: string, shareMaterial = false, lod = false, coat = false, livery?: LiveryId): Promise<LoadedModel> {
  let root: THREE.Object3D, proto: THREE.Object3D;
  if (lod) {
    const [a, b] = await Promise.all([prepare(lodUrl(url, 1), url), prepare(lodUrl(url, 2), url)]);
    proto = a;
    const big = (MODEL_INFO[url]?.length ?? 4) > 6;
    const l = new THREE.LOD();
    l.addLevel(a.clone(true), 0); l.addLevel(b.clone(true), big ? 90 : 60);
    l.traverse((o) => { o.castShadow = false; });
    root = new THREE.Group(); root.add(l, blobShadow(a.userData.size as THREE.Vector3));
  } else {
    proto = await prepare(url);
    root = proto.clone(true);
  }
  const mats: THREE.MeshStandardMaterial[] = [];
  const tint = { value: new THREE.Color(1, 1, 1) };
  const finish = { value: new THREE.Vector3(0, 0.3, 0.1) }; // x: weight, y: roughness, z: metalness
  const size = proto.userData.size as THREE.Vector3;
  const art = livery && !shareMaterial ? await liveryTexture(livery, size, lod || !coat) : null;
  const kit = ART_KIT[url] ?? ART_KIT['/assets/models/tuk.glb'];
  root.updateMatrixWorld(true);
  if (!shareMaterial) {
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const src = m.material as THREE.MeshStandardMaterial;
      let mat: THREE.MeshStandardMaterial;
      if (coat) {
        // clearcoat: a second glossy specular lobe over the paint (masked to bodywork below)
        const ph = new THREE.MeshPhysicalMaterial();
        THREE.MeshStandardMaterial.prototype.copy.call(ph, src);
        ph.defines = { STANDARD: '', PHYSICAL: '' };
        ph.clearcoat = 0.85; ph.clearcoatRoughness = 0.07;
        mat = ph;
      } else mat = src.clone();
      // Repaint only the bodywork: bright, colourless, non-metallic paint takes the tint; glass, chrome, tyres and stripes keep theirs.
      const body = { value: m.matrixWorld.clone() };
      if (art) mat.defines = { ...mat.defines, LIVERY: '' };
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uTint = tint; sh.uniforms.uFinish = finish;
        if (art) {
          Object.assign(sh.uniforms, { uArt: { value: art }, uBody: body, uSize: { value: size }, uWheels: { value: kit.wheels }, uPanel: { value: kit.panel }, uDyed: { value: kit.dyed } });
          sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uBody; varying vec3 vBodyP, vBodyN;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBodyP = (uBody * vec4(position, 1.0)).xyz; vBodyN = mat3(uBody) * normal;');
        }
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nuniform vec3 uTint; uniform vec3 uFinish;${art ? ART_GLSL : ''}`)
          .replace('#include <map_fragment>', `#include <map_fragment>
            float paintW, glassW = 0.0;
            { float mx = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)); float mn = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
              paintW = smoothstep(0.2, 0.42, mx) * (1.0 - smoothstep(0.1, 0.28, (mx - mn) / max(mx, 0.001)));
              #if defined(USE_METALNESSMAP) && defined(USE_ROUGHNESSMAP)
              // glass and chrome are metallic, whitewall tyres and lamps are rough: never repaint them
              float mt = texture2D(metalnessMap, vMetalnessMapUv).b, rg = texture2D(roughnessMap, vRoughnessMapUv).g;
              paintW *= (1.0 - smoothstep(0.08, 0.24, mt)) * (1.0 - smoothstep(0.32, 0.6, rg));
              // pale, semi-metallic and mirror-smooth is window glass: make it dark so it reads as glass, not a grey panel
              glassW = smoothstep(0.35, 0.55, mn) * smoothstep(0.14, 0.24, mt) * (1.0 - smoothstep(0.5, 0.75, mt)) * (1.0 - smoothstep(0.04, 0.1, rg));
              #endif
              #ifdef LIVERY
              float sat = (mx - mn) / max(mx, 0.001);
              float cold = smoothstep(0.0, 0.08, diffuseColor.b - diffuseColor.r);
              float dyed = smoothstep(0.3, 0.6, sat) * smoothstep(0.03, 0.16, mx) * max(cold, uDyed);
              #ifdef USE_METALNESSMAP
              dyed *= 1.0 - smoothstep(0.2, 0.4, mt);
              #endif
              vec3 bn = normalize(vBodyN), bp = vBodyP / uSize; float ends = step(0.6, abs(bn.z));
              paintW *= 1.0 - ends * step(bp.y, mix(uPanel.z, uPanel.w, step(0.0, bn.z))); // lamps, bumpers and number plates
              // flat side panels (and the route bus's roof) are paint whatever stripes the model came with
              float flat_ = (1.0 - ends) * smoothstep(0.02, 0.1, mx) * max(step(uPanel.x, bp.y) * step(bp.y, uPanel.y) * step(0.6, abs(bn.x)) * step(0.3, abs(bp.x)), uDyed * step(0.87, bp.y));
              vec2 hub = vec2(min(abs(bp.z - uWheels.x), abs(bp.z - uWheels.y)) * uSize.z, vBodyP.y - uWheels.z);
              float rim = step(uWheels.w, length(hub)); flat_ *= rim;
              paintW = max(max(paintW * rim, flat_), dyed);
              diffuseColor.rgb = mix(diffuseColor.rgb, bodyArt() * mix(clamp(mx / 0.66, 0.35, 1.08), 1.0, 0.8 * flat_), paintW) * (1.0 - 0.9 * glassW);
              #else
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(mx) * uTint, paintW) * (1.0 - 0.9 * glassW);
              #endif
            }`)
          .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, uFinish.y, paintW * max(uFinish.x, ${art ? '1.0' : '0.0'}));`)
          .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, uFinish.z, paintW * max(uFinish.x, ${art ? '1.0' : '0.0'}));`)
          .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= paintW * (1.0 - step(0.85, uFinish.y));\n#endif');
      };
      mat.customProgramCacheKey = () => `bodytint${coat ? '-coat' : ''}${art ? '-art' : ''}`;
      m.material = mat; mats.push(mat);
    });
  }
  return {
    root,
    size: size.clone(),
    setTint(hex) { tint.value.set(hex); },
    setFinish(f) { finish.value.set(f === 'gloss' ? 0.7 : 1, f === 'metallic' ? 0.22 : f === 'matte' ? 0.92 : 0.18, f === 'metallic' ? 0.75 : f === 'matte' ? 0 : 0.15); },
    dispose() { mats.forEach((m) => m.dispose()); art?.dispose(); },
    lod,
  };
}

export function preload(urls: string[]): Promise<unknown> {
  return Promise.all(urls.map((u) => prepare(u)));
}

/** Shadow-only stand-in (LOD1 on layer 1, which only the sun's shadow camera renders). */
export async function shadowProxy(url: string): Promise<THREE.Object3D> {
  const p = (await prepare(lodUrl(url, 1), url)).clone(true);
  p.traverse((o) => { o.layers.set(1); o.castShadow = true; });
  return p;
}
export const SHADOW_LAYER = 1;
