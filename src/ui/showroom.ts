import * as THREE from 'three';
import { studioEnvironment, type Stage } from '../core/renderer';
import { VEHICLES, type VehicleId } from '../game/data';
import { loadModel, type LoadedModel } from '../game/models';
import { progress } from '../game/progress';
import { settings } from '../core/settings';

/** Where the camera likes to stand for each garage tab: angle, sway, height above the floor. */
export type Shot = 'hero' | 'side' | 'low' | 'front';
const SHOTS: Record<Shot, { yaw: number; sway: number; pitch: number }> = {
  hero: { yaw: -0.62, sway: 0.34, pitch: 0.085 },
  side: { yaw: -1.12, sway: 0.24, pitch: 0.075 },
  low: { yaw: -0.8, sway: 0.3, pitch: 0.04 },
  front: { yaw: -0.24, sway: 0.16, pitch: 0.06 },
};
const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** Shader output is display-ready sRGB; the noise keeps long dark gradients from banding on phone screens. */
const DITHER = 'gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 190.0;';

/**
 * The studio: one vehicle on a polished floor under softboxes, with its name
 * backlit behind it. Fills the whole screen; screens call `frame(el)` to say
 * which part of the layout the vehicle has to fit, and the camera moves there.
 */
export class Showroom implements Stage {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(26, 1, 0.1, 400);
  private pivot = new THREE.Group();
  private twin = new THREE.Group();
  private model: LoadedModel | null = null;
  private mirror: THREE.Object3D | null = null;
  private glow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private blob: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private sign: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private signTwin: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private key: THREE.DirectionalLight; private rims: THREE.DirectionalLight[] = [];
  private power = { value: 0 };
  private floorU = { uPower: this.power, uSpan: { value: 4 } };
  private current: VehicleId | null = null;
  private token = 0; private t = 0;
  private len = 4; private wid = 2; private h = 2;
  private yaw = -0.62; private pitch = 0.085; private dist = 12; private slide = 0;
  private shotName: Shot = 'hero';
  private hand = { on: false, yaw: 0, vel: 0, idle: 9 };
  private target: HTMLElement | null = null; private stale = true; private snap = true;
  /** Fraction of the canvas the vehicle must fit: centre x/y, width, height. */
  private want = { x: 0.5, y: 0.35, w: 0.9, h: 0.4 }; private view = { x: 0.5, y: 0.35, w: 0.9, h: 0.4 };

  constructor() {
    const s = this.scene;
    s.environment = studioEnvironment();
    // cyclorama: colour depends on direction only, so floor and wall meet without a seam
    const wall = new THREE.Mesh(new THREE.SphereGeometry(190, 32, 24), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: { uPower: this.power },
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec3 vP; uniform float uPower;
        void main(){ vec3 d = normalize(vP);
          float up = clamp(d.y, 0.0, 1.0), side = d.x * d.x;
          float glow = exp(-up * 8.5) * exp(-side * 5.0);
          vec3 c = vec3(0.027, 0.027, 0.034) + vec3(0.40, 0.045, 0.05) * glow * (0.35 + 0.65 * uPower);
          gl_FragColor = vec4(c, 1.0); ${DITHER} }`,
    }));
    wall.renderOrder = -10; s.add(wall);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(190, 48), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: this.floorU,
      vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `varying vec3 vW; uniform float uPower, uSpan;
        void main(){ float r = length(vW.xz) / uSpan; vec3 v = normalize(cameraPosition - vW);
          vec3 d = normalize(vW - cameraPosition); float far = smoothstep(1.4, 7.5, r);
          vec3 wall = vec3(0.027, 0.027, 0.034) + vec3(0.40, 0.045, 0.05) * exp(-d.x * d.x * 5.0) * (0.35 + 0.65 * uPower);
          float pool = exp(-r * r * 1.5);
          vec3 c = vec3(0.036, 0.03, 0.036) + vec3(0.30, 0.09, 0.08) * pool * uPower;
          c = mix(c, wall, far);
          // polished concrete: more mirror at grazing angles, none far away
          float refl = mix(0.10, 0.42, pow(1.0 - clamp(v.y, 0.0, 1.0), 4.0)) * (1.0 - far) * smoothstep(2.6, 0.5, r);
          gl_FragColor = vec4(c, 1.0 - refl); ${DITHER} }`,
    }));
    floor.rotation.x = -Math.PI / 2; floor.renderOrder = 2; s.add(floor);

    this.key = new THREE.DirectionalLight(0xffffff, 1); this.key.position.set(5, 11, 9); s.add(this.key);
    for (const [x, c] of [[-8, 0xff4a3a], [8, 0xff6a50]] as const) { const l = new THREE.DirectionalLight(c, 1); l.position.set(x, 4, -7); this.rims.push(l); s.add(l); }

    const soft = softDot();
    this.blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: soft, color: 0x000000, transparent: true, opacity: 0.92, depthWrite: false, toneMapped: false }));
    this.blob.rotation.x = -Math.PI / 2; this.blob.position.y = 0.01; this.blob.renderOrder = 3; this.pivot.add(this.blob);
    this.glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: soft, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.glow.rotation.x = -Math.PI / 2; this.glow.position.y = 0.02; this.glow.renderOrder = 4; this.glow.visible = false; this.pivot.add(this.glow);

    const sign = () => new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false, opacity: 0 }));
    this.sign = sign(); this.signTwin = sign(); this.sign.renderOrder = 5; this.signTwin.renderOrder = 1; s.add(this.sign, this.signTwin);
    this.twin.scale.y = -1;
    s.add(this.pivot, this.twin);
    new ResizeObserver(() => { this.stale = true; }).observe(document.getElementById('app')!);
  }

  /** The element the vehicle has to fit; the camera glides there from wherever it was. */
  frame(el: HTMLElement, shot: Shot = 'hero') { this.target = el; this.stale = true; this.shotName = shot; this.hand.on = false; this.hand.idle = 9; }
  shot(s: Shot) { this.shotName = s; }

  async show(id: VehicleId): Promise<void> {
    const def = VEHICLES.find((v) => v.id === id)!;
    if (this.model && this.current === id) { this.token++; this.paint(id); return; } // already on the stand: only the camera moves
    const t = ++this.token;
    const m = await loadModel(def.model, false, false, settings.quality !== 'low', def.livery);
    if (t !== this.token) { m.dispose(); return; }
    if (this.model) { this.pivot.remove(this.model.root); this.model.dispose(); }
    if (this.mirror) { this.twin.remove(this.mirror); this.mirror = null; }
    this.model = m; this.current = id; this.len = def.length; this.h = m.size.y; this.wid = m.size.x;
    this.pivot.add(m.root);
    // the floor reflection is the same meshes upside down under a see-through floor: one extra draw call, no render target
    if (settings.quality !== 'low') { this.mirror = m.root.clone(true); this.twin.add(this.mirror); }
    this.blob.scale.set(this.wid * 1.55, this.len * 1.2, 1);
    this.glow.scale.set(this.wid * 2.7, this.len * 1.5, 1);
    this.floorU.uSpan.value = Math.max(this.len * 0.75, 2.6);
    this.power.value = calm.matches ? 1 : 0; this.slide = calm.matches ? 0 : 1; this.hand.idle = 9; this.hand.vel = 0;
    this.paint(id);
    void this.letter(def.big, t);
  }

  private async letter(text: string, token: number) {
    try { await document.fonts.load('200px Anton'); } catch { /* falls back to Impact */ }
    if (token !== this.token) return;
    const c = document.createElement('canvas'), g = c.getContext('2d')!;
    const font = "220px Anton, Impact, 'Arial Narrow', sans-serif";
    g.font = font; c.width = Math.min(2048, Math.ceil(g.measureText(text).width) + 24); c.height = 256;
    g.font = font; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillStyle = '#fff'; g.fillText(text, c.width / 2, 138);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    this.sign.material.map?.dispose();
    for (const m of [this.sign, this.signTwin]) { m.material.map = tex; m.material.needsUpdate = true; m.userData.aspect = c.width / c.height; }
  }

  paint(id: VehicleId) {
    const def = VEHICLES.find((v) => v.id === id)!, g = progress.garage[id];
    if (def.tintable) this.model?.setTint(g.tint);
    this.model?.setFinish(g.finish);
    this.glow.visible = !!g.glow;
    if (g.glow) this.glow.material.color.set(g.glow);
  }

  // ── turning it by hand ──
  grab() { this.hand.on = true; this.hand.yaw = this.yaw; this.hand.vel = 0; this.hand.idle = 0; }
  drag(dx: number) { const d = dx * 0.0095; this.hand.yaw += d; this.hand.vel = d * 60; }
  release() { this.hand.on = false; }

  update(dt: number) {
    this.t += dt;
    const still = calm.matches;
    if (this.stale) this.measure();
    const S = SHOTS[this.shotName], H = this.hand;
    if (H.on) this.yaw = damp(this.yaw, H.yaw, 22, dt);
    else if (H.idle < 2.6) { H.idle += dt; H.vel *= Math.exp(-2.6 * dt); this.yaw += H.vel * dt; }
    else {
      const goal = S.yaw + (still ? 0 : Math.sin(this.t * 0.32) * S.sway);
      // come back the short way round after a spin
      this.yaw -= Math.round((this.yaw - goal) / (Math.PI * 2)) * Math.PI * 2;
      this.yaw = damp(this.yaw, goal, 2.2, dt);
    }
    this.power.value = Math.min(1, this.power.value + dt / 0.95);
    this.slide = Math.max(0, this.slide - dt * 1.5);
    // tubes catch: rims first, then the overheads with a short flicker
    const p = this.power.value, on = THREE.MathUtils.smoothstep(p, 0.22, 0.85) * (p > 0.3 && p < 0.38 ? 0.55 : 1);
    this.scene.environmentIntensity = 0.18 + 1.0 * on;
    this.key.intensity = 2.3 * on;
    this.rims[0].intensity = 3 * Math.min(1, p * 3); this.rims[1].intensity = 2 * Math.min(1, p * 3);

    const e = this.slide * this.slide * this.slide;
    this.pivot.rotation.y = this.twin.rotation.y = this.yaw - e * 0.7;
    this.pivot.position.x = this.twin.position.x = e * this.len * 0.7;

    // ── camera: fit the vehicle's box, as seen from this angle, into the layout's frame ──
    const v = this.view, w = this.want, k = this.snap ? 1e3 : 5;
    v.x = damp(v.x, w.x, k, dt); v.y = damp(v.y, w.y, k, dt); v.w = damp(v.w, w.w, k, dt); v.h = damp(v.h, w.h, k, dt);
    this.pitch = damp(this.pitch, S.pitch, k, dt);
    const cam = this.camera, tan = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2), aspect = cam.aspect;
    const sn = Math.abs(Math.sin(this.yaw)), cs = Math.abs(Math.cos(this.yaw));
    const wide = this.len * sn + this.wid * cs, deep = this.len * cs + this.wid * sn;
    const need = Math.max(wide / 2 / (tan * aspect * v.w), (this.h * 1.08 + deep * Math.sin(this.pitch)) / 2 / (tan * v.h)) + deep * 0.27;
    this.dist = damp(this.dist, need, this.snap ? 1e3 : 6, dt); this.snap = false;
    const mid = this.h * 0.48, d = this.dist;
    cam.position.set(0, mid + Math.sin(this.pitch) * d, Math.cos(this.pitch) * d);
    cam.lookAt(0, mid, 0);
    // slide the picture so the vehicle's centre lands on the frame's centre
    cam.setViewOffset(1000 * aspect, 1000, (0.5 - v.x) * 1000 * aspect, (0.5 - v.y) * 1000, 1000 * aspect, 1000);

    const back = this.len * 0.62 + 1.2, sw = 2 * (d + back) * tan * aspect * v.w * 0.98, asp = (this.sign.userData.aspect as number) || 0;
    if (asp) {
      const hgt = Math.min(sw / asp, 2 * (d + back) * tan * v.h * 0.78), top = mid - back * Math.sin(this.pitch) + (d + back) * tan * v.h;
      const y = Math.min(Math.max(hgt * 0.5, this.h * 1.02), top - hgt * 0.5); // never behind the top bar
      const o = 0.17 * THREE.MathUtils.smoothstep(p, 0.1, 0.5);
      this.sign.scale.set(hgt * asp, hgt, 1); this.sign.position.set(0, y, -back); this.sign.material.opacity = o;
      this.signTwin.scale.set(hgt * asp, -hgt, 1); this.signTwin.position.set(0, -y, -back); this.signTwin.material.opacity = o * 0.8;
    }
  }

  private measure() {
    const c = document.getElementById('app')!.getBoundingClientRect(), el = this.target;
    if (!c.width || !c.height) return;
    this.stale = false;
    if (!el?.isConnected) return;
    const r = el.getBoundingClientRect(), tc = el.closest('.tcontent'), y = tc?.scrollTop ?? 0;
    const dx = tc ? new DOMMatrix(getComputedStyle(tc).transform).m41 : 0; // the tab may still be sliding in
    if (!r.width || !r.height) return;
    this.want = { x: (r.left - dx + r.width / 2 - c.left) / c.width, y: (r.top + y + r.height / 2 - c.top) / c.height, w: r.width / c.width * 0.96, h: r.height / c.height * 0.96 };
  }
}

function softDot(): THREE.Texture {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d')!, g = c.createRadialGradient(64, 64, 4, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.45, 'rgba(255,255,255,.72)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(cv);
}

let room: Showroom | null = null;
export const showroom = () => (room ??= new Showroom());
