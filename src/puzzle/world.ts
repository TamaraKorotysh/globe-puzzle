import * as THREE from 'three';
import { view } from '../GlobeControls';
import { HALF_FOV_TAN, trayLayout } from './layout';

/** Top of the desk, in room coordinates (the interior group, before view.frame). */
export const TABLE_TOP = -1.62;
/** How many pieces lie out on the table at once. The rest wait in a heap. */
export const BATCH_DESK = 12;
/** Same size as the desk: four columns then fit on a phone, eight do not. */
export const BATCH_PHONE = 12;

/** Look down onto the desk, so the batches in front of the globe stay on screen. */
export const WORLD_AIM = new THREE.Vector3(0.1, 0.78, 0.62).normalize();
export const WORLD_DIST = 5.35;
/** Phone strip: no piles to look down on, so a gentler three-quarter view from further back. */
export const STRIP_AIM = new THREE.Vector3(0.1, 0.42, 0.9).normalize();
export const STRIP_DIST = 6.2;
/** Room-space point a close zoom approaches: the piles in front of the globe, not the globe's centre. */
export const WORLD_FOCUS = new THREE.Vector3(0, -1.38, 1.15);

/** How far the orbit centre has slid from the globe toward the piles. 0 at the wide shot, 1 once zoomed in. */
export function tableFocus(dist: number, enabled: boolean, out: THREE.Vector3) {
  if (!enabled) return out.set(0, 0, 0);
  const u = THREE.MathUtils.clamp((WORLD_DIST - dist) / (WORLD_DIST - 3.4), 0, 1);
  const k = u * u * (3 - 2 * u);
  return out.copy(WORLD_FOCUS).multiplyScalar(k);
}

const _up = new THREE.Vector3();
const _n = new THREE.Vector3();
const _face = new THREE.Vector3();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _qc = new THREE.Quaternion();
const _qd = new THREE.Quaternion();
const _room = new THREE.Vector3();
const _from = new THREE.Vector3();
const _to = new THREE.Vector3();

export function roomToWorld(x: number, y: number, z: number, out: THREE.Vector3) {
  return out.set(x, y, z).applyQuaternion(view.frame);
}

export function worldUp(out: THREE.Vector3) {
  return out.set(0, 1, 0).applyQuaternion(view.frame);
}

/** Piece lies flat: its own up (the globe normal at home) goes to room-up, then a small yaw. */
export function flatOnTable(home: THREE.Vector3, yaw: number, out: THREE.Quaternion) {
  worldUp(_up);
  _qa.setFromUnitVectors(_n.copy(home).normalize(), _up);
  _qb.setFromAxisAngle(_up, yaw);
  return out.copy(_qb).multiply(_qa);
}

/** Map faces the camera. Yaw only spins the piece in that plane, so the face stays toward the viewer. */
export function faceCamera(home: THREE.Vector3, yaw: number, toCamera: THREE.Vector3, out: THREE.Quaternion) {
  _face.copy(toCamera).normalize();
  _qa.setFromUnitVectors(_n.copy(home).normalize(), _face);
  _qb.setFromAxisAngle(_face, yaw);
  return out.copy(_qb).multiply(_qa);
}

/**
 * On the desk and in the hand a piece keeps its own size, as on the globe. Only the tiniest
 * specks are blown up a little so they stay visible and pickable.
 */
export function tableScale(radius: number, shown: boolean) {
  const floor = shown ? 0.035 : 0.025;
  const r = Math.max(radius, 1e-4);
  return Math.max(1, floor / r);
}

/** Repeatable pseudo-random number in [0, 1) for a piece. */
function hash(n: number) {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** The heaps go all the way round the stand except straight behind it, where the globe hides them. */
const HEAP_ARC = THREE.MathUtils.degToRad(320);

/**
 * Pieces of a closed batch, heaped at full size on the desk round the globe. Each batch owns a
 * slice of the ring, so a click on any piece lifts the pieces lying near it. Neighbouring slices
 * overlap a little, and pieces are stacked by slot so they don't flicker into each other.
 */
function stackPlace(batchIndex: number, slot: number, totalBatches: number, _wide: boolean, lift: number, out: THREE.Vector3) {
  const seed = batchIndex * 131 + slot * 7.31;
  const span = HEAP_ARC / totalBatches;
  const a = -HEAP_ARC / 2 + (batchIndex + 0.5) * span + (hash(seed) - 0.5) * span * 1.1;
  // Tighter in front, where the near edge of the screen would cut a wide ring off.
  const reach = 1.35 - 0.55 * Math.max(0, Math.cos(a));
  const r = 0.98 + Math.pow(hash(seed + 1.7), 1.15) * reach;
  out.set(Math.sin(a) * r, 0, Math.cos(a) * r);
  out.y = TABLE_TOP + lift + (slot + (batchIndex % 3) * 0.33) * 0.007;
  return out;
}

/**
 * One tall strip along the left edge instead of trays: phones in portrait (one column; the whole
 * world too) and continent puzzles on a desktop (two columns of big cells). Every piece sits in
 * it at once and the strip scrolls with a swipe, a mouse drag or the wheel.
 * `scroll` is in rows; `side` is how far the picture is shifted right (view half-heights), so a
 * slot placed in camera space has to be moved back by it to land on the strip.
 */
export const strip = { on: false, scroll: 0, side: 0 };
/** Strip rectangle in screen half-heights (x across, y up), clear of the title bar and counter. */
export function stripRect(aspect: number) {
  if (aspect < 1) {
    const x0 = -aspect * 0.97;
    const w = aspect * 0.56;
    return { x0, x1: x0 + w, y0: -0.97, y1: 0.56, s: w, cols: 1 };
  }
  // Desktop: two columns, cells about a sixth of the screen height. Clear of the title above.
  const s = 0.34;
  const x0 = -aspect + 0.05;
  return { x0, x1: x0 + 2 * s, y0: -0.95, y1: 0.8, s, cols: 2 };
}
/** Screen position (half-heights) of cell k of the strip after scrolling (rows fill left to right). */
export function stripSlot(k: number, aspect: number) {
  const r = stripRect(aspect);
  const col = k % r.cols, row = Math.floor(k / r.cols);
  return { x: r.x0 + (col + 0.5) * r.s, y: r.y1 - r.s / 2 - (row - strip.scroll) * r.s, r: r.s * 0.47, rect: r };
}
/** 1 inside the strip, fading to 0 as a row's centre leaves through the top or bottom edge. */
export function stripVisibility(k: number, aspect: number) {
  const { y, rect } = stripSlot(k, aspect);
  const inside = Math.min(rect.y1 - y, y - rect.y0) / (rect.s * 0.5);
  return THREE.MathUtils.clamp(inside, 0, 1);
}

/** Distance of the open batch's plane from the camera: between the camera and the globe. */
function raisedDepth(dist: number) {
  return Math.max(0.45, (dist - 1) * 0.55);
}

/**
 * The open batch waits in the same side trays as a continent puzzle: columns left and right
 * on a desktop, rows above and below on a phone. Returns the slot centre and radius in view
 * half-heights, plus the plane's distance from the camera.
 */
export function raisedSlot(slot: number, batch: number, aspect: number, dist: number) {
  if (strip.on) {
    const k = stripSlot(slot, aspect);
    return { x: k.x - strip.side, y: k.y, r: k.r, depth: raisedDepth(dist) };
  }
  const t = trayLayout(aspect, batch);
  const [x, y] = t.slots[Math.min(slot, t.slots.length - 1)] ?? [0, 0];
  return { x, y, r: t.r, depth: raisedDepth(dist) };
}

/** Tray bands for the backing panel of the open batch (view half-heights) and their depth. */
export function raisedBands(batch: number, aspect: number, dist: number) {
  if (strip.on) {
    const r = stripRect(aspect);
    return { bands: [{ x0: r.x0, x1: r.x1, y0: r.y0, y1: r.y1 }], depth: raisedDepth(dist) };
  }
  return { bands: trayLayout(aspect, batch).bands, depth: raisedDepth(dist) };
}

/** One piece of the open batch, in world space, on a plane facing the camera. */
function raisedPlace(
  slot: number, batch: number, aspect: number, dist: number,
  camPos: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3, forward: THREE.Vector3,
  out: THREE.Vector3,
) {
  const { x, y, depth } = raisedSlot(slot, batch, aspect, dist);
  const hh = depth * HALF_FOV_TAN;
  return out.copy(camPos).addScaledVector(forward, depth).addScaledVector(right, x * hh).addScaledVector(up, y * hh);
}

const smooth = (t: number) => t * t * (3 - 2 * t);

export interface TablePiece {
  mode: 'burst' | 'pile' | 'deal' | 'park';
  t0: number;
  delay: number;
  yaw: number;
  /** Index of this piece inside its batch. */
  batchSlot: number;
  /** Index in the shuffled order. The batch is `floor(pileIndex / batch)`. */
  pileIndex: number;
  /** Deal animates up to the raised layout when true, and back down onto the pile when false. */
  opening: boolean;
  kick: THREE.Vector3;
  home: THREE.Vector3;
  radius: number;
}

/**
 * Where a piece should be this frame while it is not being dragged.
 * Writes position (world) and rotation. Returns the scale and, once a flight ends, the mode to switch to.
 */
export function tableMotion(
  p: TablePiece, now: number, batch: number, total: number, aspect: number, lift: number,
  outPos: THREE.Vector3, outQuat: THREE.Quaternion,
  viewRight: THREE.Vector3, viewUp: THREE.Vector3, viewForward: THREE.Vector3,
  camPos: THREE.Vector3, camDist: number,
): { scale: number; next: 'park' | 'pile' | null } {
  const batchIndex = Math.floor(p.pileIndex / batch);
  const totalBatches = Math.max(1, Math.ceil(total / batch));
  const wide = aspect >= 1;
  const raised = p.mode === 'park' || (p.mode === 'deal' && p.opening);
  // Fill the tray slot like a continent puzzle, but keep a hint of real size:
  // small countries take about three quarters of the slot, big ones all of it.
  const slotInfo = raisedSlot(p.batchSlot, batch, aspect, camDist);
  const slotWorld = slotInfo.r * slotInfo.depth * HALF_FOV_TAN;
  const fill = THREE.MathUtils.lerp(0.72, 1.0, THREE.MathUtils.smoothstep(p.radius, 0.02, 0.2));
  const shown = (slotWorld * fill) / Math.max(p.radius, 1e-4);
  const piled = tableScale(p.radius, false);
  const scale = raised ? shown : piled;
  const toCamera = _face.copy(viewForward).negate();
  const pileAt = (out: THREE.Vector3) => {
    stackPlace(batchIndex, p.batchSlot, totalBatches, wide, lift, _room);
    return roomToWorld(_room.x, _room.y, _room.z, out);
  };
  const showAt = (out: THREE.Vector3) => raisedPlace(
    p.batchSlot, batch, aspect, camDist, camPos, viewRight, viewUp, viewForward, out,
  );

  if (p.mode === 'park') {
    showAt(outPos);
    faceCamera(p.home, p.yaw, toCamera, outQuat);
    return { scale, next: null };
  }
  if (p.mode === 'pile') {
    pileAt(outPos);
    flatOnTable(p.home, p.yaw, outQuat);
    return { scale, next: null };
  }

  if (p.mode === 'deal') {
    const k = smooth(THREE.MathUtils.clamp((now - p.t0) / 0.55, 0, 1));
    if (p.opening) {
      pileAt(_from);
      showAt(_to);
      flatOnTable(p.home, p.yaw, _qc);
      faceCamera(p.home, p.yaw, toCamera, _qd);
    } else {
      showAt(_from);
      pileAt(_to);
      faceCamera(p.home, p.yaw, toCamera, _qc);
      flatOnTable(p.home, p.yaw, _qd);
    }
    outPos.lerpVectors(_from, _to, k);
    outPos.addScaledVector(worldUp(_up), Math.sin(Math.PI * k) * 0.16);
    outQuat.copy(_qc).slerp(_qd, k);
    const sc = THREE.MathUtils.lerp(p.opening ? piled : shown, scale, k);
    return { scale: sc, next: k >= 1 ? (p.opening ? 'park' : 'pile') : null };
  }

  // burst: wait, pop off the globe, then arc down onto the desk.
  const age = now - p.t0 - p.delay;
  if (age <= 0) {
    outPos.copy(p.home);
    outQuat.identity();
    return { scale: 1, next: null };
  }
  const popT = 0.34;
  const fallT = 0.9;
  const popped = _n.copy(p.home).normalize().multiplyScalar(1.5).add(p.kick);
  if (age < popT) {
    const k = 1 - (1 - age / popT) ** 2;
    outPos.lerpVectors(p.home, popped, k);
    outQuat.identity();
    return { scale: 1 + 0.06 * Math.sin(k * Math.PI), next: null };
  }
  const k = smooth(THREE.MathUtils.clamp((age - popT) / fallT, 0, 1));
  pileAt(_to);
  outPos.lerpVectors(popped, _to, k);
  outPos.addScaledVector(worldUp(_up), Math.sin(Math.PI * k) * 0.32);
  flatOnTable(p.home, p.yaw, _qb);
  outQuat.identity().slerp(_qb, k);
  return { scale: THREE.MathUtils.lerp(1, scale, k), next: k >= 1 ? 'pile' : null };
}
