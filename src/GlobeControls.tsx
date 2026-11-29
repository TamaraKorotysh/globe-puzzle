import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';

/** Earth's axial tilt: the globe leans like a real desk globe (north pole to the right). */
export const TILT = THREE.MathUtils.degToRad(23.44);
/** Almost pole to pole. Exactly ±90° makes the spin angle undefined, so stop a degree short. */
const PHI_MIN = -Math.PI / 2 + 0.02;
const PHI_MAX = Math.PI / 2 - 0.02;
const MIN_DIST = 1.25;
const MAX_DIST = 5.6;
/** Globe axis in room space: north leans to the right by TILT. The orbit plane contains this axis, so both poles can face the camera. */
const AXIS = new THREE.Vector3(Math.sin(TILT), Math.cos(TILT), 0);
const _orbit = new THREE.Vector3();

/**
 * Start distance for the desk-globe view: the whole globe and its stand fit, with room above for the
 * title bar. Wide screens are limited by height (fixed distance); tall phones by width, so the globe
 * takes at most ~84% of the screen width.
 */
export function fitDist(aspect: number, fovDeg = 45) {
  const k = 0.84 * Math.tan(THREE.MathUtils.degToRad(fovDeg / 2)) * aspect;
  return Math.max(5.4, Math.sqrt(1 + 1 / (k * k)));
}
/** Zoom-out limit: the usual one, or further on tall phones so the start view stays reachable. */
const maxDist = (aspect: number) => Math.max(MAX_DIST, fitDist(aspect) + 0.3);
/**
 * Desk-globe view offset (fraction of the screen height). Wide screens: raise the picture a little so the
 * stand foot stays in frame. Tall phones have room to spare: lower it so the globe sits just below the middle.
 */
const standShift = (aspect: number) => (aspect < 0.8 ? -0.06 : 0.03);
const _focus = new THREE.Vector3();

const _Y = new THREE.Vector3(0, 1, 0);
const _Z = new THREE.Vector3(0, 0, 1);
const qTilt = new THREE.Quaternion().setFromAxisAngle(_Z, TILT);
const qTiltInv = qTilt.clone().invert();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();

/**
 * The "room" frame: a desk-globe scene (stand, table, wall) whose up is world-up, while the globe's
 * axis (globe +Y) leans by TILT. Spinning the globe = rotating this frame around the globe axis by
 * theta, and the camera rides along — so the room looks still and the globe turns.
 * room → globe coordinates: M(theta) = Ry(theta) · Rz(TILT).
 */
/**
 * `focus` is a room-space point the camera orbits (the origin, unless a puzzle zooms toward the table).
 * `minY` is the lowest room-space height the camera may drop to (the whole-world puzzle keeps it above the desk).
 * `side` shifts the picture to the right by that many view half-heights (eased into `sideNow`), to clear a strip on the left.
 */
export const view = { theta: 0, phi: 0.15, dist: 2.9, frame: new THREE.Quaternion(), shift: 0, focus: new THREE.Vector3(), minY: -Infinity, side: 0, sideNow: 0 };
// Dev only: automated checks read and set the view here.
if (import.meta.env.DEV) (window as unknown as { __view: typeof view }).__view = view;

/** Lowest elevation allowed now: the pole, or higher if the camera would sink below `view.minY`. */
function phiLow() {
  if (!Number.isFinite(view.minY)) return PHI_MIN;
  const s = (view.minY - view.focus.y) / (AXIS.y * Math.max(view.dist, 1e-3));
  return Math.max(PHI_MIN, Math.asin(THREE.MathUtils.clamp(s, -1, 1)));
}

function frameOf(theta: number, out: THREE.Quaternion) {
  return out.setFromAxisAngle(_Y, theta).multiply(qTilt);
}

/** Where the camera sits in room space for a given elevation. phi = 0 is the front, +π/2 the north pole, −π/2 the south pole. */
function orbitPoint(phi: number, dist: number, out: THREE.Vector3) {
  return out.set(0, 0, Math.cos(phi)).addScaledVector(AXIS, Math.sin(phi)).multiplyScalar(dist);
}

/** Angles (theta, phi) that put the globe-space direction t straight in front of the camera. */
function anglesFacing(t: THREE.Vector3) {
  const rho = Math.hypot(t.x, t.z);
  const theta = rho < 1e-3 ? view.theta : Math.atan2(t.x, t.z);
  _v.copy(t).applyQuaternion(_q.setFromAxisAngle(_Y, -theta)).applyQuaternion(qTiltInv);
  const phi = Math.atan2(AXIS.dot(_v), _v.z);
  return { theta, phi };
}

interface Props {
  enabled?: boolean;
  autoRotate?: boolean;
  /** Raise the globe on screen so the stand and table show below it (desk-globe look). */
  stand?: boolean;
  onStart?: () => void;
  onEnd?: () => void;
}

/**
 * Desk-globe controls: horizontal drag spins the globe around its tilted axis, vertical drag looks
 * from a bit above / below, wheel or pinch zooms. Registered as the default `controls`, with the
 * same small API the puzzle uses (`enabled`, `update()` re-syncs after the camera was moved by code).
 */
export default function GlobeControls({ enabled = true, autoRotate, stand, onStart, onEnd }: Props) {
  const { camera, gl, set, get, size } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  const cb = useRef({ onStart, onEnd });
  cb.current = { onStart, onEnd };

  const api = useMemo(() => {
    const st = { enabled: true, vTheta: 0, vPhi: 0, dragging: false };
    const apply = () => {
      frameOf(view.theta, view.frame);
      view.phi = THREE.MathUtils.clamp(view.phi, phiLow(), PHI_MAX);
      orbitPoint(view.phi, view.dist, _orbit).add(view.focus).applyQuaternion(view.frame);
      cam.position.copy(_orbit);
      cam.up.copy(_Y).applyQuaternion(view.frame);
      cam.lookAt(_focus.copy(view.focus).applyQuaternion(view.frame));
    };
    /** Read angles back from wherever code put the camera, then snap to the tilted frame. */
    const update = () => {
      _v.copy(cam.position);
      if (view.focus.lengthSq() > 1e-8) {
        _q.copy(view.frame).invert();
        _orbit.copy(cam.position).applyQuaternion(_q).sub(view.focus);
        _v.copy(_orbit).applyQuaternion(view.frame);
      }
      view.dist = THREE.MathUtils.clamp(_v.length(), MIN_DIST, maxDist(cam.aspect));
      const a = anglesFacing(_v.normalize());
      view.theta = a.theta;
      view.phi = THREE.MathUtils.clamp(a.phi, PHI_MIN, PHI_MAX);
      apply();
    };
    return { st, apply, update, get enabled() { return st.enabled; }, set enabled(v: boolean) { st.enabled = v; if (!v) st.dragging = false; } };
  }, [cam]);

  useEffect(() => { api.enabled = enabled; }, [api, enabled]);

  // First frame: adopt the initial camera; with a stand, start a little further back and from above.
  useEffect(() => {
    api.update();
    if (stand) { view.dist = fitDist(get().size.width / Math.max(1, get().size.height), cam.fov); view.phi = 0.2; }
    api.apply();
    const prev = get().controls;
    set({ controls: api as unknown as THREE.EventDispatcher });
    return () => set({ controls: prev });
  }, [api, set, get]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pointer, wheel and pinch input.
  useEffect(() => {
    const el = gl.domElement;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch = 0;
    const speed = () => (Math.PI / el.clientHeight) * 1.1 * THREE.MathUtils.clamp((view.dist - 1) / 1.8, 0.12, 1.6);
    const down = (e: PointerEvent) => {
      if (!api.enabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
      api.st.vTheta = api.st.vPhi = 0;
      if (!api.st.dragging) { api.st.dragging = true; cb.current.onStart?.(); }
    };
    const move = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (!p || !api.enabled) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0) view.dist = THREE.MathUtils.clamp(view.dist * (pinch / d), MIN_DIST, maxDist(el.clientWidth / Math.max(1, el.clientHeight)));
        pinch = d;
        return;
      }
      const k = speed();
      api.st.vTheta = -dx * k;
      api.st.vPhi = dy * k;
      view.theta += api.st.vTheta;
      view.phi = THREE.MathUtils.clamp(view.phi + api.st.vPhi, phiLow(), PHI_MAX);
    };
    const up = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      if (pointers.size < 2) pinch = 0;
      if (!pointers.size && api.st.dragging) { api.st.dragging = false; cb.current.onEnd?.(); }
    };
    const wheel = (e: WheelEvent) => {
      if (!api.enabled) return;
      e.preventDefault();
      cb.current.onStart?.();
      view.dist = THREE.MathUtils.clamp(view.dist * Math.exp(e.deltaY * 0.0012), MIN_DIST, maxDist(el.clientWidth / Math.max(1, el.clientHeight)));
      cb.current.onEnd?.();
    };
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      el.removeEventListener('wheel', wheel);
    };
  }, [api, gl]);

  useFrame((_, dt) => {
    const st = api.st;
    if (!st.dragging) {
      // Inertia after a flick, then optional slow eastward spin.
      const decay = Math.pow(1e-11, dt);
      st.vTheta *= decay; st.vPhi *= decay;
      view.theta += st.vTheta;
      view.phi = THREE.MathUtils.clamp(view.phi + st.vPhi, phiLow(), PHI_MAX);
      if (autoRotate) view.theta -= dt * 0.06;
    }
    // Desk-globe framing: the globe sits a little below the middle, leaving the top for the title bar.
    // Drop that shift near either pole and when zoomed in.
    const level = Math.max(0, Math.cos(view.phi));
    const target = stand ? standShift(get().size.width / Math.max(1, get().size.height)) * THREE.MathUtils.smoothstep(view.dist, 2.0, 3.4) * level : 0;
    view.shift += (target - view.shift) * Math.min(1, dt * 4);
    // setViewOffset also sets the aspect from its full size, so pass the real aspect.
    const { width, height } = get().size;
    const asp = width / Math.max(1, height);
    view.sideNow += (view.side - view.sideNow) * Math.min(1, dt * 4);
    if (Math.abs(view.sideNow) < 1e-4 && view.side === 0) view.sideNow = 0;
    // Offsets are in units of the full height: a shift of s half-heights is s / 2.
    if (Math.abs(view.shift) > 1e-4 || view.sideNow !== 0) cam.setViewOffset(asp, 1, -view.sideNow / 2, view.shift, asp, 1);
    else if (cam.view?.enabled) cam.clearViewOffset();
    api.apply();
  });

  // Keep the view offset correct after resizes (r3f resets the projection on resize).
  useEffect(() => { cam.updateProjectionMatrix(); }, [cam, size]);

  return null;
}
