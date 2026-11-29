import * as THREE from 'three';

/**
 * Where scattered pieces wait: a "tray" of slots along the screen edges, in camera space.
 * Units: multiples of the half-height of the view at the tray depth (so the layout is
 * independent of zoom). Landscape → columns left and right; portrait → rows top and bottom.
 */
export interface TrayLayout {
  slots: [number, number][];
  /** Radius of one slot, same units. */
  r: number;
  bands: { x0: number; x1: number; y0: number; y1: number }[];
}

export function trayLayout(aspect: number, n: number): TrayLayout {
  const bands: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const top = 0.8; // leave room for the title bar and the counter
  const bottom = -0.94;
  if (aspect >= 1) {
    const w = 0.44 * aspect;
    bands.push({ x0: -aspect * 0.98, x1: -aspect * 0.98 + w, y0: bottom, y1: top });
    bands.push({ x0: aspect * 0.98 - w, x1: aspect * 0.98, y0: bottom, y1: top });
  } else {
    // Phones: the title bar and counter take the top ~15% of the screen.
    bands.push({ x0: -aspect * 0.97, x1: aspect * 0.97, y0: 0.19, y1: 0.63 });
    bands.push({ x0: -aspect * 0.97, x1: aspect * 0.97, y0: -0.97, y1: -0.53 });
  }
  const perBand = Math.ceil(n / bands.length);
  const b0 = bands[0];
  const bw = b0.x1 - b0.x0, bh = b0.y1 - b0.y0;
  let s = Math.sqrt((bw * bh) / perBand);
  let cols = 1, rows = 1;
  for (let i = 0; i < 200; i++) {
    cols = Math.max(1, Math.floor(bw / s));
    rows = Math.ceil(perBand / cols);
    if (rows * s <= bh) break;
    s *= 0.97;
  }
  const slots: [number, number][] = [];
  for (const b of bands) {
    const ox = b.x0 + (b.x1 - b.x0 - cols * s) / 2 + s / 2;
    const oy = b.y1 - (b.y1 - b.y0 - rows * s) / 2 - s / 2;
    for (let k = 0; k < perBand && slots.length < n; k++) {
      const row = Math.floor(k / cols), col = k % cols;
      slots.push([ox + col * s, oy - row * s]);
    }
  }
  return { slots, r: s * 0.47, bands };
}

const TAN = Math.tan((45 / 2) * (Math.PI / 180));

export interface RegionFrame {
  /** Globe-space direction the camera should look along. */
  aim: THREE.Vector3;
  /** Angular width and height of the region, radians. */
  w: number;
  h: number;
}

/** Camera distance so a region of angular size w × h fits between the trays. */
export function puzzleCameraDistance(aspect: number, w: number, h: number, stripFree = 0) {
  // Left strip: `stripFree` is the share of the width it leaves free; the region may tuck a little under it.
  const needW = stripFree ? w / (stripFree * 1.1) : aspect >= 1 ? w / 0.56 : w / 0.94;
  const needH = stripFree ? h / 0.86 : aspect >= 1 ? h / 0.84 : h / 0.34;
  const dist = Math.max(needW / (2 * TAN * aspect), needH / (2 * TAN));
  return 1 + dist;
}

/**
 * A far camera aimed steeply down ends up under the desk (the table top is near y = -1.6).
 * Keep the opening view above it; the player can still turn the globe afterwards.
 */
function aboveTheDesk(aim: THREE.Vector3) {
  const minY = -0.22;
  if (aim.y >= minY) return aim;
  const h = Math.sqrt(1 - minY * minY);
  const horiz = Math.hypot(aim.x, aim.z);
  if (horiz < 1e-4) return aim.set(0, minY, h);
  return aim.set((aim.x / horiz) * h, minY, (aim.z / horiz) * h);
}

/** Frame the scattered pieces. Pieces wrapped around the globe (the oceans) get the whole sphere. */
export function frameFromPieces(pieces: { home: THREE.Vector3; radius: number }[]): RegionFrame {
  const sum = new THREE.Vector3();
  for (const p of pieces) sum.add(p.home);
  const spread = pieces.length ? sum.length() / pieces.length : 0;
  if (spread < 0.45) {
    // A three-quarter view, not the average of pieces that cancel each other out.
    return { aim: aboveTheDesk(new THREE.Vector3(0.22, 0.42, 0.88).normalize()), w: 2.05, h: 2.05 };
  }
  const aim = aboveTheDesk(sum.normalize());

  const pole = new THREE.Vector3(0, 1, 0);
  const east = new THREE.Vector3().crossVectors(pole, aim);
  if (east.lengthSq() < 1e-6) east.set(1, 0, 0);
  east.normalize();
  const north = new THREE.Vector3().crossVectors(aim, east).normalize();
  let w = 0.25, h = 0.25;
  for (const p of pieces) {
    const d = p.home.clone().normalize();
    const x = d.dot(east), y = d.dot(north), z = Math.max(0.2, d.dot(aim));
    w = Math.max(w, 2 * (Math.atan2(Math.abs(x), z) + p.radius));
    h = Math.max(h, 2 * (Math.atan2(Math.abs(y), z) + p.radius));
  }
  w = Math.min(2.05, w * 1.12);
  h = Math.min(2.05, h * 1.12);
  return { aim, w, h };
}

/** Tray sits this far in front of the camera, as a fraction of the camera's height above the surface. */
export const TRAY_DEPTH = 0.7;
export const HALF_FOV_TAN = TAN;
