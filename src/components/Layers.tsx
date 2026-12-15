import React from 'react';
import { AbsoluteFill, Img, OffthreadVideo, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Palette } from '../theme';
import { MistLandscape } from './MistLandscape';

export type BackgroundSpec =
  | { type: 'procedural'; seed: number }
  | { type: 'video'; src: string; startFrom?: number; horizon?: number; tone?: 'light' | 'dark' }
  | { type: 'image'; src: string; horizon?: number; tone?: 'light' | 'dark' }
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

// Drifting mist: two soft fog bands sway slowly across the horizon (start and end at rest, so clips join seamlessly).
export const FogDrift: React.FC<{ y: number; tone: 'light' | 'dark'; strength?: number }> = ({ y, tone, strength = 1 }) => {
  const frame = useCurrentFrame();
  const { durationInFrames, width } = useVideoConfig();
  const p = Math.sin((Math.PI * frame) / Math.max(1, durationInFrames)); // 0 → 1 → 0
  const color = tone === 'light' ? 'none' : 'brightness(0.75)';
  const band = (src: string, dx: number, dy: number, op: number, h: number) => (
    <Img src={staticFile(src)} style={{ position: 'absolute', left: -width * 0.6 + dx, top: y - h / 2 + dy, width: width * 2.2, height: h, opacity: op * strength, filter: color }} />
  );
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      {band('fx/fog-1.png', p * 90, -40, 0.9, 520)}
      {band('fx/fog-2.png', -p * 140, 60, 0.75, 600)}
    </AbsoluteFill>
  );
};
