import React from 'react';
import { AbsoluteFill, Img, OffthreadVideo, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Palette } from '../theme';
import { MistLandscape } from './MistLandscape';

export type BackgroundSpec =
  | { type: 'procedural'; seed: number }
  | { type: 'video'; src: string; startFrom?: number }
  | { type: 'image'; src: string }
  | { type: 'none' };

export const Background: React.FC<{ bg: BackgroundSpec; palette: Palette; objectPosition?: string }> = ({ bg, palette, objectPosition }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const scale = interpolate(frame, [0, durationInFrames], [1.0, 1.08]);
  if (bg.type === 'procedural') return <MistLandscape palette={palette} seed={bg.seed} />;
  if (bg.type === 'none') return <AbsoluteFill style={{ backgroundColor: palette.skyMid }} />;
  const style: React.CSSProperties = { width: '100%', height: '100%', objectFit: 'cover', objectPosition: objectPosition ?? 'center', transform: `scale(${scale})`, transformOrigin: objectPosition === 'center top' ? '50% 85%' : '50% 60%' };
  return (
    <AbsoluteFill style={{ backgroundColor: palette.skyMid }}>
      {bg.type === 'video'
        ? <OffthreadVideo src={staticFile(bg.src)} muted startFrom={bg.startFrom ?? 0} style={style} />
        : <Img src={staticFile(bg.src)} style={style} />}
    </AbsoluteFill>
  );
};

// Film grain: six pre-made noise tiles (public/fx) cycled 5 times a second — cheap to render, alive on screen.
export const Grain: React.FC<{ opacity?: number }> = ({ opacity = 0.1 }) => {
  const frame = useCurrentFrame();
  const i = (Math.floor(frame / 6) % 6) + 1;
  return (
    <AbsoluteFill style={{ mixBlendMode: 'overlay', opacity, pointerEvents: 'none' }}>
      <Img src={staticFile(`fx/grain-${i}.png`)} style={{ width: '100%', height: '100%' }} />
    </AbsoluteFill>
  );
};

export const Vignette: React.FC<{ strength?: number }> = ({ strength = 0.35 }) => (
  <AbsoluteFill style={{ background: `radial-gradient(ellipse 85% 70% at 50% 48%, rgba(0,0,0,0) 55%, rgba(0,0,0,${strength}) 100%)`, pointerEvents: 'none' }} />
);
