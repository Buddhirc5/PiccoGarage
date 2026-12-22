import * as THREE from 'three';

/**
 * Painted designs for the buses and three-wheelers. Each one is drawn once
 * with Canvas 2D, in metres, on an atlas of six flat panels (both sides, front,
 * rear, roof); models.ts projects it onto the bodywork and leaves glass,
 * chrome, lamps and tyres alone. No image files, so a new design costs no
 * download.
 *
 * Atlas (v up):  row 3  left side   (seen from -x, nose to the right)
 *                row 2  right side  (seen from +x, nose to the left)
 *                row 1  front | rear | roof (double width, nose to the right)
 */
export type LiveryId = 'express' | 'ocean' | 'hawk' | 'hill' | 'royal' | 'taxi' | 'batik';
type G = CanvasRenderingContext2D;
interface Panel { g: G; w: number; h: number }

interface Design {
  /** Everything except lettering; drawn nose-right and mirrored for the other side. */
  side(p: Panel): void;
  /** Lettering, drawn the right way round on both sides. fx(x) mirrors a position. */
  words?(p: Panel, fx: (x: number) => number): void;
  front(p: Panel): void;
  rear(p: Panel): void;
  roof: string;
}

const FONT = "Anton, Impact, 'Arial Narrow', sans-serif";
const lin = (g: G, y0: number, y1: number, ...c: string[]) => { const l = g.createLinearGradient(0, y0, 0, y1); c.forEach((k, i) => l.addColorStop(i / (c.length - 1), k)); return l; };
const lon = (g: G, x0: number, x1: number, ...c: string[]) => { const l = g.createLinearGradient(x0, 0, x1, 0); c.forEach((k, i) => l.addColorStop(i / (c.length - 1), k)); return l; };
const flood = ({ g, w, h }: Panel, c: string | CanvasGradient) => { g.fillStyle = c; g.fillRect(0, 0, w, h); };

/** Text by cap height in metres; `max` squeezes long names to fit. */
function text(g: G, s: string, x: number, y: number, size: number, fill: string, o: { slant?: number; max?: number; line?: string; lw?: number; align?: CanvasTextAlign; space?: number } = {}) {
  g.save(); g.translate(x, y); g.transform(1, 0, -(o.slant ?? 0), 1, 0, 0);
  const k = size / 100; g.scale(k, k);
  g.font = `136px ${FONT}`; g.textAlign = o.align ?? 'center'; g.textBaseline = 'alphabetic'; g.lineJoin = 'round';
  if (o.space && 'letterSpacing' in g) (g as G & { letterSpacing: string }).letterSpacing = `${o.space * 100}px`;
  const w = g.measureText(s).width; if (o.max && w * k > o.max) g.scale(o.max / (w * k), 1);
  if (o.line) { g.strokeStyle = o.line; g.lineWidth = (o.lw ?? 0.03) / k; g.strokeText(s, 0, 50); }
  g.fillStyle = fill; g.fillText(s, 0, 50); g.restore();
}
/** A ribbon between two curves, each [x0,y0, c1x,c1y, c2x,c2y, x1,y1]. */
function ribbon(g: G, a: number[], b: number[], fill: string | CanvasGradient) {
  g.beginPath(); g.moveTo(a[0], a[1]); g.bezierCurveTo(a[2], a[3], a[4], a[5], a[6], a[7]);
  g.lineTo(b[6], b[7]); g.bezierCurveTo(b[4], b[5], b[2], b[3], b[0], b[1]); g.closePath();
  g.fillStyle = fill; g.fill();
}
const curve = (g: G, a: number[], stroke: string, lw: number) => { g.beginPath(); g.moveTo(a[0], a[1]); g.bezierCurveTo(a[2], a[3], a[4], a[5], a[6], a[7]); g.strokeStyle = stroke; g.lineWidth = lw; g.lineCap = 'round'; g.stroke(); };
const disc = (g: G, x: number, y: number, r: number, fill: string | CanvasGradient) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = fill; g.fill(); };
/** One pointed petal from the origin, `n` of them around a point. */
function petals(g: G, x: number, y: number, n: number, r0: number, r1: number, wide: number, fill: string | null, stroke?: string, lw = 0.02, from = 0, sweep = Math.PI * 2) {
  for (let i = 0; i < n; i++) {
    g.save(); g.translate(x, y); g.rotate(from + (sweep * (i + (sweep < 6 ? 0.5 : 0))) / n);
    g.beginPath(); g.moveTo(r0, 0); g.quadraticCurveTo((r0 + r1) / 2, -wide, r1, 0); g.quadraticCurveTo((r0 + r1) / 2, wide, r0, 0); g.closePath();
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
    g.restore();
  }
}
/** Liyawela: the scrolling vine of Kandyan temple painting, `h` metres tall. */
function vine(g: G, x0: number, x1: number, y: number, h: number, c: string) {
  const step = h * 1.5, n = Math.max(1, Math.round((x1 - x0) / step)), s = (x1 - x0) / n;
  g.strokeStyle = g.fillStyle = c; g.lineCap = 'round';
  g.lineWidth = h * 0.075; g.beginPath(); g.moveTo(x0, y);
  for (let i = 0; i < n; i++) { const d = i % 2 ? 1 : -1, x = x0 + i * s; g.bezierCurveTo(x + s * 0.3, y + d * h * 0.62, x + s * 0.7, y + d * h * 0.62, x + s, y); }
  g.stroke();
  for (let i = 0; i < n; i++) {
    const d = i % 2 ? 1 : -1, x = x0 + (i + 0.5) * s, cy = y - d * h * 0.06;
    g.lineWidth = h * 0.055; g.beginPath(); // curl inside each wave
    for (let a = 0; a <= 1; a += 0.06) { const r = h * 0.27 * (1 - a * 0.8), t = (d > 0 ? -0.2 : Math.PI - 0.2) + a * 7.4 * d; const px = x + Math.cos(t) * r, py = cy + Math.sin(t) * r; a ? g.lineTo(px, py) : g.moveTo(px, py); }
    g.stroke(); disc(g, x, cy, h * 0.055, c);
    g.save(); g.translate(x + s * 0.5, y); g.rotate(d * 0.9); // leaf where the vine crosses
    g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(h * 0.2, -h * 0.13, h * 0.42, 0); g.quadraticCurveTo(h * 0.2, h * 0.13, 0, 0); g.fill(); g.restore();
  }
}
/** A lotus seen from the side, sitting on y. */
function lotus(g: G, x: number, y: number, r: number, light: string, mid: string, line: string) {
  petals(g, x, y, 7, r * 0.12, r, r * 0.3, mid, line, r * 0.035, Math.PI, Math.PI);
  petals(g, x, y, 4, r * 0.1, r * 0.82, r * 0.27, light, line, r * 0.035, Math.PI * 1.14, Math.PI * 0.72);
}
function palm(g: G, x: number, y: number, h: number, lean: number, c: string) {
  g.strokeStyle = c; g.lineCap = 'round'; g.lineWidth = h * 0.05;
  g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + lean * 0.2, y - h * 0.6, x + lean, y - h); g.stroke();
  for (const a of [-2.95, -2.45, -1.95, -1.3, -0.75, -0.25, 0.15, 3.0]) {
    const L = h * 0.46, ex = x + lean + Math.cos(a) * L, ey = y - h + Math.sin(a) * L * 0.6 + L * 0.34;
    g.beginPath(); g.moveTo(x + lean, y - h); g.quadraticCurveTo(x + lean + Math.cos(a) * L * 0.6, y - h + Math.sin(a) * L * 0.95, ex, ey);
    g.quadraticCurveTo(x + lean + Math.cos(a) * L * 0.45, y - h + Math.sin(a) * L * 0.5, x + lean, y - h); g.fillStyle = c; g.fill();
  }
}
function waves(g: G, w: number, y: number, amp: number, len: number, phase: number, to: number, fill: string | CanvasGradient) {
  g.beginPath(); g.moveTo(0, to); g.lineTo(0, y);
  for (let x = 0; x <= w + 0.05; x += 0.05) { const t = (x + phase) / len; g.lineTo(x, y - amp * (Math.sin(t * Math.PI * 2) * 0.7 + Math.sin(t * Math.PI * 4 + 0.9) * 0.3)); }
  g.lineTo(w, to); g.closePath(); g.fillStyle = fill; g.fill();
}
function checks(g: G, x: number, y: number, w: number, rows: number, s: number, a: string, b: string) {
  const n = Math.ceil(w / s);
  for (let i = 0; i < n; i++) for (let j = 0; j < rows; j++) { g.fillStyle = (i + j) % 2 ? a : b; g.fillRect(x + i * s, y + j * s, s + 0.004, s + 0.004); }
}
/** Claw slashes: long tapering cuts that sweep back from the nose. */
function slash(g: G, x: number, y: number, len: number, rise: number, fat: number, fill: string | CanvasGradient) {
  g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x - len * 0.3, y - fat * 0.6, x - len * 0.65, y - rise * 0.55 - fat, x - len, y - rise);
  g.bezierCurveTo(x - len * 0.6, y - rise * 0.35 + fat * 0.25, x - len * 0.3, y + fat * 0.9, x, y); g.closePath(); g.fillStyle = fill; g.fill();
}

// Landmarks, metres from the top. Coach (10.6 x 4.26): sills 1.95, skirt 3.42, wheels at x 3.0 / 8.6.
// Route bus (10.8 x 3.82): sills 1.7, skirt 3.25, wheels at x 3.0 / 8.8.
const DESIGNS: Record<LiveryId, Design> = {
  express: {
    roof: '#eef1f6',
    side(p) {
      const { g, w } = p;
      flood(p, lin(g, 0.3, 3.5, '#163a86', '#0d2461', '#081640'));
      ribbon(g, [0, 1.95, 3, 2.0, 5.6, 3.0, w, 3.05], [0, 2.75, 3, 2.7, 5.4, 3.45, w, 3.42], lon(g, 0, w, '#1f7fd6', '#2b9be8', '#1562b8'));
      ribbon(g, [0, 1.9, 3.2, 1.9, 5.8, 2.86, w, 2.94], [0, 2.22, 3, 2.2, 5.6, 3.06, w, 3.1], lon(g, 0, w, '#f6c64a', '#e9a52a', '#f3bd45'));
      ribbon(g, [0, 2.3, 3, 2.28, 5.5, 3.12, w, 3.15], [0, 2.42, 3, 2.4, 5.4, 3.2, w, 3.22], '#d8432b');
      curve(g, [0, 1.84, 3.3, 1.84, 5.9, 2.78, w, 2.86], '#ffffff', 0.03);
      g.fillStyle = '#e9a52a'; g.fillRect(0, 0.735, w, 0.035);
    },
    words({ g, w }, fx) {
      text(g, 'SOUTHERN EXPRESS', fx(6.15), 2.28, 0.36, '#ffffff', { slant: 0.18, max: 3.9 });
      text(g, 'COLOMBO  ·  GALLE  ·  MATARA', w / 2, 0.655, 0.1, '#f6c64a', { space: 0.05 });
    },
    front({ g, w, h }) {
      flood({ g, w, h }, lin(g, 0.3, 3.6, '#163a86', '#0b1f55'));
      text(g, 'EXPRESS', w / 2, 2.27, 0.17, '#ffffff', { slant: 0.18 });
      g.fillStyle = '#e9a52a'; g.fillRect(0, 2.52, w, 0.05); g.fillStyle = '#2b9be8'; g.fillRect(0, 2.59, w, 0.03);
    },
    rear({ g, w, h }) {
      flood({ g, w, h }, lin(g, 0.3, 3.6, '#163a86', '#0b1f55'));
      ribbon(g, [0, 2.75, 1.2, 2.5, 2.7, 2.5, w, 2.75], [0, 3.3, 1.2, 2.95, 2.7, 2.95, w, 3.3], '#2b9be8');
      ribbon(g, [0, 2.65, 1.2, 2.42, 2.7, 2.42, w, 2.65], [0, 2.8, 1.2, 2.56, 2.7, 2.56, w, 2.8], '#e9a52a');
      text(g, 'SOUTHERN EXPRESS', w / 2, 2.31, 0.21, '#ffffff', { slant: 0.18, max: 2.7 });
    },
  },
  ocean: {
    roof: '#f7fbfb',
    side(p) {
      const { g, w } = p;
      flood(p, '#f4faf9');
      const sun = g.createRadialGradient(4.6, 2.6, 0.1, 4.6, 2.6, 0.85); sun.addColorStop(0, '#ffd27a'); sun.addColorStop(0.72, '#ff8a5c'); sun.addColorStop(1, '#f2604f');
      disc(g, 4.6, 2.62, 0.62, sun);
      waves(g, w, 2.72, 0.16, 3.4, 0.2, 5, '#a6e4df'); waves(g, w, 2.88, 0.15, 2.9, 1.5, 5, '#35bcc4'); waves(g, w, 3.05, 0.13, 3.6, 0.7, 5, '#0f8ba3'); waves(g, w, 3.23, 0.09, 2.6, 2.1, 5, '#0a5878');
      palm(g, 1.35, 2.85, 0.88, 0.14, '#0a5878'); palm(g, 1.75, 2.88, 0.66, -0.1, '#0a5878');
      g.fillStyle = '#0f8ba3'; g.fillRect(0, 0.735, w, 0.035);
    },
    words({ g, w }, fx) {
      text(g, 'OCEAN RIDER', fx(6.75), 2.31, 0.38, '#0a5878', { slant: 0.12, max: 2.7 });
      text(g, 'GALLE  ·  UNAWATUNA  ·  MIRISSA', w / 2, 0.655, 0.1, '#0a5878', { space: 0.05 });
    },
    front({ g, w, h }) {
      flood({ g, w, h }, '#f4faf9'); waves(g, w, 2.92, 0.08, 1.6, 0.4, h, '#35bcc4'); waves(g, w, 3.05, 0.07, 1.9, 0, h, '#0f8ba3'); waves(g, w, 3.2, 0.05, 1.5, 0.8, h, '#0a5878');
      text(g, 'OCEAN RIDER', w / 2, 2.27, 0.16, '#0a5878', { slant: 0.12 });
    },
    rear({ g, w, h }) {
      flood({ g, w, h }, '#f4faf9'); disc(g, w / 2, 2.62, 0.5, '#ff8a5c');
      waves(g, w, 2.68, 0.1, 1.9, 0.3, h, '#a6e4df'); waves(g, w, 2.82, 0.09, 1.6, 1, h, '#35bcc4'); waves(g, w, 3.0, 0.08, 2.0, 0, h, '#0f8ba3'); waves(g, w, 3.18, 0.05, 1.5, 0.6, h, '#0a5878');
      text(g, 'OCEAN RIDER', w / 2, 2.31, 0.21, '#0a5878', { slant: 0.12 });
    },
  },
  hawk: {
    roof: '#111216',
    side(p) {
      const { g, w } = p;
      flood(p, lin(g, 0.3, 3.5, '#24262d', '#15161b', '#0c0d10'));
      const hot = lon(g, 1, w, '#ffb224', '#ff5a1f', '#d3122a', '#8f0b20');
      slash(g, w + 0.1, 2.95, 9.6, 0.85, 0.36, hot); slash(g, w + 0.1, 3.3, 7.6, 0.55, 0.26, hot); slash(g, w + 0.2, 2.45, 7.0, 0.42, 0.16, hot);
      slash(g, 7.6, 3.38, 7.4, 0.62, 0.13, '#e9e4da'); slash(g, w, 2.12, 4.2, 0.12, 0.05, '#e9e4da');
      g.fillStyle = '#d3122a'; g.fillRect(0, 0.735, w, 0.035);
    },
    words({ g, w }, fx) {
      text(g, 'NIGHT HAWK', fx(5.9), 2.83, 0.5, '#ffffff', { slant: 0.22, max: 3.5, line: '#0c0d10', lw: 0.09 });
      text(g, 'INTERCITY  ·  AIR SUSPENSION', w / 2, 0.655, 0.1, '#e9e4da', { space: 0.06 });
    },
    front({ g, w, h }) {
      flood({ g, w, h }, lin(g, 0.3, 3.6, '#24262d', '#101115'));
      for (const d of [-1, 1]) { g.save(); g.translate(w / 2, 0); g.scale(d, 1); g.beginPath(); g.moveTo(0.95, 2.45); g.quadraticCurveTo(1.5, 2.4, 2, 2.0); g.lineTo(2, 2.3); g.quadraticCurveTo(1.5, 2.55, 0.95, 2.45); g.fillStyle = '#d3122a'; g.fill(); g.restore(); }
      text(g, 'NIGHT HAWK', w / 2, 2.27, 0.17, '#ffffff', { slant: 0.2 });
    },
    rear({ g, w, h }) {
      flood({ g, w, h }, lin(g, 0.3, 3.6, '#24262d', '#0c0d10'));
      const hot = lon(g, 0, w, '#d3122a', '#ff5a1f', '#ffb224');
      slash(g, w, 2.62, w, -0.42, 0.18, hot); slash(g, w, 2.95, w, -0.3, 0.12, hot);
      text(g, 'NIGHT HAWK', w / 2, 2.31, 0.23, '#ffffff', { slant: 0.2, max: 2.6 });
    },
  },
  hill: {
    roof: '#f1e6cb',
    side(p) {
      const { g, w } = p;
      flood(p, '#f3e8cd');
      const green = lin(g, 1.8, 3.3, '#1b6a49', '#0f4a33', '#0a3725');
      // the old two-tone: green skirt that climbs in a curve to the nose
      const top = (o: number) => { g.beginPath(); g.moveTo(0, 2.02 + o); g.lineTo(7.4, 2.02 + o); g.bezierCurveTo(8.8, 2.02 + o, 9.3, 1.6 + o, w, 1.45 + o); g.lineTo(w, 5); g.lineTo(0, 5); g.closePath(); };
      top(-0.09); g.fillStyle = '#c9962f'; g.fill(); top(-0.045); g.fillStyle = '#f3e8cd'; g.fill(); top(0); g.fillStyle = green; g.fill();
      g.save(); top(0); g.clip(); // tea terraces fading into the green
      for (let i = 0; i < 5; i++) waves(g, w, 2.72 + i * 0.13, 0.09, 4.2 + i * 0.5, i * 1.3, 5, `rgba(${34 + i * 6},${122 + i * 8},${76 + i * 4},${0.34 - i * 0.03})`);
      g.restore();
      g.fillStyle = '#c9962f'; g.fillRect(0, 3.12, w, 0.03); g.fillStyle = '#0f4a33'; g.fillRect(0, 0.6, w, 0.045);
    },
    words({ g }, fx) {
      text(g, 'HILL COUNTRY', fx(5.9), 2.42, 0.34, '#f0c863', { max: 3.1, space: 0.05 });
      text(g, 'KANDY  –  NUWARA ELIYA', fx(5.9), 2.74, 0.13, '#f3e8cd', { space: 0.08 });
    },
    front({ g, w, h }) {
      flood({ g, w, h }, '#f3e8cd'); g.fillStyle = lin(g, 1.8, 3.3, '#1b6a49', '#0c3f2b');
      g.beginPath(); g.moveTo(0, 1.55); g.quadraticCurveTo(w * 0.25, 1.9, w / 2, 2.16); g.quadraticCurveTo(w * 0.75, 1.9, w, 1.55); g.lineTo(w, h); g.lineTo(0, h); g.closePath(); g.fill();
      g.strokeStyle = '#c9962f'; g.lineWidth = 0.045; g.beginPath(); g.moveTo(0, 1.5); g.quadraticCurveTo(w * 0.25, 1.85, w / 2, 2.11); g.quadraticCurveTo(w * 0.75, 1.85, w, 1.5); g.stroke();
      disc(g, w / 2, 2.05, 0.17, '#c9962f'); disc(g, w / 2, 2.05, 0.14, '#0f4a33'); petals(g, w / 2, 2.13, 3, 0.02, 0.17, 0.05, '#f3e8cd', undefined, 0, Math.PI * 1.17, Math.PI * 0.66);
    },
    rear({ g, w, h }) {
      flood({ g, w, h }, '#f3e8cd'); g.fillStyle = '#c9962f'; g.fillRect(0, 1.86, w, 0.045); g.fillStyle = lin(g, 1.9, 3.3, '#1b6a49', '#0a3725'); g.fillRect(0, 1.94, w, h);
      text(g, 'HILL COUNTRY', w / 2, 2.32, 0.21, '#f0c863', { max: 2.5, space: 0.04 }); g.fillStyle = '#c9962f'; g.fillRect(0, 2.86, w, 0.03);
    },
  },
  royal: {
    roof: '#7a1626',
    side(p) {
      const { g, w } = p, gold = '#e3b95c';
      flood(p, lin(g, 0.3, 3.3, '#7a1626', '#641020', '#410914'));
      g.fillStyle = '#2f0710'; g.fillRect(0, 1.8, w, 0.44); g.fillStyle = gold; g.fillRect(0, 1.76, w, 0.035); g.fillRect(0, 2.23, w, 0.035);
      vine(g, 0.1, w - 0.1, 2.015, 0.36, gold);
      g.fillStyle = gold; g.fillRect(0, 3.1, w, 0.028); for (let x = 0.12; x < w; x += 0.24) petals(g, x, 3.1, 3, 0, 0.13, 0.045, gold, undefined, 0, Math.PI * 1.1, Math.PI * 0.8);
      g.fillRect(0, 0.6, w, 0.04);
    },
    words({ g }, fx) {
      lotus(g, fx(4.3), 2.88, 0.36, '#f3d892', '#c98f2e', '#410914'); lotus(g, fx(7.5), 2.88, 0.36, '#f3d892', '#c98f2e', '#410914');
      text(g, 'ROYAL CITY', fx(5.9), 2.63, 0.36, '#f3d892', { max: 2.3, space: 0.04 });
      text(g, 'ANURADHAPURA', fx(5.9), 2.92, 0.12, '#f3d892', { space: 0.14 });
    },
    front({ g, w, h }) {
      const gold = '#e3b95c'; flood({ g, w, h }, lin(g, 0.3, 3.3, '#7a1626', '#4d0b18'));
      g.fillStyle = '#2f0710'; g.fillRect(0, 1.86, w, 0.32); g.fillStyle = gold; g.fillRect(0, 1.83, w, 0.03); g.fillRect(0, 2.17, w, 0.03);
      vine(g, 0.2, w / 2 - 0.34, 2.015, 0.26, gold); vine(g, w / 2 + 0.34, w - 0.2, 2.015, 0.26, gold); lotus(g, w / 2, 2.14, 0.26, '#f3d892', '#c98f2e', '#410914');
    },
    rear({ g, w, h }) {
      const gold = '#e3b95c'; flood({ g, w, h }, lin(g, 0.3, 3.3, '#7a1626', '#410914'));
      g.fillStyle = '#2f0710'; g.fillRect(0, 1.8, w, 0.34); g.fillStyle = gold; g.fillRect(0, 1.77, w, 0.03); g.fillRect(0, 2.13, w, 0.03); vine(g, 0.2, w - 0.2, 1.97, 0.27, gold);
      text(g, 'ROYAL CITY', w / 2, 2.32, 0.2, '#f3d892', { space: 0.05 }); g.fillStyle = gold; g.fillRect(0, 2.84, w, 0.03);
    },
  },
  // Three-wheeler (2.7 x 1.74): shield x 2.05-2.45, rear quarter x 0-0.7 from 0.9 down
  taxi: {
    roof: '#f7bd12',
    side(p) {
      const { g, w } = p; flood(p, lin(g, 0.4, 1.6, '#ffce2e', '#f7bd12', '#e39c05'));
      checks(g, 0, 1.0, w, 2, 0.075, '#141414', '#fff6da'); g.fillStyle = '#141414'; g.fillRect(0, 0.985, w, 0.015); g.fillRect(0, 1.15, w, 0.015); g.fillRect(0, 1.43, w, 1);
    },
    front({ g, w, h }) {
      flood({ g, w, h }, lin(g, 0.4, 1.6, '#ffce2e', '#f2b10a')); checks(g, w / 2 - 0.6, 0.86, 1.2, 2, 0.05, '#141414', '#fff6da');
      g.fillStyle = '#141414'; g.fillRect(w / 2 - 0.185, 0.83, 0.37, 0.13); text(g, 'TAXI', w / 2, 0.895, 0.085, '#ffce2e', { space: 0.08 });
      g.beginPath(); g.moveTo(0, 1.32); g.quadraticCurveTo(w / 2, 1.12, w, 1.32); g.lineTo(w, h); g.lineTo(0, h); g.fillStyle = '#141414'; g.fill();
    },
    rear({ g, w, h }) {
      flood({ g, w, h }, lin(g, 0.4, 1.6, '#ffce2e', '#f2b10a')); checks(g, 0, 0.88, w, 2, 0.05, '#141414', '#fff6da'); checks(g, 0, 1.3, w, 2, 0.05, '#141414', '#fff6da');
      text(g, 'METER TAXI', w / 2, 1.14, 0.16, '#141414', { max: 0.85 });
    },
  },
  batik: {
    roof: '#0c5a63',
    side(p) {
      const { g, w } = p; flood(p, lin(g, 0.5, 1.6, '#0f8088', '#0b5f6d', '#083f52'));
      const cream = '#f6e3bd', gold = '#e8a93a', plum = '#8c2d5e';
      for (const [x, y, r] of [[0.32, 1.22, 0.3], [2.25, 1.02, 0.27], [1.2, 1.5, 0.16]]) {
        petals(g, x, y, 14, r * 0.55, r, r * 0.13, '#12a3a3', cream, 0.008); petals(g, x, y, 10, r * 0.3, r * 0.72, r * 0.15, plum, gold, 0.008); petals(g, x, y, 8, r * 0.08, r * 0.4, r * 0.1, gold, cream, 0.006); disc(g, x, y, r * 0.09, cream);
        for (let a = 0; a < 28; a++) disc(g, x + Math.cos((a / 28) * 6.283) * r * 1.1, y + Math.sin((a / 28) * 6.283) * r * 1.1, 0.008, cream);
      }
      g.fillStyle = gold; g.fillRect(0, 1.42, w, 0.014); g.fillRect(0, 0.885, w, 0.014); for (let x = 0.03; x < w; x += 0.06) disc(g, x, 0.925, 0.012, cream);
    },
    front({ g, w, h }) {
      flood({ g, w, h }, lin(g, 0.5, 1.6, '#0f8088', '#083f52')); const x = w / 2, y = 1.2, cream = '#f6e3bd', gold = '#e8a93a';
      petals(g, x, y, 17, 0.3, 0.58, 0.05, '#12a3a3', cream, 0.008, Math.PI, Math.PI); petals(g, x, y, 13, 0.18, 0.42, 0.055, '#8c2d5e', gold, 0.008, Math.PI, Math.PI); petals(g, x, y, 9, 0.05, 0.25, 0.045, gold, cream, 0.007, Math.PI, Math.PI);
      for (let i = 0; i <= 22; i++) { const a = Math.PI + (i / 22) * Math.PI; disc(g, x + Math.cos(a) * 0.62, y + Math.sin(a) * 0.62, 0.01, cream); }
      vine(g, 0.12, w - 0.12, 1.32, 0.12, gold);
    },
    rear({ g, w, h }) {
      flood({ g, w, h }, lin(g, 0.5, 1.6, '#0f8088', '#083f52')); const x = w / 2, y = 1.12, cream = '#f6e3bd', gold = '#e8a93a';
      petals(g, x, y, 14, 0.12, 0.22, 0.03, '#12a3a3', cream, 0.007); petals(g, x, y, 10, 0.06, 0.16, 0.03, '#8c2d5e', gold, 0.007); petals(g, x, y, 8, 0.02, 0.09, 0.02, gold, cream, 0.005);
      vine(g, 0.12, x - 0.27, y, 0.17, gold); vine(g, x + 0.27, w - 0.12, y, 0.17, gold); g.fillStyle = gold; g.fillRect(0, 0.9, w, 0.014); g.fillRect(0, 1.33, w, 0.014);
    },
  },
};

/** Draws a design for a body of this size (metres). The caller disposes the texture. */
export async function liveryTexture(id: LiveryId, size: THREE.Vector3, small = false): Promise<THREE.CanvasTexture> {
  try { await document.fonts.load('136px Anton'); } catch { /* falls back to Impact */ }
  const W = small ? 1024 : 2048, R = W / 4, d = DESIGNS[id];
  const c = document.createElement('canvas'); c.width = W; c.height = R * 3;
  const g = c.getContext('2d')!;
  const panel = (x: number, y: number, pw: number, w: number, h: number, draw: (p: Panel) => void, flip = false) => {
    g.save(); g.beginPath(); g.rect(x, y, pw, R); g.clip(); g.translate(x, y); g.scale(pw / w, R / h);
    if (flip) { g.translate(w, 0); g.scale(-1, 1); }
    draw({ g, w, h }); g.restore();
  };
  const L = size.z, H = size.y, B = size.x;
  for (const flip of [false, true]) {
    panel(0, flip ? R : 0, W, L, H, (p) => d.side(p), flip);
    if (d.words) panel(0, flip ? R : 0, W, L, H, (p) => d.words!(p, (x) => (flip ? L - x : x)));
  }
  panel(0, R * 2, R, B, H, (p) => d.front(p));
  panel(R, R * 2, R, B, H, (p) => d.rear(p));
  g.fillStyle = d.roof; g.fillRect(R * 2, R * 2, R * 2, R);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
