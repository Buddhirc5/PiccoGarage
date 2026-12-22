import * as THREE from 'three';
import { DEBUG_HOOKS } from '../config';
import { settings } from './settings';
import { Post, type Look, type PostParams } from './post';

/**
 * One WebGL renderer for the whole app. Screens hand it a "stage" (scene +
 * camera + update fn). The canvas is transparent, so menu screens can put
 * type and gradients behind the 3D vehicle; CSS decides where the canvas sits
 * and the renderer follows its size.
 */
export interface Stage {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  update?(dt: number, t: number): void;
  /** When set (the drive), the frame goes through bloom/grade/speed blur and resolution adapts to hold 60 fps. */
  post?: PostParams;
}

let renderer: THREE.WebGLRenderer;
let canvas: HTMLCanvasElement;
let stage: Stage | null = null;
let last = 0, time = 0;
let post: Post | null = null;
let prevNow = 0;
/** Dynamic resolution: fraction of the quality's pixel-ratio cap, tuned by frame time. */
let scale = 1;
const FIXED = /[?&]fixres/.test(location.search);
const pace = { acc: 0, n: 0, slow: 0, fast: 0, settle: 0 };

export function initRenderer(el: HTMLCanvasElement): void {
  canvas = el;
  renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: settings.quality !== 'low', powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.info.autoReset = false; // count every pass of a frame (shadow, scene, bloom, composite)
  renderer.shadowMap.type = THREE.PCFShadowMap;
  applyPixelRatio();
  new ResizeObserver(resize).observe(canvas);
  renderer.setAnimationLoop(loop);
}

const capRatio = () => Math.min(window.devicePixelRatio || 1, settings.quality === 'high' ? 2 : settings.quality === 'medium' ? 1.5 : 1);
export function applyPixelRatio(): void {
  // phones have 3x screens; rendering at 3x would cost 4x the pixels of 1.5x
  renderer.setPixelRatio(capRatio() * (stage?.post ? scale : 1));
  renderer.shadowMap.enabled = settings.quality !== 'low';
  if (settings.quality === 'low') { post?.dispose(); post = null; }
  resize();
}

/** Compile every shader in a stage up front, so nothing hitches mid-race. */
export async function warmUp(s: Stage): Promise<void> {
  try { await renderer.compileAsync(s.scene, s.camera); } catch { renderer.compile(s.scene, s.camera); }
  if (s.post && settings.quality !== 'low') { ensurePost(); resize(); post!.render(renderer, s.scene, s.camera, s.post, 0); }
}

function ensurePost() {
  if (!post && settings.quality !== 'low') post = new Post(settings.quality === 'high' ? 4 : 2, settings.quality === 'high' ? 5 : 4);
}

/**
 * Car-studio reflections for the showroom: a dark room with long overhead
 * softboxes, side strips and a red kicker behind. Bright narrow sources on
 * black are what draw the crisp highlight lines along bodywork.
 * Usage: `scene.environment = studioEnvironment()` (built once, then shared).
 */
let studioTex: THREE.Texture | null = null;
export function studioEnvironment(): THREE.Texture {
  if (studioTex) return studioTex;
  const sc = new THREE.Scene();
  const own: (THREE.BufferGeometry | THREE.Material)[] = [];
  const add = (geo: THREE.BufferGeometry, color: number, power: number, x: number, y: number, z: number, side: THREE.Side = THREE.DoubleSide) => {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side });
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.lookAt(0, 0, 0); sc.add(m); own.push(geo, mat);
  };
  add(new THREE.BoxGeometry(40, 24, 40), 0x24242a, 1, 0, 6, 0, THREE.BackSide);
  add(new THREE.PlaneGeometry(4, 22), 0xffffff, 9, -5, 13, 2);
  add(new THREE.PlaneGeometry(4, 22), 0xffffff, 9, 5, 13, 2);
  add(new THREE.PlaneGeometry(2.4, 9), 0xfff1e6, 7, -15, 5, 9);
  add(new THREE.PlaneGeometry(2.4, 9), 0xeaf2ff, 7, 15, 5, 9);
  add(new THREE.PlaneGeometry(16, 3), 0xffffff, 3.2, 0, 5, 17);
  add(new THREE.PlaneGeometry(26, 5), 0xff3322, 3.4, 0, 3, -18);
  const pm = new THREE.PMREMGenerator(renderer);
  studioTex = pm.fromScene(sc, 0.012).texture;
  pm.dispose(); own.forEach((o) => o.dispose());
  return studioTex;
}

/**
 * Reflections of the real sky: the city's sky dome, a ground disc and an HDR
 * sun pre-filtered into an environment map, so paint and glass reflect the
 * place you are driving through and catch bright sun glints (which bloom).
 */
export function skyEnvironment(sky: THREE.Mesh, sunOffset: THREE.Vector3, sunColor: THREE.Color, sunPower: number, ground: THREE.Color): THREE.WebGLRenderTarget {
  const sc = new THREE.Scene();
  const dome = new THREE.Mesh(sky.geometry, sky.material); dome.position.y = -20; sc.add(dome);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(950, 24), new THREE.MeshBasicMaterial({ color: ground }));
  disc.rotation.x = -Math.PI / 2; disc.position.y = -2; sc.add(disc);
  let sun: THREE.Mesh | null = null;
  if (sunPower > 0) {
    sun = new THREE.Mesh(new THREE.SphereGeometry(45, 12, 8), new THREE.MeshBasicMaterial({ color: sunColor.clone().multiplyScalar(sunPower) }));
    sun.position.copy(sunOffset).normalize().multiplyScalar(700); sc.add(sun);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(sc, 0.015, 1, 2000);
  pm.dispose(); disc.geometry.dispose(); (disc.material as THREE.Material).dispose();
  if (sun) { sun.geometry.dispose(); (sun.material as THREE.Material).dispose(); }
  return rt;
}

export function setStage(s: Stage | null): void {
  stage = s;
  renderer.domElement.style.transform = renderer.domElement.style.opacity = ''; // a scrolled menu may have moved it
  scale = 1; pace.acc = pace.n = pace.slow = pace.fast = 0; pace.settle = 1.5;
  if (s?.post) ensurePost();
  renderer.setPixelRatio(capRatio());
  canvas.style.visibility = s ? 'visible' : 'hidden';
  resize();
}

function resize() {
  if (!renderer) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  if (post) { const v = renderer.getDrawingBufferSize(new THREE.Vector2()); post.setSize(v.x, v.y); }
  if (stage) { stage.camera.aspect = w / h; stage.camera.updateProjectionMatrix(); }
}

const perf = { upd: 0, ren: 0, n: 0 };
let grab: ((c: HTMLCanvasElement | null) => void) | null = null;

/** Photo looks (post-processing grade); null = the game's own grade. Low quality has no post pass. */
export function setLook(l: Look | null): boolean { if (!post) return false; post.setLook(l); return true; }

/**
 * Copy the next rendered frame. The copy is made straight after the render, in
 * the same task, because the WebGL drawing buffer is cleared once it is shown.
 */
export function capture(): Promise<HTMLCanvasElement | null> {
  return new Promise((res) => { grab = res; });
}
function loop(now: number) {
  const dt = Math.min((now - last) / 1000 || 0, 1 / 20);
  last = now; time += dt;
  if (!stage || document.hidden) return;
  const a = performance.now();
  stage.update?.(dt, time);
  const b = performance.now();
  renderer.info.reset();
  if (stage.post && post) { post.render(renderer, stage.scene, stage.camera, stage.post, time); adapt(now - prevNow); }
  else renderer.render(stage.scene, stage.camera);
  if (grab) {
    const done = grab; grab = null;
    try { const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height; c.getContext('2d')!.drawImage(canvas, 0, 0); done(c); } catch { done(null); }
  }
  prevNow = now;
  perf.upd += b - a; perf.ren += performance.now() - b; perf.n++;
}

/**
 * Hold the frame rate by trading resolution: average frame time each second;
 * two slow seconds in a row drop 12% of the pixels, four fast ones win 6% back.
 * Steps are small and rare so the change is invisible.
 */
function adapt(frameMs: number) {
  if (FIXED) return;
  if (!(frameMs > 0 && frameMs < 250)) return;
  if (pace.settle > 0) { pace.settle -= frameMs / 1000; return; }
  pace.acc += frameMs; pace.n++;
  if (pace.acc < 1000) return;
  const avg = pace.acc / pace.n; pace.acc = pace.n = 0;
  if (avg > 18.5) { pace.slow++; pace.fast = 0; } else if (avg < 15) { pace.fast++; pace.slow = 0; } else { pace.slow = pace.fast = 0; }
  const min = settings.quality === 'high' ? 0.5 : 0.6;
  let next = scale;
  if (pace.slow >= 2) { next = Math.max(min, scale * 0.88); pace.slow = 0; }
  else if (pace.fast >= 4) { next = Math.min(1, scale * 1.06); pace.fast = 0; }
  if (Math.abs(next - scale) > 0.01) { scale = next; renderer.setPixelRatio(capRatio() * scale); resize(); pace.settle = 0.5; }
}
if (DEBUG_HOOKS && /[?&]debug/.test(location.search)) (window as unknown as { __stage: () => Stage | null }).__stage = () => stage;
if (DEBUG_HOOKS && /[?&]debug/.test(location.search)) (window as unknown as { __perf: unknown }).__perf = () => {
  const i = renderer.info, r = { calls: i.render.calls, tris: i.render.triangles, geos: i.memory.geometries, tex: i.memory.textures, progs: i.programs?.length,
    updMs: +(perf.upd / Math.max(1, perf.n)).toFixed(2), renMs: +(perf.ren / Math.max(1, perf.n)).toFixed(2), px: +renderer.getPixelRatio().toFixed(2), scale: +scale.toFixed(2), post: !!(stage?.post && post) };
  perf.upd = perf.ren = perf.n = 0; return r;
};
