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

/** Equirectangular canvas. Width is twice the height, so one pixel is the same number of degrees either way. */
const W = 4096;
const H = 2048;
const DEG = Math.PI / 180;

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
  rank: number;
  warm: boolean;
}

interface Box { lon: number; lat: number; hw: number; hh: number }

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

/**
 * Names printed on a clear shell just outside the globe, so they curve with the
 * parallels and the sphere itself hides whatever is on the far side.
 */
export default function Labels({ world, lang, hidden, seaLabels, antique }: Props) {
  const camera = useThree((s) => s.camera);

  const items = useMemo(() => {
    const land = landIndex(world);
    const list: Item[] = [];
    for (const c of world.countries) {
      if (isDisputedZone(c.id) || !countries[c.id]) continue;
      const spot = countrySpot(c.polys, countries[c.id].name);
      if (!spot) continue;
      list.push({
        id: c.id, name: countries[c.id].name, area: c.areaKm2,
        lon: spot.lon, lat: spot.lat, theta: spot.theta, along: spot.along, across: spot.across,
        contains: spot.contains, kind: 'country', rank: 0, warm: false,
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

  const canvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    return c;
  }, []);
  const tex = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }, [canvas]);
  useEffect(() => () => tex.dispose(), [tex]);

  const key = useRef('');
  useFrame(() => {
    const dist = camera.position.length();
    let hiddenKey = '';
    if (hidden) for (const id of hidden) hiddenKey += id + ',';
    const next = `${lang}|${antique ? 1 : 0}|${Math.round(dist * 8)}|${hiddenKey}`;
    if (next === key.current) return;
    key.current = next;
    paint(canvas, tex, items, dist, lang, !!antique, hidden);
  });

  const radius = 1 + world.height + 0.004;
  return (
    <mesh raycast={() => null} renderOrder={2}>
      <sphereGeometry args={[radius, 128, 80]} />
      <meshBasicMaterial map={tex} transparent depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

function paint(
  canvas: HTMLCanvasElement,
  tex: THREE.CanvasTexture,
  items: Item[],
  dist: number,
  lang: Lang,
  antique: boolean,
  hidden?: Set<string>,
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const threshold = minArea(dist);
  const boxes: Box[] = [];
  for (const it of items) {
    if (it.area < threshold || hidden?.has(it.id)) continue;
    const look = lookOf(it, antique);
    let text = it.name[lang];
    if (look.upper) text = text.toLocaleUpperCase(lang === 'ru' ? 'ru' : 'en');
    const fitted = fit(ctx, text, it.lon, it.lat, it.theta, look, it.along, it.across, it.contains, it.kind);
    if (!fitted) continue;
    const { px, tracking, total, lon, lat } = fitted;
    const box = bounds(lon, lat, it.theta, total, px);
    if (boxes.some((b) => overlap(b, box))) continue;
    boxes.push(box);
    drawText(ctx, text, lon, lat, it.theta, px, tracking, look);
  }
  tex.needsUpdate = true;
}

function fontOf(px: number, antique: boolean, kind: Item['kind']) {
  if (antique || kind !== 'country') return `italic 600 ${px}px Georgia, "Times New Roman", serif`;
  return `700 ${px}px "Segoe UI", sans-serif`;
}

function lookOf(it: Item, antique: boolean) {
  if (antique) {
    const ink = it.kind === 'current' ? (it.warm ? '#8a2414' : '#24456b')
      : it.kind === 'sea' && it.rank === 1 ? '#4a321b' : '#3a210f';
    return {
      ink, halo: 'rgba(243, 230, 196, 0.95)', upper: it.kind === 'sea' && it.rank === 1,
      px: it.kind === 'sea' ? (it.rank === 1 ? 46 : it.rank === 2 ? 30 : 24) : it.kind === 'current' ? 24 : 28,
      tracking: it.kind === 'sea' && it.rank === 1 ? 0.2 : 0.04,
      antique: true, kind: it.kind,
    };
  }
  const ink = it.kind === 'current' ? (it.warm ? '#ffb38f' : '#a6e0ff')
    : it.kind === 'sea' ? '#d8ecff' : '#1d1a16';
  return {
    ink, halo: it.kind === 'country' ? 'rgba(255,255,255,0.9)' : 'rgba(0, 12, 32, 0.9)',
    upper: it.kind === 'country' || (it.kind === 'sea' && it.rank === 1),
    px: it.kind === 'sea' ? (it.rank === 1 ? 46 : it.rank === 2 ? 30 : 24) : it.kind === 'current' ? 24 : 26,
    tracking: it.kind === 'sea' && it.rank === 1 ? 0.2 : it.kind === 'country' ? 0.08 : 0.04,
    antique: false, kind: it.kind,
  };
}

type Look = ReturnType<typeof lookOf>;

/**
 * Shrink until the ink, including its halo, stays inside the feature.
 * `along` / `across` are the free half-extents in degrees along the baseline and across it.
 * Returns null when even a tiny label would cross the boundary.
 */
function fit(
  ctx: CanvasRenderingContext2D, text: string,
  lon: number, lat: number, theta: number, look: Look,
  along: number, across: number,
  contains: (lon: number, lat: number) => boolean,
  kind: Item['kind'],
) {
  const maxLon = Math.abs(lat) > 62 ? 280 : 120;
  const cos = Math.max(0.08, Math.abs(Math.cos(lat * DEG)));
  let px = look.px;
  let trackEm = look.tracking;
  const width = () => {
    ctx.font = fontOf(px, look.antique, look.kind);
    let w = 0;
    for (const g of text) w += ctx.measureText(g).width + px * trackEm;
    return w;
  };
  let total = width();
  // The centerline clearance is only a fast reject: a coast can cut the ends of a long word.
  const overflows = () => {
    const halfLen = total / 2 + px * 0.22;
    const halfH = px * 0.72;
    if ((halfLen * 180) / H > along || (halfH * 180) / H > across) return true;
    const at = kind === 'current' ? shiftOffStroke(lon, lat, theta, px) : { lon, lat };
    return !boxInside(contains, at.lon, at.lat, theta, halfLen, halfH);
  };
  const span = () => ((total * 180) / H) / cos;
  while ((overflows() || span() > maxLon) && px > 4.5) {
    px *= 0.86;
    trackEm = Math.min(look.tracking, 0.04 + 0.16 * (px / look.px));
    total = width();
  }
  if (overflows() || span() > 340) return null;
  const at = kind === 'current' ? shiftOffStroke(lon, lat, theta, px) : { lon, lat };
  return { px, tracking: px * trackEm, total, lon: at.lon, lat: at.lat };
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
    if (maxX - minX > 180) continue;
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
  for (let iy = 0; iy < 11; iy++) for (let ix = 0; ix < 11; ix++) {
    const lon = minX + (ix + 0.5) / 11 * (maxX - minX);
    const lat = minY + (iy + 0.5) / 11 * (maxY - minY);
    const room = place(inside, lon, lat, 45, 30);
    if (!room) continue;
    const depth = Math.min(room.along, room.across);
    if (!center || depth > center.depth) center = { lon, lat, depth };
  }
  if (!center) return null;
  const hold: { spot: { lon: number; lat: number; theta: number; along: number; across: number; fit: number } | null } = { spot: null };
  const consider = (lon: number, lat: number) => {
    const room = place(inside, lon, lat, 45, 30);
    if (!room) return;
    const options = [
      { theta: room.theta, along: room.along, across: room.across },
      { theta: room.theta === 0 ? Math.PI / 2 : 0, along: room.across, across: room.along },
    ];
    const dist = Math.hypot((lon - center!.lon) * Math.cos(center!.lat * DEG), lat - center!.lat);
    for (const o of options) {
      const fit = fittedHalf(inside, lon, lat, o.theta, o.along, o.across, aspect);
      const score = fit / (1 + dist * 1.4);
      if (!hold.spot || score > hold.spot.fit) hold.spot = { lon, lat, theta: o.theta, along: o.along, across: o.across, fit: score };
    }
  };
  for (let dy = -1.2; dy <= 1.2; dy += 0.4) for (let dx = -1.2; dx <= 1.2; dx += 0.4) consider(center.lon + dx, center.lat + dy);
  if (!hold.spot || hold.spot.fit <= 0) return null;
  return { ...hold.spot, contains: (x: number, y: number) => inPoly(x, y, best) };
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

function drawText(
  ctx: CanvasRenderingContext2D, text: string, lon: number, lat: number, theta: number,
  px: number, tracking: number, look: Look,
) {
  ctx.font = fontOf(px, look.antique, look.kind);
  const glyphs = Array.from(text);
  const widths = glyphs.map((g) => ctx.measureText(g).width + tracking);
  const total = widths.reduce((a, b) => a + b, 0);
  let cursor = -total / 2;
  for (let i = 0; i < glyphs.length; i++) {
    const mid = (cursor + widths[i] / 2) * (180 / H);
    const cosLat = Math.max(0.2, Math.cos(lat * DEG));
    const gLon = lon + (mid * Math.cos(theta)) / cosLat;
    const gLat = lat + mid * Math.sin(theta);
    stamp(ctx, glyphs[i], gLon, gLat, theta, px, look);
    cursor += widths[i];
  }
}

/** One glyph, widened by 1/cos(lat) so the sphere's parallel compression leaves it square. */
function stamp(
  ctx: CanvasRenderingContext2D, ch: string, lon: number, lat: number, theta: number, px: number, look: Look,
) {
  const x = lonToX(lon);
  const y = latToY(lat);
  const cosLat = Math.max(0.2, Math.cos(lat * DEG));
  const copies = [x];
  if (x < 120) copies.push(x + W);
  if (x > W - 120) copies.push(x - W);
  const a = Math.cos(theta) / cosLat;
  const b = -Math.sin(theta);
  const c = Math.sin(theta) / cosLat;
  const d = Math.cos(theta);
  for (const sx of copies) {
    ctx.save();
    ctx.transform(a, b, c, d, sx, y);
    ctx.lineWidth = Math.max(1.2, px * 0.16);
    ctx.strokeStyle = look.halo;
    ctx.strokeText(ch, 0, 0);
    ctx.fillStyle = look.ink;
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  }
}
