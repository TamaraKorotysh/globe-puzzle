import * as THREE from 'three';
import { EQ_GLSL, shared } from './crystal';

/**
 * GLSL for the antique-globe look: aged paper, ink graticule with red dashed tropics, plaster crackle.
 * Everything is computed from the direction on the sphere — no textures.
 */
export const ANTIQUE_GLSL = /* glsl */ `
  float aHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float aNoise(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(aHash(i), aHash(i + vec3(1,0,0)), f.x), mix(aHash(i + vec3(0,1,0)), aHash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(aHash(i + vec3(0,0,1)), aHash(i + vec3(1,0,1)), f.x), mix(aHash(i + vec3(0,1,1)), aHash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float aFbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * aNoise(p); p *= 2.03; a *= 0.5; } return s; }

  /** Multiplier for aged paper: grain, fibres, foxing stains, yellowed varnish. */
  vec3 agedPaper(vec3 n, vec3 col) {
    float grain = aNoise(n * 900.0) * 0.5 + aNoise(n * 260.0) * 0.5;
    float cloudy = aFbm(n * 7.0);
    col *= 0.93 + 0.1 * cloudy + 0.06 * (grain - 0.5);
    float stain = smoothstep(0.52, 0.78, aFbm(n * 2.1 + 5.0));
    col = mix(col, col * vec3(0.8, 0.66, 0.48), stain * 0.26);
    float fox = smoothstep(0.62, 0.84, aNoise(n * 14.0 + 2.0));
    col = mix(col, col * vec3(0.7, 0.52, 0.36), fox * 0.16);
    return mix(col, col * vec3(1.0, 0.92, 0.74), 0.22);
  }

  /** Long thin varnish streak along a parallel. ax wide, ay narrow. */
  float varnishStreak(vec3 n, vec3 L, vec3 V) {
    vec3 H = normalize(L + V);
    vec3 up = abs(n.y) > 0.96 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 T = normalize(cross(up, n));
    float ht = dot(H, T);
    float hb = dot(H, cross(n, T));
    return exp(-(ht * ht / 0.9 + hb * hb / 0.0022));
  }

  /** Ink line mask for a coordinate in degrees, lines every 'step' degrees. */
  float gridLine(float deg, float step, float width) {
    float v = deg / step;
    float d = abs(fract(v + 0.5) - 0.5) * step;
    float w = fwidth(deg) * width;
    return 1.0 - smoothstep(w * 0.5, w * 1.5, d);
  }
  float atLat(float lat, float target, float width) {
    float w = fwidth(lat) * width;
    return 1.0 - smoothstep(w * 0.5, w * 1.5, abs(lat - target));
  }

  /** Ink-coloured overlay: rgb = ink colour, a = coverage. */
  vec4 graticule(vec3 n) {
    float lon = degrees(atan(n.x, n.z));
    float lat = degrees(asin(clamp(n.y, -1.0, 1.0)));
    // Meridians thin out near the poles so they do not merge into a blot.
    float g = max(gridLine(lon, 15.0, 1.0) * (1.0 - smoothstep(75.0, 88.0, abs(lat))), gridLine(lat, 15.0, 1.0));
    vec4 ink = vec4(0.28, 0.18, 0.1, g * 0.45);
    // Equator, tropics and polar circles: red dashes.
    float dash = step(0.5, fract(lon / 3.0));
    float red = max(atLat(lat, 0.0, 1.6), max(atLat(abs(lat), 23.44, 1.3), atLat(abs(lat), 66.56, 1.3))) * dash;
    ink = mix(ink, vec4(0.62, 0.14, 0.08, 0.75), red);
    return ink;
  }

  /**
   * Bare plaster: off-white, slightly dusty. cracks > 0.5 draws the voronoi cell edges
   * (the crackle on an empty puzzle socket). The whole-world base passes 0, so only the fill remains.
   */
  vec3 plaster(vec3 n, vec3 L, float cracks) {
    float crack = 0.0;
    if (cracks > 0.5) {
      vec3 q = n * 30.0;
      vec3 ip = floor(q), fp = fract(q);
      float f1 = 8.0, f2 = 8.0;
      for (int z = -1; z <= 1; z++)
      for (int y = -1; y <= 1; y++)
      for (int x = -1; x <= 1; x++) {
        vec3 o = vec3(float(x), float(y), float(z));
        vec3 h = vec3(aHash(ip + o), aHash(ip + o + 7.1), aHash(ip + o + 13.7));
        vec3 d = o + h - fp;
        float dd = dot(d, d);
        if (dd < f1) { f2 = f1; f1 = dd; } else if (dd < f2) f2 = dd;
      }
      crack = 1.0 - smoothstep(0.0, 0.05, sqrt(f2) - sqrt(f1));
    }
    vec3 col = vec3(0.86, 0.81, 0.7) * (0.9 + 0.15 * aFbm(n * 18.0));
    col = mix(col, vec3(0.42, 0.33, 0.22), crack * 0.7);
    return col * (0.55 + 0.5 * max(dot(n, L), 0.0));
  }`;

/**
 * Engraved hachures (Lehmann style): short ink strokes running downhill, denser and bolder where the slope
 * is steeper; flat plateaus stay clean. Strokes sit in cells ~7 screen px wide, so the engraving keeps its
 * scale at any zoom (two cell levels cross-fade). Needs uTopo, EQ_GLSL and ANTIQUE_GLSL.
 */
const HACHURE_GLSL = /* glsl */ `
  float topoH(vec2 uv, float lod) { return textureLod(uTopo, vec2(fract(uv.x), uv.y), lod).r; }
  /** Downhill direction (east, north) and slope at lon/lat in degrees, smoothed to a scale of sDeg. */
  vec3 topoSlope(float lon, float lat, float sDeg) {
    float lod = max(0.0, log2(sDeg / 0.176));
    vec2 uv = vec2(lon / 360.0 + 0.5, lat / 180.0 + 0.5);
    float e = max(sDeg, 0.18) * 0.5;
    float cl = max(cos(radians(lat)), 0.05);
    float hx = topoH(uv + vec2(e / 360.0, 0.0), lod) - topoH(uv - vec2(e / 360.0, 0.0), lod);
    float hy = topoH(uv + vec2(0.0, e / 180.0), lod) - topoH(uv - vec2(0.0, e / 180.0), lod);
    vec2 g = vec2(hx / (2.0 * e * cl), hy / (2.0 * e));
    float m = length(g);
    return vec3(m > 1e-6 ? -g / m : vec2(0.0, -1.0), m);
  }
  float hachureLevel(float lon, float lat, float s) {
    float row = floor(lat / s);
    float latC = (row + 0.5) * s;
    float cl = max(cos(radians(latC)), 0.05);
    float x = lon * cl / s;
    float col = floor(x);
    vec2 local = vec2(fract(x) - 0.5, fract(lat / s) - 0.5);
    vec2 cid = vec2(col, row);
    float r1 = fract(sin(dot(cid, vec2(12.9898, 78.233)) + s) * 43758.5453);
    float r2 = fract(sin(dot(cid, vec2(39.3468, 11.135)) + s) * 24634.6345);
    vec2 jit = (vec2(r1, r2) - 0.5) * 0.2;
    float lonC = (col + 0.5 + jit.x) * s / cl;
    vec3 sl = topoSlope(lonC, latC + jit.y * s, s);
    // Measured slope shrinks as the map is smoothed to a coarser cell, so the threshold follows the cell size.
    float thr = 0.1 * inversesqrt(max(s / 0.35, 0.25));
    float steep = smoothstep(thr, thr * 3.0, sl.z);
    if (steep < 0.01) return 0.0;
    // Stroke along the downhill direction, tapering towards its lower end.
    vec2 d = sl.xy;
    vec2 p = local - jit;
    float t = dot(p, d);
    float n = abs(dot(p, vec2(-d.y, d.x)));
    float len = 0.47;
    float w = mix(0.08, 0.2, steep) * (1.0 - 0.6 * smoothstep(-len, len, t));
    float aa = fwidth(n) * 1.2;
    float ink = (1.0 - smoothstep(w - aa, w + aa, n)) * (1.0 - smoothstep(len - 0.06, len, abs(t)));
    return ink * (0.55 + 0.45 * steep) * step(r1, 0.3 + 0.7 * steep);
  }
  float hachures(vec3 n) {
    float lon = degrees(atan(n.x, n.z));
    float lat = degrees(asin(clamp(n.y, -1.0, 1.0)));
    float px = max(fwidth(lat), 1e-5);
    float level = log2(px * 9.0 / 0.25);
    float lo = floor(level);
    float s0 = 0.25 * exp2(lo);
    float f = fract(level);
    float a = hachureLevel(lon, lat, s0);
    float b = hachureLevel(lon, lat, s0 * 2.0);
    return mix(a, b, f) * 0.9;
  }
  /** Soft sepia hill shading (light from the north-west), so ranges read even before the hachures resolve. */
  float reliefShade(vec3 n) {
    float lon = degrees(atan(n.x, n.z));
    float lat = degrees(asin(clamp(n.y, -1.0, 1.0)));
    float sDeg = max(fwidth(lat) * 2.5, 0.18);
    vec3 sl = topoSlope(lon, lat, sDeg);
    float thr = 0.1 * inversesqrt(max(sDeg / 0.35, 0.25));
    float m = smoothstep(thr * 0.5, thr * 3.0, sl.z);
    float lit = dot(sl.xy, normalize(vec2(-0.7, 0.7)));
    return m * (0.35 + 0.65 * (0.5 - 0.5 * lit));
  }`;

interface SlabOpts {
  height: number; mask: THREE.Texture; disputed?: boolean;
  /** Border mask (geo/borderMask): colour goes in a dense band along the outline, the middle stays pale. */
  borders?: THREE.Texture | null;
  /** Elevation map: engraved hachures on mountain slopes. */
  topo?: THREE.Texture | null;
}

/**
 * Country slab, antique look: watercolour wash of `material.color` on aged paper with the ink graticule;
 * walls are layered card with a gilt top edge. Needs the aGlobe/aPart attributes from buildSlab.
 */
export function antiqueSlabMaterial({ height, mask, disputed, borders, topo }: SlabOpts) {
  const tint = !!borders;
  const relief = !!topo;
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0 });
  const uniforms = { uHeight: { value: height }, uMask: { value: mask }, uBorder: { value: borders ?? mask }, uTopo: { value: topo ?? mask }, uLightDir: shared.uLightDir };
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aGlobe; attribute float aPart;
        varying vec3 vGlobe; varying float vPart;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vGlobe = aGlobe; vPart = aPart;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uHeight;
        uniform sampler2D uMask;
        uniform sampler2D uBorder;
        uniform sampler2D uTopo;
        uniform vec3 uLightDir;
        varying vec3 vGlobe; varying float vPart;
        ${EQ_GLSL}
        ${ANTIQUE_GLSL}
        ${relief ? HACHURE_GLSL : ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 gN = normalize(vGlobe);
        bool isTop = vPart < 0.5;
        float gilt = 0.0;
        if (isTop) {
          // Uneven watercolour wash: pigment pools in places, paper shows through in others.
          float wash = aFbm(gN * 22.0);
          vec3 paperC = vec3(0.93, 0.88, 0.74);
          float coast = 1.0 - smoothstep(0.62, 0.97, sampleEq(uMask, eqUv(gN)).g);
          ${tint ? `
          // Hand-coloured outline: a dense band of colour along every border, a pale wash inside.
          // The colour was laid by hand over the printed outline, so it is a little off register:
          // the band is sampled slightly shifted, and a thin uneven sliver of paper shows along one side.
          vec3 regN = normalize(gN + vec3(0.0016, 0.0011, -0.0013));
          vec4 bm = sampleEq(uBorder, eqUv(regN));
          float wob = aFbm(gN * 48.0 + 3.0) - 0.5;
          // Brush edge: a defined, slightly ragged limit rather than a blur.
          float bv = bm.g + wob * 0.3 + (aNoise(gN * 300.0) - 0.5) * 0.08;
          float band = smoothstep(0.2, 0.3, bv);
          vec3 c = mix(paperC, diffuse, 0.3 + 0.18 * wash);
          vec3 edge = mix(paperC, diffuse * vec3(0.94, 0.9, 0.86), 0.9 + 0.1 * wash);
          c = mix(c, edge, band);
          // Pigment pools where the brush stopped: a darker rim on the inner edge of the band.
          float rim = band * (1.0 - smoothstep(0.3, 0.5, bv));
          c *= 1.0 - 0.14 * rim;
          float gap = smoothstep(0.55, 0.9, bm.r) * smoothstep(0.5, 0.7, aNoise(gN * 420.0));
          c = mix(c, paperC, gap * 0.6);
          // Coasts darken less: the band already marks them.
          c = mix(c, c * vec3(0.42, 0.26, 0.14), coast * 0.35);` : `
          vec3 c = mix(paperC, diffuse, 0.6 + 0.4 * wash);
          // Old-map shading: land darkens to deep brown towards the coast.
          c = mix(c, c * vec3(0.42, 0.26, 0.14), coast * 0.7);`}
          ${disputed ? `c = vec3(0.8, 0.76, 0.66);
          c *= mix(0.7, 1.0, step(0.5, fract((vGlobe.x + vGlobe.y - vGlobe.z) * 160.0)));` : ''}
          ${relief && !disputed ? `c = mix(c, c * vec3(0.62, 0.5, 0.38), reliefShade(gN));
          c = mix(c, vec3(0.3, 0.19, 0.1), hachures(gN));` : ''}
          c = agedPaper(gN, c);
          vec4 ink = graticule(gN);
          diffuseColor.rgb = mix(c, ink.rgb, ink.a);
        } else {
          // Layered card: cream with thin brown seams; a gilt band along the top edge.
          float h = clamp((length(vGlobe) - 1.0) / uHeight, 0.0, 1.0);
          float seam = 1.0 - smoothstep(0.0, 0.08, abs(fract(h * 4.0) - 0.5) * 2.0 - 0.84);
          vec3 card = vec3(0.86, 0.79, 0.64) * (0.9 + 0.2 * aNoise(vGlobe * 700.0));
          card = mix(card, vec3(0.45, 0.32, 0.2), seam * 0.5);
          gilt = smoothstep(0.78, 0.86, h) * (vPart < 1.5 ? 1.0 : 0.0);
          diffuseColor.rgb = mix(card, vec3(0.83, 0.62, 0.26), gilt);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = isTop ? 0.62 : mix(0.85, 0.3, gilt);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = gilt * 0.85;`)
      .replace('#include <opaque_fragment>', `
        if (isTop) {
          vec3 eye = normalize(cameraPosition - gN);
          outgoingLight += vec3(1.0, 0.93, 0.75) * varnishStreak(gN, normalize(uLightDir), eye) * 0.4;
        }
        #include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => `antiqueSlab-v5-${disputed ? 1 : 0}-${tint ? 1 : 0}-${relief ? 1 : 0}`;
  return mat;
}

/** Plaster under a lifted piece. */
export function plasterMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uLightDir: shared.uLightDir },
    vertexShader: /* glsl */ `
      varying vec3 vPos;
      void main() {
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uLightDir;
      varying vec3 vPos;
      ${ANTIQUE_GLSL}
      void main() {
        gl_FragColor = vec4(plaster(normalize(vPos), uLightDir, 1.0), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/** Warm "study room" backdrop behind the canvas (the canvas itself is transparent in this style). */
export const ANTIQUE_BACKDROP =
  'radial-gradient(ellipse at 50% 45%, #5a4029 0%, #2e2015 45%, #140d08 80%, #0a0604 100%)';
