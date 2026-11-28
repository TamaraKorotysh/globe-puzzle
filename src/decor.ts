import * as THREE from 'three';
import ru from './i18n/ru.json';
import en from './i18n/en.json';
import type { Lang } from './i18n';
import { lonLatToVec3 } from './geo/sphere';

/**
 * Map decorations for the antique globe: compass roses with rhumb lines, a title cartouche,
 * engraved ships and sea monsters. All of them are drawn once into a canvas atlas; the ocean
 * shader projects each cell onto the sphere around its own centre (gnomonic projection, so the
 * drawings are not stretched like an equirectangular texture would be).
 *
 * Spots are chosen in empty water: away from land, sea names (data/seas.json) and currents.
 */

const AW = 2048;
const AH = 2048;
const DEG = Math.PI / 180;

const INK = '#3a2312';
const RED = '#9a2b19';
const CREAM = '#efe2bf';
const CREAM_DARK = '#dcc797';

type Cell = { x: number; y: number; w: number; h: number };
const CELLS = {
  cartouche: { x: 0, y: 0, w: 2048, h: 640 },
  rose: { x: 0, y: 640, w: 768, h: 768 },
  serpent: { x: 768, y: 640, w: 1280, h: 512 },
  galleon: { x: 768, y: 1152, w: 512, h: 512 },
  brig: { x: 1280, y: 1152, w: 512, h: 512 },
  whale: { x: 0, y: 1408, w: 768, h: 512 },
} satisfies Record<string, Cell>;

interface Item {
  cell: keyof typeof CELLS;
  lon: number;
  lat: number;
  /** Half-width in degrees of arc; the half-height follows the cell's aspect. */
  half: number;
  /** Mirror left-right (a ship sailing west). */
  flip?: boolean;
}

export const ROSES: Item[] = [
  { cell: 'rose', lon: -25, lat: -38, half: 7 },
  { cell: 'rose', lon: -140, lat: 27, half: 6.5 },
];

const ITEMS: Item[] = [
  ...ROSES,
  { cell: 'cartouche', lon: -122, lat: -36, half: 20 },
  { cell: 'serpent', lon: 88, lat: -33, half: 7.5 },
  { cell: 'whale', lon: -162, lat: -36, half: 5.5 },
  { cell: 'galleon', lon: -34, lat: 22, half: 3.4, flip: true },
  { cell: 'brig', lon: -24, lat: -12, half: 3 },
  { cell: 'galleon', lon: 64, lat: -4, half: 3.4 },
  { cell: 'brig', lon: 168, lat: 25, half: 3, flip: true },
  { cell: 'galleon', lon: 46, lat: -38, half: 3.4 },
];

export const DECOR_N = ITEMS.length;
export const ROSE_N = ROSES.length;

/** Tangent frame at (lon, lat): centre, east, north. */
function frame(lon: number, lat: number) {
  const c = lonLatToVec3(lon, lat);
  const e = new THREE.Vector3(0, 1, 0).cross(c).normalize();
  const n = c.clone().cross(e);
  return { c, e, n };
}

// ---------------------------------------------------------------------------------------------
// Drawing helpers

type Ctx = CanvasRenderingContext2D;

function strokeInk(ctx: Ctx, lw: number, color = INK) {
  ctx.lineWidth = lw; ctx.strokeStyle = color; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
}

/** Parallel hatching clipped to the current path. */
function hatch(ctx: Ctx, path: () => void, box: [number, number, number, number], angle: number, gap: number, lw: number) {
  ctx.save();
  path();
  ctx.clip();
  const [x0, y0, x1, y1] = box;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, r = Math.hypot(x1 - x0, y1 - y0) / 2;
  ctx.translate(cx, cy); ctx.rotate(angle);
  ctx.beginPath();
  for (let y = -r; y <= r; y += gap) { ctx.moveTo(-r, y); ctx.lineTo(r, y); }
  ctx.lineWidth = lw; ctx.strokeStyle = INK; ctx.globalAlpha = 0.75; ctx.stroke();
  ctx.restore();
}

/** Little engraved waves: a row of arcs. */
function waves(ctx: Ctx, x0: number, x1: number, y: number, step: number, lw: number) {
  ctx.beginPath();
  for (let x = x0; x < x1; x += step) {
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + step * 0.25, y - step * 0.32, x + step * 0.5, y);
    ctx.quadraticCurveTo(x + step * 0.65, y - step * 0.12, x + step * 0.8, y + step * 0.02);
  }
  strokeInk(ctx, lw);
}

function dashes(ctx: Ctx, x0: number, x1: number, y: number, len: number, lw: number) {
  ctx.beginPath();
  for (let x = x0; x < x1; x += len * 1.9) { ctx.moveTo(x, y); ctx.lineTo(Math.min(x1, x + len), y); }
  strokeInk(ctx, lw);
}

// ---------------------------------------------------------------------------------------------
// Compass rose

function fleur(ctx: Ctx, x: number, y: number, s: number) {
  // Fleur-de-lis standing on (x, y), height ≈ 1.7 s.
  ctx.beginPath();
  ctx.moveTo(x, y - 1.7 * s);
  ctx.bezierCurveTo(x + 0.42 * s, y - 1.25 * s, x + 0.34 * s, y - 0.75 * s, x, y - 0.35 * s);
  ctx.bezierCurveTo(x - 0.34 * s, y - 0.75 * s, x - 0.42 * s, y - 1.25 * s, x, y - 1.7 * s);
  for (const side of [1, -1]) {
    ctx.moveTo(x + 0.1 * side * s, y - 0.5 * s);
    ctx.bezierCurveTo(x + 0.55 * side * s, y - 1.25 * s, x + 1.05 * side * s, y - 1.05 * s, x + 0.82 * side * s, y - 0.62 * s);
    ctx.bezierCurveTo(x + 0.72 * side * s, y - 0.85 * s, x + 0.5 * side * s, y - 0.78 * s, x + 0.36 * side * s, y - 0.32 * s);
    ctx.closePath();
  }
  ctx.fillStyle = RED; ctx.fill();
  strokeInk(ctx, s * 0.07);
  ctx.beginPath();
  ctx.rect(x - 0.48 * s, y - 0.36 * s, 0.96 * s, 0.2 * s);
  ctx.fillStyle = RED; ctx.fill(); strokeInk(ctx, s * 0.07);
  ctx.beginPath();
  ctx.moveTo(x - 0.16 * s, y - 0.16 * s); ctx.lineTo(x, y + 0.12 * s); ctx.lineTo(x + 0.16 * s, y - 0.16 * s);
  ctx.fillStyle = RED; ctx.fill(); strokeInk(ctx, s * 0.06);
}

function drawRose(ctx: Ctx, cell: Cell) {
  const cx = cell.x + cell.w / 2, cy = cell.y + cell.h / 2;
  const R = cell.w * 0.43;
  // Outer double ring with a degree scale.
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fillStyle = 'rgba(239,226,191,0.55)'; ctx.fill();
  strokeInk(ctx, 6);
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.91, 0, Math.PI * 2); strokeInk(ctx, 2.5);
  ctx.beginPath();
  for (let i = 0; i < 128; i++) {
    const a = (i / 128) * Math.PI * 2;
    const r0 = i % 4 === 0 ? R * 0.91 : R * 0.95;
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
  }
  strokeInk(ctx, 1.8);
  // Alternating red / ink arcs between the rings, one per point of the compass.
  for (let i = 0; i < 32; i++) {
    const a0 = ((i - 0.5) / 32) * Math.PI * 2, a1 = ((i + 0.5) / 32) * Math.PI * 2;
    if (i % 2) continue;
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.88, a0, a1); strokeInk(ctx, 4, i % 4 ? INK : RED);
  }
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.85, 0, Math.PI * 2); strokeInk(ctx, 1.5);

  // Points: quarter winds, half winds, intercardinals, cardinals — small to big.
  const point = (deg: number, len: number, wid: number, dark: string) => {
    const a = (deg - 90) * DEG;
    const dx = Math.cos(a), dy = Math.sin(a);
    const tipX = cx + dx * len * R, tipY = cy + dy * len * R;
    const sx = -dy * wid * R, sy = dx * wid * R;
    const bx = cx + dx * wid * R * 0.9, by = cy + dy * wid * R * 0.9;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(tipX, tipY); ctx.lineTo(bx - sx, by - sy); ctx.closePath();
    ctx.fillStyle = dark; ctx.fill(); strokeInk(ctx, 2.2);
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(tipX, tipY); ctx.lineTo(bx + sx, by + sy); ctx.closePath();
    ctx.fillStyle = CREAM; ctx.fill(); strokeInk(ctx, 2.2);
  };
  for (let i = 0; i < 16; i++) point(11.25 + i * 22.5, 0.6, 0.06, INK);
  for (let i = 0; i < 8; i++) point(22.5 + i * 45, 0.72, 0.09, RED);
  for (let i = 0; i < 4; i++) point(45 + i * 90, 0.8, 0.12, INK);
  for (let i = 0; i < 4; i++) point(i * 90, i === 0 ? 0.74 : 0.84, 0.15, i === 0 ? RED : INK);
  // Inner rings and hub.
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.3, 0, Math.PI * 2); strokeInk(ctx, 1.6);
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.07, 0, Math.PI * 2); ctx.fillStyle = CREAM; ctx.fill(); strokeInk(ctx, 3);
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.03, 0, Math.PI * 2); ctx.fillStyle = RED; ctx.fill();
  // Fleur-de-lis marks the north, a small cross the east (as on old charts).
  fleur(ctx, cx, cy - R * 0.72, R * 0.2);
  const ex = cx + R * 0.97, s = R * 0.07;
  ctx.beginPath(); ctx.moveTo(ex - s, cy); ctx.lineTo(ex + s, cy); ctx.moveTo(ex, cy - s); ctx.lineTo(ex, cy + s);
  strokeInk(ctx, 5, RED);
}

// ---------------------------------------------------------------------------------------------
// Cartouche

function fitFont(ctx: Ctx, text: string, font: (px: number) => string, px: number, maxW: number) {
  ctx.font = font(px);
  const w = ctx.measureText(text).width;
  if (w > maxW) { px = Math.floor((px * maxW) / w); ctx.font = font(px); }
  return px;
}

function scrollEnd(ctx: Ctx, x: number, top: number, bottom: number, side: 1 | -1) {
  // A rolled-up end of the scroll: a cylinder with spiral curls at top and bottom.
  const w = 70;
  const x0 = side > 0 ? x : x - w, x1 = x0 + w;
  const body = () => { ctx.beginPath(); ctx.rect(x0, top, w, bottom - top); };
  body(); ctx.fillStyle = CREAM_DARK; ctx.fill();
  hatch(ctx, () => { ctx.beginPath(); ctx.rect(side > 0 ? x0 : x1 - w * 0.4, top, w * 0.4, bottom - top); }, [x0, top, x1, bottom], Math.PI / 2, 9, 1.6);
  body(); strokeInk(ctx, 4);
  for (const [y, dir] of [[top, -1], [bottom, 1]] as const) {
    const cx = (x0 + x1) / 2;
    ctx.beginPath(); ctx.ellipse(cx, y, w / 2, 22, 0, 0, Math.PI * 2);
    ctx.fillStyle = CREAM; ctx.fill(); strokeInk(ctx, 4);
    // Spiral
    ctx.beginPath();
    for (let t = 0; t <= 1; t += 0.02) {
      const a = t * Math.PI * 3.2 * side, r = 30 * (1 - t * 0.85);
      const px = cx + Math.cos(a) * r * 1.1 * side, py = y + dir * 26 + Math.sin(a) * r * 0.9;
      if (t) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    strokeInk(ctx, 3.5);
  }
}

function flourish(ctx: Ctx, cx: number, y: number, dir: 1 | -1, s: number) {
  // Symmetric acanthus-like curls above/below the panel.
  for (const side of [1, -1]) {
    ctx.beginPath();
    ctx.moveTo(cx, y);
    ctx.bezierCurveTo(cx + side * s * 0.6, y - dir * s * 0.55, cx + side * s * 1.4, y + dir * s * 0.1, cx + side * s * 2.0, y - dir * s * 0.35);
    ctx.bezierCurveTo(cx + side * s * 2.35, y - dir * s * 0.6, cx + side * s * 2.15, y - dir * s * 0.95, cx + side * s * 1.85, y - dir * s * 0.75);
    strokeInk(ctx, 4);
    ctx.beginPath();
    ctx.arc(cx + side * s * 1.95, y - dir * s * 0.62, s * 0.12, 0, Math.PI * 2);
    ctx.fillStyle = RED; ctx.fill(); strokeInk(ctx, 2.5);
    ctx.beginPath();
    ctx.moveTo(cx + side * s * 0.3, y - dir * s * 0.2);
    ctx.quadraticCurveTo(cx + side * s * 0.9, y - dir * s * 0.95, cx + side * s * 1.4, y - dir * s * 0.65);
    strokeInk(ctx, 2.5);
  }
  ctx.beginPath(); ctx.moveTo(cx, y - dir * s * 0.75); ctx.lineTo(cx + s * 0.18, y - dir * s * 0.25); ctx.lineTo(cx, y + dir * s * 0.05);
  ctx.lineTo(cx - s * 0.18, y - dir * s * 0.25); ctx.closePath();
  ctx.fillStyle = RED; ctx.fill(); strokeInk(ctx, 2.5);
}

function drawCartouche(ctx: Ctx, cell: Cell, lang: Lang) {
  const d = lang === 'ru' ? ru : en;
  const { x, y, w, h } = cell;
  const L = x + 230, R = x + w - 230, T = y + 110, B = y + h - 110;
  const cx = (L + R) / 2;
  const panel = () => {
    ctx.beginPath();
    ctx.moveTo(L, T);
    ctx.bezierCurveTo(L + (R - L) * 0.3, T + 26, R - (R - L) * 0.3, T - 26, R, T);
    ctx.lineTo(R, B);
    ctx.bezierCurveTo(R - (R - L) * 0.3, B + 26, L + (R - L) * 0.3, B - 26, L, B);
    ctx.closePath();
  };
  panel(); ctx.fillStyle = CREAM; ctx.fill(); strokeInk(ctx, 6);
  // Inner rules: ink and red.
  ctx.save(); panel(); ctx.clip();
  ctx.strokeStyle = INK; ctx.lineWidth = 2.5; ctx.strokeRect(L + 26, T + 30, R - L - 52, B - T - 60);
  ctx.strokeStyle = RED; ctx.lineWidth = 2; ctx.strokeRect(L + 38, T + 42, R - L - 76, B - T - 84);
  ctx.restore();
  scrollEnd(ctx, L, T - 30, B + 30, -1);
  scrollEnd(ctx, R, T - 30, B + 30, 1);
  flourish(ctx, cx, T - 4, 1, 70);
  flourish(ctx, cx, B + 4, -1, 70);

  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = INK;
  const titleFont = (px: number) => `italic 600 ${px}px "Cormorant Garamond", Georgia, serif`;
  fitFont(ctx, d.decorTitle, titleFont, 168, R - L - 160);
  ctx.fillText(d.decorTitle, cx, y + 300);
  const subFont = (px: number) => `italic 400 ${px}px Lora, Georgia, serif`;
  fitFont(ctx, d.decorSubtitle, subFont, 50, R - L - 180);
  ctx.fillText(d.decorSubtitle, cx, y + 388);
  ctx.fillStyle = RED;
  const yearFont = (px: number) => `600 ${px}px "Cormorant Garamond", Georgia, serif`;
  ctx.font = yearFont(52);
  const yr = d.decorYear;
  ctx.fillText(yr, cx, y + 462);
  const yw = ctx.measureText(yr).width / 2 + 30;
  ctx.beginPath();
  ctx.moveTo(cx - yw - 150, y + 446); ctx.lineTo(cx - yw, y + 446);
  ctx.moveTo(cx + yw, y + 446); ctx.lineTo(cx + yw + 150, y + 446);
  strokeInk(ctx, 3, RED);
  for (const s of [-1, 1]) {
    ctx.beginPath(); ctx.arc(cx + s * (yw + 165), y + 446, 7, 0, Math.PI * 2); ctx.fillStyle = INK; ctx.fill();
  }
}

// ---------------------------------------------------------------------------------------------
// Ships (facing right)

function sail(ctx: Ctx, x: number, top: number, bottom: number, wTop: number, wBot: number, bulge: number) {
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(x - wTop / 2, top);
    ctx.lineTo(x + wTop / 2, top);
    ctx.quadraticCurveTo(x + wTop / 2 + bulge, (top + bottom) / 2, x + wBot / 2, bottom);
    ctx.quadraticCurveTo(x, bottom - bulge * 0.5, x - wBot / 2, bottom);
    ctx.quadraticCurveTo(x - wTop / 2 + bulge * 0.6, (top + bottom) / 2, x - wTop / 2, top);
    ctx.closePath();
  };
  path(); ctx.fillStyle = CREAM; ctx.fill();
  hatch(ctx, path, [x - wBot, top, x - wBot * 0.1, bottom], Math.PI / 2.3, 6, 1.2);
  path(); strokeInk(ctx, 2.6);
  // Yard
  ctx.beginPath(); ctx.moveTo(x - wTop / 2 - 6, top); ctx.lineTo(x + wTop / 2 + 6, top); strokeInk(ctx, 3.2);
}

function pennant(ctx: Ctx, x: number, y: number, len: number) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.bezierCurveTo(x - len * 0.3, y - 10, x - len * 0.6, y + 8, x - len, y - 2);
  ctx.lineTo(x - len * 0.55, y + 7);
  ctx.bezierCurveTo(x - len * 0.35, y + 12, x - len * 0.15, y + 8, x, y + 12);
  ctx.closePath();
  ctx.fillStyle = RED; ctx.fill(); strokeInk(ctx, 1.6);
}

function drawShip(ctx: Ctx, cell: Cell, galleon: boolean) {
  const { x, y, w: s } = cell;
  const X = (u: number) => x + u * s, Y = (v: number) => y + v * s;
  const water = 0.74;
  // Hull
  const hull = () => {
    ctx.beginPath();
    ctx.moveTo(X(0.88), Y(0.6));
    ctx.quadraticCurveTo(X(0.84), Y(0.74), X(0.7), Y(0.77));
    ctx.lineTo(X(0.27), Y(0.77));
    ctx.quadraticCurveTo(X(0.17), Y(0.7), X(galleon ? 0.12 : 0.15), Y(galleon ? 0.53 : 0.6));
    if (galleon) { ctx.lineTo(X(0.27), Y(0.52)); ctx.lineTo(X(0.31), Y(0.58)); }
    ctx.quadraticCurveTo(X(0.6), Y(0.63), X(0.88), Y(0.6));
    ctx.closePath();
  };
  hull(); ctx.fillStyle = '#6b4a2b'; ctx.fill();
  hatch(ctx, hull, [X(0.1), Y(0.5), X(0.9), Y(0.8)], 0, 5, 1.3);
  hull(); strokeInk(ctx, 3);
  // Gun-port band
  ctx.beginPath();
  ctx.moveTo(X(0.2), Y(0.665)); ctx.quadraticCurveTo(X(0.55), Y(0.69), X(0.84), Y(0.655));
  strokeInk(ctx, 7, CREAM);
  for (let u = 0.27; u < 0.8; u += 0.07) {
    ctx.beginPath(); ctx.rect(X(u) - 4, Y(0.666 + 0.012 * Math.sin((u - 0.2) * 5)) - 3.5, 8, 7); ctx.fillStyle = INK; ctx.fill();
  }
  // Bowsprit and masts
  ctx.beginPath(); ctx.moveTo(X(0.86), Y(0.6)); ctx.lineTo(X(1.0), Y(0.47)); strokeInk(ctx, 3.5);
  const masts = galleon ? [0.3, 0.52, 0.72] : [0.42, 0.66];
  const tops = galleon ? [0.2, 0.1, 0.17] : [0.12, 0.16];
  masts.forEach((m, i) => {
    ctx.beginPath(); ctx.moveTo(X(m), Y(0.62)); ctx.lineTo(X(m), Y(tops[i])); strokeInk(ctx, 3.5);
  });
  // Rigging to the bow and stern
  ctx.beginPath();
  ctx.moveTo(X(1.0), Y(0.47)); ctx.lineTo(X(masts[masts.length - 1]), Y(tops[tops.length - 1]));
  ctx.moveTo(X(masts[0]), Y(tops[0])); ctx.lineTo(X(galleon ? 0.13 : 0.16), Y(galleon ? 0.53 : 0.6));
  strokeInk(ctx, 1.4);
  // Jib
  ctx.beginPath();
  ctx.moveTo(X(0.99), Y(0.48)); ctx.lineTo(X(masts[masts.length - 1] + 0.02), Y(tops[tops.length - 1] + 0.06));
  ctx.quadraticCurveTo(X(0.88), Y(0.42), X(masts[masts.length - 1] + 0.03), Y(0.55));
  ctx.closePath(); ctx.fillStyle = CREAM; ctx.fill(); strokeInk(ctx, 2.4);
  // Square sails, two or three per mast
  masts.forEach((m, i) => {
    const t = tops[i];
    const span = 0.58 - t;
    const n = galleon && i === 1 ? 3 : 2;
    const wid = galleon ? (i === 1 ? 0.2 : 0.16) : 0.18;
    for (let k = 0; k < n; k++) {
      const a = t + 0.035 + (span / n) * k, b = t + (span / n) * (k + 1) - 0.01;
      const shrink = 1 - (n - 1 - k) * 0.18;
      sail(ctx, X(m), Y(a), Y(b), wid * s * shrink * 0.9, wid * s * shrink, s * 0.035);
    }
    pennant(ctx, X(m), Y(t), s * (i === 1 ? 0.12 : 0.08));
  });
  if (galleon) {
    // Lateen sail at the stern and a lantern.
    ctx.beginPath();
    ctx.moveTo(X(0.2), Y(0.33)); ctx.lineTo(X(0.3), Y(0.52)); ctx.quadraticCurveTo(X(0.18), Y(0.48), X(0.2), Y(0.33));
    ctx.fillStyle = CREAM; ctx.fill(); strokeInk(ctx, 2.2);
    ctx.beginPath(); ctx.arc(X(0.135), Y(0.5), 6, 0, Math.PI * 2); ctx.fillStyle = RED; ctx.fill(); strokeInk(ctx, 1.6);
  }
  // Sea
  waves(ctx, X(0.04), X(0.98), Y(water + 0.06), s * 0.07, 2.4);
  dashes(ctx, X(0.12), X(0.9), Y(water + 0.12), s * 0.05, 2);
  dashes(ctx, X(0.25), X(0.75), Y(water + 0.17), s * 0.04, 1.8);
  // Bow wave
  ctx.beginPath();
  ctx.moveTo(X(0.86), Y(0.74)); ctx.quadraticCurveTo(X(0.93), Y(0.71), X(0.97), Y(0.77));
  ctx.moveTo(X(0.88), Y(0.78)); ctx.quadraticCurveTo(X(0.95), Y(0.76), X(1.0), Y(0.81));
  strokeInk(ctx, 2.2);
}

// ---------------------------------------------------------------------------------------------
// Sea serpent (head on the left) and whale

function drawSerpent(ctx: Ctx, cell: Cell) {
  const { x, y, w, h } = cell;
  const X = (u: number) => x + u * w, Y = (v: number) => y + v * h;
  const water = 0.72;
  const thick = h * 0.1;
  // Humps: thick arcs rising from the water.
  const humps: [number, number, number][] = [[0.44, 0.13, 0.36], [0.61, 0.12, 0.3], [0.76, 0.1, 0.24]];
  for (const [u, hw, hh] of humps) {
    const path = () => {
      ctx.beginPath();
      ctx.moveTo(X(u - hw), Y(water));
      ctx.bezierCurveTo(X(u - hw), Y(water - hh * 1.3), X(u + hw), Y(water - hh * 1.3), X(u + hw), Y(water));
      ctx.lineTo(X(u + hw) - thick, Y(water));
      ctx.bezierCurveTo(X(u + hw) - thick, Y(water - hh * 1.3) + thick * 1.4, X(u - hw) + thick, Y(water - hh * 1.3) + thick * 1.4, X(u - hw) + thick, Y(water));
      ctx.closePath();
    };
    path(); ctx.fillStyle = CREAM; ctx.fill();
    hatch(ctx, path, [X(u - hw), Y(water - hh), X(u + hw), Y(water)], Math.PI / 4, 9, 1.5);
    path(); strokeInk(ctx, 3.2);
    // Red dorsal spines along the top of the hump.
    for (let t = 0.2; t <= 0.8; t += 0.12) {
      const bx = (1 - t) ** 3 * X(u - hw) + 3 * (1 - t) ** 2 * t * X(u - hw) + 3 * (1 - t) * t * t * X(u + hw) + t ** 3 * X(u + hw);
      const by = (1 - t) ** 3 * Y(water) + 3 * (1 - t) ** 2 * t * Y(water - hh * 1.3) + 3 * (1 - t) * t * t * Y(water - hh * 1.3) + t ** 3 * Y(water);
      ctx.beginPath(); ctx.moveTo(bx - 9, by + 2); ctx.lineTo(bx + 4, by - 20); ctx.lineTo(bx + 10, by + 3); ctx.closePath();
      ctx.fillStyle = RED; ctx.fill(); strokeInk(ctx, 1.8);
    }
    // Splash rings where it meets the water.
    for (const e of [u - hw + thick / w / 2, u + hw - thick / w / 2]) {
      ctx.beginPath(); ctx.ellipse(X(e), Y(water + 0.015), thick * 1.1, thick * 0.25, 0, 0, Math.PI * 2); strokeInk(ctx, 2);
    }
  }
  // Tail with a curl
  ctx.beginPath();
  ctx.moveTo(X(0.86), Y(water));
  ctx.bezierCurveTo(X(0.88), Y(0.45), X(0.96), Y(0.4), X(0.96), Y(0.52));
  ctx.bezierCurveTo(X(0.96), Y(0.6), X(0.9), Y(0.58), X(0.92), Y(0.5));
  strokeInk(ctx, 9);
  ctx.beginPath(); ctx.moveTo(X(0.955), Y(0.42)); ctx.lineTo(X(0.99), Y(0.33)); ctx.lineTo(X(0.97), Y(0.46)); ctx.closePath();
  ctx.fillStyle = RED; ctx.fill(); strokeInk(ctx, 2);
  // Neck rising to the head
  const neck = () => {
    ctx.beginPath();
    ctx.moveTo(X(0.3), Y(water));
    ctx.bezierCurveTo(X(0.31), Y(0.45), X(0.27), Y(0.3), X(0.2), Y(0.27));
    ctx.lineTo(X(0.18), Y(0.39));
    ctx.bezierCurveTo(X(0.22), Y(0.42), X(0.23), Y(0.55), X(0.23), Y(water));
    ctx.closePath();
  };
  neck(); ctx.fillStyle = CREAM; ctx.fill();
  hatch(ctx, neck, [X(0.17), Y(0.25), X(0.32), Y(water)], Math.PI / 4, 9, 1.5);
  neck(); strokeInk(ctx, 3.2);
  // Neck rings (scales)
  for (let v = 0.45; v < water; v += 0.06) {
    ctx.beginPath(); ctx.moveTo(X(0.235), Y(v)); ctx.quadraticCurveTo(X(0.27), Y(v + 0.03), X(0.3), Y(v)); strokeInk(ctx, 1.6);
  }
  // Head: open jaws pointing left
  const head = () => {
    ctx.beginPath();
    ctx.moveTo(X(0.21), Y(0.26));
    ctx.bezierCurveTo(X(0.16), Y(0.17), X(0.1), Y(0.2), X(0.04), Y(0.25));
    ctx.lineTo(X(0.1), Y(0.29));
    ctx.lineTo(X(0.05), Y(0.37));
    ctx.bezierCurveTo(X(0.1), Y(0.4), X(0.15), Y(0.41), X(0.19), Y(0.39));
    ctx.closePath();
  };
  head(); ctx.fillStyle = CREAM; ctx.fill(); head(); strokeInk(ctx, 3.2);
  // Mouth interior, tongue, teeth, eye, crest
  ctx.beginPath(); ctx.moveTo(X(0.04), Y(0.25)); ctx.lineTo(X(0.1), Y(0.29)); ctx.lineTo(X(0.05), Y(0.37)); ctx.lineTo(X(0.13), Y(0.31)); ctx.closePath();
  ctx.fillStyle = '#5b2a18'; ctx.fill(); strokeInk(ctx, 2);
  ctx.beginPath(); ctx.moveTo(X(0.11), Y(0.305)); ctx.bezierCurveTo(X(0.06), Y(0.3), X(0.03), Y(0.33), X(0.0), Y(0.29));
  ctx.moveTo(X(0.03), Y(0.315)); ctx.lineTo(X(0.005), Y(0.335));
  strokeInk(ctx, 3.5, RED);
  ctx.beginPath();
  for (let u = 0.055; u < 0.1; u += 0.012) { ctx.moveTo(X(u), Y(0.255 + (u - 0.04) * 0.6)); ctx.lineTo(X(u + 0.004), Y(0.28 + (u - 0.04) * 0.6)); }
  strokeInk(ctx, 2.2);
  ctx.beginPath(); ctx.arc(X(0.15), Y(0.25), 7, 0, Math.PI * 2); ctx.fillStyle = INK; ctx.fill();
  ctx.beginPath(); ctx.arc(X(0.15), Y(0.25), 13, Math.PI * 1.1, Math.PI * 1.9); strokeInk(ctx, 2);
  for (let k = 0; k < 4; k++) {
    const u = 0.17 + k * 0.025, v = 0.2 + k * 0.035;
    ctx.beginPath(); ctx.moveTo(X(u), Y(v + 0.03)); ctx.lineTo(X(u + 0.035), Y(v - 0.05)); ctx.lineTo(X(u + 0.02), Y(v + 0.05)); ctx.closePath();
    ctx.fillStyle = RED; ctx.fill(); strokeInk(ctx, 1.8);
  }
  // Water
  waves(ctx, X(0.02), X(0.98), Y(water + 0.05), w * 0.035, 2.4);
  dashes(ctx, X(0.08), X(0.94), Y(water + 0.12), w * 0.025, 2);
  dashes(ctx, X(0.2), X(0.8), Y(water + 0.18), w * 0.02, 1.8);
}

function drawWhale(ctx: Ctx, cell: Cell) {
  const { x, y, w, h } = cell;
  const X = (u: number) => x + u * w, Y = (v: number) => y + v * h;
  const body = () => {
    ctx.beginPath();
    ctx.moveTo(X(0.2), Y(0.56));
    ctx.bezierCurveTo(X(0.35), Y(0.4), X(0.55), Y(0.34), X(0.78), Y(0.38));
    ctx.bezierCurveTo(X(0.95), Y(0.4), X(0.96), Y(0.62), X(0.86), Y(0.7));
    ctx.bezierCurveTo(X(0.7), Y(0.78), X(0.45), Y(0.74), X(0.2), Y(0.62));
    ctx.closePath();
  };
  // Tail flukes
  const tail = () => {
    ctx.beginPath();
    ctx.moveTo(X(0.22), Y(0.58));
    ctx.bezierCurveTo(X(0.14), Y(0.56), X(0.1), Y(0.48), X(0.05), Y(0.36));
    ctx.bezierCurveTo(X(0.1), Y(0.4), X(0.13), Y(0.42), X(0.15), Y(0.46));
    ctx.bezierCurveTo(X(0.13), Y(0.38), X(0.15), Y(0.3), X(0.2), Y(0.26));
    ctx.bezierCurveTo(X(0.19), Y(0.38), X(0.21), Y(0.5), X(0.26), Y(0.55));
    ctx.closePath();
  };
  tail(); ctx.fillStyle = CREAM; ctx.fill(); tail(); strokeInk(ctx, 3);
  body(); ctx.fillStyle = CREAM; ctx.fill();
  hatch(ctx, body, [X(0.2), Y(0.34), X(0.95), Y(0.78)], Math.PI * 0.08, 8, 1.4);
  // Clear the back so the hatching only shades the belly half.
  ctx.save(); body(); ctx.clip();
  ctx.beginPath(); ctx.ellipse(X(0.6), Y(0.43), w * 0.38, h * 0.12, -0.05, 0, Math.PI * 2); ctx.fillStyle = CREAM; ctx.fill();
  ctx.restore();
  body(); strokeInk(ctx, 3.2);
  // Belly grooves, mouth, eye, flipper
  ctx.beginPath();
  for (let k = 0; k < 4; k++) {
    ctx.moveTo(X(0.5), Y(0.66 + k * 0.022)); ctx.quadraticCurveTo(X(0.7), Y(0.7 + k * 0.022), X(0.88), Y(0.62 + k * 0.02));
  }
  strokeInk(ctx, 1.6, RED);
  ctx.beginPath(); ctx.moveTo(X(0.94), Y(0.57)); ctx.quadraticCurveTo(X(0.82), Y(0.6), X(0.72), Y(0.57)); strokeInk(ctx, 2.6);
  ctx.beginPath(); ctx.arc(X(0.76), Y(0.5), 6, 0, Math.PI * 2); ctx.fillStyle = INK; ctx.fill();
  ctx.beginPath();
  ctx.moveTo(X(0.6), Y(0.66)); ctx.bezierCurveTo(X(0.58), Y(0.8), X(0.52), Y(0.86), X(0.47), Y(0.86));
  ctx.bezierCurveTo(X(0.52), Y(0.78), X(0.53), Y(0.72), X(0.55), Y(0.67));
  ctx.fillStyle = CREAM; ctx.fill(); strokeInk(ctx, 2.6);
  // Spout: two fountains with drops
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(X(0.66), Y(0.35));
    ctx.bezierCurveTo(X(0.66), Y(0.15), X(0.66 + side * 0.08), Y(0.06), X(0.66 + side * 0.14), Y(0.16));
    strokeInk(ctx, 3);
    for (let k = 0; k < 3; k++) {
      ctx.beginPath(); ctx.arc(X(0.66 + side * (0.15 + k * 0.025)), Y(0.21 + k * 0.06), 4, 0, Math.PI * 2);
      ctx.fillStyle = INK; ctx.fill();
    }
  }
  ctx.beginPath(); ctx.moveTo(X(0.66), Y(0.35)); ctx.lineTo(X(0.66), Y(0.08)); strokeInk(ctx, 2.2);
  waves(ctx, X(0.02), X(0.98), Y(0.82), w * 0.055, 2.4);
  dashes(ctx, X(0.1), X(0.9), Y(0.9), w * 0.04, 2);
}

// ---------------------------------------------------------------------------------------------
// Atlas texture and uniforms

const cache = new Map<Lang, THREE.CanvasTexture>();

function paint(canvas: HTMLCanvasElement, lang: Lang) {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, AW, AH);
  drawCartouche(ctx, CELLS.cartouche, lang);
  drawRose(ctx, CELLS.rose);
  drawSerpent(ctx, CELLS.serpent);
  drawShip(ctx, CELLS.galleon, true);
  drawShip(ctx, CELLS.brig, false);
  drawWhale(ctx, CELLS.whale);
}

export function decorTexture(lang: Lang): THREE.CanvasTexture {
  const hit = cache.get(lang);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = AW; canvas.height = AH;
  paint(canvas, lang);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cache.set(lang, tex);
  // The cartouche uses web fonts: repaint once they have arrived.
  if (document.fonts) {
    Promise.all([
      document.fonts.load('italic 600 64px "Cormorant Garamond"'),
      document.fonts.load('600 64px "Cormorant Garamond"'),
      document.fonts.load('italic 400 32px Lora'),
    ]).then(() => { paint(canvas, lang); tex.needsUpdate = true; }).catch(() => { /* keep fallback fonts */ });
  }
  return tex;
}

/** Uniform values describing where each atlas cell sits on the sphere. */
export function decorUniforms() {
  const C: THREE.Vector3[] = [], E: THREE.Vector3[] = [], N: THREE.Vector3[] = [], Rc: THREE.Vector4[] = [];
  for (const it of ITEMS) {
    const cell = CELLS[it.cell];
    const f = frame(it.lon, it.lat);
    const tx = Math.tan(it.half * DEG);
    const ty = tx * (cell.h / cell.w);
    C.push(f.c);
    E.push(f.e.multiplyScalar((it.flip ? -1 : 1) / tx));
    N.push(f.n.multiplyScalar(1 / ty));
    Rc.push(new THREE.Vector4(cell.x / AW, 1 - (cell.y + cell.h) / AH, cell.w / AW, cell.h / AH));
  }
  const RC: THREE.Vector3[] = [], RE: THREE.Vector3[] = [], RN: THREE.Vector3[] = [], RR: number[] = [];
  for (const r of ROSES) {
    const f = frame(r.lon, r.lat);
    RC.push(f.c); RE.push(f.e); RN.push(f.n); RR.push(Math.tan(r.half * DEG) * 0.86);
  }
  return {
    uDecorC: { value: C }, uDecorE: { value: E }, uDecorN: { value: N }, uDecorR: { value: Rc },
    uRoseC: { value: RC }, uRoseE: { value: RE }, uRoseN: { value: RN }, uRoseR: { value: RR },
  };
}

export const DECOR_GLSL = /* glsl */ `
  uniform sampler2D uDecorTex;
  uniform vec3 uDecorC[${DECOR_N}], uDecorE[${DECOR_N}], uDecorN[${DECOR_N}];
  uniform vec4 uDecorR[${DECOR_N}];
  uniform vec3 uRoseC[${ROSE_N}], uRoseE[${ROSE_N}], uRoseN[${ROSE_N}];
  uniform float uRoseR[${ROSE_N}];
  uniform float uDecor, uDecorLines;

  /** Engraved pictures (rgb = colour, a = coverage). */
  vec4 mapDecor(vec3 n) {
    vec4 acc = vec4(0.0);
    for (int i = 0; i < ${DECOR_N}; i++) {
      float k = dot(n, uDecorC[i]);
      if (k < 0.7) continue;
      vec2 p = vec2(dot(n, uDecorE[i]), dot(n, uDecorN[i])) / k;
      if (abs(p.x) > 1.0 || abs(p.y) > 1.0) continue;
      vec4 r = uDecorR[i];
      vec4 s = texture2D(uDecorTex, r.xy + (p * 0.5 + 0.5) * r.zw);
      if (s.a > acc.a) acc = s;
    }
    return acc;
  }

  /** px = size of a screen pixel on the sphere (from fwidth outside any branch). Rhumb lines: 32 straight rays from each compass rose, fading out with distance. */
  vec4 rhumbs(vec3 n, float px) {
    vec4 acc = vec4(0.0);
    for (int i = 0; i < ${ROSE_N}; i++) {
      float k = dot(n, uRoseC[i]);
      if (k < 0.7) continue;
      vec2 p = vec2(dot(n, uRoseE[i]), dot(n, uRoseN[i])) / k;
      float r = length(p);
      if (r < uRoseR[i]) continue;
      float stepA = 6.2831853 / 32.0;
      float a = atan(p.y, p.x) / stepA;
      float j = floor(a + 0.5);
      float d = r * abs(sin((a - j) * stepA));
      float w = px * 1.1;
      float line = 1.0 - smoothstep(w * 0.4, w * 1.4, d);
      float idx = mod(j + 32.0, 32.0);
      bool isMain = mod(idx, 4.0) < 0.5;
      bool isHalf = !isMain && mod(idx, 2.0) < 0.5;
      float fade = 1.0 - smoothstep(0.18, 0.62, r);
      vec3 colr = isMain ? vec3(0.23, 0.14, 0.07) : isHalf ? vec3(0.3, 0.36, 0.22) : vec3(0.6, 0.17, 0.1);
      float alpha = line * fade * (isMain ? 0.42 : 0.3);
      if (alpha > acc.a) acc = vec4(colr, alpha);
    }
    return acc;
  }
`;
