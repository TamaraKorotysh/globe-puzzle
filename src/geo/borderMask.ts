import * as THREE from 'three';
import type { Poly } from './buildCountries';

const W = 2048;
const H = 1024;

/** Running-sum box blur, horizontal then vertical, wrapping in longitude. */
function boxBlur(src: Float32Array, r: number): Float32Array {
  const tmp = new Float32Array(W * H);
  const out = new Float32Array(W * H);
  const n = 2 * r + 1;
  for (let y = 0; y < H; y++) {
    const row = y * W;
    let s = 0;
    for (let k = -r; k <= r; k++) s += src[row + ((k + W) % W)];
    for (let x = 0; x < W; x++) {
      tmp[row + x] = s / n;
      s += src[row + ((x + r + 1) % W)] - src[row + ((x - r + W) % W)];
    }
  }
  for (let x = 0; x < W; x++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += tmp[Math.min(H - 1, Math.max(0, k)) * W + x];
    for (let y = 0; y < H; y++) {
      out[y * W + x] = s / n;
      s += tmp[Math.min(H - 1, y + r + 1) * W + x] - tmp[Math.max(0, y - r) * W + x];
    }
  }
  return out;
}

function blur(src: Float32Array, r: number, passes: number) {
  let a = src;
  for (let i = 0; i < passes; i++) a = boxBlur(a, r);
  return a;
}

let cache: THREE.DataTexture | null = null;

/**
 * Equirectangular texture of every country outline (borders and coasts), for the hand-coloured
 * border band of the antique globe: R = thin line (slightly soft), G = wide falloff (the band).
 * Cuts along the antimeridian and the south-pole edge of Antarctica are not borders and are skipped.
 */
export function borderMaskTexture(polys: Poly[]): THREE.DataTexture {
  if (cache) return cache;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  const fake = (a: number[], b: number[]) =>
    (Math.abs(a[0]) > 179.9 && Math.abs(b[0]) > 179.9) || (a[1] < -89.5 && b[1] < -89.5);
  for (const poly of polys) {
    for (const ring of poly) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        // Segments that jump across the map (antimeridian) or lie on a cut are not drawn.
        if (fake(a, b) || Math.abs(a[0] - b[0]) > 180) continue;
        ctx.moveTo(((a[0] + 180) / 360) * W, ((90 - a[1]) / 180) * H);
        ctx.lineTo(((b[0] + 180) / 360) * W, ((90 - b[1]) / 180) * H);
      }
    }
  }
  ctx.stroke();
  const img = ctx.getImageData(0, 0, W, H).data;
  const line = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) line[i] = img[i * 4] / 255;
  const thin = blur(line, 1, 1);
  const band = blur(line, 5, 3);
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    // Rows are flipped so v = 0 is the south pole (texture convention).
    const y = Math.floor(i / W), x = i % W;
    const j = ((H - 1 - y) * W + x) * 4;
    data[j] = Math.min(1, thin[i] * 1.5) * 255;
    data[j + 1] = Math.min(1, band[i] * 5) * 255;
    data[j + 2] = 0;
    data[j + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  cache = tex;
  return tex;
}
