import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { Environment, Lightformer } from '@react-three/drei';
import { TILT, view } from './GlobeControls';

/**
 * Desk-globe scene in "room" coordinates (world-up = +Y, camera in front on +Z, globe centre at the origin):
 * a turned bronze stand with a half-meridian, a wooden table, and a study wall with a window and a framed map.
 * The whole group follows view.frame, so it stays still on screen while the globe spins.
 */
const TABLE_Y = -1.62;
const RING_R = 1.09;
/** The meridian ring's plane is turned this far behind the globe (so it hardly covers the map). */
const RING_TURN = THREE.MathUtils.degToRad(8);
const RING_FROM = THREE.MathUtils.degToRad(-106);
const RING_TO = THREE.MathUtils.degToRad(90);

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat?: [number, number]) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}

/** Walnut planks with wavy grain. */
function woodTexture() {
  return canvasTexture(1024, 1024, (g) => {
    const planks = 6, ph = 1024 / planks;
    for (let p = 0; p < planks; p++) {
      const base = [92 + p * 7 % 20, 56 + p * 5 % 12, 32 + p * 3 % 8];
      g.fillStyle = `rgb(${base[0]},${base[1]},${base[2]})`;
      g.fillRect(0, p * ph, 1024, ph);
      for (let i = 0; i < 70; i++) {
        const y0 = p * ph + Math.random() * ph;
        const amp = 2 + Math.random() * 7, freq = 0.004 + Math.random() * 0.01, ph0 = Math.random() * 6;
        const dark = Math.random() < 0.5;
        g.strokeStyle = dark ? `rgba(40,22,10,${0.1 + Math.random() * 0.25})` : `rgba(150,100,60,${0.06 + Math.random() * 0.12})`;
        g.lineWidth = 0.6 + Math.random() * 1.8;
        g.beginPath();
        for (let x = 0; x <= 1024; x += 8) {
          const y = Math.min(p * ph + ph - 1, Math.max(p * ph + 1, y0 + Math.sin(x * freq + ph0) * amp));
          if (x) g.lineTo(x, y); else g.moveTo(x, y);
        }
        g.stroke();
      }
      g.fillStyle = 'rgba(20,10,4,0.7)';
      g.fillRect(0, p * ph, 1024, 2);
    }
  }, [2, 1.4]);
}

/** Quiet study wallpaper: mottled green, no large motif. */
function wallTexture() {
  return canvasTexture(256, 256, (g) => {
    g.fillStyle = '#323a30';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 5000; i++) {
      const v = Math.random() * 28 - 14;
      g.fillStyle = `rgba(${78 + v},${88 + v},${68 + v},${0.035 + Math.random() * 0.05})`;
      g.fillRect(Math.random() * 256, Math.random() * 256, 2, 3);
    }
    g.fillStyle = 'rgba(0,0,0,0.07)';
    for (let x = 0; x < 256; x += 64) g.fillRect(x, 0, 1, 256);
  }, [8, 4]);
}

/** Dark dado: stiles and recessed panels. */
function panelTexture() {
  return canvasTexture(512, 256, (g) => {
    g.fillStyle = '#3a2414';
    g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#5c3e24';
    g.fillRect(0, 0, 512, 12);
    g.fillRect(0, 244, 512, 12);
    for (let i = 0; i < 4; i++) {
      const x = 18 + i * 126;
      g.fillStyle = '#2a180e';
      g.fillRect(x, 32, 96, 186);
      g.strokeStyle = '#6a4a2c';
      g.lineWidth = 5;
      g.strokeRect(x + 7, 40, 82, 170);
      g.strokeStyle = 'rgba(0,0,0,0.45)';
      g.lineWidth = 2;
      g.strokeRect(x + 12, 46, 72, 158);
    }
  }, [6, 1]);
}

/** Soft contact shadow, darker at the foot and trailing away from the window. */
function shadowTexture() {
  return canvasTexture(256, 256, (g) => {
    const r = g.createRadialGradient(148, 108, 6, 148, 118, 120);
    r.addColorStop(0, 'rgba(0,0,0,0.62)');
    r.addColorStop(0.22, 'rgba(0,0,0,0.32)');
    r.addColorStop(0.55, 'rgba(0,0,0,0.12)');
    r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 256, 256);
  });
}

/** A small hand-coloured chart for the frame on the wall. */
function mapTexture() {
  return canvasTexture(256, 320, (g) => {
    g.fillStyle = '#efe2c4';
    g.fillRect(0, 0, 256, 320);
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(120,70,30,${0.04 + Math.random() * 0.08})`;
      g.beginPath();
      g.ellipse(Math.random() * 256, Math.random() * 320, 8 + Math.random() * 28, 6 + Math.random() * 16, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = 'rgba(90,50,24,0.35)';
    g.lineWidth = 1;
    for (let y = 48; y < 280; y += 28) { g.beginPath(); g.moveTo(28, y); g.lineTo(228, y); g.stroke(); }
    for (let x = 40; x < 230; x += 32) { g.beginPath(); g.moveTo(x, 36); g.lineTo(x, 284); g.stroke(); }
    g.fillStyle = '#8d5a32';
    g.beginPath();
    g.moveTo(128, 82);
    g.bezierCurveTo(158, 66, 208, 92, 212, 132);
    g.bezierCurveTo(216, 168, 186, 176, 170, 206);
    g.bezierCurveTo(160, 242, 138, 252, 130, 220);
    g.bezierCurveTo(116, 238, 108, 188, 112, 164);
    g.bezierCurveTo(100, 142, 112, 108, 126, 92);
    g.closePath();
    g.fill();
    g.beginPath();
    g.moveTo(48, 102);
    g.bezierCurveTo(66, 88, 72, 124, 64, 158);
    g.bezierCurveTo(58, 194, 68, 224, 54, 246);
    g.bezierCurveTo(44, 216, 46, 164, 42, 128);
    g.closePath();
    g.fill();
    g.strokeStyle = '#6a3a22';
    g.lineWidth = 2;
    g.strokeRect(22, 28, 212, 264);
  });
}

/** Stand geometry: where the ring's lowest point is, so the stem can meet it. */
function standLayout() {
  const axis = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -TILT);
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), RING_TURN);
  let low = new THREE.Vector3(0, 10, 0);
  for (let a = RING_FROM; a <= RING_TO; a += 0.01) {
    const p = new THREE.Vector3(Math.cos(a) * RING_R, Math.sin(a) * RING_R, 0).applyQuaternion(turn).applyQuaternion(axis);
    if (p.y < low.y) low = p;
  }
  return { axis, low };
}

export default function Interior() {
  const group = useRef<THREE.Group>(null);
  const desk = useRef<THREE.Group>(null);
  const stand = useRef<THREE.Group>(null);
  const { axis, low } = useMemo(standLayout, []);
  const collars = useMemo(() => [-80, -45, -10, 25, 60, 85].map((deg) => {
    const a = THREE.MathUtils.degToRad(deg);
    return {
      a,
      pos: [Math.cos(a) * RING_R, Math.sin(a) * RING_R, 0] as [number, number, number],
      q: new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 0, 1),
        new THREE.Vector3(-Math.sin(a), Math.cos(a), 0),
      ),
    };
  }), []);
  const mats = useMemo(() => ({
    bronze: new THREE.MeshStandardMaterial({ color: '#a8773f', metalness: 0.9, roughness: 0.3 }),
    wood: new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.42, metalness: 0 }),
    wall: new THREE.MeshStandardMaterial({ map: wallTexture(), roughness: 0.92 }),
    panel: new THREE.MeshStandardMaterial({ map: panelTexture(), roughness: 0.72 }),
    rail: new THREE.MeshStandardMaterial({ color: '#6b4a2c', roughness: 0.5 }),
    shadow: new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false }),
    books: ['#5a1f1a', '#1f3a2a', '#2a2a4a', '#6b4a22'].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 })),
    pages: new THREE.MeshStandardMaterial({ color: '#e6d9b8', roughness: 0.9 }),
    frame: new THREE.MeshStandardMaterial({ color: '#4a3018', roughness: 0.55 }),
    chart: new THREE.MeshStandardMaterial({ map: mapTexture(), roughness: 0.85 }),
    window: new THREE.MeshStandardMaterial({ color: '#f4f7fb', emissive: '#c9dff2', emissiveIntensity: 1.15, roughness: 0.25 }),
    mullion: new THREE.MeshStandardMaterial({ color: '#3a2818', roughness: 0.6 }),
  }), []);

  const baseGeo = useMemo(() => {
    const prof = [
      [0, 0], [0.64, 0], [0.66, 0.018], [0.6, 0.04], [0.58, 0.055],
      [0.44, 0.07], [0.42, 0.09], [0.3, 0.108], [0.28, 0.13],
      [0.18, 0.16], [0.15, 0.21], [0.12, 0.26], [0.09, 0.31], [0.07, 0.33], [0, 0.33],
    ].map(([x, y]) => new THREE.Vector2(x, y));
    return new THREE.LatheGeometry(prof, 64);
  }, []);
  const baseTop = TABLE_Y + 0.33;
  const stemLen = low.y - baseTop;
  const shaft = Math.max(0.04, stemLen - 0.08);

  useFrame(() => {
    group.current?.quaternion.copy(view.frame);
    // Below the tabletop the wood and the stand sit between the lens and the globe.
    const camY = Math.sin(view.phi) * Math.cos(TILT) * view.dist + view.focus.y;
    const clear = camY > TABLE_Y + 0.05;
    if (desk.current) desk.current.visible = clear;
    if (stand.current) stand.current.visible = clear;
  });

  // Stand and books cast real shadows from the lamp; the table and the wall catch them.
  useEffect(() => {
    stand.current?.traverse((o) => { o.castShadow = true; });
    desk.current?.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || o.material === mats.shadow) return;
      o.castShadow = true;
      o.receiveShadow = true;
    });
  }, [mats]);

  const noRay = () => null;
  return (
    <group ref={group}>
      {/* Warm lamp from the upper left, and a cooler fill from the window. */}
      <pointLight
        position={[-3, 2.6, 2]} intensity={16} distance={14} decay={1.6} color="#ffd9a0"
        castShadow shadow-mapSize={[1024, 1024]} shadow-radius={10} shadow-bias={-0.002}
        shadow-camera-near={0.5} shadow-camera-far={12}
      />
      {/* Reflections for the bronze, the varnish and the wood: a dim study with the lamp and the window. */}
      <Environment resolution={128} environmentIntensity={0.55}>
        <color attach="background" args={['#1c130c']} />
        <Lightformer form="rect" color="#ffd9a0" intensity={3} position={[-3, 2.6, 2]} scale={[2.2, 2.2, 1]} target={[0, 0, 0]} />
        <Lightformer form="rect" color="#d7e6f4" intensity={2} position={[-2.1, 2.2, -4.4]} scale={[1.5, 1.1, 1]} target={[0, 0, 0]} />
        <Lightformer form="rect" color="#6a4326" intensity={0.6} position={[0, -3, 0]} scale={[12, 12, 1]} target={[0, 0, 0]} />
        <Lightformer form="rect" color="#3a4436" intensity={0.4} position={[0, 2, -6]} scale={[14, 6, 1]} target={[0, 0, 0]} />
      </Environment>
      <pointLight position={[-2.05, 2.15, -2.6]} intensity={8} distance={16} decay={2} color="#d7e6f4" />

      {/* Stand, meridian and pole pins. Hidden with the table so the underside stays clear. */}
      <group ref={stand}>
        <group position={[low.x, TABLE_Y, low.z]}>
          <mesh geometry={baseGeo} material={mats.bronze} raycast={noRay} />
          <mesh position={[0, 0.045, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.bronze} raycast={noRay}>
            <torusGeometry args={[0.5, 0.012, 8, 32]} />
          </mesh>
          <mesh position={[0, 0.33 + 0.025, 0]} material={mats.bronze} raycast={noRay}>
            <cylinderGeometry args={[0.09, 0.12, 0.05, 24]} />
          </mesh>
          <mesh position={[0, 0.33 + 0.05 + shaft / 2, 0]} material={mats.bronze} raycast={noRay}>
            <cylinderGeometry args={[0.034, 0.046, shaft, 20]} />
          </mesh>
          <mesh position={[0, 0.33 + stemLen * 0.48, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.bronze} raycast={noRay}>
            <torusGeometry args={[0.058, 0.013, 8, 18]} />
          </mesh>
          <mesh position={[0, 0.33 + stemLen - 0.02, 0]} material={mats.bronze} raycast={noRay}>
            <sphereGeometry args={[0.072, 24, 16]} />
          </mesh>
        </group>
        <group quaternion={axis}>
          <group rotation={[0, RING_TURN, 0]}>
            <mesh rotation={[0, 0, RING_FROM]} material={mats.bronze} raycast={noRay}>
              <torusGeometry args={[RING_R, 0.022, 12, 160, RING_TO - RING_FROM]} />
            </mesh>
            {collars.map((c) => (
              <mesh key={c.a} position={c.pos} quaternion={c.q} material={mats.bronze} raycast={noRay}>
                <torusGeometry args={[0.05, 0.011, 8, 16]} />
              </mesh>
            ))}
          </group>
          {/* Pins through the poles and a finial on top. */}
          <mesh position={[0, 1.04, 0]} material={mats.bronze} raycast={noRay}>
            <cylinderGeometry args={[0.014, 0.014, 0.1, 12]} />
          </mesh>
          <mesh position={[0, 1.11, 0]} material={mats.bronze} raycast={noRay}>
            <sphereGeometry args={[0.032, 16, 12]} />
          </mesh>
          <mesh position={[0, 1.16, 0]} material={mats.bronze} raycast={noRay}>
            <coneGeometry args={[0.018, 0.08, 12]} />
          </mesh>
          <mesh position={[0, -1.04, 0]} material={mats.bronze} raycast={noRay}>
            <cylinderGeometry args={[0.014, 0.014, 0.1, 12]} />
          </mesh>
        </group>
      </group>

      {/* Back wall, window and a framed chart. They stay when the camera goes under the table. */}
      <mesh position={[0, 2.4, -4.6]} material={mats.wall} raycast={noRay}>
        <planeGeometry args={[24, 8.4]} />
      </mesh>
      <mesh position={[0, TABLE_Y + 0.32, -4.52]} material={mats.panel} raycast={noRay}>
        <boxGeometry args={[24, 1.55, 0.08]} />
      </mesh>
      <mesh position={[0, TABLE_Y + 1.12, -4.46]} material={mats.rail} raycast={noRay}>
        <boxGeometry args={[24, 0.06, 0.1]} />
      </mesh>
      <group position={[-2.15, 2.2, -4.46]}>
        <mesh position={[0, 0, -0.01]} material={mats.window} raycast={noRay}>
          <planeGeometry args={[1.5, 1.1]} />
        </mesh>
        <mesh position={[0, 0.59, 0]} material={mats.mullion} raycast={noRay}><boxGeometry args={[1.66, 0.08, 0.05]} /></mesh>
        <mesh position={[0, -0.59, 0]} material={mats.mullion} raycast={noRay}><boxGeometry args={[1.66, 0.08, 0.05]} /></mesh>
        <mesh position={[-0.79, 0, 0]} material={mats.mullion} raycast={noRay}><boxGeometry args={[0.08, 1.1, 0.05]} /></mesh>
        <mesh position={[0.79, 0, 0]} material={mats.mullion} raycast={noRay}><boxGeometry args={[0.08, 1.1, 0.05]} /></mesh>
        <mesh position={[0, 0, 0.02]} material={mats.mullion} raycast={noRay}><boxGeometry args={[0.04, 1.1, 0.04]} /></mesh>
        <mesh position={[0, 0, 0.02]} material={mats.mullion} raycast={noRay}><boxGeometry args={[1.5, 0.04, 0.04]} /></mesh>
      </group>
      <group position={[2.45, 1.35, -4.44]}>
        <mesh material={mats.frame} raycast={noRay}>
          <boxGeometry args={[1.2, 1.5, 0.05]} />
        </mesh>
        <mesh position={[0, 0, 0.035]} material={mats.chart} raycast={noRay}>
          <planeGeometry args={[1.02, 1.3]} />
        </mesh>
      </group>

      {/* Table, its shadow and the books. Hidden once the camera drops through the tabletop. */}
      <group ref={desk}>
        <mesh position={[0, TABLE_Y - 0.06, -0.53]} material={mats.wood} raycast={noRay}>
          <boxGeometry args={[14, 0.12, 8.94]} />
        </mesh>
        <mesh position={[0, TABLE_Y - 0.06, 3.94]} rotation={[0, 0, Math.PI / 2]} material={mats.wood} raycast={noRay}>
          <cylinderGeometry args={[0.06, 0.06, 14, 16]} />
        </mesh>
        <mesh position={[low.x + 0.12, TABLE_Y + 0.004, low.z + 0.08]} rotation={[-Math.PI / 2, 0, 0]} material={mats.shadow} raycast={noRay}>
          <planeGeometry args={[1.7, 1.15]} />
        </mesh>
        <group position={[-4.15, TABLE_Y, -2.35]} rotation={[0, 0.35, 0]}>
          {[[0.95, 0.16, 0.7, 0], [0.85, 0.13, 0.62, 0.12], [0.9, 0.18, 0.66, -0.08], [0.75, 0.12, 0.55, 0.2]].reduce<{ y: number; el: JSX.Element[] }>(
            (acc, [w, h, d, r], i) => {
              acc.el.push(
                <group key={i} position={[0, acc.y + h / 2, 0]} rotation={[0, r, 0]}>
                  <mesh material={mats.books[i]} raycast={noRay}><boxGeometry args={[w, h, d]} /></mesh>
                  <mesh position={[0.02, 0, 0]} material={mats.pages} raycast={noRay}><boxGeometry args={[w - 0.02, h * 0.8, d + 0.004]} /></mesh>
                </group>,
              );
              acc.y += h;
              return acc;
            },
            { y: 0, el: [] },
          ).el}
        </group>
      </group>
    </group>
  );
}
