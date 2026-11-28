import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Bloom, DepthOfField, EffectComposer, N8AO, ToneMapping, Vignette } from '@react-three/postprocessing';
import { ToneMappingMode, type DepthOfFieldEffect } from 'postprocessing';

const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

/**
 * Antique-study post-processing: contact shadows (AO), the room softly out of focus behind the globe,
 * a gentle glow on the window and varnish highlights, ACES tone mapping and a vignette.
 * Phones skip the focus blur and use the cheap AO preset (N8AO halfRes is broken with three 0.187: its multi-target shim has no textures). The puzzle drops the focus blur too.
 */
export default function Effects({ puzzle }: { puzzle: boolean }) {
  const dof = useRef<DepthOfFieldEffect>(null);
  // Focus just behind the nearest point of the globe, where the names are, so they stay sharp at any zoom;
  // the limb and the room behind it still soften.
  useFrame(({ camera }) => {
    const coc = dof.current?.cocMaterial;
    if (!coc) return;
    const near = camera.position.length() - 1;
    coc.worldFocusDistance = Math.max(0.15, near + 0.25 * Math.min(1, near / 1.8));
    coc.worldFocusRange = 2.2;
  });
  const blur = !coarse && !puzzle;
  return (
    <EffectComposer key={blur ? 'dof' : 'flat'} multisampling={coarse ? 0 : 4} enableNormalPass={false}>
      <N8AO aoRadius={0.35} distanceFalloff={0.6} intensity={2.2} quality={coarse ? 'performance' : 'medium'} color="#1a0e06" />
      {blur ? <DepthOfField ref={dof} worldFocusDistance={2.4} worldFocusRange={2.2} bokehScale={3.2} /> : <Vignette offset={0} darkness={0} />}
      <Bloom luminanceThreshold={0.82} luminanceSmoothing={0.2} intensity={0.45} mipmapBlur />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      <Vignette offset={0.28} darkness={0.62} />
    </EffectComposer>
  );
}
