import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { Poly, WorldGeometry } from './geo/buildCountries';
import { currentPoints, currents, seas } from './geo/currents';
import { countries, isDisputedZone } from './data';
import type { Lang } from './i18n';

interface Props {
  world: WorldGeometry;
  lang: Lang;
  /** Ids to leave unlabeled (e.g. pieces currently off the globe). */
  hidden?: Set<string>;
  /** If set, label only these countries (in a puzzle: the ones already put back). */
  only?: Set<string>;
  /** Also label oceans, seas and currents. */
  seaLabels?: boolean;
  /** Dark ink on ivory paper; otherwise light ink for the dark globes. */
  antique?: boolean;
}

/** Smallest country area (km²) labeled at a given camera distance: big ones appear first. */
const minArea = (dist: number) => Math.pow(10, 4 + (dist - 1.3) * 1.3);

/**
 * Seas and currents get an "equivalent area" so they join the same zoom ladder as countries:
 * oceans always, big seas at the start view (dist ≈ 2.9), small seas from dist ≈ 2.3, currents from ≈ 2.1.
 */
const SEA_AREA = [0, 1e12, 1.6e6, 2e5];
const CURRENT_AREA = 1.1e5;

/**
 * Layout happens in "global pixels" of an equirectangular canvas 4096×2048 (one pixel = the same
 * number of degrees either way). That canvas covers the whole shell and is enough from afar.
 * Close up, a second, square canvas is painted for just the visible cap around the point under the
 * camera, so a texel stays about one screen pixel at any zoom; the whole-shell texture hides itself there.
 */
const W = 4096;
const H = 2048;
const PX_DEG = H / 180;
const WIN_W = 2560;
const WIN_H = 1440;
const DEG = Math.PI / 180;

/**
 * Fixed type steps in CSS pixels on screen. A name takes the step of its size class; if it does not fit
 * there it may drop to the next smaller step, otherwise it is not printed. No continuous shrinking.
 */
const COUNTRY_STEPS = [19, 16.5, 14, 12];
const countryStep = (area: number) => (area >= 2e6 ? 0 : area >= 4e5 ? 1 : area >= 6e4 ? 2 : 3);
const SEA_STEPS: Record<number, number[]> = { 1: [24, 20, 16], 2: [16.5, 14], 3: [13.5, 12] };
const CURRENT_STEPS = [12.5, 11.5];

/**
 * A name that cannot fit inside its outline (islands, narrow or small countries) is laid over
 * the country instead, spilling onto the water, a little later in the zoom ladder than its area
 * alone would say. The floor lets even the smallest ones appear at the closest zoom.
 */
const spillArea = (area: number) => Math.max(area / 8, 1.2e4);

/** Atlas-style short forms for the globe only; the card keeps the full name. */
const SHORT: Record<string, { ru: string; en: string }> = {
  ARE: { ru: 'ОАЭ', en: 'UAE' },
  BIH: { ru: 'Босния и Герц.', en: 'Bosnia and Herz.' },
  MKD: { ru: 'Сев. Македония', en: 'N. Macedonia' },
  GNQ: { ru: 'Экв. Гвинея', en: 'Eq. Guinea' },
  CAF: { ru: 'ЦАР', en: 'C.A.R.' },
  SGS: { ru: 'Южная Георгия', en: 'South Georgia' },
  SHN: { ru: 'Остров Святой Елены', en: 'Saint Helena' },
  IOT: { ru: 'Чагос (Брит.)', en: 'Chagos (UK)' },
  ATF: { ru: 'Франц. Южные земли', en: 'French Southern Lands' },
  IOA: { ru: 'Кокосовые о-ва и о. Рождества', en: 'Cocos and Christmas Is.' },
  HMD: { ru: 'Острова Херд и Макдональд', en: 'Heard and McDonald Is.' },
  VIR: { ru: 'Виргинские о-ва (США)', en: 'U.S. Virgin Is.' },
  VGB: { ru: 'Виргинские о-ва (Брит.)', en: 'British Virgin Is.' },
  MNP: { ru: 'Сев. Марианские о-ва', en: 'N. Mariana Is.' },
  VCT: { ru: 'Сент-Винсент и Гренадины', en: 'St. Vincent and Gren.' },
  STP: { ru: 'Сан-Томе и Принсипи', en: 'São Tomé and Príncipe' },
  ATC: { ru: 'Ашмор и Картье', en: 'Ashmore and Cartier' },
};

interface Item {
  id: string;
  name: { ru: string; en: string };
  area: number;
  lon: number;
  lat: number;
  /** Reading direction: radians from east toward north. 0 = along the parallel, left to right. */
  theta: number;
  /** How far the ink may run, in degrees, before it crosses the feature's own boundary. */
  along: number;
  across: number;
  /** True when this lon/lat still belongs to the feature the name is labeling. */
  contains: (lon: number, lat: number) => boolean;
  kind: 'country' | 'sea' | 'current';
  /** Countries: places to try in order, level reading first, so a name only turns when it cannot lie flat. */
  spots?: Spot[];
  /** Long, thin country: a larger step along its axis beats staying level. */
  slant?: boolean;
  rank: number;
  warm: boolean;
}

interface Box { lon: number; lat: number; hw: number; hh: number }

interface Spot { lon: number; lat: number; theta: number; along: number; across: number }

/** A label after layout: position, step size in global pixels and its look. */
interface Placed { text: string; lon: number; lat: number; theta: number; px: number; tracking: number; look: Look }

/** Close-up canvas frame: centre `c`, screen-right `e1`, screen-up `e2` (tangent), half-extents in radians. */
interface Win { c: THREE.Vector3; e1: THREE.Vector3; e2: THREE.Vector3; rx: number; ry: number }

const UP = new THREE.Vector3(0, 1, 0);
const FALLBACK = new THREE.Vector3(0, 0, 1);

/** Angle of `ahead - pos` in the tangent plane. Flipped so the tops of the letters point north. */
function flowAngle(pos: THREE.Vector3, ahead: THREE.Vector3) {
  const n = pos.clone().normalize();
  const east = new THREE.Vector3().crossVectors(UP, n);
  if (east.lengthSq() < 1e-6) east.crossVectors(FALLBACK, n);
  east.normalize();
  const north = new THREE.Vector3().crossVectors(n, east).normalize();
  const d = ahead.clone().sub(pos);
  let theta = Math.atan2(d.dot(north), d.dot(east));
  if (Math.cos(theta) < 0) theta += Math.PI;
  return theta;
}

/** SphereGeometry UV: u = 0 sits on the lon = −90° meridian. */
function lonToX(lon: number) {
  const u = (lon + 90) / 360;
  return (u - Math.floor(u)) * W;
}

function latToY(lat: number) {
  return ((90 - lat) / 180) * H;
}

/** One serif for every name. Georgia bold italic stays legible at the smallest step; Lora italic 400 read too thin. */
const SERIF = 'italic 600 {px}px Georgia, "Times New Roman", serif';
const widthCache = new Map<string, number>();

const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Vector3();
const NDC = [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 1], [0, -1], [1, 0], [-1, 0]];

/** Azimuthal-equidistant coordinates (radians) of unit vector `p` around the window centre. */
function azimuthal(win: Pick<Win, 'c' | 'e1' | 'e2'>, p: THREE.Vector3, out: { x: number; y: number }) {
  const g = Math.acos(THREE.MathUtils.clamp(p.dot(win.c), -1, 1));
  const s = Math.sin(g);
  const k = s < 1e-7 ? 1 : g / s;
  out.x = k * p.dot(win.e1);
  out.y = k * p.dot(win.e2);
  return out;
}

/**
 * Screen-aligned window on the sphere around the point under the camera: azimuthal coordinates
 * with x along screen right, y along screen up, half-extents from the frustum corners and edges.
 * Null when the view is so wide that the whole-shell canvas is just as sharp.
 */
function visibleWindow(camera: THREE.Camera, shell: number): Win | null {
  const cam = camera.position;
  const d = cam.length();
  if (d <= shell * 1.001) return null;
  const c = cam.clone().divideScalar(d);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const e2 = up.addScaledVector(c, -up.dot(c));
  if (e2.lengthSq() < 1e-8) return null;
  e2.normalize();
  const e1 = new THREE.Vector3().crossVectors(e2, c).normalize();
  const win = { c, e1, e2 };
  const horizon = Math.acos(shell / d);
  const az = { x: 0, y: 0 };
  let rx = 0, ry = 0;
  for (const [x, y] of NDC) {
    _v.set(x, y, 0.5).unproject(camera);
    _d.copy(_v).sub(cam).normalize();
    const b = cam.dot(_d);
    const disc = b * b - (d * d - shell * shell);
    if (disc < 0) {
      // Missed the globe: that side of the view reaches the horizon.
      _q.copy(cam).addScaledVector(_d, -b).normalize();
      azimuthal(win, _q, az);
      const len = Math.hypot(az.x, az.y) || 1;
      az.x *= horizon / len;
      az.y *= horizon / len;
    } else {
      _q.copy(cam).addScaledVector(_d, -b - Math.sqrt(disc)).normalize();
      azimuthal(win, _q, az);
    }
    rx = Math.max(rx, Math.abs(az.x));
    ry = Math.max(ry, Math.abs(az.y));
  }
  rx = Math.min(horizon, rx * 1.12) + DEG;
  ry = Math.min(horizon, ry * 1.12) + DEG;
  if (Math.max(rx, ry) > 80 * DEG) return null;
  // Portrait screens: turn the frame a quarter so the canvas's long side follows the long side of the view.
  if (ry > rx) return { c, e1: e2.clone(), e2: e1.negate(), rx: ry, ry: rx };
  return { c, e1, e2, rx, ry };
}

/** Window moved or zoomed enough that the sharp canvas no longer covers the view at full detail. */
function winMoved(a: Win, b: Win) {
  const r = Math.min(b.rx, b.ry);
  return Math.acos(THREE.MathUtils.clamp(a.c.dot(b.c), -1, 1)) > r * 0.15
    || a.e2.dot(b.e2) < Math.cos(4 * DEG)
    || a.rx > b.rx * 1.12 || a.ry > b.ry * 1.12 || a.rx < b.rx * 0.85 || a.ry < b.ry * 0.85;
}

/** Spherical patch matching the window canvas, reshaped in place whenever the window moves. */
const GRID = 48;
function patchGeometry() {
  const geo = new THREE.BufferGeometry();
  const n = GRID + 1;
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * n * 3), 3));
  const uv = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    uv[(j * n + i) * 2] = i / GRID;
    uv[(j * n + i) * 2 + 1] = j / GRID;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const idx: number[] = [];
  for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
    const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
    idx.push(a, b, d, a, d, c);
  }
  geo.setIndex(idx);
  return geo;
}

function shapePatch(geo: THREE.BufferGeometry, win: Win, radius: number) {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const n = GRID + 1;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (i / GRID * 2 - 1) * win.rx;
    const y = (j / GRID * 2 - 1) * win.ry;
    const g = Math.hypot(x, y);
    const s = g < 1e-9 ? 1 : Math.sin(g) / g;
    _v.copy(win.c).multiplyScalar(Math.cos(g)).addScaledVector(win.e1, x * s).addScaledVector(win.e2, y * s)
      .multiplyScalar(radius);
    pos.setXYZ(j * n + i, _v.x, _v.y, _v.z);
  }
  pos.needsUpdate = true;
  geo.computeBoundingSphere();
}

/** Unit vector of lon/lat in the globe's frame (lon = atan2(x, z), lat = asin(y)). */
function unit(lon: number, lat: number, out: THREE.Vector3) {
  const cl = Math.cos(lat * DEG);
  return out.set(cl * Math.sin(lon * DEG), Math.sin(lat * DEG), cl * Math.cos(lon * DEG));
}

/**
 * Names printed on a clear shell just outside the globe, so they curve with the
 * parallels and the sphere itself hides whatever is on the far side.
 */
export default function Labels({ world, lang, hidden, only, seaLabels, antique }: Props) {
  const camera = useThree((s) => s.camera);
  const viewH = useThree((s) => s.size.height);

  const items = useMemo(() => {
    const land = landIndex(world);
    const list: Item[] = [];
    for (const c of world.countries) {
      if (isDisputedZone(c.id) || !countries[c.id]) continue;
      const name = SHORT[c.id] ?? countries[c.id].name;
      const spot = countrySpot(c.polys, name);
      if (!spot) continue;
      list.push({
        id: c.id, name, area: c.areaKm2,
        lon: spot.lon, lat: spot.lat, theta: spot.theta, along: spot.along, across: spot.across,
        contains: spot.contains, kind: 'country', spots: spot.spots, slant: 'slant' in spot ? spot.slant : false, rank: 0, warm: false,
      });
    }
    if (seaLabels) {
      const water = (lon: number, lat: number) => !onLand(land, lon, lat);
      for (const s of seas) {
        const room = place(water, s.lonLat[0], s.lonLat[1], 55, 28);
        if (!room || room.along < 0.8 || room.across < 0.35) continue;
        list.push({
          id: `sea-${s.id}`, name: s.name, area: SEA_AREA[s.rank] ?? 0,
          lon: room.lon, lat: room.lat, theta: room.theta, along: room.along, across: room.across,
          contains: water, kind: 'sea', rank: s.rank, warm: false,
        });
      }
      for (const c of currents) {
        const pts = currentPoints(c, 1);
        const mid = Math.floor(pts.length / 2);
        const ahead = pts[Math.min(pts.length - 1, mid + 4)];
        const lon = Math.atan2(pts[mid].x, pts[mid].z) / DEG;
        const lat = Math.asin(THREE.MathUtils.clamp(pts[mid].y, -1, 1)) / DEG;
        const theta = flowAngle(pts[mid], ahead);
        const east = Math.cos(theta), north = Math.sin(theta);
        const room = clearance(water, lon, lat, east, north, -north, east, 24, 6);
        const span = pathDegrees(c.path);
        list.push({
          id: `cur-${c.id}`, name: c.name, area: CURRENT_AREA,
          lon, lat, theta,
          along: Math.min(room.along, span * 0.22),
          across: Math.min(room.across, 1.6),
          contains: water, kind: 'current', rank: 0, warm: c.warm,
        });
      }
    }
    return list.sort((a, b) => b.area - a.area);
  }, [world, seaLabels]);

  const radius = 1 + world.height + 0.004;

  const gl = useMemo(() => {
    const make = (w: number, h: number) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      return { canvas, tex };
    };
    const whole = make(W, H);
    const near = make(WIN_W, WIN_H);
    const uniforms = {
      uC: { value: new THREE.Vector3() }, uE1: { value: new THREE.Vector3() }, uE2: { value: new THREE.Vector3() },
      uR: { value: new THREE.Vector2() }, uWinOn: { value: 0 },
    };
    const wholeMat = new THREE.MeshBasicMaterial({ map: whole.tex, transparent: true, depthWrite: false, toneMapped: false });
    // The whole-shell texture steps aside wherever the sharp close-up canvas is drawn.
    wholeMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', 'varying vec3 vShell;\nvoid main() {')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vShell = position;');
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', 'uniform vec3 uC;\nuniform vec3 uE1;\nuniform vec3 uE2;\nuniform vec2 uR;\nuniform float uWinOn;\nvarying vec3 vShell;\nvoid main() {')
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
  if (uWinOn > 0.5) {
    vec3 p = normalize(vShell);
    float cg = dot(p, uC);
    float g = acos(clamp(cg, -1.0, 1.0));
    float k = g < 1e-4 ? 1.0 : g / sin(g);
    vec2 q = k * vec2(dot(p, uE1), dot(p, uE2));
    if (cg > 0.0 && abs(q.x) < uR.x && abs(q.y) < uR.y) discard;
  }`);
    };
    const nearMat = new THREE.MeshBasicMaterial({ map: near.tex, transparent: true, depthWrite: false, toneMapped: false });
    return { whole, near, uniforms, wholeMat, nearMat, patch: patchGeometry() };
  }, []);
  useEffect(() => () => {
    gl.whole.tex.dispose(); gl.near.tex.dispose(); gl.wholeMat.dispose(); gl.nearMat.dispose(); gl.patch.dispose();
  }, [gl]);

  const nearMesh = useRef<THREE.Mesh>(null);
  const state = useRef({ key: '', placed: [] as Placed[], wholeDirty: true, changedAt: 0, win: null as Win | null });
  if (import.meta.env.DEV) (window as unknown as { __labels: unknown }).__labels = { state, gl };

  useFrame(() => {
    const st = state.current;
    const dist = camera.position.length();
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 45;
    let hiddenKey = '';
    if (hidden) for (const id of hidden) hiddenKey += id + ',';
    if (only) { hiddenKey += '|only:'; for (const id of only) hiddenKey += id + ','; }
    // Sizes follow the zoom in ~7% steps, the ladder in 1/8 steps of distance.
    const sizeStep = Math.round(Math.log(Math.max(0.05, dist - radius)) * 14);
    const next = `${lang}|${antique ? 1 : 0}|${Math.round(dist * 8)}|${sizeStep}|${Math.round(viewH / 40)}|${hiddenKey}`;
    const now = performance.now();
    let relaid = false;
    if (next !== st.key) {
      st.key = next;
      // Global pixels per CSS pixel of screen at the point under the camera.
      const sd = Math.exp(sizeStep / 14);
      const degPerCss = ((2 * sd * Math.tan((fov / 2) * DEG)) / Math.max(200, viewH)) / DEG;
      st.placed = layout(gl.whole.canvas, items, dist, degPerCss * PX_DEG, lang, !!antique, hidden, only);
      st.wholeDirty = true;
      st.changedAt = now;
      relaid = true;
    }

    const win = visibleWindow(camera, radius);
    const prev = st.win;
    const moved = !win !== !prev || (win && prev && winMoved(win, prev));
    if (relaid || moved) {
      st.win = win;
      if (win) {
        paintNear(gl.near.canvas, st.placed, win);
        gl.near.tex.needsUpdate = true;
        shapePatch(gl.patch, win, radius + 0.0003);
        gl.uniforms.uC.value.copy(win.c);
        gl.uniforms.uE1.value.copy(win.e1);
        gl.uniforms.uE2.value.copy(win.e2);
        gl.uniforms.uR.value.set(win.rx, win.ry);
      }
      gl.uniforms.uWinOn.value = win ? 1 : 0;
      if (nearMesh.current) nearMesh.current.visible = !!win;
    }
    // The whole-shell canvas is big; while the close-up covers the view, repaint it only once zooming settles.
    if (st.wholeDirty && (!win || now - st.changedAt > 350)) {
      st.wholeDirty = false;
      paintWhole(gl.whole.canvas, st.placed);
      gl.whole.tex.needsUpdate = true;
    }
  });

  return (
    <>
      <mesh raycast={() => null} renderOrder={2} material={gl.wholeMat}>
        <sphereGeometry args={[radius, 128, 80]} />
      </mesh>
      <mesh ref={nearMesh} raycast={() => null} renderOrder={3} material={gl.nearMat} geometry={gl.patch} visible={false} frustumCulled={false} />
    </>
  );
}

/** Decide which names show, where and at which step. Sizes are in global pixels (`perCss` per screen pixel). */
function layout(
  canvas: HTMLCanvasElement,
  items: Item[],
  dist: number,
  perCss: number,
  lang: Lang,
  antique: boolean,
  hidden?: Set<string>,
  only?: Set<string>,
): Placed[] {
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];
  // Puzzle (`only`): no zoom ladder. A put-back country is named as soon as its name fits inside it,
  // and never spills over the water.
  const threshold = only ? 0 : minArea(dist);
  const boxes: Box[] = [];
  const out: Placed[] = [];
  for (const it of items) {
    if (hidden?.has(it.id) || (only && !only.has(it.id))) continue;
    const canSpill = !only && it.kind === 'country' && spillArea(it.area) >= threshold;
    // A country is named as soon as its name fits inside it; only seas and currents keep the ladder.
    const need = it.kind === 'country' ? 0 : threshold;
    if (it.area < need && !canSpill) continue;
    const look = lookOf(it, antique);
    let text = it.name[lang];
    if (look.upper) text = text.toLocaleUpperCase(lang === 'ru' ? 'ru' : 'en');
    const sizes = look.steps.map((s) => s * perCss);
    const fitted = (it.area >= need ? fit(ctx, text, it, look, sizes) : null)
      ?? (canSpill ? spill(ctx, text, it, look, sizes) : null);
    if (!fitted) continue;
    const { px, total, track, lon, lat, theta } = fitted;
    const box = bounds(lon, lat, theta, total, px);
    if (boxes.some((b) => overlap(b, box))) continue;
    boxes.push(box);
    out.push({ text, lon, lat, theta, px, tracking: px * track, look });
  }
  return out;
}

function prepare(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
}

function paintWhole(canvas: HTMLCanvasElement, placed: Placed[]) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  prepare(ctx, W, H);
  const proj: Proj = {
    w: W, h: H, wrap: W,
    at: (lon, lat, out) => { out.x = lonToX(lon); out.y = latToY(lat); return true; },
  };
  for (const p of placed) drawText(ctx, p, proj);
}

function paintNear(canvas: HTMLCanvasElement, placed: Placed[], win: Win) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  prepare(ctx, WIN_W, WIN_H);
  const sx = WIN_W / (2 * win.rx);
  const sy = WIN_H / (2 * win.ry);
  const cosMax = Math.cos(Math.min(Math.PI * 0.55, Math.hypot(win.rx, win.ry) + 0.25));
  const az = { x: 0, y: 0 };
  const p = new THREE.Vector3();
  const proj: Proj = {
    w: WIN_W, h: WIN_H, wrap: 0,
    at: (lon, lat, out) => {
      unit(lon, lat, p);
      if (p.dot(win.c) < cosMax) return false;
      azimuthal(win, p, az);
      out.x = WIN_W / 2 + az.x * sx;
      out.y = WIN_H / 2 - az.y * sy;
      return true;
    },
  };
  for (const pl of placed) {
    if (unit(pl.lon, pl.lat, p).dot(win.c) < cosMax) continue;
    // Skip names whose whole run stays outside the frame.
    const reach = ((pl.px * (pl.text.length * 0.7 + 1)) / PX_DEG) * DEG;
    azimuthal(win, p, az);
    if (Math.abs(az.x) > win.rx + reach || Math.abs(az.y) > win.ry + reach) continue;
    drawText(ctx, pl, proj);
  }
}

/** Canvas mapping: lon/lat → canvas pixels (false when the point is off this canvas's hemisphere). */
interface Proj {
  at: (lon: number, lat: number, out: { x: number; y: number }) => boolean;
  w: number;
  h: number;
  /** Canvas width to repeat glyphs across the antimeridian, 0 for none. */
  wrap: number;
}

function fontOf(px: number, antique: boolean, kind: Item['kind']) {
  if (antique || kind !== 'country') return SERIF.replace('{px}', String(px));
  return `700 ${px}px "Segoe UI", sans-serif`;
}

/** Advance of one glyph at `px`, measured once at a large size: tiny canvas fonts measure unevenly. */
function advance(ctx: CanvasRenderingContext2D, g: string, px: number, look: Look) {
  const k = `${look.antique ? 1 : 0}${look.kind}|${g}`;
  let w = widthCache.get(k);
  if (w === undefined) {
    ctx.font = fontOf(100, look.antique, look.kind);
    w = ctx.measureText(g).width;
    widthCache.set(k, w);
  }
  return (w * px) / 100;
}

function lookOf(it: Item, antique: boolean) {
  const steps = it.kind === 'sea' ? SEA_STEPS[it.rank] ?? SEA_STEPS[3]
    : it.kind === 'current' ? CURRENT_STEPS
      : COUNTRY_STEPS.slice(countryStep(it.area));
  if (antique) {
    const ink = it.kind === 'current' ? (it.warm ? '#8a2414' : '#24456b')
      : it.kind === 'sea' && it.rank === 1 ? '#4a321b' : '#3a210f';
    return {
      ink, halo: 'rgba(243, 230, 196, 0.95)', upper: it.kind === 'sea' && it.rank === 1,
      steps,
      tracking: it.kind === 'sea' && it.rank === 1 ? 0.2 : 0.04,
      antique: true, kind: it.kind,
    };
  }
  const ink = it.kind === 'current' ? (it.warm ? '#ffb38f' : '#a6e0ff')
    : it.kind === 'sea' ? '#d8ecff' : '#1d1a16';
  return {
    ink, halo: it.kind === 'country' ? 'rgba(255,255,255,0.9)' : 'rgba(0, 12, 32, 0.9)',
    upper: it.kind === 'country' || (it.kind === 'sea' && it.rank === 1),
    steps,
    tracking: it.kind === 'sea' && it.rank === 1 ? 0.2 : it.kind === 'country' ? 0.08 : 0.04,
    antique: false, kind: it.kind,
  };
}

type Look = ReturnType<typeof lookOf>;

/**
 * First step at which the ink, including its halo, stays inside the feature.
 * `along` / `across` are the free half-extents in degrees along the baseline and across it.
 * Returns null when even the smallest allowed step would cross the boundary.
 */
function fit(ctx: CanvasRenderingContext2D, text: string, it: Item, look: Look, sizes: number[]) {
  const { contains, kind } = it;
  // Size first, then spot: a name that fits a step larger along the country's long axis
  // goes there; at equal size the level spot (listed first) wins.
  const spots = it.spots ?? [it];
  const order: [number, number][] = [];
  if (it.slant) { for (let i = 0; i < sizes.length; i++) for (let k = 0; k < spots.length; k++) order.push([i, k]); }
  else { for (let k = 0; k < spots.length; k++) for (let i = 0; i < sizes.length; i++) order.push([i, k]); }
  for (const [i, k] of order) {
    const px = sizes[i];
    {
      const { lon, lat, theta, along, across } = spots[k];
      const maxLon = Math.abs(lat) > 62 ? 280 : 120;
      const cos = Math.max(0.08, Math.abs(Math.cos(lat * DEG)));
      // Wide letter-spacing (ocean names) only at the full step; smaller steps close it up.
      const track = i === 0 ? look.tracking : Math.min(look.tracking, 0.06);
      let total = 0;
      for (const g of text) total += advance(ctx, g, px, look) + px * track;
      if (((total * 180) / H) / cos > maxLon) continue;
      const halfLen = total / 2 + px * 0.22;
      const halfH = px * 0.72;
      // The centerline clearance is only a fast reject: a coast can cut the ends of a long word.
      if ((halfLen * 180) / H > along || (halfH * 180) / H > across) continue;
      const at = kind === 'current' ? shiftOffStroke(lon, lat, theta, px) : { lon, lat };
      if (!boxInside(contains, at.lon, at.lat, theta, halfLen, halfH)) continue;
      return { px, total, track, lon: at.lon, lat: at.lat, theta };
    }
  }
  return null;
}

/** Over the country, at the smallest step, free to run onto the water around it. */
function spill(ctx: CanvasRenderingContext2D, text: string, it: Item, look: Look, sizes: number[]) {
  const px = sizes[sizes.length - 1];
  const track = Math.min(look.tracking, 0.06);
  let total = 0;
  for (const g of text) total += advance(ctx, g, px, look) + px * track;
  const cos = Math.max(0.08, Math.abs(Math.cos(it.lat * DEG)));
  if (((total * 180) / H) / cos > 120 || Math.abs(it.lat) > 82) return null;
  return { px, total, track, lon: it.lon, lat: it.lat, theta: 0 };
}

/** Current names sit just beside the ribbon, still on the surface. */
function shiftOffStroke(lon: number, lat: number, theta: number, px: number) {
  const off = (px * 180) / H * 0.75;
  const cosLat = Math.max(0.2, Math.cos(lat * DEG));
  return { lon: lon + (-Math.sin(theta) * off) / cosLat, lat: lat + Math.cos(theta) * off };
}

/** Every sample of the ink rectangle, halo included, has to stay inside the feature. */
function boxInside(
  contains: (lon: number, lat: number) => boolean,
  lon: number, lat: number, theta: number, halfLenPx: number, halfHPx: number,
) {
  const cos = Math.max(0.12, Math.cos(lat * DEG));
  const ce = Math.cos(theta), sn = Math.sin(theta);
  const halfAlong = (halfLenPx * 180) / H;
  const halfAcross = (halfHPx * 180) / H;
  for (let i = 0; i <= 8; i++) {
    const u = -1 + (2 * i) / 8;
    for (const v of [-1, 0, 1]) {
      const east = halfAlong * u * ce - halfAcross * v * sn;
      const north = halfAlong * u * sn + halfAcross * v * ce;
      const y = lat + north;
      if (y > 84 || y < -84 || !contains(wrapLon(lon + east / cos), y)) return false;
    }
  }
  return true;
}

function wrapLon(lon: number) {
  return ((lon + 180) % 360 + 360) % 360 - 180;
}

interface LandPoly { minX: number; minY: number; maxX: number; maxY: number; poly: Poly }

function landIndex(world: WorldGeometry): LandPoly[] {
  const out: LandPoly[] = [];
  for (const c of world.countries) for (const poly of c.polys) {
    let minX = 180, minY = 90, maxX = -180, maxY = -90;
    for (const p of poly[0]) {
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
    }
    if (maxX - minX > 180) continue;
    out.push({ minX, minY, maxX, maxY, poly });
  }
  return out;
}

function onLand(land: LandPoly[], lon: number, lat: number) {
  for (const L of land) {
    if (lon < L.minX || lon > L.maxX || lat < L.minY || lat > L.maxY) continue;
    if (inPoly(lon, lat, L.poly)) return true;
  }
  return false;
}

function inRing(x: number, y: number, r: Poly[number]) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-9) + xi) c = !c;
  }
  return c;
}

function inPoly(x: number, y: number, p: Poly) {
  return inRing(x, y, p[0]) && !p.slice(1).some((h) => inRing(x, y, h));
}

/** Distance in degrees along a compass step until the first step that leaves `inside`. */
function reach(
  inside: (lon: number, lat: number) => boolean,
  lon: number, lat: number, east: number, north: number, max: number,
) {
  const cos = Math.max(0.12, Math.cos(lat * DEG));
  const at = (d: number) => {
    const y = lat + north * d;
    return y <= 86 && y >= -86 && inside(wrapLon(lon + (east * d) / cos), y);
  };
  const step = 0.3;
  let prev = 0;
  for (let d = step; d <= max; d += step) {
    if (!at(d)) {
      let a = prev, b = d;
      for (let i = 0; i < 6; i++) {
        const m = (a + b) / 2;
        if (at(m)) a = m; else b = m;
      }
      return a;
    }
    prev = d;
  }
  return max;
}

/**
 * Free cross measured at this exact point. Half-extents are the nearer side each way,
 * so a long corridor cannot inflate a label that sits in the wide part.
 * The long axis becomes the baseline.
 */
function place(
  inside: (lon: number, lat: number) => boolean,
  lon: number, lat: number, maxEW: number, maxNS: number,
) {
  if (!inside(lon, lat)) return null;
  const ew = Math.min(reach(inside, lon, lat, 1, 0, maxEW), reach(inside, lon, lat, -1, 0, maxEW));
  const ns = Math.min(reach(inside, lon, lat, 0, 1, maxNS), reach(inside, lon, lat, 0, -1, maxNS));
  const vertical = ns > ew * 1.35 && ns > 1.2;
  return {
    lon, lat, theta: vertical ? Math.PI / 2 : 0,
    along: vertical ? ns : ew,
    across: vertical ? ew : ns,
  };
}

function clearance(
  inside: (lon: number, lat: number) => boolean,
  lon: number, lat: number,
  ax: number, ay: number, bx: number, by: number,
  maxAlong: number, maxAcross: number,
) {
  return {
    along: Math.min(reach(inside, lon, lat, ax, ay, maxAlong), reach(inside, lon, lat, -ax, -ay, maxAlong)),
    across: Math.min(reach(inside, lon, lat, bx, by, maxAcross), reach(inside, lon, lat, -bx, -by, maxAcross)),
  };
}

/** Half the ink length over half its height, for the longer of the two names. */
function labelAspect(name: { ru: string; en: string }) {
  const n = Math.max(name.ru.length, name.en.length);
  return (n * 0.52 + 0.44) / 1.44;
}

/** Largest polygon, then the interior point where this name's rectangle actually fits. */
function countrySpot(polys: Poly[], name: { ru: string; en: string }) {
  let best: Poly | null = null;
  let bestArea = -1;
  for (const poly of polys) {
    let minX = 180, minY = 90, maxX = -180, maxY = -90;
    for (const p of poly[0]) {
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
    }
    if (maxX - minX > 180) {
      // A ring around a pole (Antarctica): the lon/lat search below cannot handle it.
      if (Math.max(Math.abs(minY), Math.abs(maxY)) > 85) {
        const cap = polarSpot(poly, name);
        if (cap) return cap;
      }
      continue;
    }
    const area = (maxX - minX) * Math.cos(((minY + maxY) / 2) * DEG) * (maxY - minY);
    if (area > bestArea) { bestArea = area; best = poly; }
  }
  if (!best) return null;
  let minX = 180, minY = 90, maxX = -180, maxY = -90;
  for (const p of best[0]) {
    if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
  }
  const inside = (x: number, y: number) => inPoly(x, y, best!);
  const aspect = labelAspect(name);
  // Deepest interior point, not the biggest rectangle: a coastal strip can hold a taller word
  // and used to pin names like India against the shore.
  let center: { lon: number; lat: number; depth: number } | null = null;
  const pts: [number, number][] = [];
  const midCos = Math.cos(((minY + maxY) / 2) * DEG);
  for (let iy = 0; iy < 11; iy++) for (let ix = 0; ix < 11; ix++) {
    const lon = minX + (ix + 0.5) / 11 * (maxX - minX);
    const lat = minY + (iy + 0.5) / 11 * (maxY - minY);
    const room = place(inside, lon, lat, 45, 30);
    if (!room) continue;
    pts.push([lon * midCos, lat]);
    const depth = Math.min(room.along, room.across);
    if (!center || depth > center.depth) center = { lon, lat, depth };
  }
  const contains = (x: number, y: number) => inPoly(x, y, best!);
  // Principal axis of the interior samples: how long and thin the country is, and which way.
  let axisDeg = 0, elong = 1;
  let middleOf: { lon: number; lat: number } | null = null;
  if (pts.length >= 6) {
    let mx = 0, my = 0;
    for (const [x, y] of pts) { mx += x; my += y; }
    mx /= pts.length; my /= pts.length;
    middleOf = { lon: mx / midCos, lat: my };
    let sxx = 0, syy = 0, sxy = 0;
    for (const [x, y] of pts) { sxx += (x - mx) ** 2; syy += (y - my) ** 2; sxy += (x - mx) * (y - my); }
    const tr = sxx + syy, det = sxx * syy - sxy * sxy;
    const disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    const l1 = tr / 2 + disc, l2 = Math.max(1e-9, tr / 2 - disc);
    elong = Math.sqrt(l1 / l2);
    axisDeg = (Math.atan2(2 * sxy, sxx - syy) / 2) / DEG;
  }
  // Slant only clearly elongated countries whose axis is neither level nor upright.
  // Rough area from the share of interior samples (1° ≈ 111 km): the giants (Canada, Russia) always fit level.
  const km2 = (pts.length / 121) * (maxX - minX) * midCos * (maxY - minY) * 12300;
  const slant = elong >= 1.9 && km2 < 5e6 && Math.abs(axisDeg) > 12 && Math.abs(axisDeg) < 78;
  const slants = slant ? [axisDeg - 8, axisDeg, axisDeg + 8].map((d) => Math.max(-72, Math.min(72, d))) : [];
  // Too small or thin for the name: keep a spot anyway, the name will spill over it.
  const middle = { lon: (minX + maxX) / 2, lat: (minY + maxY) / 2, theta: 0, along: 0, across: 0, spots: [] as Spot[], contains };
  if (!center) return middle;
  // Aim at the middle of the country, not its widest part: the deepest point sits in northern
  // Mexico and eastern China. Walk from the middle toward the deepest point only as far as needed
  // for the name to have room.
  let anchor = { lon: center.lon, lat: center.lat };
  if (middleOf) {
    for (const t of [0, 0.25, 0.5, 0.75]) {
      const lon = middleOf.lon + (center.lon - middleOf.lon) * t;
      const lat = middleOf.lat + (center.lat - middleOf.lat) * t;
      const room = place(inside, lon, lat, 45, 30);
      if (room && Math.min(room.along, room.across) >= center.depth * 0.55) { anchor = { lon, lat }; break; }
    }
  }
  type Scored = Spot & { fit: number };
  const hold: { spot: Scored | null; level: Scored | null } = { spot: null, level: null };
  const consider = (lon: number, lat: number) => {
    const room = place(inside, lon, lat, 45, 30);
    if (!room) return;
    const options = [
      { theta: room.theta, along: room.along, across: room.across },
      { theta: room.theta === 0 ? Math.PI / 2 : 0, along: room.across, across: room.along },
    ];
    const dist = Math.hypot((lon - anchor.lon) * Math.cos(anchor.lat * DEG), lat - anchor.lat);
    // Close to the middle, slanted baselines too: Mexico, Chile, Italy, Japan read along their length.
    if (dist < 0.7) {
      for (const deg of slants) {
        const t = deg * DEG;
        const c = Math.cos(t), sn = Math.sin(t);
        const cl = clearance(inside, lon, lat, c, sn, -sn, c, 45, 30);
        options.push({ theta: t, along: cl.along, across: cl.across });
      }
    }
    for (const o of options) {
      const fit = fittedHalf(inside, lon, lat, o.theta, o.along, o.across, aspect);
      const score = fit / (1 + dist * 1.4);
      const s = { lon, lat, theta: o.theta, along: o.along, across: o.across, fit: score };
      if (!hold.spot || score > hold.spot.fit) hold.spot = s;
      if (o.theta === 0 && fit > 0 && (!hold.level || score > hold.level.fit)) hold.level = s;
    }
  };
  for (let dy = -1.2; dy <= 1.2; dy += 0.4) for (let dx = -1.2; dx <= 1.2; dx += 0.4) consider(anchor.lon + dx, anchor.lat + dy);
  if (!hold.spot || hold.spot.fit <= 0) return { ...middle, lon: anchor.lon, lat: anchor.lat };
  const spots = hold.level && hold.level !== hold.spot ? [hold.level, hold.spot] : [hold.spot];
  return { ...hold.spot, spots, slant, contains: (x: number, y: number) => inPoly(x, y, best) };
}

/** Polar cap: the name runs along a parallel, at the spot where it fits largest. */
function polarSpot(poly: Poly, name: { ru: string; en: string }) {
  const inside = (x: number, y: number) => inPoly(x, y, poly);
  const south = poly[0].reduce((m, p) => Math.min(m, p[1]), 90) < -85;
  const aspect = labelAspect(name);
  const all: (Spot & { fit: number; a: number })[] = [];
  for (let a = 72; a <= 82; a += 2) for (let lon = -180; lon < 180; lon += 10) {
    const lat = south ? -a : a;
    if (!inside(lon, lat)) continue;
    const c = clearance(inside, lon, lat, 1, 0, 0, 1, 120, 8);
    const fit = fittedHalf(inside, lon, lat, 0, c.along, c.across, aspect);
    if (fit > 0) all.push({ lon, lat, theta: 0, along: c.along, across: c.across, fit, a });
  }
  if (!all.length) return null;
  // Nearer the pole reads as the middle of the cap; the coast band only wins if it is much roomier.
  const top = Math.max(...all.map((s) => s.fit));
  const best = all.filter((s) => s.fit >= top * 0.6)
    .sort((x, y) => y.a - x.a || y.fit - x.fit)[0];
  return { ...best, spots: [best], contains: inside };
}

/** Largest half-height, in degrees, at which the name's rectangle stays inside. */
function fittedHalf(
  inside: (lon: number, lat: number) => boolean,
  lon: number, lat: number, theta: number, along: number, across: number, aspect: number,
) {
  let halfH = Math.min(across, along / Math.max(0.4, aspect));
  for (let i = 0; i < 12 && halfH > 0.16; i++) {
    if (boxInside(inside, lon, lat, theta, halfH * aspect, halfH)) return halfH;
    halfH *= 0.8;
  }
  return 0;
}

function pathDegrees(path: [number, number][]) {
  let s = 0;
  for (let i = 1; i < path.length; i++) {
    const cos = Math.cos(((path[i][1] + path[i - 1][1]) / 2) * DEG);
    s += Math.hypot((path[i][0] - path[i - 1][0]) * cos, path[i][1] - path[i - 1][1]);
  }
  return s;
}

function bounds(lon: number, lat: number, theta: number, totalPx: number, fontPx: number): Box {
  const arc = (totalPx * 180) / H;
  const fh = (fontPx * 180) / H;
  const cos = Math.max(0.15, Math.abs(Math.cos(lat * DEG)));
  const c = Math.abs(Math.cos(theta));
  const s = Math.abs(Math.sin(theta));
  return {
    lon, lat,
    hw: (c * arc * 0.5 + s * fh * 0.6) / cos,
    hh: s * arc * 0.5 + c * fh * 0.6,
  };
}

function overlap(a: Box, b: Box) {
  let d = Math.abs(a.lon - b.lon) % 360;
  if (d > 180) d = 360 - d;
  return d < a.hw + b.hw && Math.abs(a.lat - b.lat) < a.hh + b.hh;
}

const STEP = 0.02;
const _p0 = { x: 0, y: 0 };
const _pe = { x: 0, y: 0 };
const _pn = { x: 0, y: 0 };

/** Canvas pixels per degree of arc going east (je) and north (jn) at lon/lat. */
function jacobian(proj: Proj, lon: number, lat: number) {
  const cosLat = Math.max(0.05, Math.cos(lat * DEG));
  if (!proj.at(lon, lat, _p0) || !proj.at(lon + STEP / cosLat, lat, _pe) || !proj.at(lon, lat + STEP, _pn)) return null;
  let ex = _pe.x - _p0.x;
  if (proj.wrap && Math.abs(ex) > proj.wrap / 2) ex -= Math.sign(ex) * proj.wrap;
  return {
    x: _p0.x, y: _p0.y,
    ex: ex / STEP, ey: (_pe.y - _p0.y) / STEP,
    nx: (_pn.x - _p0.x) / STEP, ny: (_pn.y - _p0.y) / STEP,
  };
}

function drawText(ctx: CanvasRenderingContext2D, p: Placed, proj: Proj) {
  const { text, lon, lat, theta, px, tracking, look } = p;
  const j0 = jacobian(proj, lon, lat);
  if (!j0) return;
  // Pixels per degree here: the glyph outline is rasterized at this canvas's own resolution, never scaled up.
  const k = Math.sqrt(Math.abs(j0.ex * j0.ny - j0.ey * j0.nx));
  if (!(k > 0)) return;
  const fpx = (px / PX_DEG) * k;
  const m = fpx * 3;
  const glyphs = Array.from(text);
  const widths = glyphs.map((g) => advance(ctx, g, px, look) + tracking);
  const total = widths.reduce((a, b) => a + b, 0);
  const reach = (total / PX_DEG) * k;
  if (j0.x < -reach - m || j0.x > proj.w + reach + m) {
    if (!proj.wrap) return;
  }
  if (j0.y < -reach - m || j0.y > proj.h + reach + m) return;
  ctx.font = fontOf(fpx, look.antique, look.kind);
  ctx.lineWidth = Math.max(1, fpx * 0.16);
  ctx.strokeStyle = look.halo;
  ctx.fillStyle = look.ink;
  const cosLat = Math.max(0.2, Math.cos(lat * DEG));
  const ct = Math.cos(theta), st = Math.sin(theta);
  let cursor = -total / 2;
  for (let i = 0; i < glyphs.length; i++) {
    const mid = (cursor + widths[i] / 2) / PX_DEG;
    cursor += widths[i];
    const j = jacobian(proj, lon + (mid * ct) / cosLat, lat + mid * st);
    if (!j || j.y < -m || j.y > proj.h + m) continue;
    // Baseline and glyph-down directions mapped through the local projection.
    const a = (ct * j.ex + st * j.nx) / k;
    const b = (ct * j.ey + st * j.ny) / k;
    const c = (st * j.ex - ct * j.nx) / k;
    const d = (st * j.ey - ct * j.ny) / k;
    const copies = [j.x];
    if (proj.wrap) {
      if (j.x < m) copies.push(j.x + proj.wrap);
      if (j.x > proj.w - m) copies.push(j.x - proj.wrap);
    }
    for (const x of copies) {
      if (x < -m * 2 || x > proj.w + m * 2) continue;
      ctx.setTransform(a, b, c, d, x, j.y);
      ctx.strokeText(glyphs[i], 0, 0);
      ctx.fillText(glyphs[i], 0, 0);
    }
  }
}
