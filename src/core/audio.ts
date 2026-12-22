import { settings } from './settings';
import { engineLayers, fxSample, hornSample, loadEngine, loadShots, type LoadedLayer } from './samples';

/**
 * Sound engine. Engines, horns, skids and crashes play real recordings (see
 * samples.ts and credits.html) with a synthesised fallback; UI sounds are
 * synthesised. Players can also load their own horn sound.
 * A limiter caps the master level.
 */
let ctx: AudioContext | null = null;
let sfx: GainNode;
let customHorn: AudioBuffer | null = null;

export function audioCtx(): AudioContext | null { return ctx; }

export async function unlockAudio(): Promise<void> {
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AC({ latencyHint: 'interactive' });
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.002; limiter.release.value = 0.12;
    sfx = ctx.createGain();
    sfx.gain.value = settings.sound * duck;
    sfx.connect(limiter).connect(ctx.destination);
    void loadShots(ctx);
  }
  if (ctx.state !== 'running') await ctx.resume().catch(() => {});
}

export function setSfxVolume(v: number): void {
  if (ctx) sfx.gain.setTargetAtTime(v * duck, ctx.currentTime, 0.05);
}

function tone(freq: number, dur: number, type: OscillatorType, vol: number, slide = 1, delay = 0, dest: AudioNode = sfx) {
  if (!ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide !== 1) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(dest); o.start(t); o.stop(t + dur + 0.03);
}

export const ui = {
  tap: () => tone(520, 0.05, 'sine', 0.18, 1.3),
  select: () => { tone(440, 0.06, 'sine', 0.16); tone(660, 0.09, 'sine', 0.16, 1, 0.05); },
  back: () => tone(380, 0.07, 'sine', 0.16, 0.75),
  buy: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.14, 'triangle', 0.16, 1, i * 0.07)),
  deny: () => { tone(200, 0.1, 'square', 0.08); tone(160, 0.14, 'square', 0.08, 1, 0.09); },
  coin: () => { tone(988, 0.07, 'triangle', 0.14); tone(1319, 0.16, 'triangle', 0.14, 1, 0.06); },
  count: (n: number) => tone(n > 0 ? 440 : 880, n > 0 ? 0.15 : 0.5, 'square', 0.12),
};

/** Plays a recorded effect once; false if it is not loaded. */
function shot(id: string, vol: number, rate = 1): boolean {
  const f = fxSample(id);
  if (!f || !ctx || ctx.state !== 'running') return false;
  const s = ctx.createBufferSource(), g = ctx.createGain();
  s.buffer = f.buf; s.playbackRate.value = rate; g.gain.value = vol * f.gain;
  s.connect(g).connect(sfx); s.start();
  return true;
}

let noiseBuf: AudioBuffer | null = null;
function noise(): AudioBuffer {
  if (!noiseBuf) {
    noiseBuf = ctx!.createBuffer(1, ctx!.sampleRate * 2, ctx!.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}
function noiseBurst(dur: number, vol: number, cutoff: number) {
  if (!ctx || ctx.state !== 'running') return;
  const s = ctx.createBufferSource(); s.buffer = noise();
  const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff;
  const g = ctx.createGain(); g.gain.setValueAtTime(vol, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
  s.connect(f).connect(g).connect(sfx); s.start(); s.stop(ctx.currentTime + dur);
}

// ── engine ──────────────────────────────────────────────────────────────────
export interface EngineSound { update(rpm01: number, load01: number, speed01: number): void; stop(): void }

/** Decode this engine's recordings before the drive starts (no-op if there are none). */
export async function prepareEngine(kind: 'diesel' | 'twostroke'): Promise<void> {
  if (ctx) await loadEngine(ctx, kind);
}

export function startEngine(kind: 'diesel' | 'twostroke'): EngineSound {
  if (!ctx) return { update() {}, stop() {} };
  const layers = engineLayers(kind);
  if (layers) return sampledEngine(ctx, TOP_HZ[kind], layers);
  const c = ctx;
  const out = c.createGain(); out.gain.value = 0; out.connect(sfx);
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 400; lp.Q.value = 1.2; lp.connect(out);
  const o1 = c.createOscillator(), o2 = c.createOscillator(), sub = c.createOscillator();
  o1.type = 'sawtooth'; o2.type = kind === 'diesel' ? 'square' : 'sawtooth'; sub.type = 'triangle';
  const g1 = c.createGain(), g2 = c.createGain(), gs = c.createGain();
  g1.gain.value = 0.5; g2.gain.value = kind === 'diesel' ? 0.25 : 0.4; gs.gain.value = kind === 'diesel' ? 0.7 : 0.15;
  o1.connect(g1).connect(lp); o2.connect(g2).connect(lp); sub.connect(gs).connect(lp);
  // chug: amplitude modulation at firing frequency
  const lfo = c.createOscillator(), lfoG = c.createGain(); lfo.type = 'square'; lfoG.gain.value = 0.25; lfo.connect(lfoG).connect(out.gain);
  // road / wind noise
  const n = c.createBufferSource(); n.buffer = noise(); n.loop = true;
  const nf = c.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 500; nf.Q.value = 0.4;
  const ng = c.createGain(); ng.gain.value = 0; n.connect(nf).connect(ng).connect(sfx);
  [o1, o2, sub, lfo, n].forEach((x) => x.start());
  const base = kind === 'diesel' ? 38 : 70, span = kind === 'diesel' ? 95 : 190;
  return {
    update(rpm, load, speed) {
      const t = c.currentTime, f = base + span * rpm;
      o1.frequency.setTargetAtTime(f, t, 0.05); o2.frequency.setTargetAtTime(f * (kind === 'diesel' ? 1.5 : 2.01), t, 0.05); sub.frequency.setTargetAtTime(f * 0.5, t, 0.05);
      lfo.frequency.setTargetAtTime(kind === 'diesel' ? f * 0.25 : f * 0.5, t, 0.05);
      lp.frequency.setTargetAtTime(300 + 1400 * rpm + 900 * load, t, 0.08);
      out.gain.setTargetAtTime(0.1 + 0.12 * load + 0.05 * rpm, t, 0.08);
      ng.gain.setTargetAtTime(0.16 * speed * speed, t, 0.2); nf.frequency.setTargetAtTime(400 + 1400 * speed, t, 0.2);
    },
    stop() {
      out.gain.setTargetAtTime(0, c.currentTime, 0.1); ng.gain.setTargetAtTime(0, c.currentTime, 0.1);
      setTimeout(() => { [o1, o2, sub, lfo, n].forEach((x) => { try { x.stop(); } catch { /* already stopped */ } }); out.disconnect(); ng.disconnect(); }, 400);
    },
  };
}

/** Firing frequency at the red line. Idle is the first recording's own pitch. */
const TOP_HZ = { diesel: 76, twostroke: 84 };

/**
 * Engine from real recordings. Every loop knows the firing frequency it was
 * recorded at, so the two nearest the current engine speed play at exactly the
 * same pitch while they crossfade (equal power) and the change is inaudible.
 * Throttle opens a filter and adds level, so pulling sounds harder than
 * coasting. Road and wind noise rides on top with speed.
 */
function sampledEngine(c: AudioContext, topHz: number, layers: LoadedLayer[]): EngineSound {
  const out = c.createGain(); out.gain.value = 0; out.connect(sfx);
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2500; lp.Q.value = 0.5; lp.connect(out);
  const voices = layers.map((l) => {
    const s = c.createBufferSource(); s.buffer = l.buf; s.loop = true; s.loopStart = l.loop[0]; s.loopEnd = l.loop[1];
    const g = c.createGain(); g.gain.value = 0;
    s.connect(g).connect(lp);
    s.start(0, l.loop[0] + Math.random() * (l.loop[1] - l.loop[0]) * 0.9); // random phase so loops never line up
    return { s, g, hz: l.hz, at: Math.log(l.hz) };
  });
  const n = c.createBufferSource(); n.buffer = noise(); n.loop = true;
  const nf = c.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 500; nf.Q.value = 0.4;
  const ng = c.createGain(); ng.gain.value = 0; n.connect(nf).connect(ng).connect(sfx); n.start();
  const lo = voices[0].at, wide = Math.log(topHz) - lo, last = voices.length - 1;
  return {
    update(rpm, load, speed) {
      const t = c.currentTime;
      // the HUD needle idles at 0.12; map needle position to firing frequency
      const at = lo + wide * Math.min(1.05, Math.max(0, (rpm - 0.12) / 0.86)), hz = Math.exp(at);
      let i = 0; while (i < last && voices[i + 1].at < at) i++;
      const j = Math.min(i + 1, last), f = i === j ? 0 : Math.min(1, Math.max(0, (at - voices[i].at) / (voices[j].at - voices[i].at)));
      for (let k = 0; k <= last; k++) {
        const v = voices[k];
        v.g.gain.setTargetAtTime(k === i ? Math.cos(f * Math.PI / 2) : k === j ? Math.sin(f * Math.PI / 2) : 0, t, 0.05);
        v.s.playbackRate.setTargetAtTime(Math.min(2.2, Math.max(0.45, hz / v.hz)), t, 0.05);
      }
      lp.frequency.setTargetAtTime(1400 + 5200 * load + 2000 * rpm, t, 0.08);
      out.gain.setTargetAtTime(0.42 + 0.3 * load + 0.1 * rpm, t, 0.08);
      ng.gain.setTargetAtTime(0.14 * speed * speed, t, 0.2); nf.frequency.setTargetAtTime(400 + 1400 * speed, t, 0.2);
    },
    stop() {
      out.gain.setTargetAtTime(0, c.currentTime, 0.1); ng.gain.setTargetAtTime(0, c.currentTime, 0.1);
      setTimeout(() => { [...voices.map((v) => v.s), n].forEach((x) => { try { x.stop(); } catch { /* done */ } }); out.disconnect(); ng.disconnect(); }, 400);
    },
  };
}

// ── horns ───────────────────────────────────────────────────────────────────
export async function setCustomHorn(data: ArrayBuffer | null): Promise<boolean> {
  if (!data) { customHorn = null; return true; }
  if (!ctx) await unlockAudio();
  try { customHorn = await ctx!.decodeAudioData(data.slice(0)); return true; } catch { return false; }
}
export const hasCustomHorn = () => !!customHorn;

const MELODY = [392, 494, 587, 494, 659, 587, 494, 392]; // original phrase

/** Starts a horn; returns a function that releases it. */
export function horn(id: string): () => void {
  if (!ctx || ctx.state !== 'running') return () => {};
  const c = ctx, t = c.currentTime;
  const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.03); g.connect(sfx);
  const stopAt = (nodes: AudioScheduledSourceNode[]) => () => {
    const e = c.currentTime; g.gain.cancelScheduledValues(e); g.gain.setTargetAtTime(0.0001, e, 0.04);
    nodes.forEach((n) => { try { n.stop(e + 0.25); } catch { /* done */ } });
  };
  const rec = hornSample(id);
  if (rec) {
    // real recording: attack plays once, the steady middle loops while held, release on let-go
    const s = c.createBufferSource(); s.buffer = rec.buf;
    if (rec.loop) { s.loop = true; s.loopStart = rec.loop[0]; s.loopEnd = rec.loop[1]; }
    g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(0.6 * rec.gain, t);
    s.connect(g); s.start();
    if (!rec.loop) return () => {};
    return () => {
      const e = c.currentTime; s.loop = false; // let the tail play out naturally
      g.gain.setTargetAtTime(0.0001, e + 0.12, 0.05);
      try { s.stop(e + 0.5); } catch { /* done */ }
    };
  }
  if (id === 'custom' && customHorn) {
    const s = c.createBufferSource(); s.buffer = customHorn; s.connect(g); s.start();
    return () => {}; // custom sounds play through once
  }
  if (id === 'melody') {
    MELODY.forEach((f, i) => { tone(f, 0.17, 'square', 0.22, 1, i * 0.16); tone(f * 1.5, 0.17, 'sawtooth', 0.1, 1, i * 0.16); });
    return () => {};
  }
  const freqs = id === 'air' ? [311, 370] : id === 'twin' ? [440, 554] : id === 'steady' ? [350, 440] : [520, 660];
  const type: OscillatorType = id === 'beep' ? 'square' : 'sawtooth';
  const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = id === 'beep' ? 2600 : 1700; f.connect(g);
  const oscs = freqs.map((fr) => { const o = c.createOscillator(); o.type = type; o.frequency.value = fr; const og = c.createGain(); og.gain.value = 0.5; o.connect(og).connect(f); o.start(); return o; });
  return stopAt(oscs);
}

// ── v2 sounds: squeal, siren, whoosh, chimes, ducking ──────────────────────
let duck = 1;
/** Lowers engine and effects while music plays. */
export function setDuck(on: boolean): void {
  duck = on ? 0.55 : 1;
  if (ctx) sfx.gain.setTargetAtTime(settings.sound * duck, ctx.currentTime, 0.2);
}
export const fx = {
  /** Knocks and crashes; power 0..1. */
  hit: (power: number) => {
    const big = power > 0.45;
    if (shot(big ? 'crash' : 'bump', big ? 0.5 + power * 0.7 : 0.6 + power, 0.92 + Math.random() * 0.16)) return;
    tone(90, 0.18, 'sawtooth', 0.3, 0.5); noiseBurst(0.12, 0.25, 900);
  },
  /** Bus air brakes letting go as it comes to rest. */
  airBrake: () => { if (!shot('air', 0.8, 0.95 + Math.random() * 0.1)) noiseSweep(0.6, 0.14, 3200, 900); },
  whoosh: () => { noiseSweep(0.45, 0.32, 400, 3200); },
  nearMiss: () => { noiseSweep(0.3, 0.22, 2400, 600); tone(880, 0.12, 'triangle', 0.08); },
  boostStart: () => { noiseSweep(0.7, 0.35, 200, 2400); tone(110, 0.6, 'sawtooth', 0.12, 2.2); },
  door: () => { tone(988, 0.18, 'sine', 0.12); tone(784, 0.3, 'sine', 0.12, 1, 0.16); noiseSweep(0.5, 0.12, 1800, 300, 0.05); },
  fare: () => { tone(1568, 0.08, 'triangle', 0.1); tone(2093, 0.14, 'triangle', 0.1, 1, 0.06); },
  shift: () => { tone(160, 0.08, 'square', 0.05, 0.6); },
  whistle: () => { tone(2900, 0.18, 'sine', 0.12); tone(2900, 0.5, 'sine', 0.12, 0.98, 0.25); },
  star: (i: number) => tone(660 * Math.pow(1.26, i), 0.25, 'triangle', 0.16),
  levelUp: () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.18, 'triangle', 0.15, 1, i * 0.08)),
};
function noiseSweep(dur: number, vol: number, f0: number, f1: number, delay = 0) {
  if (!ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime + delay;
  const s = ctx.createBufferSource(); s.buffer = noise();
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.4;
  f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(sfx); s.start(t); s.stop(t + dur + 0.05);
}

/** Continuous tyre squeal; set(0..1) each frame. */
export function startSqueal(): { set(v: number): void; stop(): void } {
  if (!ctx) return { set() {}, stop() {} };
  const c = ctx;
  const g = c.createGain(); g.gain.value = 0;
  const rec = fxSample('skid');
  if (rec?.loop) {
    // real tyres: louder and slightly higher the harder they slide
    const s = c.createBufferSource(); s.buffer = rec.buf; s.loop = true; s.loopStart = rec.loop[0]; s.loopEnd = rec.loop[1];
    s.connect(g).connect(sfx); s.start(0, rec.loop[0]);
    return {
      set(v) { g.gain.setTargetAtTime(v * 0.7, c.currentTime, v > 0 ? 0.05 : 0.12); s.playbackRate.setTargetAtTime(0.88 + v * 0.2, c.currentTime, 0.1); },
      stop() { g.gain.setTargetAtTime(0, c.currentTime, 0.05); setTimeout(() => { try { s.stop(); } catch { /* done */ } }, 300); },
    };
  }
  const s = c.createBufferSource(); s.buffer = noise(); s.loop = true;
  const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1900; f.Q.value = 6;
  s.connect(f).connect(g).connect(sfx); s.start();
  return {
    set(v) { g.gain.setTargetAtTime(v * 0.22, c.currentTime, 0.05); f.frequency.setTargetAtTime(1600 + v * 700, c.currentTime, 0.1); },
    stop() { g.gain.setTargetAtTime(0, c.currentTime, 0.05); setTimeout(() => { try { s.stop(); } catch { /* done */ } }, 300); },
  };
}

/** Police siren (two-tone wail); level 0 = off. */
export function startSiren(): { set(v: number): void; stop(): void } {
  if (!ctx) return { set() {}, stop() {} };
  const c = ctx;
  const o = c.createOscillator(); o.type = 'triangle';
  const lfo = c.createOscillator(); lfo.frequency.value = 0.9;
  const lg = c.createGain(); lg.gain.value = 260;
  lfo.connect(lg).connect(o.frequency); o.frequency.value = 900;
  const g = c.createGain(); g.gain.value = 0;
  o.connect(g).connect(sfx); o.start(); lfo.start();
  return {
    set(v) { g.gain.setTargetAtTime(v * 0.08, c.currentTime, 0.1); },
    stop() { g.gain.setTargetAtTime(0, c.currentTime, 0.05); setTimeout(() => { try { o.stop(); lfo.stop(); } catch { /* done */ } }, 300); },
  };
}

/** Short phone vibration where supported (Android). */
export function buzz(ms: number | number[]): void {
  try { navigator.vibrate?.(ms); } catch { /* unsupported */ }
}
