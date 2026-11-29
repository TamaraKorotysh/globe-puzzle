import * as THREE from 'three';
import { areaKm2, bboxOf, buildSlab, type Poly, type WorldGeometry } from '../geo/buildCountries';
import { countries, disputed } from '../data';
import type { Lang } from '../i18n';
import { regionById, type RegionId } from './regions';

/**
 * Below this, a country is too small to grab on its own.
 * If it sits within ATTACH_KM of a real piece it rides along with that piece;
 * if several such islands lie within CLUSTER_KM of each other they become one piece;
 * anything left over stays on the globe and pulses, so it still reads as "already placed".
 */
const MIN_AREA_KM2 = 1000;
const ATTACH_KM = 180;
const CLUSTER_KM = 650;

export interface Piece {
  id: string;
  /** Country ids this piece stands in for. Hidden on the globe while the piece is off it. */
  covers: string[];
  /** Slab with a bottom, centred on `home` (local coordinates). */
  geometry: THREE.BufferGeometry;
  /** Flat outline on the base sphere showing where the piece belongs. */
  slot: THREE.BufferGeometry;
  /** Overseas parts that stay on the globe while the piece is off it. */
  rest: THREE.BufferGeometry | null;
  /** Centre of the piece in its correct place (globe coordinates). */
  home: THREE.Vector3;
  /** Distance from the centre to the farthest vertex. */
  radius: number;
  /** Tray / placed-label name when the piece is several countries or an ocean. */
  label?: Record<Lang, string>;
  /** Basin colour for ocean pieces. */
  tint?: string;
}

export interface BuiltPieces {
  pieces: Piece[];
  /** Tiny countries of this region that stayed on the globe. */
  pulse: string[];
}

interface Item {
  id: string;
  polys: Poly[];
  rest: Poly[];
  area: number;
  center: [number, number];
  covers: string[];
}

function haversine(lon1: number, lat1: number, lon2: number, lat2: number) {
  const p1 = lat1 * Math.PI / 180, p2 = lat2 * Math.PI / 180;
  const dp = (lat2 - lat1) * Math.PI / 180, dl = (lon2 - lon1) * Math.PI / 180;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Distance from a point to the nearest vertex of a polygon list. Scans every vertex: stopping at the
 * first one under ATTACH_KM once sent San Marino off with Croatia instead of Italy, which surrounds it.
 */
function nearestVertexKm(lon: number, lat: number, polys: Poly[]) {
  let best = Infinity;
  for (const poly of polys) for (const ring of poly) for (const [x, y] of ring) {
    const d = haversine(lon, lat, x, y);
    if (d < best) best = d;
  }
  return best;
}

function namesLabel(ids: string[]): Record<Lang, string> | undefined {
  if (ids.length < 2) return undefined;
  const list = (lang: Lang) => ids.map((id) => countries[id]?.name[lang] ?? disputed[id]?.name?.[lang] ?? id);
  const shorten = (names: string[], more: string) =>
    names.length <= 3 ? names.join(' · ') : `${names[0]} ${more} ${names.length - 1}`;
  return { ru: shorten(list('ru'), 'и ещё'), en: shorten(list('en'), 'and') };
}

/** Move a slab so its area-weighted centre sits at the origin. `aGlobe` must already be a copy of the globe positions. */
export function recenterSlab(geo: THREE.BufferGeometry, height: number) {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const home = new THREE.Vector3();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
  let total = 0;
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); d.fromBufferAttribute(pos, i + 2);
    const w = b.clone().sub(a).cross(d.clone().sub(a)).length();
    home.addScaledVector(a.add(b).add(d), w / 3);
    total += w;
  }
  if (total > 0) home.divideScalar(total);
  else home.set(0, 1, 0);
  home.normalize().multiplyScalar(1 + height);
  geo.translate(-home.x, -home.y, -home.z);
  let radius = 0;
  for (let i = 0; i < pos.count; i++) radius = Math.max(radius, a.fromBufferAttribute(pos, i).length());
  geo.computeBoundingSphere();
  return { home, radius };
}

function toPiece(item: Item, height: number, slotHeight: number): Piece {
  const geometry = buildSlab(item.polys, height, true);
  const { home, radius } = recenterSlab(geometry, height);
  return {
    id: item.id,
    covers: item.covers,
    geometry,
    slot: buildSlab(item.polys, slotHeight),
    rest: item.rest.length ? buildSlab(item.rest, height) : null,
    home,
    radius,
    label: namesLabel(item.covers),
  };
}

/** Land pieces for one region. Oceans are built separately. */
export function buildRegionPieces(world: WorldGeometry, regionId: RegionId): BuiltPieces {
  const region = regionById(regionId);
  const exclude = new Set(region.exclude ?? []);
  const ids = new Set<string>();
  if (region.continent) {
    for (const c of Object.values(countries)) {
      if (c.continent === region.continent && !exclude.has(c.id)) ids.add(c.id);
    }
  }
  for (const id of region.extra ?? []) if (!exclude.has(id)) ids.add(id);

  const box = region.box;
  const inBox = (poly: Poly) => {
    if (!box) return true;
    const b = bboxOf(poly[0]);
    return b.cx >= box.minLon && b.cx <= box.maxLon && b.cy >= box.minLat && b.cy <= box.maxLat;
  };

  const items: Item[] = [];
  for (const c of world.countries) {
    if (!ids.has(c.id)) continue;
    const mine = c.polys.filter(inBox);
    const rest = c.polys.filter((p) => !inBox(p));
    if (!mine.length) continue;
    const area = box ? areaKm2(mine) : c.areaKm2;
    const center = c.center;
    items.push({ id: c.id, polys: mine.slice(), rest, area, center, covers: [c.id] });
  }

  return packPieces(items, world.height);
}

/** One piece per country on earth. Overseas scraps stay on the piece. Tiny countries join a neighbour or a chain. */
export function buildWorldPieces(world: WorldGeometry): BuiltPieces {
  const items: Item[] = [];
  for (const c of world.countries) {
    if (!c.polys.length) continue;
    items.push({ id: c.id, polys: c.polys.slice(), rest: [], area: c.areaKm2, center: c.center, covers: [c.id] });
  }
  return packPieces(items, world.height);
}

function packPieces(items: Item[], height: number): BuiltPieces {
  const large = items.filter((i) => i.area >= MIN_AREA_KM2);
  const small = items.filter((i) => i.area < MIN_AREA_KM2);
  const loose: Item[] = [];
  for (const s of small) {
    let host: Item | null = null;
    let best = ATTACH_KM;
    for (const L of large) {
      if (haversine(s.center[0], s.center[1], L.center[0], L.center[1]) > 4500) continue;
      const d = nearestVertexKm(s.center[0], s.center[1], L.polys);
      if (d <= best) { best = d; host = L; }
    }
    if (host) {
      host.polys.push(...s.polys);
      host.covers.push(s.id);
    } else loose.push(s);
  }

  // Island chains: union tiny countries that sit near each other.
  const parent = loose.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < loose.length; i++) for (let j = i + 1; j < loose.length; j++) {
    if (haversine(loose[i].center[0], loose[i].center[1], loose[j].center[0], loose[j].center[1]) > CLUSTER_KM) continue;
    const a = find(i), b = find(j);
    if (a !== b) parent[a] = b;
  }
  const groups = new Map<number, Item[]>();
  loose.forEach((item, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(item); else groups.set(r, [item]);
  });

  const pieces: Piece[] = large.map((item) => toPiece(item, height, 0.0008));
  const pulse: string[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) { pulse.push(group[0].id); continue; }
    group.sort((a, b) => b.area - a.area);
    const head = group[0];
    for (const g of group.slice(1)) {
      head.polys.push(...g.polys);
      head.covers.push(g.id);
    }
    head.id = `G-${head.id}`;
    pieces.push(toPiece(head, height, 0.0008));
  }
  return { pieces, pulse };
}
