import * as THREE from 'three';
import { BASE_R, type Poly, type WorldGeometry } from '../geo/buildCountries';
import { lonLatToXYZ } from '../geo/sphere';
import { earthSlabMaterial } from '../crystal';
import type { GlobeStyle } from '../globeStyles';
import type { Piece } from './pieces';
import { recenterSlab } from './pieces';

/** 2° cells: coarse coasts, few enough triangles for seven basin meshes. */
const DLON = 2;
const DLAT = 2;
const NLON = 360 / DLON;
const NLAT = 180 / DLAT;

interface Basin {
  id: string;
  ru: string;
  en: string;
  tint: string;
  /** Water cell the flood starts from. Latitudes outside the open range are forced into Arctic / Southern. */
  seed: [number, number];
  /** Inclusive. Arctic is lat >= min, Southern is lat <= max. */
  latMin?: number;
  latMax?: number;
}

const BASINS: Basin[] = [
  { id: 'O-ARCTIC', ru: 'Северный Ледовитый океан', en: 'Arctic Ocean', tint: '#c5e4f5', seed: [0, 84], latMin: 66 },
  { id: 'O-SOUTH', ru: 'Южный океан', en: 'Southern Ocean', tint: '#b7d4ea', seed: [20, -62], latMax: -55 },
  { id: 'O-NATL', ru: 'Северная Атлантика', en: 'North Atlantic', tint: '#3d8ec4', seed: [-40, 32] },
  { id: 'O-SATL', ru: 'Южная Атлантика', en: 'South Atlantic', tint: '#2f7eae', seed: [-14, -22] },
  { id: 'O-INDIAN', ru: 'Индийский океан', en: 'Indian Ocean', tint: '#2a9a96', seed: [78, -18] },
  { id: 'O-NPAC', ru: 'Северная часть Тихого океана', en: 'North Pacific', tint: '#2478b8', seed: [-165, 34] },
  { id: 'O-SPAC', ru: 'Южная часть Тихого океана', en: 'South Pacific', tint: '#1d6a9e', seed: [-140, -28] },
];

function haversine(lon1: number, lat1: number, lon2: number, lat2: number) {
  const p1 = lat1 * Math.PI / 180, p2 = lat2 * Math.PI / 180;
  const dp = (lat2 - lat1) * Math.PI / 180, dl = (lon2 - lon1) * Math.PI / 180;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function basinOf(lon: number, lat: number) {
  for (let i = 0; i < BASINS.length; i++) {
    const b = BASINS[i];
    if (b.latMin != null && lat >= b.latMin) return i;
    if (b.latMax != null && lat <= b.latMax) return i;
  }
  let best = 2, bestD = Infinity;
  for (let i = 0; i < BASINS.length; i++) {
    if (BASINS[i].latMin != null || BASINS[i].latMax != null) continue;
    const d = haversine(lon, lat, BASINS[i].seed[0], BASINS[i].seed[1]);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

function rasterLand(polys: Poly[]) {
  const canvas = document.createElement('canvas');
  canvas.width = NLON;
  canvas.height = NLAT;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  for (const poly of polys) {
    ctx.beginPath();
    for (const ring of poly) {
      ring.forEach(([lon, lat], i) => {
        const x = ((lon + 180) / 360) * NLON;
        const y = ((90 - lat) / 180) * NLAT;
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      });
      ctx.closePath();
    }
    ctx.fill('evenodd');
  }
  const img = ctx.getImageData(0, 0, NLON, NLAT).data;
  const land = new Uint8Array(NLON * NLAT);
  for (let i = 0; i < land.length; i++) land[i] = img[i * 4] > 128 ? 1 : 0;
  return land;
}

/** Canvas row 0 is the north; cell row 0 is the south. */
function landAt(land: Uint8Array, ilon: number, ilat: number) {
  return land[(NLAT - 1 - ilat) * NLON + ilon] === 1;
}

function cellIndex(lon: number, lat: number) {
  let x = Math.floor((lon + 180) / DLON);
  if (x < 0) x = 0;
  if (x >= NLON) x = NLON - 1;
  let y = Math.floor((lat + 90) / DLAT);
  if (y < 0) y = 0;
  if (y >= NLAT) y = NLAT - 1;
  return y * NLON + x;
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _n = new THREE.Vector3(), _m = new THREE.Vector3();

function pushTri(pos: number[], nor: number[], col: number[], part: number[], p: THREE.Vector3, q: THREE.Vector3, r: THREE.Vector3, partId: number, shade: number) {
  _n.subVectors(q, p).cross(_m.subVectors(r, p));
  if (_n.lengthSq() < 1e-10) _n.copy(p).normalize();
  else _n.normalize();
  for (const v of [p, q, r]) {
    pos.push(v.x, v.y, v.z);
    nor.push(_n.x, _n.y, _n.z);
    col.push(shade, shade, shade);
    part.push(partId);
  }
}

function addWall(pos: number[], nor: number[], col: number[], part: number[], lonA: number, latA: number, lonB: number, latB: number, r0: number, r1: number) {
  _a.fromArray(lonLatToXYZ(lonA, latA, r0));
  _b.fromArray(lonLatToXYZ(lonB, latB, r0));
  _c.fromArray(lonLatToXYZ(lonB, latB, r1));
  _d.fromArray(lonLatToXYZ(lonA, latA, r1));
  _m.addVectors(_a, _b).normalize();
  _n.crossVectors(_b.clone().sub(_a), _m).normalize();
  // Two triangles, darker toward the foot of the wall.
  const quad: [THREE.Vector3, number][] = [[_a, 0.55], [_b, 0.55], [_c, 1], [_a, 0.55], [_c, 1], [_d, 1]];
  for (let i = 0; i < quad.length; i += 3) {
    const [p, sp] = quad[i], [q, sq] = quad[i + 1], [r, sr] = quad[i + 2];
    pos.push(p.x, p.y, p.z, q.x, q.y, q.z, r.x, r.y, r.z);
    for (let k = 0; k < 3; k++) nor.push(_n.x, _n.y, _n.z);
    col.push(sp, sp, sp, sq, sq, sq, sr, sr, sr);
    part.push(1, 1, 1);
  }
}

function buildBasinMesh(cells: number[], height: number, walls: boolean, bottom: boolean) {
  const kept = new Uint8Array(NLON * NLAT);
  for (const i of cells) kept[i] = 1;
  const pos: number[] = [], nor: number[] = [], col: number[] = [], part: number[] = [];
  const corner = (ilon: number, ilat: number, r: number) =>
    _a.fromArray(lonLatToXYZ(-180 + ilon * DLON, -90 + ilat * DLAT, r));

  for (const idx of cells) {
    const ilon = idx % NLON, ilat = Math.floor(idx / NLON);
    const lat0 = -90 + ilat * DLAT;
    if (lat0 <= -89 || lat0 >= 88) continue;
    const r1 = BASE_R + height;
    const p00 = corner(ilon, ilat, r1).clone();
    const p10 = corner(ilon + 1, ilat, r1).clone();
    const p11 = corner(ilon + 1, ilat + 1, r1).clone();
    const p01 = corner(ilon, ilat + 1, r1).clone();
    pushTri(pos, nor, col, part, p00, p10, p11, 0, 1);
    pushTri(pos, nor, col, part, p00, p11, p01, 0, 1);
    if (bottom) {
      const q00 = corner(ilon, ilat, BASE_R).clone();
      const q10 = corner(ilon + 1, ilat, BASE_R).clone();
      const q11 = corner(ilon + 1, ilat + 1, BASE_R).clone();
      const q01 = corner(ilon, ilat + 1, BASE_R).clone();
      pushTri(pos, nor, col, part, q00, q11, q10, 2, 0.6);
      pushTri(pos, nor, col, part, q00, q01, q11, 2, 0.6);
    }
    if (!walls) continue;
    const east = ilon + 1 === NLON ? idx - ilon : idx + 1;
    const west = ilon === 0 ? idx + (NLON - 1) : idx - 1;
    const north = ilat + 1 < NLAT ? idx + NLON : -1;
    const south = ilat > 0 ? idx - NLON : -1;
    const lon0 = -180 + ilon * DLON, lon1 = lon0 + DLON, lat1 = lat0 + DLAT;
    if (south < 0 || !kept[south]) addWall(pos, nor, col, part, lon0, lat0, lon1, lat0, BASE_R, r1);
    if (!kept[east]) addWall(pos, nor, col, part, lon1, lat0, lon1, lat1, BASE_R, r1);
    if (north < 0 || !kept[north]) addWall(pos, nor, col, part, lon1, lat1, lon0, lat1, BASE_R, r1);
    if (!kept[west]) addWall(pos, nor, col, part, lon0, lat1, lon0, lat0, BASE_R, r1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('aGlobe', new THREE.Float32BufferAttribute(pos.slice(), 3));
  geo.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  geo.computeBoundingSphere();
  return geo;
}

/** Seven ocean-basin slabs. Inland seas stay painted by the ocean shader — only the open water connected to each seed is a piece. */
export function buildOceanPieces(world: WorldGeometry): Piece[] {
  const land = rasterLand(world.countries.flatMap((c) => c.polys));
  const label = new Int16Array(NLON * NLAT).fill(-1);
  for (let ilat = 0; ilat < NLAT; ilat++) for (let ilon = 0; ilon < NLON; ilon++) {
    if (landAt(land, ilon, ilat)) continue;
    const lon = -180 + (ilon + 0.5) * DLON;
    const lat = -90 + (ilat + 0.5) * DLAT;
    label[ilat * NLON + ilon] = basinOf(lon, lat);
  }

  const pieces: Piece[] = [];
  for (let b = 0; b < BASINS.length; b++) {
    const basin = BASINS[b];
    const start0 = cellIndex(basin.seed[0], basin.seed[1]);
    let start = label[start0] === b ? start0 : -1;
    if (start < 0) {
      for (let rad = 1; rad < 8 && start < 0; rad++) {
        for (let dy = -rad; dy <= rad && start < 0; dy++) for (let dx = -rad; dx <= rad; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
          const ilat = Math.floor(start0 / NLON) + dy;
          let ilon = (start0 % NLON) + dx;
          if (ilat < 0 || ilat >= NLAT) continue;
          ilon = ((ilon % NLON) + NLON) % NLON;
          const i = ilat * NLON + ilon;
          if (label[i] === b) { start = i; break; }
        }
      }
    }
    if (start < 0) continue;
    const cells: number[] = [];
    const seen = new Uint8Array(NLON * NLAT);
    const queue = [start];
    seen[start] = 1;
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q];
      cells.push(i);
      const ilon = i % NLON, ilat = Math.floor(i / NLON);
      const nbrs = [ilat > 0 ? i - NLON : -1, ilat + 1 < NLAT ? i + NLON : -1, ilon === 0 ? i + NLON - 1 : i - 1, ilon + 1 === NLON ? i - ilon : i + 1];
      for (const n of nbrs) {
        if (n < 0 || seen[n] || label[n] !== b) continue;
        seen[n] = 1;
        queue.push(n);
      }
    }
    if (cells.length < 20) continue;
    const geometry = buildBasinMesh(cells, world.height, true, true);
    const { home, radius } = recenterSlab(geometry, world.height);
    pieces.push({
      id: basin.id,
      covers: [],
      geometry,
      slot: buildBasinMesh(cells, 0.004, false, false),
      rest: null,
      home,
      radius,
      label: { ru: basin.ru, en: basin.en },
      tint: basin.tint,
    });
  }
  return pieces;
}

export function oceanPieceMaterial(style: GlobeStyle, tint: string, height: number) {
  if (style.realistic) {
    const mat = earthSlabMaterial({ height, translucent: true, glow: 1 });
    mat.color.set(tint);
    mat.side = THREE.DoubleSide;
    mat.userData.uniforms.uTint.value = 0.38;
    return mat;
  }
  // Dark enough to stay a sea beside the ivory map and the desk lamp.
  const color = style.antique ? new THREE.Color(tint).multiplyScalar(0.62) : new THREE.Color(tint);
  return new THREE.MeshStandardMaterial({
    color, roughness: style.antique ? 0.84 : 0.32, metalness: 0.04, vertexColors: true, side: THREE.DoubleSide,
  });
}
