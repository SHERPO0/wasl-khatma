import React, { useMemo } from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { Palette, rng } from '../theme';

// Procedural painterly mist landscape: the fallback background when no footage library exists.
// Every ayah gets its own seed (tree line shape, sun, fog drift), every surah its own palette,
// so 6236 videos never repeat the exact same frame.
type Blob = { x: number; y: number; rx: number; ry: number };
// Tree canopy as clustered blobs: irregular groves with gaps, like the painterly reference.
function grove(seed: number, w: number, baseY: number, size: number, density: number): Blob[] {
  const r = rng(seed);
  const blobs: Blob[] = [];
  let x = -150;
  while (x < w + 150) {
    const gap = r() < 0.22;
    if (gap) { x += size * (1 + r() * 2.5); continue; }
    const clump = 2 + Math.floor(r() * 5);
    for (let i = 0; i < clump; i++) {
      const rad = size * (0.35 + r() * 0.75);
      blobs.push({ x: x + (r() - 0.5) * size, y: baseY - rad * (0.3 + r() * 0.8), rx: rad * (0.8 + r() * 0.5), ry: rad });
    }
    x += size * (0.6 + r() * 1.2) / density;
  }
  return blobs;
}

export const MistLandscape: React.FC<{ palette: Palette; seed: number }> = ({ palette: p, seed }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, durationInFrames } = useVideoConfig();
  const t = frame / Math.max(1, durationInFrames);
  const g = useMemo(() => {
    const r = rng(seed);
    const horizon = H * (0.62 + r() * 0.025);
    return {
      horizon,
      sunX: W * (0.3 + r() * 0.4),
      sunY: horizon - H * (0.02 + r() * 0.06),
      far: grove(seed * 3 + 1, W, horizon + H * 0.01, H * 0.028, 1.6),
      near: grove(seed * 7 + 2, W, horizon + H * 0.05, H * 0.05, 1.1 + r() * 0.5),
      fogDir: r() < 0.5 ? -1 : 1,
    };
  }, [seed, W, H]);

  const drift = g.fogDir * interpolate(t, [0, 1], [0, 160]);
  const scale = interpolate(t, [0, 1], [1.0, 1.07]);

  return (
    <AbsoluteFill style={{ transform: `scale(${scale})`, transformOrigin: `50% ${(g.horizon / H) * 100}%` }}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        <defs>
          <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={p.skyTop} />
            <stop offset={g.horizon / H - 0.18} stopColor={p.skyMid} />
            <stop offset={g.horizon / H} stopColor={p.horizon} />
            <stop offset={g.horizon / H + 0.08} stopColor={p.fog} />
            <stop offset="0.9" stopColor={p.fog} />
            <stop offset="1" stopColor={p.ground} />
          </linearGradient>
          <radialGradient id="sun" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor={p.sun} stopOpacity="0.95" />
            <stop offset="0.08" stopColor={p.sun} stopOpacity="0.55" />
            <stop offset="1" stopColor={p.sun} stopOpacity="0" />
          </radialGradient>
          <filter id="bFar" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="16" /></filter>
          <filter id="bNear" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="9" /></filter>
          <filter id="bFog" x="-50%" y="-200%" width="200%" height="500%"><feGaussianBlur stdDeviation="48" /></filter>
        </defs>
        <rect width={W} height={H} fill="url(#sky)" />
        <circle cx={g.sunX} cy={g.sunY} r={H * 0.09} fill="url(#sun)" />
        <circle cx={g.sunX} cy={g.sunY} r={5} fill={p.sun} opacity={0.9} />
        <g fill={p.treesFar} opacity={0.5} filter="url(#bFar)">
          <rect x={-100} y={g.horizon} width={W + 200} height={H * 0.02} />
          {g.far.map((b, i) => <ellipse key={i} cx={b.x} cy={b.y} rx={b.rx} ry={b.ry} />)}
        </g>
        <ellipse cx={W / 2 + drift} cy={g.horizon + H * 0.015} rx={W * 0.9} ry={H * 0.03} fill={p.fog} opacity={0.65} filter="url(#bFog)" />
        <g fill={p.treesNear} opacity={0.82} filter="url(#bNear)">
          {g.near.map((b, i) => <ellipse key={i} cx={b.x} cy={b.y} rx={b.rx} ry={b.ry} />)}
          <rect x={-100} y={g.horizon + H * 0.045} width={W + 200} height={H * 0.03} />
        </g>
        <ellipse cx={W / 2 - drift * 1.4} cy={g.horizon + H * 0.07} rx={W * 1.1} ry={H * 0.05} fill={p.fog} opacity={0.75} filter="url(#bFog)" />
        <rect x={-200} y={g.horizon + H * 0.075} width={W + 400} height={H} fill={p.fog} opacity={0.55} filter="url(#bFog)" />
        <rect x={-200} y={g.horizon + H * 0.2} width={W + 400} height={H} fill={p.ground} opacity={0.25} filter="url(#bFog)" />
      </svg>
    </AbsoluteFill>
  );
};
