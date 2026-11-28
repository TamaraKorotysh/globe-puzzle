import * as THREE from 'three';
import { view } from '../GlobeControls';
import { HALF_FOV_TAN } from './layout';

/** Top of the desk, in room coordinates (the interior group, before view.frame). */
export const TABLE_TOP = -1.62;
/** How many pieces lie out on the table at once. The rest wait in a heap. */
export const BATCH_DESK = 12;
/** Same size as the desk: four columns then fit on a phone, eight do not. */
export const BATCH_PHONE = 12;

/** Look down onto the desk, so the batches in front of the globe stay on screen. */
export const WORLD_AIM = new THREE.Vector3(0.1, 0.78, 0.62).normalize();
export const WORLD_DIST = 5.35;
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
 * Visual size tracks the slab radius, on the pile, in the open batch and while dragging.
 * A low floor only lifts the tiniest specks so they stay pickable. The ceiling sits above
 * the largest slab, so Russia, the USA and China are never shrunk to a common cell.
 */
export function tableScale(radius: number, shown: boolean) {
  const gain = shown ? 0.3 : 0.2;
  const floor = shown ? 0.012 : 0.008;
  const ceiling = shown ? 0.95 : 0.6;
  const r = Math.max(radius, 1e-4);
  return THREE.MathUtils.clamp(r * gain, floor, ceiling) / r;
}

/** Where a closed batch sits on the desk, in front of the globe. Room coordinates, y is filled by the caller. */
function batchOrigin(batchIndex: number, totalBatches: number, wide: boolean, out: THREE.Vector3) {
  const cols = wide ? 8 : 4;
  const row = Math.floor(batchIndex / cols);
  const col = batchIndex % cols;
  const count = Math.min(cols, totalBatches - row * cols);
  const dx = wide ? 0.56 : 0.52;
  const x = (col - (count - 1) / 2) * dx;
  // Phone rows stay in the band in front of the globe; a deeper row falls off the screen.
  const z = (wide ? 0.92 : 0.66) + row * (wide ? 0.44 : 0.22);
  return out.set(x, 0, z);
}

/** Pieces of a closed batch, piled on their spot. */
function stackPlace(batchIndex: number, slot: number, totalBatches: number, wide: boolean, lift: number, out: THREE.Vector3) {
  batchOrigin(batchIndex, totalBatches, wide, out);
  const ang = slot * 0.95;
  out.x += Math.cos(ang) * 0.04;
  out.z += Math.sin(ang) * 0.04;
  out.y = TABLE_TOP + lift + (slot % 6) * 0.012;
  return out;
}

/** Open batch laid out on the view plane, in front of the globe. Distances are fractions of the view half-height. */
function raisedLayout(aspect: number, dist: number) {
  const wide = aspect >= 1;
  const cols = wide ? 6 : 4;
  const depth = Math.max(0.45, (dist - 1) * 0.55);
  const hh = depth * HALF_FOV_TAN;
  const colGap = Math.min(wide ? 0.42 : 0.36, (Math.abs(aspect) * 1.45) / Math.max(1, cols - 1));
  const rowGap = wide ? 0.28 : 0.22;
  // Low enough to leave the globe readable, high enough that a straight-on view does not sink the cards into the table.
  return { cols, depth, hh, colGap, rowGap, y0: wide ? -0.42 : -0.36 };
}

/**
 * Box around an open batch of `count` pieces, in view half-heights (same units as the layout),
 * plus the plane's distance from the camera. Used for the backing panel behind the raised pieces.
 */
export function raisedBounds(count: number, aspect: number, dist: number) {
  const { cols, depth, colGap, rowGap, y0 } = raisedLayout(aspect, dist);
  const rows = Math.max(1, Math.ceil(count / cols));
  const widest = Math.min(cols, Math.max(1, count));
  const mx = 0.24, my = 0.17;
  // Never wider than the screen (half-width in these units is the aspect), so the brass rim stays visible on a phone.
  const hw = Math.min(((widest - 1) / 2) * colGap + mx, Math.abs(aspect) * 0.96);
  return { depth, x0: -hw, x1: hw, y0: y0 - my, y1: y0 + (rows - 1) * rowGap + my };
}

/**
 * One piece of the open batch. Columns run across the screen, rows up it,
 * on a plane between the camera and the globe, so a straight-on look shows the map.
 */
function raisedPlace(
  slot: number, batch: number, aspect: number, dist: number,
  camPos: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3, forward: THREE.Vector3,
  out: THREE.Vector3,
) {
  const { cols, depth, hh, colGap, rowGap, y0 } = raisedLayout(aspect, dist);
  const col = slot % cols;
  const row = Math.floor(slot / cols);
  const rowCount = Math.min(cols, batch - row * cols);
  const x = (col - (rowCount - 1) / 2) * colGap;
  const y = y0 + row * rowGap;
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
  const shown = tableScale(p.radius, true);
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
