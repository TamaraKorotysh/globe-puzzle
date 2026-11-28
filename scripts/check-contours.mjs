// Compare our borders and ocean basins with Natural Earth 1:50m.
// Reference files stay on E: (E:\Claude-temp\globe-puzzle\ref-*.json). Prints a summary only.
import fs from 'node:fs';

const REF = 'E:/Claude-temp/globe-puzzle';
const ZONES = {
  B89: 'D-CRIMEA', B19: 'D-WSAHARA', B05: 'D-KASH-IN', B45: 'D-KASH-IN', B08: 'D-KASH-PK',
  B07: 'D-AKSAI', B00: 'D-ARUNACHAL', B16: 'D-GOLAN', B35: 'D-ABKHAZIA', B37: 'D-SOSSETIA', B36: 'D-TRANSNISTRIA',
};
const OCEAN = {
  'Arctic Ocean': 'O-ARCTIC', 'Southern Ocean': 'O-SOUTH',
  'North Atlantic Ocean': 'O-NATL', 'South Atlantic Ocean': 'O-SATL',
  'Indian Ocean': 'O-INDIAN', 'North Pacific Ocean': 'O-NPAC', 'South Pacific Ocean': 'O-SPAC',
};
const BASINS = [
  { id: 'O-ARCTIC', seed: [0, 84], latMin: 66 },
  { id: 'O-SOUTH', seed: [20, -62], latMax: -55 },
  { id: 'O-NATL', seed: [-40, 32] },
  { id: 'O-SATL', seed: [-14, -22] },
  { id: 'O-INDIAN', seed: [78, -18] },
  { id: 'O-NPAC', seed: [-165, 34] },
  { id: 'O-SPAC', seed: [-140, -28] },
];

const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const polysOf = (g) => g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
const inRing = (x, y, r) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const inPoly = (x, y, p) => inRing(x, y, p[0]) && !p.slice(1).some((h) => inRing(x, y, h));
function ringArea(r) {
  let sum = 0;
  for (let i = 0; i < r.length - 1; i++) {
    let dl = r[i + 1][0] - r[i][0];
    if (dl > 180) dl -= 360;
    if (dl < -180) dl += 360;
    const p1 = r[i][1] * Math.PI / 180, p2 = r[i + 1][1] * Math.PI / 180;
    sum += dl * Math.PI / 180 * (2 + Math.sin(p1) + Math.sin(p2));
  }
  return Math.abs(sum) * 6371 * 6371 / 2;
}
const polyArea = (p) => ringArea(p[0]) - p.slice(1).reduce((s, h) => s + ringArea(h), 0);
function bboxOf(polys) {
  let minX = 180, minY = 90, maxX = -180, maxY = -90;
  for (const p of polys) for (const [x, y] of p[0]) {
    if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}
function centroid(ring) {
  let x = 0, y = 0, a = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const c = ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
    a += c; x += (ring[i][0] + ring[i + 1][0]) * c; y += (ring[i][1] + ring[i + 1][1]) * c;
  }
  if (Math.abs(a) < 1e-12) return ring[0];
  return [x / (3 * a), y / (3 * a)];
}
function segDist(lon, lat, a, b) {
  const shift = (x) => { let d = x - lon; if (d > 180) return x - 360; if (d < -180) return x + 360; return x; };
  const lat0 = (a[1] + b[1]) / 2;
  const kx = 111.32 * Math.cos(lat0 * Math.PI / 180), ky = 110.57;
  const ax = (shift(a[0]) - lon) * kx, ay = a[1] * ky;
  const bx = (shift(b[0]) - lon) * kx, by = b[1] * ky;
  const abx = bx - ax, aby = by - ay;
  const len2 = abx * abx + aby * aby || 1;
  let t = ((0 - ax) * abx + (lat * ky - ay) * aby) / len2;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  return Math.hypot(0 - (ax + abx * t), lat * ky - (ay + aby * t));
}
function distTo(lon, lat, feat) {
  let best = Infinity;
  for (const p of feat.polys) for (const ring of p) {
    for (let i = 0; i < ring.length - 1; i++) {
      const d = segDist(lon, lat, ring[i], ring[i + 1]);
      if (d < best) best = d;
    }
  }
  return best;
}
function gridIndex(feats, cell = 12) {
  const g = new Map();
  feats.forEach((f, i) => {
    for (let x = Math.floor(f.bbox[0] / cell); x <= Math.floor(f.bbox[2] / cell); x++) {
      for (let y = Math.floor(f.bbox[1] / cell); y <= Math.floor(f.bbox[3] / cell); y++) {
        const k = `${x},${y}`;
        if (!g.has(k)) g.set(k, []);
        g.get(k).push(i);
      }
    }
  });
  return g;
}
function candidates(index, feats, x, y, cell = 12) {
  const list = index.get(`${Math.floor(x / cell)},${Math.floor(y / cell)}`) || [];
  return list.map((i) => feats[i]).filter((f) => x >= f.bbox[0] - 0.2 && x <= f.bbox[2] + 0.2 && y >= f.bbox[1] - 0.2 && y <= f.bbox[3] + 0.2);
}
function hit(index, feats, x, y) {
  let best = null;
  for (const f of candidates(index, feats, x, y)) {
    if (f.polys.some((p) => inPoly(x, y, p)) && (!best || f.area < best.area)) best = f;
  }
  return best;
}
function pack(id, geometry) {
  if (!geometry) return null;
  const polys = polysOf(geometry).filter((p) => p[0] && p[0].length > 3);
  const area = polys.reduce((s, p) => s + Math.max(0, polyArea(p)), 0);
  return { id, polys, area, bbox: polys.length ? bboxOf(polys) : [0, 0, 0, 0] };
}

const keep = (f) => f && f.polys.length;
const ours = read('public/data/borders.json').features.map((f) => pack(f.properties.id, f.geometry)).filter(keep);
const ne = read(`${REF}/ref-countries.json`).features.map((f) => pack(f.properties.ADM0_A3, f.geometry)).filter(keep);
const zones = read(`${REF}/ref-zones.json`).features.map((f) => pack(ZONES[f.properties.BRK_A3] || `UNMAPPED:${f.properties.BRK_A3}`, f.geometry)).filter(keep);
const marine = read(`${REF}/ref-marine.json`).features.map((f) => pack(f.properties.name, f.geometry)).filter(keep);
const ourById = new Map();
for (const f of ours) {
  const prev = ourById.get(f.id);
  if (!prev) ourById.set(f.id, f);
  else {
    prev.polys.push(...f.polys);
    prev.area += f.area;
    prev.bbox = bboxOf(prev.polys);
  }
}
const ourList = [...ourById.values()];
const neById = new Map();
for (const f of ne) {
  const prev = neById.get(f.id);
  if (!prev) neById.set(f.id, f);
  else { prev.polys.push(...f.polys); prev.area += f.area; prev.bbox = bboxOf(prev.polys); }
}
const zoneFeats = zones.filter((z) => !z.id.startsWith('UNMAPPED'));
const zoneById = new Map();
for (const f of zoneFeats) {
  const prev = zoneById.get(f.id);
  if (!prev) zoneById.set(f.id, f);
  else { prev.polys.push(...f.polys); prev.area += f.area; prev.bbox = bboxOf(prev.polys); }
}
const zoneList = [...zoneById.values()];
const ourIdx = gridIndex(ourList);
const neIdx = gridIndex([...neById.values()]);
const zoneIdx = gridIndex(zoneList);
const lines = [];
const say = (s) => { lines.push(s); console.log(s); };

const ourIds = new Set(ourList.map((f) => f.id));
const neIds = new Set(neById.keys());
const countryIds = new Set(Object.keys(read('data/countries.json')));
const disputedIds = new Set(Object.keys(read('data/disputed.json')));
const zoneIds = new Set(Object.values(ZONES));
say(`ours ${ourList.length} features, NE countries ${neById.size}, mapped zones ${zoneList.length}`);
const missing = [...neIds].filter((id) => !ourIds.has(id) && id !== 'SAH' && id !== 'KAS').sort();
const extra = [...ourIds].filter((id) => !neIds.has(id) && !zoneIds.has(id)).sort();
say(`missing from our borders (except SAH, KAS absorbed by zones): ${missing.join(', ') || 'none'}`);
say(`extra ids not in NE and not a zone: ${extra.join(', ') || 'none'}`);
const cardOnly = [...countryIds].filter((id) => !ourIds.has(id));
const borderOnly = [...ourIds].filter((id) => !countryIds.has(id) && !disputedIds.has(id));
say(`in countries.json but no border: ${cardOnly.join(', ') || 'none'}`);
say(`border without a card: ${borderOnly.join(', ') || 'none'}`);

const lost = [];
for (const f of ne) {
  for (const p of f.polys) {
    const area = polyArea(p);
    if (area < 2000) continue;
    const [x, y] = centroid(p[0]);
    if (y < -90 || y > 90 || x < -180 || x > 180) continue;
    const z = hit(zoneIdx, zoneList, x, y);
    const expect = z ? z.id : f.id;
    const got = hit(ourIdx, ourList, x, y);
    if (got && got.id === expect) continue;
    const ref = ourById.get(expect);
    const d = ref ? distTo(x, y, ref) : Infinity;
    if (d > 120) lost.push({ expect, got: got ? got.id : 'water', area: Math.round(area), d: d === Infinity ? null : Math.round(d), at: [+x.toFixed(1), +y.toFixed(1)] });
  }
}
lost.sort((a, b) => b.area - a.area);
say(`NE land parts > 2000 km2 whose centre is > 120 km from our matching piece: ${lost.length}`);
for (const row of lost.slice(0, 25)) say(`  ${row.expect} ${row.area} km2 at ${row.at.join(',')} -> ${row.got}${row.d == null ? '' : ` (${row.d} km away)`}`);

const eaten = [];
for (const f of ourList) {
  for (const p of f.polys) {
    const area = polyArea(p);
    if (area < 2000) continue;
    const [x, y] = centroid(p[0]);
    if (!inPoly(x, y, p)) continue;
    const z = hit(zoneIdx, zoneList, x, y);
    const neHit = hit(neIdx, [...neById.values()], x, y);
    const expect = z ? z.id : neHit ? neHit.id : null;
    if (expect === f.id) continue;
    if (!expect) continue;
    eaten.push({ ours: f.id, expect, area: Math.round(area), at: [+x.toFixed(1), +y.toFixed(1)] });
  }
}
eaten.sort((a, b) => b.area - a.area);
say(`our parts > 2000 km2 whose centre lies in a different NE country or zone: ${eaten.length}`);
for (const row of eaten.slice(0, 25)) say(`  ${row.ours} centre at ${row.at.join(',')} is ${row.expect} (${row.area} km2)`);

const drift = [];
for (const f of ourList) {
  const ref = zoneById.get(f.id) || neById.get(f.id);
  if (!ref) continue;
  let n = 0, far = 0, max = 0, where = null;
  for (const p of f.polys) {
    const step = Math.max(1, Math.floor(p[0].length / 50));
    for (let i = 0; i < p[0].length; i += step) {
      const [x, y] = p[0][i];
      n++;
      if (ref.polys.some((q) => inPoly(x, y, q))) continue;
      const d = distTo(x, y, ref);
      if (d > max) { max = d; where = [+x.toFixed(1), +y.toFixed(1)]; }
      if (d > 80) far++;
    }
  }
  if (far > 0) drift.push({ id: f.id, far, n, max: Math.round(max), where });
}
drift.sort((a, b) => b.max - a.max);
say(`our outlines with a vertex > 80 km outside the NE shape: ${drift.length}`);
for (const row of drift.slice(0, 20)) say(`  ${row.id}: ${row.far}/${row.n} samples, max ${row.max} km at ${row.where.join(',')}`);

const areaOff = [];
for (const [id, f] of ourById) {
  const ref = zoneById.get(id) || neById.get(id);
  if (!ref || ref.area < 8000) continue;
  const ratio = f.area / ref.area;
  if (ratio < 0.8 || ratio > 1.15) areaOff.push({ id, our: Math.round(f.area), ref: Math.round(ref.area), ratio: +ratio.toFixed(2) });
}
areaOff.sort((a, b) => Math.abs(1 - b.ratio) - Math.abs(1 - a.ratio));
say(`area off by > 20% (countries that lost a cut-out zone are expected under 1): ${areaOff.length}`);
for (const row of areaOff.slice(0, 20)) say(`  ${row.id}: ours ${row.our} / NE ${row.ref} = ${row.ratio}`);

say('zones:');
for (const id of zoneIds) {
  const o = ourById.get(id), z = zoneById.get(id);
  const [x, y] = z ? centroid(z.polys[0][0]) : [0, 0];
  const got = z ? hit(ourIdx, ourList, x, y) : null;
  say(`  ${id}: ours ${o ? Math.round(o.area) : 0} km2, NE zone ${z ? Math.round(z.area) : 0} km2, centre -> ${got ? got.id : 'missing'}`);
}
const unmapped = zones.filter((z) => z.id.startsWith('UNMAPPED') && z.area > 400);
say(`breakaway areas we did not cut out (> 400 km2): ${unmapped.length ? '' : 'none'}`);
for (const z of unmapped.sort((a, b) => b.area - a.area)) say(`  ${z.id} ${Math.round(z.area)} km2`);

// Oceans: 2° cells, same rules as src/puzzle/oceans.ts
const DLON = 2, DLAT = 2, NLON = 180, NLAT = 90;
function basinOf(lon, lat) {
  for (let i = 0; i < BASINS.length; i++) {
    const b = BASINS[i];
    if (b.latMin != null && lat >= b.latMin) return i;
    if (b.latMax != null && lat <= b.latMax) return i;
  }
  let best = 2, bestD = Infinity;
  for (let i = 0; i < BASINS.length; i++) {
    if (BASINS[i].latMin != null || BASINS[i].latMax != null) continue;
    const p1 = lat * Math.PI / 180, p2 = BASINS[i].seed[1] * Math.PI / 180;
    const dp = p2 - p1, dl = (BASINS[i].seed[0] - lon) * Math.PI / 180;
    const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    const d = 2 * Math.asin(Math.min(1, Math.sqrt(h)));
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}
const marineIdx = gridIndex(marine, 20);
const label = new Int16Array(NLON * NLAT).fill(-2);
const waterName = new Array(NLON * NLAT);
for (let ilat = 0; ilat < NLAT; ilat++) for (let ilon = 0; ilon < NLON; ilon++) {
  const lon = -180 + (ilon + 0.5) * DLON;
  const lat = -90 + (ilat + 0.5) * DLAT;
  const i = ilat * NLON + ilon;
  if (hit(ourIdx, ourList, lon, lat)) { label[i] = -1; continue; }
  label[i] = basinOf(lon, lat);
  const hits = candidates(marineIdx, marine, lon, lat, 20).filter((f) => f.polys.some((p) => inPoly(lon, lat, p)));
  hits.sort((a, b) => a.area - b.area);
  waterName[i] = hits[0]?.id || 'unlisted water';
}
const piece = new Int16Array(NLON * NLAT).fill(-1);
for (let b = 0; b < BASINS.length; b++) {
  const seedLon = BASINS[b].seed[0], seedLat = BASINS[b].seed[1];
  let sx = Math.floor((seedLon + 180) / DLON), sy = Math.floor((seedLat + 90) / DLAT);
  sx = Math.max(0, Math.min(NLON - 1, sx));
  sy = Math.max(0, Math.min(NLAT - 1, sy));
  let start = -1;
  for (let rad = 0; rad < 8 && start < 0; rad++) {
    for (let dy = -rad; dy <= rad && start < 0; dy++) for (let dx = -rad; dx <= rad; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
      const iy = sy + dy; let ix = sx + dx;
      if (iy < 0 || iy >= NLAT) continue;
      ix = ((ix % NLON) + NLON) % NLON;
      const i = iy * NLON + ix;
      if (label[i] === b) start = i;
    }
  }
  if (start < 0) { say(`basin ${BASINS[b].id}: seed did not find water`); continue; }
  const q = [start];
  const seen = new Uint8Array(NLON * NLAT);
  seen[start] = 1;
  for (let k = 0; k < q.length; k++) {
    const i = q[k];
    piece[i] = b;
    const ilon = i % NLON, ilat = Math.floor(i / NLON);
    const nbrs = [ilat > 0 ? i - NLON : -1, ilat + 1 < NLAT ? i + NLON : -1, ilon === 0 ? i + NLON - 1 : i - 1, ilon + 1 === NLON ? i - ilon : i + 1];
    for (const n of nbrs) {
      if (n < 0 || seen[n] || label[n] !== b) continue;
      seen[n] = 1; q.push(n);
    }
  }
}
say('ocean seeds (NE water body under the seed):');
for (const b of BASINS) {
  const i = Math.floor((b.seed[1] + 90) / DLAT) * NLON + Math.floor((b.seed[0] + 180) / DLON);
  say(`  ${b.id} ${b.seed.join(',')} -> ${waterName[i] || 'land/none'}`);
}
const byOcean = new Map();
for (const name of Object.keys(OCEAN)) byOcean.set(name, { piece: 0, other: 0, land: 0, loose: 0 });
const seaInPiece = new Map();
for (let i = 0; i < label.length; i++) {
  const name = waterName[i];
  if (!name) continue;
  const basin = OCEAN[name];
  if (basin) {
    const rec = byOcean.get(name);
    if (label[i] === -1) rec.land++;
    else if (piece[i] >= 0 && BASINS[piece[i]].id === basin) rec.piece++;
    else if (piece[i] >= 0) rec.other++;
    else rec.loose++;
  } else if (piece[i] >= 0 && name !== 'unlisted water') {
    const key = `${name} -> ${BASINS[piece[i]].id}`;
    seaInPiece.set(key, (seaInPiece.get(key) || 0) + 1);
  }
}
say('real ocean cells (2°) versus our piece. loose = right basin label but not connected to the seed:');
for (const [name, rec] of byOcean) {
  const all = rec.piece + rec.other + rec.loose;
  say(`  ${name}: in matching piece ${rec.piece}, other piece ${rec.other}, disconnected ${rec.loose}, called land ${rec.land}` + (all ? ` (${Math.round(100 * rec.piece / all)}% of its water)` : ''));
}
const oceanNorm = {
  'arctic ocean': 'O-ARCTIC', 'southern ocean': 'O-SOUTH', 'north atlantic ocean': 'O-NATL',
  'south atlantic ocean': 'O-SATL', 'indian ocean': 'O-INDIAN', 'north pacific ocean': 'O-NPAC',
  'south pacific ocean': 'O-SPAC',
};
const oceanWhere = new Map();
for (let i = 0; i < label.length; i++) {
  const key = oceanNorm[(waterName[i] || '').toLowerCase()];
  if (!key || label[i] < 0) continue;
  const got = piece[i] >= 0 ? BASINS[piece[i]].id : 'not in a piece';
  const rec = oceanWhere.get(key) || new Map();
  rec.set(got, (rec.get(got) || 0) + 1);
  if (!oceanWhere.has(key)) oceanWhere.set(key, rec);
}
say('ocean water by the piece it actually landed in:');
for (const [name, rec] of oceanWhere) {
  const bits = [...rec.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ');
  say(`  ${name}: ${bits}`);
}
const watch = ['Mediterranean Sea', 'Black Sea', 'Baltic Sea', 'Red Sea', 'Caspian Sea', 'Persian Gulf', 'Gulf of Aden', 'Hudson Bay', 'Sea of Marmara'];
say('seas that should stay off the ocean pieces:');
for (const name of watch) {
  let inside = 0, water = 0;
  for (let i = 0; i < label.length; i++) {
    if (waterName[i] !== name) continue;
    if (label[i] < 0) continue;
    water++;
    if (piece[i] >= 0) inside++;
  }
  say(`  ${name}: ${inside}/${water} water cells inside a piece`);
}
const names = new Map();
for (const f of read(`${REF}/ref-zones.json`).features) names.set(f.properties.BRK_A3, f.properties.NAME);
say('breakaway areas left inside the parent country:');
for (const z of unmapped.sort((a, b) => b.area - a.area)) say(`  ${z.id.slice(9)} ${names.get(z.id.slice(9)) || ''} ${Math.round(z.area)} km2`);

// Coast deviation. A point inside the expected piece is 0. A point inside some other
// piece is a different id, not a missing coastline. Only points far from every piece count as a gap.
const coast = [];
for (const f of ne) {
  let n = 0, sum = 0, max = 0, over40 = 0, where = null, other = null;
  for (const p of f.polys) {
    const step = Math.max(1, Math.floor(p[0].length / 24));
    for (let i = 0; i < p[0].length; i += step) {
      const [x, y] = p[0][i];
      const z = hit(zoneIdx, zoneList, x, y);
      const expect = z ? z.id : f.id;
      const got = hit(ourIdx, ourList, x, y);
      n++;
      if (got && got.id === expect) continue;
      const ref = ourById.get(expect);
      const d = ref ? distTo(x, y, ref) : Infinity;
      if (got && got.id !== expect && d > 40) other = `${got.id} at ${x.toFixed(1)},${y.toFixed(1)}`;
      sum += Math.min(d, 2000);
      if (d > max) { max = d; where = [+x.toFixed(1), +y.toFixed(1), got ? got.id : 'water']; }
      if (d > 40) over40++;
    }
  }
  if (n) coast.push({ id: f.id, n, mean: Math.round(sum / n), max: Math.round(Math.min(max, 9999)), over40, where, other });
}
coast.sort((a, b) => b.over40 / b.n - a.over40 / a.n);
const over = coast.filter((c) => c.over40 >= 3 && c.max > 80);
say(`countries where 3 or more NE coast samples sit > 80 km from our piece: ${over.length}`);
for (const row of over.slice(0, 18)) say(`  ${row.id}: ${row.over40}/${row.n} samples > 40 km, max ${row.max} km at ${row.where.join(' ')}${row.other ? `; also in ${row.other}` : ''}`);
const meanAll = coast.reduce((s, c) => s + c.mean, 0) / coast.length;
say(`mean of per-country mean coast error: ${meanAll.toFixed(1)} km`);

const missedParts = [];
for (const f of ne) {
  for (const p of f.polys) {
    const area = polyArea(p);
    if (area < 400) continue;
    const samples = [];
    const step = Math.max(1, Math.floor(p[0].length / 8));
    for (let i = 0; i < p[0].length; i += step) samples.push(p[0][i]);
    const [cx, cy] = centroid(p[0]);
    if (inPoly(cx, cy, p)) samples.push([cx, cy]);
    const near = samples.some(([x, y]) => {
      const z = hit(zoneIdx, zoneList, x, y);
      const expect = z ? z.id : f.id;
      const ref = ourById.get(expect);
      return ref && (ref.polys.some((q) => inPoly(x, y, q)) || distTo(x, y, ref) < 60);
    });
    if (!near) {
      const [x, y] = samples[samples.length - 1];
      const got = hit(ourIdx, ourList, x, y);
      missedParts.push({ id: f.id, area: Math.round(area), at: [+x.toFixed(1), +y.toFixed(1)], got: got ? got.id : 'water' });
    }
  }
}
missedParts.sort((a, b) => b.area - a.area);
say(`NE parts > 400 km2 with no sample on our matching piece: ${missedParts.length}`);
for (const row of missedParts.slice(0, 20)) say(`  ${row.id} ${row.area} km2 near ${row.at.join(',')} -> ${row.got}`);
const leaks = [];
for (let i = 0; i < label.length; i++) {
  const name = waterName[i];
  if (!name || piece[i] < 0) continue;
  const bad = (name === 'South China Sea' && BASINS[piece[i]].id !== 'O-NPAC' && BASINS[piece[i]].id !== 'O-SPAC')
    || (name === 'Philippine Sea' && BASINS[piece[i]].id === 'O-INDIAN');
  if (!bad) continue;
  const lon = -180 + (i % NLON + 0.5) * DLON;
  const lat = -90 + (Math.floor(i / NLON) + 0.5) * DLAT;
  leaks.push(`${name} ${lon.toFixed(0)},${lat.toFixed(0)} -> ${BASINS[piece[i]].id}`);
}
say(`South China / Philippine cells placed in the Indian piece: ${leaks.length}`);
for (const row of leaks.slice(0, 8)) say(`  ${row}`);

fs.writeFileSync(`${REF}/contour-report.txt`, lines.join('\n'));
