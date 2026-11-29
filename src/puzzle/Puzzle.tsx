import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { BallCollider, Physics, RigidBody, interactionGroups, type RapierRigidBody, type RapierCollider } from '@react-three/rapier';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { WorldGeometry } from '../geo/buildCountries';
import type { GlobeStyle } from '../globeStyles';
import { hatchedMaterial, useCountryColors } from '../Globe';
import { crystalBaseMaterial, earthSlabMaterial, topoTexture } from '../crystal';
import { antiqueSlabMaterial, plasterMaterial } from '../antique';
import { landMaskTexture } from '../geo/landMask';
import { borderMaskTexture } from '../geo/borderMask';
import { countries, disputed, isDisputedZone } from '../data';
import type { Lang } from '../i18n';
import { buildRegionPieces, buildWorldPieces, type Piece } from './pieces';
import { buildOceanPieces, oceanPieceMaterial } from './oceans';
import { HALF_FOV_TAN, TRAY_DEPTH, frameFromPieces, puzzleCameraDistance, trayLayout } from './layout';
import { PIECE_ROTATE, type Difficulty, type RegionId } from './regions';
import { sfx } from './sounds';
import { view } from '../GlobeControls';
import { BATCH_DESK, BATCH_PHONE, STRIP_AIM, STRIP_DIST, TABLE_TOP, WORLD_AIM, WORLD_DIST, faceCamera, raisedBands, roomToWorld, strip, stripRect, stripSlot, stripVisibility, tableFocus, tableMotion, tableScale, worldUp } from './world';

interface Props {
  world: WorldGeometry;
  style: GlobeStyle;
  region: RegionId;
  difficulty: Difficulty;
  /** Piece ids, the countries each one covers, and tiny countries left pulsing on the globe. */
  onInit: (info: { ids: string[]; covers: Record<string, string[]>; pulse: string[] }) => void;
  onPlaced: (id: string) => void;
  lang: Lang;
  /** Increments each time the player asks for a hint. */
  hint: number;
  /** Player clicked the name of a placed country. */
  onInfo: (id: string) => void;
  /** Whole-world level: which batch is on the table (1-based). */
  onBatch?: (index: number, total: number) => void;
  /** The piece whose clickable name tag is showing (null when hidden). */
  onLabel?: (id: string | null) => void;
}

type Mode = 'fly' | 'park' | 'drag' | 'snap' | 'done' | 'burst' | 'pile' | 'deal' | 'wait';

/**
 * Phones in portrait: the tray holds only this many pieces at a time, so each one is big enough
 * to see. The rest wait hidden and pop out of the globe one by one as places free up.
 */

interface Runtime {
  piece: Piece;
  body: RapierRigidBody | null;
  collider: RapierCollider | null;
  mesh: THREE.Mesh | null;
  slot: number;
  mode: Mode;
  t0: number;
  /** Rotation taking the piece's home frame (east, north, up) to the identity. */
  homeInv: THREE.Quaternion;
  ballR: number;
  near: boolean;
  /** Hard mode: extra spin around the piece's own up-axis. Zero when it can snap. */
  twist: number;
  /** Whole world: wait this long before this piece leaves the globe. */
  delay: number;
  /** Lay-flat yaw on the table. */
  yaw: number;
  /** Sideways kick at the top of the pop, globe space. */
  kick: THREE.Vector3;
  /** Index of this piece inside its batch. */
  batchSlot: number;
  pileIndex: number;
  /** The deal animation lifts the batch when true, and sets it back on the pile when false. */
  opening: boolean;
  /** This piece's outline should show (easy ignores it and always shows). */
  showSlot: boolean;
  /** Current size of the mesh. */
  scale: number;
  /** Seconds the flight into place takes (longer when a hint flies it). */
  snapTime: number;
}

const NO_HIT = interactionGroups(1, []);
const HIT = interactionGroups(1, [1]);
const DYNAMIC = 0;
const KINEMATIC = 2;
/** Touch: the piece floats this far above the finger so it stays visible. */
const TOUCH_LIFT_PX = 56;

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _right = new THREE.Vector3(), _up = new THREE.Vector3(), _fwd = new THREE.Vector3(), _toCam = new THREE.Vector3();
const _ray = new THREE.Raycaster();
const _tilt = new THREE.Quaternion();
const _hq = new THREE.Quaternion(), _cq = new THREE.Quaternion();
const _hv = new THREE.Vector3(), _cv = new THREE.Vector3();
const _eul = new THREE.Euler();
const _spin = new THREE.Quaternion();
const _plane = new THREE.Plane();
const _table = new THREE.Vector3();
const _zeroKick = new THREE.Vector3();
const handleGeometry = new THREE.SphereGeometry(1, 12, 8);

function roundedRect(x0: number, y0: number, x1: number, y1: number, r: number) {
  const s = new THREE.Shape();
  s.moveTo(x0 + r, y0);
  s.lineTo(x1 - r, y0); s.quadraticCurveTo(x1, y0, x1, y0 + r);
  s.lineTo(x1, y1 - r); s.quadraticCurveTo(x1, y1, x1 - r, y1);
  s.lineTo(x0 + r, y1); s.quadraticCurveTo(x0, y1, x0, y1 - r);
  s.lineTo(x0, y0 + r); s.quadraticCurveTo(x0, y0, x0 + r, y0);
  return s;
}
const _ndc = new THREE.Vector2();

function homeFrameInverse(home: THREE.Vector3) {
  const n = home.clone().normalize();
  const e = new THREE.Vector3(0, 1, 0).cross(n).normalize();
  const north = n.clone().cross(e);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(e, north, n)).invert();
}

/** Ray from the camera through a screen point hits the base sphere (radius r)? Returns the point. */
function hitSphere(ray: THREE.Ray, r: number, out: THREE.Vector3) {
  const b = ray.origin.dot(ray.direction);
  const c = ray.origin.lengthSq() - r * r;
  const disc = b * b - c;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  if (t < 0) return null;
  return out.copy(ray.direction).multiplyScalar(t).add(ray.origin);
}

export default function Puzzle({ world, style, region, difficulty, onInit, onPlaced, lang, hint, onInfo, onBatch, onLabel }: Props) {
  const worldMode = region === 'world';
  const built = useMemo(
    () => (region === 'oceans'
      ? { pieces: buildOceanPieces(world), pulse: [] as string[] }
      : region === 'world'
        ? buildWorldPieces(world)
        : buildRegionPieces(world, region)),
    [world, region],
  );
  const pieces = built.pieces;
  const frame = useMemo(() => frameFromPieces(pieces), [pieces]);
  const colors = useCountryColors(world, style);
  const [placed, setPlaced] = useState<Set<string>>(() => new Set());
  const { camera, gl, size, controls } = useThree() as unknown as {
    camera: THREE.PerspectiveCamera; gl: THREE.WebGLRenderer; size: { width: number; height: number }; controls: OrbitControlsImpl | null;
  };

  const materials = useMemo(() => {
    const m = new Map<string, THREE.Material>();
    for (const p of pieces) {
      if (p.tint) { m.set(p.id, oceanPieceMaterial(style, p.tint, world.height)); continue; }
      const disputed = isDisputedZone(p.id);
      const colorId = p.covers[0] ?? p.id;
      if (style.realistic) {
        const mat = earthSlabMaterial({ height: world.height, disputed, translucent: true, glow: 1 });
        if (!disputed) mat.color.set(colors.get(colorId)!);
        m.set(p.id, mat);
      } else if (style.antique) {
        const mat = antiqueSlabMaterial({ height: world.height, disputed, mask: landMaskTexture(world.countries.flatMap((c) => c.polys)),
          borders: style.borderTint ? borderMaskTexture(world.countries.flatMap((c) => c.polys)) : null,
          topo: style.hachures ? topoTexture() : null });
        mat.color.set(colors.get(colorId)!);
        m.set(p.id, mat);
      } else if (disputed) m.set(p.id, hatchedMaterial());
      else m.set(p.id, new THREE.MeshStandardMaterial({ color: colors.get(colorId), roughness: 0.7, vertexColors: true }));
    }
    return m;
  }, [pieces, colors, style, world]);
  // Name of the last placed country; click → country card, click elsewhere → hide.
  // A short click that misses every piece also folds the open world-puzzle stack.
  const [label, setLabel] = useState<string | null>(null);
  useEffect(() => { onLabel?.(label); }, [label, onLabel]);
  useEffect(() => () => onLabel?.(null), [onLabel]);
  const pieceHit = useRef(false);
  const closeRef = useRef<() => void>(() => {});
  useEffect(() => {
    const el = gl.domElement;
    let down: [number, number] | null = null;
    let armed = false;
    // Capture runs before a piece can stop the event, so an empty click and a piece click are both recorded.
    const pd = (e: PointerEvent) => {
      if (e.button !== 0) return;
      down = [e.clientX, e.clientY];
      armed = true;
    };
    const click = (e: MouseEvent) => {
      if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6 && !drag.current) setLabel(null);
      down = null;
    };
    const up = (e: PointerEvent) => {
      const start = armed ? down : null;
      armed = false;
      const hit = pieceHit.current;
      pieceHit.current = false;
      if (!start || hit || drag.current) return;
      if (Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 6) closeRef.current();
    };
    el.addEventListener('pointerdown', pd, true);
    el.addEventListener('click', click);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      el.removeEventListener('pointerdown', pd, true);
      el.removeEventListener('click', click);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [gl]);
  const labelPiece = label ? pieces.find((p) => p.id === label) : null;
  const labelName = labelPiece
    ? (labelPiece.label?.[lang] ?? countries[label!]?.name[lang] ?? disputed[label!]?.name?.[lang] ?? label)
    : '';

  const slotMaterial = useMemo(
    () => (style.realistic ? crystalBaseMaterial() : style.antique ? plasterMaterial() : new THREE.MeshStandardMaterial({ color: '#16213a', roughness: 0.95, transparent: true, opacity: 0.85 })),
    [style],
  );

  // Random tray slot per piece. Pieces past the tray's capacity wait their turn.
  /**
   * All pieces in one scrolling strip on the left, no piles or trays: every continent puzzle, and
   * the whole world on a phone in portrait (on a desktop the world keeps its heaps on the desk).
   */
  const stripMode = useMemo(
    () => !worldMode || (typeof window !== 'undefined' && window.innerWidth < window.innerHeight),
    [worldMode],
  );
  const trayCap = pieces.length;
  const runtimes = useMemo(() => {
    const order = pieces.map((_, i) => i).sort(() => Math.random() - 0.5);
    const now = performance.now() / 1000;
    const map = new Map<string, Runtime>(pieces.map((p, i) => [p.id, {
      piece: p, body: null, collider: null, mesh: null, slot: order[i],
      mode: worldMode ? 'burst' : order[i] >= trayCap ? 'wait' : 'fly', t0: now,
      homeInv: homeFrameInverse(p.home), ballR: 0.05, near: false, twist: 0, showSlot: false, scale: 1, snapTime: 0.22,
      delay: 0, yaw: 0, kick: _zeroKick, batchSlot: 0, pileIndex: i, opening: false,
    }]));
    if (difficulty === 'hard' && !worldMode) {
      for (const rt of map.values()) rt.twist = (Math.random() < 0.5 ? -1 : 1) * (0.9 + Math.random() * 1.5);
    }
    if (worldMode) {
      const batch = stripMode ? pieces.length
        : (typeof window !== 'undefined' && window.innerWidth >= window.innerHeight) ? BATCH_DESK : BATCH_PHONE;
      const ids = pieces.map((p) => p.id);
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      ids.forEach((id, i) => {
        const rt = map.get(id)!;
        const home = rt.piece.home;
        const n = home.clone().normalize();
        const kick = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
        kick.addScaledVector(n, -kick.dot(n));
        if (kick.lengthSq() > 1e-6) kick.normalize().multiplyScalar(0.1 + Math.random() * 0.08);
        rt.kick = kick;
        rt.yaw = (Math.random() - 0.5) * 1.2;
        rt.delay = 0.62 + Math.random() * 0.32;
        rt.pileIndex = i;
        rt.batchSlot = i % batch;
        rt.opening = false;
        rt.slot = i;
      });
      (map as unknown as { order: string[]; batch: number }).order = ids;
      (map as unknown as { order: string[]; batch: number }).batch = batch;
    }
    return map;
  }, [pieces, difficulty, worldMode, trayCap, stripMode]);

  const initialVel = useMemo(() => {
    const toCam = camera.position.clone().normalize();
    return new Map(pieces.map((p) => {
      const v = p.home.clone().normalize().multiplyScalar(0.7 + Math.random() * 0.6)
        .addScaledVector(toCam, 0.6)
        .add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.6));
      const w = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(8);
      return [p.id, { v: v.toArray() as [number, number, number], w: w.toArray() as [number, number, number] }];
    }));
  }, [pieces, camera]);

  // Dev only: automated checks read piece positions from here.
  if (import.meta.env.DEV) (window as unknown as { __puzzle: unknown }).__puzzle = { runtimes, camera, size };

  useEffect(() => {
    onInit({
      ids: pieces.map((p) => p.id),
      covers: Object.fromEntries(pieces.map((p) => [p.id, p.covers])),
      pulse: built.pulse,
    });
    if (!worldMode) sfx.scatter();
  }, [pieces, built.pulse, onInit, worldMode]);

  const burstPlayed = useRef(false);
  const openRef = useRef(-1);
  const settleBatch = (batchIndex: number, opening: boolean, t: number) => {
    const extra = runtimes as unknown as { order: string[]; batch: number };
    const size = extra.batch;
    const from = batchIndex * size;
    for (let i = 0; i < size && from + i < extra.order.length; i++) {
      const rt = runtimes.get(extra.order[from + i]);
      if (!rt || rt.mode === 'done' || rt.mode === 'snap' || rt.mode === 'drag' || rt.mode === 'burst') continue;
      rt.opening = opening;
      rt.mode = 'deal';
      rt.t0 = t;
    }
  };
  const closeBatch = () => {
    if (!worldMode || stripMode || openRef.current < 0) return;
    settleBatch(openRef.current, false, performance.now() / 1000);
    openRef.current = -1;
    onBatch?.(0, 0);
    sfx.deal();
  };
  closeRef.current = closeBatch;
  const openBatch = (index: number) => {
    const extra = runtimes as unknown as { order: string[]; batch: number };
    const total = Math.ceil(extra.order.length / extra.batch);
    if (index < 0 || index >= total || index === openRef.current) return;
    const t = performance.now() / 1000;
    if (openRef.current >= 0) settleBatch(openRef.current, false, t);
    openRef.current = index;
    settleBatch(index, true, t);
    onBatch?.(index + 1, total);
    sfx.deal();
  };

  // Camera glides to Europe at a distance that fits the screen.
  const camTween = useRef<{ from: THREE.Vector3; t: number } | null>(null);
  useEffect(() => { camTween.current = { from: camera.position.clone(), t: 0 }; }, [camera]);

  /** A tray place freed up: the next waiting piece pops out of the globe and flies into it. */
  const releaseNext = (slot: number) => {
    let next: Runtime | null = null;
    for (const r of runtimes.values()) if (r.mode === 'wait' && (!next || r.slot < next.slot)) next = r;
    if (!next?.body || !next.mesh) return;
    const toCam = camera.position.clone().normalize();
    const v = next.piece.home.clone().normalize().multiplyScalar(0.8).addScaledVector(toCam, 0.6);
    next.slot = slot;
    next.mode = 'fly';
    next.t0 = performance.now() / 1000;
    next.mesh.visible = true;
    next.body.setTranslation(next.piece.home, true);
    next.body.setLinvel(v, true);
    next.body.setAngvel({ x: (Math.random() - 0.5) * 6, y: (Math.random() - 0.5) * 6, z: (Math.random() - 0.5) * 6 }, true);
  };

  const drag = useRef<{ id: string; pointerId: number; x: number; y: number; touch: boolean } | null>(null);
  const picked = useRef<string | null>(null);
  const swipe = useRef<{ pointerId: number; x0: number; y0: number; y: number; t: number; piece: string | null; scrolling: boolean } | null>(null);
  const stripVel = useRef(0);
  const slotRefs = useRef(new Map<string, THREE.Mesh>());

  // Hint: a random piece from the tray flies into its place by itself.
  useEffect(() => {
    if (!hint) return;
    const left = [...runtimes.values()].filter((r) => r.body && (r.mode === 'park' || r.mode === 'fly'));
    if (!left.length) return;
    const rt = left[Math.floor(Math.random() * left.length)];
    rt.body!.setBodyType(KINEMATIC as never, true);
    rt.collider?.setCollisionGroups(NO_HIT);
    rt.mode = 'snap';
    rt.snapTime = 1.1;
    rt.t0 = performance.now() / 1000;
    sfx.pick();
  }, [hint, runtimes]);

  const startDrag = (id: string) => (e: ThreeEvent<PointerEvent>) => {
    if (runtimes.get(id)?.mode === 'wait') return; // hidden, let the click through
    pieceHit.current = true;
    e.stopPropagation();
    const rt = runtimes.get(id);
    if (!rt?.body || drag.current || rt.mode === 'snap' || rt.mode === 'done' || rt.mode === 'burst' || rt.mode === 'deal') return;
    if (worldMode && rt.mode === 'pile') {
      if (!stripMode) openBatch(Math.floor(rt.pileIndex / (runtimes as unknown as { batch: number }).batch));
      return;
    }
    // In the strip a vertical swipe scrolls and a pull to the right picks the piece up: wait to see which.
    const g = swipe.current;
    if (g && g.pointerId === e.pointerId && rt.mode === 'park' && e.pointerType !== 'mouse') { g.piece = id; return; }
    beginDrag(id, e.pointerId, e.nativeEvent.clientX, e.nativeEvent.clientY, e.pointerType !== 'mouse');
  };
  const beginDrag = (id: string, pointerId: number, x: number, y: number, touch: boolean) => {
    const rt = runtimes.get(id);
    if (!rt?.body) return;
    if (controls) controls.enabled = false;
    swipe.current = null;
    drag.current = { id, pointerId, x, y, touch };
    picked.current = id;
    rt.mode = 'drag';
    rt.body.setBodyType(KINEMATIC as never, true);
    rt.collider?.setCollisionGroups(NO_HIT);
    gl.domElement.style.cursor = 'grabbing';
    sfx.pick();
  };

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointerId) return;
      d.x = e.clientX; d.y = e.clientY;
    };
    const up = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointerId) return;
      drag.current = null;
      if (controls) controls.enabled = true;
      gl.domElement.style.cursor = '';
      const rt = runtimes.get(d.id);
      if (!rt?.body) return;
      if (rt.near) {
        rt.mode = 'snap';
        rt.t0 = performance.now() / 1000;
      } else if (worldMode || stripMode) {
        rt.mode = 'park';
        sfx.miss();
      } else {
        rt.mode = 'park';
        rt.body.setBodyType(DYNAMIC as never, true);
        rt.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        rt.collider?.setCollisionGroups(HIT);
        sfx.miss();
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (controls) controls.enabled = true;
    };
  }, [runtimes, controls, gl]);

  // Phone strip: swipe up and down to scroll, pull a piece to the right to take it.
  useEffect(() => {
    if (!stripMode) return;
    const el = gl.domElement;
    const inStrip = (x: number, y: number) => {
      const rect = el.getBoundingClientRect();
      const hh = rect.height / 2;
      const r = stripRect(rect.width / rect.height);
      const sx = (x - rect.left - rect.width / 2) / hh, sy = -(y - rect.top - hh) / hh;
      return (!worldMode || openRef.current >= 0) && sx >= r.x0 - 0.04 && sx <= r.x1 + 0.04 && sy >= r.y0 - 0.04 && sy <= r.y1 + 0.04;
    };
    // On the canvas itself, so it runs before r3f (which listens on the parent) calls startDrag.
    const down = (e: PointerEvent) => {
      if (drag.current || swipe.current || !inStrip(e.clientX, e.clientY)) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      swipe.current = { pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, y: e.clientY, t: performance.now(), piece: null, scrolling: false };
      stripVel.current = 0;
      if (controls) controls.enabled = false;
    };
    const move = (e: PointerEvent) => {
      const g = swipe.current;
      if (!g || e.pointerId !== g.pointerId) return;
      const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
      if (!g.scrolling) {
        if (Math.hypot(dx, dy) < 8) return;
        if (g.piece && dx > Math.abs(dy) * 0.7) {
          swipe.current = null;
          beginDrag(g.piece, e.pointerId, e.clientX, e.clientY, e.pointerType !== 'mouse');
          return;
        }
        g.scrolling = true;
        g.y = e.clientY;
        g.t = performance.now();
        return;
      }
      const rect = el.getBoundingClientRect();
      const rowPx = stripRect(rect.width / rect.height).s * rect.height / 2;
      const now = performance.now();
      const rows = -(e.clientY - g.y) / rowPx;
      strip.scroll += rows;
      stripVel.current = THREE.MathUtils.lerp(stripVel.current, rows / Math.max(0.008, (now - g.t) / 1000), 0.6);
      g.y = e.clientY; g.t = now;
    };
    const up = (e: PointerEvent) => {
      const g = swipe.current;
      if (!g || e.pointerId !== g.pointerId) return;
      swipe.current = null;
      if (!g.scrolling || performance.now() - g.t > 120) stripVel.current = 0;
      if (!drag.current && controls) controls.enabled = true;
    };
    // Mouse wheel over the strip scrolls it instead of zooming the globe. Window capture runs
    // before the globe controls' own listener on the canvas.
    const wheel = (e: WheelEvent) => {
      if (drag.current || e.target !== el) return;
      const rect = el.getBoundingClientRect();
      if (!inStrip(e.clientX, e.clientY)) return;
      e.preventDefault();
      e.stopPropagation();
      const rowPx = stripRect(rect.width / rect.height).s * rect.height / 2;
      const px = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * rect.height : e.deltaY;
      strip.scroll += px / rowPx;
      stripVel.current = 0;
    };
    window.addEventListener('wheel', wheel, { capture: true, passive: false });
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('wheel', wheel, { capture: true });
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [stripMode, gl, controls]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Strip bookkeeping, once a frame: pack the remaining pieces into consecutive rows (placed ones
   * leave no gap), glide the scroll with inertia inside its limits, and shift the globe right of the strip.
   */
  const stripFrame = (aspect: number, dt: number, camDist: number) => {
    // A continent keeps its random tray order; the world deals in the order it was shuffled.
    const order = worldMode
      ? (runtimes as unknown as { order: string[] }).order
      : [...runtimes.values()].sort((a, b) => a.slot - b.slot).map((r) => r.piece.id);
    let n = 0;
    let bursting = false;
    for (const id of order) {
      const rt = runtimes.get(id);
      if (!rt || rt.mode === 'done' || rt.mode === 'snap') continue;
      if (rt.mode === 'burst') bursting = true;
      rt.batchSlot = n++;
    }
    // Everything has landed: deal the whole heap into the strip.
    if (worldMode && !bursting && openRef.current < 0 && n > 0) openBatch(0);
    const r = stripRect(aspect);
    const maxScroll = Math.max(0, Math.ceil(n / r.cols) - (r.y1 - r.y0) / r.s + 0.15);
    if (!swipe.current?.scrolling) {
      strip.scroll += stripVel.current * dt;
      stripVel.current *= Math.pow(0.04, dt);
      const over = strip.scroll < 0 ? strip.scroll : strip.scroll > maxScroll ? strip.scroll - maxScroll : 0;
      if (over) { strip.scroll -= over * Math.min(1, dt * 10); stripVel.current *= 0.6; }
    }
    // Picture shifted right so the globe's right limb stays on screen, at least a fifth of the strip.
    // A continent is framed in the free part of the screen, so centre the picture there.
    const R = 1 / (Math.sqrt(Math.max(1.05, camDist * camDist - 1)) * HALF_FOV_TAN);
    view.side = worldMode ? THREE.MathUtils.clamp(aspect - 0.03 - R, r.s * 0.2, r.s * 0.5) : (r.x1 + aspect) / 2;
    strip.side = view.sideNow;
  };

  // Hard mode: wheel or the on-screen buttons twist the piece that is being held.
  // A mouse can't hold a piece and click a button at once, so the buttons and Q/E also turn the
  // piece picked last (it waits enlarged in the tray), or the first one in the tray if none was.
  useEffect(() => {
    const el = gl.domElement;
    const apply = (delta: number) => {
      if (difficulty !== 'hard') return;
      const d = drag.current;
      if (d) {
        const rt = runtimes.get(d.id);
        if (rt && rt.mode === 'drag') rt.twist += delta;
        return;
      }
      const inTray = (rt?: Runtime) => !!rt && (rt.mode === 'park' || rt.mode === 'fly');
      let rt = picked.current ? runtimes.get(picked.current) : undefined;
      if (!inTray(rt)) {
        // In the phone strip: the row nearest the top of what is scrolled into view.
        const cols = stripRect(size.width / size.height).cols;
        const key = (r: Runtime) => (stripMode ? Math.abs(Math.floor(r.batchSlot / cols) - strip.scroll) * 4 + (r.batchSlot % cols) : r.slot);
        rt = [...runtimes.values()].filter((r) => inTray(r)).sort((a, b) => key(a) - key(b))[0];
        picked.current = rt?.piece.id ?? null;
      }
      if (rt) rt.twist += delta;
    };
    const wheel = (e: WheelEvent) => {
      if (!drag.current || difficulty !== 'hard') return;
      e.preventDefault();
      apply(Math.sign(e.deltaY) * 0.14);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'q' || e.key === 'Q' || e.key === '[') apply(-0.32);
      else if (e.key === 'e' || e.key === 'E' || e.key === ']') apply(0.32);
    };
    const spin = (e: Event) => apply((e as CustomEvent<number>).detail);
    el.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('keydown', key);
    window.addEventListener(PIECE_ROTATE, spin);
    return () => {
      el.removeEventListener('wheel', wheel);
      window.removeEventListener('keydown', key);
      window.removeEventListener(PIECE_ROTATE, spin);
    };
  }, [gl, runtimes, difficulty, stripMode]);

  useEffect(() => () => { view.focus.set(0, 0, 0); }, []);
  useEffect(() => {
    strip.on = stripMode;
    strip.scroll = 0;
    return () => { strip.on = false; strip.scroll = 0; strip.side = 0; view.side = 0; };
  }, [stripMode]);
  // Whole world: the piles lie on the desk, and the desk hides once the camera dips below it.
  // Keep the camera above the table top so the piles never float in an empty room.
  useEffect(() => {
    view.minY = worldMode ? TABLE_TOP + 0.3 : -Infinity;
    return () => { view.minY = -Infinity; };
  }, [worldMode]);

  useFrame((_, dt) => {
    const now = performance.now() / 1000;
    const aspect = size.width / size.height;
    // Zoom toward the piles. Held at the origin while the opening glide is still running.
    tableFocus(view.dist, worldMode && !stripMode && !camTween.current, view.focus);

    // Camera glide.
    const tw = camTween.current;
    if (tw) {
      tw.t = Math.min(1, tw.t + dt / 1.4);
      const k = tw.t * tw.t * (3 - 2 * tw.t);
      const dist = THREE.MathUtils.lerp(tw.from.length(), worldMode ? (stripMode ? STRIP_DIST : WORLD_DIST) : puzzleCameraDistance(aspect, frame.w, frame.h, stripMode ? (aspect - stripRect(aspect).x1) / (2 * aspect) : 0), k);
      _v.copy(tw.from).normalize().lerp(worldMode ? (stripMode ? STRIP_AIM : WORLD_AIM) : frame.aim, k).normalize().multiplyScalar(dist);
      camera.position.copy(_v);
      camera.lookAt(0, 0, 0);
      controls?.update();
      if (tw.t >= 1) camTween.current = null;
    }

    // Tray geometry in world units for the current camera.
    const camDist = camera.position.length();
    const depth = Math.max(0.15, (camDist - 1) * TRAY_DEPTH);
    const hh = depth * HALF_FOV_TAN;
    const layout = trayLayout(aspect, trayCap);
    _right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    _up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    _fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
    _toCam.copy(_fwd).negate();
    const slotR = layout.r * hh;

    // Pointer → world.
    const d = drag.current;
    let hit: THREE.Vector3 | null = null;
    const planePoint = new THREE.Vector3();
    if (d) {
      const rect = gl.domElement.getBoundingClientRect();
      const py = d.y - (d.touch ? TOUCH_LIFT_PX : 0);
      _ndc.set(((d.x - rect.left) / rect.width) * 2 - 1, -((py - rect.top) / rect.height) * 2 + 1);
      _ray.setFromCamera(_ndc, camera);
      hit = hitSphere(_ray.ray, 1, new THREE.Vector3());
      const t = depth / Math.max(0.05, _ray.ray.direction.dot(_fwd));
      planePoint.copy(_ray.ray.direction).multiplyScalar(t).add(_ray.ray.origin);
    }

    if (stripMode) stripFrame(aspect, dt, camDist);

    for (const rt of runtimes.values()) {
      const { body, mesh, piece } = rt;
      if (!body || !mesh || rt.mode === 'done') continue;
      if (rt.mode === 'wait') {
        if (mesh.visible) mesh.visible = false;
        body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        continue;
      }
      // In hard mode the piece the rotate buttons act on sits a bit larger in its slot.
      const chosen = difficulty === 'hard' && !worldMode && picked.current === piece.id ? 1.18 : 1;
      const parkScale = Math.min(3 * chosen, (slotR * 0.95 * chosen) / piece.radius);
      // Tilted and slowly rocking in the tray, so the crystal walls show and catch the light.
      // Phones tilt less: at that size a steep tilt shows mostly the edge, not the map.
      _tilt.setFromEuler(_eul.set((aspect < 1 || stripMode ? 0.28 : 0.5) + 0.12 * Math.sin(now * 0.9 + rt.slot), 0.25 * Math.sin(now * 0.6 + rt.slot * 1.7), 0));
      // Same turn as the piece's place on the globe as seen now (the globe leans), plus the rocking tilt in screen space.
      _hq.setFromUnitVectors(_hv.copy(piece.home).normalize(), _cv.copy(camera.position).normalize());
      _cq.copy(camera.quaternion).multiply(_tilt).multiply(_q.copy(camera.quaternion).invert());
      _spin.setFromAxisAngle(_hv.copy(piece.home).normalize(), rt.twist);
      const parkQuat = _q2.copy(_cq).multiply(_hq).multiply(_spin);

      if (rt.mode === 'drag') {
        let targetPos: THREE.Vector3, targetQuat: THREE.Quaternion, targetScale: number;
        rt.near = false;
        let tableCloser = false;
        if (worldMode) {
          worldUp(_w);
          roomToWorld(0, TABLE_TOP, 0, _table);
          _plane.setFromNormalAndCoplanarPoint(_w, _table);
          if (_ray.ray.intersectPlane(_plane, _table)) {
            const along = _w.copy(_table).sub(_ray.ray.origin).dot(_ray.ray.direction);
            const sphereAlong = hit ? _v.copy(hit).sub(_ray.ray.origin).dot(_ray.ray.direction) : Infinity;
            tableCloser = along > 0.05 && along < sphereAlong;
            if (tableCloser) planePoint.copy(_table);
          }
        }
        if (hit && !tableCloser) {
          const n = hit.clone().normalize();
          // Magnet: close enough on screen → the piece jumps into its place.
          const a = _v.copy(piece.home).project(camera);
          const b = _w.copy(n).multiplyScalar(piece.home.length()).project(camera);
          const px = Math.hypot((a.x - b.x) * size.width, (a.y - b.y) * size.height) / 2;
          const screenR = (piece.radius / (camDist - 1)) * (size.height / 2) / HALF_FOV_TAN;
          const grip = (d!.touch ? 34 : 26) * (difficulty === 'easy' ? 1.35 : difficulty === 'hard' ? 0.85 : 1);
          const magnet = Math.max(grip, Math.min(70, screenR * 0.35));
          const twistNow = Math.atan2(Math.sin(rt.twist), Math.cos(rt.twist));
          rt.near = px < magnet && (difficulty !== 'hard' || Math.abs(twistNow) < 0.45);
          rt.showSlot = px < magnet * (difficulty === 'hard' ? 1.7 : 3.4);
          if (rt.near) {
            targetPos = piece.home.clone().multiplyScalar(1.004);
            targetQuat = new THREE.Quaternion();
          } else {
            _w.copy(piece.home).normalize();
            targetQuat = new THREE.Quaternion().setFromUnitVectors(_w, n);
            targetQuat.multiply(_spin.setFromAxisAngle(_w, rt.twist));
            targetPos = n.multiplyScalar(piece.home.length() + 0.025);
          }
          targetScale = 1;
        } else if (worldMode) {
          rt.showSlot = false;
          worldUp(_w);
          roomToWorld(0, TABLE_TOP, 0, planePoint);
          _plane.setFromNormalAndCoplanarPoint(_w, planePoint);
          if (_ray.ray.intersectPlane(_plane, planePoint)) {
            planePoint.addScaledVector(_w, d!.touch ? 0.18 : 0.07);
            // A straight-on camera looks along the desk, so lift the card up the screen or half of it sinks into the wood.
            const upright = 1 - Math.abs(_toCam.dot(_w));
            planePoint.addScaledVector(_up, (d!.touch ? 0.34 : 0.28) * upright);
          }
          targetPos = planePoint;
          targetQuat = faceCamera(piece.home, rt.yaw, _toCam, _q2);
          targetScale = tableScale(piece.radius, true);
        } else {
          rt.showSlot = false;
          targetPos = planePoint;
          targetQuat = parkQuat.clone();
          targetScale = parkScale;
        }
        const cur = body.translation();
        const k = 1 - Math.pow(0.0005, dt);
        _v.set(cur.x, cur.y, cur.z).lerp(targetPos, k);
        body.setNextKinematicTranslation(_v);
        const r = body.rotation();
        _q.set(r.x, r.y, r.z, r.w).slerp(targetQuat, k);
        body.setNextKinematicRotation(_q);
        rt.scale = THREE.MathUtils.lerp(rt.scale, targetScale, k);
        mesh.scale.setScalar(rt.scale);
        continue;
      }

      if (worldMode && (rt.mode === 'burst' || rt.mode === 'pile' || rt.mode === 'deal' || rt.mode === 'park')) {
        const extra = runtimes as unknown as { batch: number; order: string[] };
        const motion = tableMotion({
          mode: rt.mode as 'burst' | 'pile' | 'deal' | 'park', t0: rt.t0, delay: rt.delay, yaw: rt.yaw,
          batchSlot: rt.batchSlot, pileIndex: rt.pileIndex, opening: rt.opening, kick: rt.kick, home: piece.home, radius: piece.radius,
        }, now, extra.batch, extra.order.length, aspect, world.height + 0.012, _v, _q, _right, _up, _fwd, camera.position, camera.position.length());
        if (motion.next) rt.mode = motion.next;
        body.setNextKinematicTranslation(_v);
        body.setNextKinematicRotation(_q);
        rt.scale = motion.scale;
        if (stripMode && (rt.mode === 'park' || (rt.mode === 'deal' && rt.opening))) {
          // Rows scrolled past the strip's ends shrink away; hidden ones can't be grabbed.
          const vis = stripVisibility(rt.batchSlot, aspect);
          const k = rt.mode === 'park' ? vis : THREE.MathUtils.lerp(1, vis, THREE.MathUtils.clamp((now - rt.t0) / 0.55, 0, 1));
          rt.scale *= Math.max(1e-3, k);
          mesh.visible = k > 0.02;
        } else if (!mesh.visible) mesh.visible = true;
        mesh.scale.setScalar(rt.scale);
        // The grab handle is generous for specks on the desk, but in the side tray the piece is
        // already blown up to its slot: there a big handle would cover the neighbours.
        mesh.children[0]?.scale.setScalar(rt.mode === 'park' ? piece.radius * 0.95 : Math.max(0.16, piece.radius * 0.75));
        continue;
      }

      if (rt.mode === 'snap') {
        const cur = body.translation();
        const left = Math.max(dt, rt.snapTime - (now - rt.t0));
        const k = rt.snapTime > 0.5 ? Math.min(1, dt / left) : 1 - Math.pow(0.00001, dt);
        // A hint flight arcs up above the globe on the way.
        const arc = rt.snapTime > 0.5 ? 1 + 0.25 * Math.sin(Math.PI * Math.min(1, (now - rt.t0) / rt.snapTime)) : 1;
        _v.set(cur.x, cur.y, cur.z).lerp(_w.copy(piece.home).multiplyScalar(arc), k);
        body.setNextKinematicTranslation(_v);
        const r = body.rotation();
        _q.set(r.x, r.y, r.z, r.w).slerp(new THREE.Quaternion(), k);
        body.setNextKinematicRotation(_q);
        rt.scale = THREE.MathUtils.lerp(rt.scale, 1, k);
        mesh.scale.setScalar(rt.scale);
        if (now - rt.t0 > rt.snapTime) {
          body.setNextKinematicTranslation(piece.home);
          body.setNextKinematicRotation(new THREE.Quaternion());
          rt.mode = 'done'; // stop updating; the component unmounts
          if (trayCap < pieces.length) releaseNext(rt.slot);
          sfx.snap();
          setPlaced((s) => new Set(s).add(piece.id));
          onPlaced(piece.id);
          setLabel(piece.id);
        }
        continue;
      }

      // fly / park: spring towards the tray slot.
      const age = now - rt.t0;

      // Continent on a phone: after the burst the piece glides into its row of the left strip.
      // No physics there, the rows scroll faster than a spring could follow.
      if (stripMode && !worldMode) {
        if (rt.mode === 'fly') {
          if (age < 0.45) continue;
          rt.mode = 'park';
          body.setBodyType(KINEMATIC as never, true);
          rt.collider?.setCollisionGroups(NO_HIT);
        }
        const row = stripSlot(rt.batchSlot, aspect);
        const target = _v.copy(camera.position).addScaledVector(_right, (row.x - strip.side) * hh).addScaledVector(_up, row.y * hh).addScaledVector(_fwd, depth);
        const cur = body.translation();
        const k = 1 - Math.pow(0.0005, dt);
        body.setNextKinematicTranslation(_w.set(cur.x, cur.y, cur.z).lerp(target, k));
        const r = body.rotation();
        body.setNextKinematicRotation(_q.set(r.x, r.y, r.z, r.w).slerp(parkQuat, k));
        const chosen = difficulty === 'hard' && picked.current === piece.id ? 1.18 : 1;
        const want = Math.min(8 * chosen, (row.r * hh * 0.95 * chosen) / piece.radius);
        rt.scale = THREE.MathUtils.lerp(rt.scale, want, Math.min(1, dt * 6));
        // Rows scrolled past the strip's ends shrink away; hidden ones can't be grabbed.
        const vis = stripVisibility(rt.batchSlot, aspect);
        mesh.scale.setScalar(rt.scale * Math.max(1e-3, vis));
        mesh.visible = vis > 0.02;
        continue;
      }
      if (rt.mode === 'fly' && age > 0.45 && rt.collider) {
        rt.collider.setCollisionGroups(HIT);
        rt.mode = 'park';
      }
      const ramp = rt.mode === 'fly' ? 0 : THREE.MathUtils.clamp((age - 0.45) / 0.9, 0, 1);
      const [sx, sy] = layout.slots[rt.slot];
      const target = _v.copy(camera.position).addScaledVector(_right, sx * hh).addScaledVector(_up, sy * hh).addScaledVector(_fwd, depth);
      const p = body.translation();
      const desired = target.sub(_w.set(p.x, p.y, p.z)).multiplyScalar(6);
      if (desired.length() > 4) desired.setLength(4);
      const lv = body.linvel();
      const blend = 0.18 * ramp;
      body.setLinvel({ x: lv.x + (desired.x - lv.x) * blend, y: lv.y + (desired.y - lv.y) * blend, z: lv.z + (desired.z - lv.z) * blend }, true);

      const r = body.rotation();
      _q.set(r.x, r.y, r.z, r.w).invert().premultiply(parkQuat);
      if (_q.w < 0) _q.set(-_q.x, -_q.y, -_q.z, -_q.w);
      const angle = 2 * Math.acos(Math.min(1, _q.w));
      const sinH = Math.sqrt(Math.max(1e-8, 1 - _q.w * _q.w));
      const av = body.angvel();
      const wd = _w.set(_q.x / sinH, _q.y / sinH, _q.z / sinH).multiplyScalar(angle * 5);
      body.setAngvel({ x: av.x + (wd.x - av.x) * blend, y: av.y + (wd.y - av.y) * blend, z: av.z + (wd.z - av.z) * blend }, true);

      rt.scale = THREE.MathUtils.lerp(rt.scale, parkScale, Math.min(1, dt * 3));
      mesh.scale.setScalar(rt.scale);
      const wantR = slotR * 0.98;
      if (rt.collider && Math.abs(rt.ballR - wantR) > wantR * 0.05) {
        rt.collider.setRadius(wantR);
        rt.ballR = wantR;
      }
    }

    for (const [id, mesh] of slotRefs.current) {
      const rt = runtimes.get(id);
      const vis = (!worldMode && difficulty === 'easy') || (!!rt && rt.mode === 'drag' && rt.showSlot);
      if (mesh.visible !== vis) mesh.visible = vis;
    }

    if (worldMode) {
      if (!burstPlayed.current) {
        const started = runtimes.values().next().value?.t0 ?? now;
        if (now - started > 0.55) { burstPlayed.current = true; sfx.burst(); }
      }
    }
  });

  // Dark translucent backing behind the trays, so pieces don't blend into the map.
  const aspect = size.width / size.height;
  const trayGeometry = useMemo(() => {
    const m = 0.04;
    const bands = stripMode ? [stripRect(aspect)] : trayLayout(aspect, trayCap).bands;
    const shapes = bands.map((b) => roundedRect(b.x0 - m, b.y0 - m, b.x1 + m, b.y1 + m, 0.06));
    return new THREE.ShapeGeometry(shapes, 6);
  }, [aspect, trayCap, stripMode]);
  const trayMaterial = useMemo(() => new THREE.MeshBasicMaterial({ color: style.antique ? '#1e140c' : '#0a1226', transparent: true, opacity: 0.62, depthWrite: false }), [style]);
  const tray = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const t = tray.current;
    if (!t) return;
    const depth = Math.max(0.15, (camera.position.length() - 1) * TRAY_DEPTH) * 1.04;
    t.quaternion.copy(camera.quaternion);
    t.position.set(-strip.side * depth * HALF_FOV_TAN, 0, -depth).applyQuaternion(camera.quaternion).add(camera.position);
    t.scale.setScalar(depth * HALF_FOV_TAN);
  });

  // Whole world: the open batch sits in side trays like a continent puzzle, with the same
  // translucent backing. It fades in and out with the batch.
  const panelRef = useRef<THREE.Mesh>(null);
  const panelKey = useRef('');
  const panelFade = useRef(0);
  const panelMat = useMemo(() => new THREE.MeshBasicMaterial({
    color: style.antique ? '#1e140c' : '#0a1226', transparent: true, opacity: 0, depthWrite: false,
  }), [style]);
  useFrame((_, dt) => {
    const m = panelRef.current;
    if (!m || !worldMode) return;
    const extra = runtimes as unknown as { batch: number; order: string[] };
    const open = openRef.current;
    const count = open >= 0 ? Math.min(extra.batch, extra.order.length - open * extra.batch) : 0;
    panelFade.current = THREE.MathUtils.damp(panelFade.current, count > 0 ? 1 : 0, 8, dt);
    const f = panelFade.current;
    m.visible = f > 0.01;
    if (!m.visible) return;
    const aspect = size.width / size.height;
    const b = raisedBands(extra.batch, aspect, camera.position.length());
    const key = aspect.toFixed(3);
    if (key !== panelKey.current) {
      panelKey.current = key;
      const g = 0.04;
      m.geometry.dispose();
      m.geometry = new THREE.ShapeGeometry(b.bands.map((r) => roundedRect(r.x0 - g, r.y0 - g, r.x1 + g, r.y1 + g, 0.06)), 6);
    }
    // A little behind the pieces' plane; scaled so layout units stay view half-heights.
    const depth = b.depth * 1.04;
    m.quaternion.copy(camera.quaternion);
    m.position.set(-strip.side * depth * HALF_FOV_TAN, 0, -depth).applyQuaternion(camera.quaternion).add(camera.position);
    m.scale.setScalar(depth * HALF_FOV_TAN);
    panelMat.opacity = 0.62 * f;
  });

  const remaining = pieces.filter((p) => !placed.has(p.id));

  return (
    <>
      {worldMode && <mesh ref={panelRef} visible={false} material={panelMat} raycast={() => null} renderOrder={1}><shapeGeometry /></mesh>}
      {!worldMode && <mesh ref={tray} geometry={trayGeometry} material={trayMaterial} raycast={() => null} renderOrder={1} />}
      {remaining.map((p) => (
        <mesh
          key={`slot-${p.id}`}
          geometry={p.slot}
          material={slotMaterial}
          visible={difficulty === 'easy'}
          renderOrder={2}
          ref={(m) => { if (m) slotRefs.current.set(p.id, m); else slotRefs.current.delete(p.id); }}
          raycast={() => null}
        />
      ))}
      {remaining.filter((p) => p.rest).map((p) => (
        <mesh key={`rest-${p.id}`} geometry={p.rest!} material={materials.get(p.id)} raycast={() => null} />
      ))}
      {labelPiece && (
        <Html position={labelPiece.home.clone().multiplyScalar(1.01).toArray()} center zIndexRange={[20, 10]}>
          <button key={label} className="placed-label" onClick={(e) => {
            e.stopPropagation();
            const id = labelPiece.covers.find((cid) => countries[cid] || disputed[cid]);
            if (id) { onInfo(id); setLabel(null); }
          }}>
            {labelName} <span aria-hidden>ⓘ</span>
          </button>
        </Html>
      )}
      <Physics gravity={[0, 0, 0]}>
        {remaining.map((p) => {
          const rt = runtimes.get(p.id)!;
          const iv = initialVel.get(p.id)!;
          return (
            <RigidBody
              key={p.id}
              ref={(b) => { rt.body = b; }}
              type={worldMode ? 'kinematicPosition' : 'dynamic'}
              colliders={false}
              position={p.home.toArray()}
              {...(worldMode ? {} : { linearVelocity: iv.v, angularVelocity: iv.w })}
              linearDamping={1.4}
              angularDamping={2.5}
              gravityScale={0}
              canSleep={false}
            >
              <BallCollider ref={(c) => { rt.collider = c; }} args={[0.05]} collisionGroups={NO_HIT} />
              <mesh
                ref={(m) => { rt.mesh = m; }}
                visible={rt.mode !== 'wait'}
                geometry={p.geometry}
                material={materials.get(p.id)}
                onPointerDown={startDrag(p.id)}
                onPointerOver={() => { if (!drag.current) gl.domElement.style.cursor = 'grab'; }}
                onPointerOut={() => { if (!drag.current) gl.domElement.style.cursor = ''; }}
              >
                {/* Invisible grab handle: small or thin pieces are easy to pick up from the tray. */}
                <mesh visible={false} scale={worldMode ? Math.max(0.16, p.radius * 0.75) : p.radius * 0.75} geometry={handleGeometry} />
              </mesh>
            </RigidBody>
          );
        })}
      </Physics>
    </>
  );
}
