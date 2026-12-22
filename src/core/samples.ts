/**
 * Recorded sounds. /sounds/sounds.json lists real recordings: engine loops at
 * a few engine speeds per engine type, horns, and one-shot effects. Everything
 * is optional: whatever is missing falls back to the synthesised sound in
 * audio.ts.
 *
 * {
 *   "engines": { "twostroke": [{ "file": "tuk_0.m4a", "hz": 20.8, "loop": [0.35, 2.55] }, ...], "diesel": [...] },
 *   "horns":   { "air": { "file": "horn_air.m4a", "loop": [0.56, 2.9] } },
 *   "fx":      { "skid": { "file": "fx_skid.m4a", "loop": [0.26, 4.87] } }
 * }
 * hz: firing frequency the loop was recorded at (loops are pitch-locked, so it
 * is exact). loop: seconds of the part that repeats; the file has a little
 * more of the same sound on both sides so codec padding never reaches it.
 */
export interface EngineLayer { file: string; hz: number; loop: [number, number] }
export interface Sample { file: string; loop?: [number, number]; gain?: number }
interface Manifest { engines?: Record<string, EngineLayer[]>; horns?: Record<string, Sample>; fx?: Record<string, Sample> }

let manifestP: Promise<Manifest> | null = null;
const buffers = new Map<string, Promise<AudioBuffer | null>>();

function loadManifest(): Promise<Manifest> {
  if (!manifestP) {
    manifestP = fetch('/sounds/sounds.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}));
  }
  return manifestP;
}

function buffer(ctx: AudioContext, file: string): Promise<AudioBuffer | null> {
  let p = buffers.get(file);
  if (!p) {
    p = fetch(`/sounds/${file}`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((a) => ctx.decodeAudioData(a))
      .catch(() => null);
    buffers.set(file, p);
  }
  return p;
}

export interface LoadedLayer { buf: AudioBuffer; hz: number; loop: [number, number] }
export interface LoadedSample { buf: AudioBuffer; loop?: [number, number]; gain: number }
const engines = new Map<string, LoadedLayer[]>();
const horns = new Map<string, LoadedSample>();
const shots = new Map<string, LoadedSample>();

/** Decode the loops for one engine type (call while the drive is loading). */
export async function loadEngine(ctx: AudioContext, kind: string): Promise<void> {
  const m = await loadManifest();
  const layers = m.engines?.[kind];
  if (!layers?.length || engines.has(kind)) return;
  const got = await Promise.all(layers.map(async (l) => ({ buf: await buffer(ctx, l.file), hz: l.hz, loop: l.loop })));
  const ok = got.filter((x): x is LoadedLayer => !!x.buf).sort((a, b) => a.hz - b.hz);
  if (ok.length) engines.set(kind, ok);
}
export const engineLayers = (kind: string) => engines.get(kind);

async function loadSet(ctx: AudioContext, set: Record<string, Sample> | undefined, into: Map<string, LoadedSample>): Promise<void> {
  await Promise.all(Object.entries(set ?? {}).map(async ([id, h]) => {
    const buf = await buffer(ctx, h.file);
    if (buf) into.set(id, { buf, loop: h.loop, gain: h.gain ?? 1 });
  }));
}
/** Decode every horn and effect recording (small files; done once after audio unlocks). */
export async function loadShots(ctx: AudioContext): Promise<void> {
  const m = await loadManifest();
  await Promise.all([loadSet(ctx, m.horns, horns), loadSet(ctx, m.fx, shots)]);
}
export const hornSample = (id: string) => horns.get(id);
export const fxSample = (id: string) => shots.get(id);
