// Visual system tokens. Palettes are sampled from the reference look:
// painterly mist, low contrast, warm-beige or cool-grey skies, dark tree lines, soft sun.
export type Palette = {
  id: string;
  skyTop: string;
  skyMid: string;
  horizon: string;
  ground: string;
  treesFar: string;
  treesNear: string;
  fog: string;
  sun: string;
  ink: string;        // Quran text colour
  label: string;      // surah / reciter labels
  tone: 'light' | 'dark';
};

export const PALETTES: Palette[] = [
  { id: 'dawn',    skyTop: '#a99d86', skyMid: '#cbbd9f', horizon: '#c9bfa8', ground: '#7d7a6e', treesFar: '#6f6c62', treesNear: '#3f403b', fog: '#ddd3be', sun: '#fff1cc', ink: '#17140f', label: '#2b2721', tone: 'light' },
  { id: 'mist',    skyTop: '#bfc3c9', skyMid: '#d9dcdf', horizon: '#cfd2d2', ground: '#8f9590', treesFar: '#8a8f8b', treesNear: '#4b524e', fog: '#e7e8e8', sun: '#ffffff', ink: '#121416', label: '#1c1f21', tone: 'light' },
  { id: 'lilac',   skyTop: '#b9bccb', skyMid: '#d6d8e0', horizon: '#c7cacc', ground: '#5f665e', treesFar: '#7d837d', treesNear: '#353b36', fog: '#dfe1e3', sun: '#fff8e8', ink: '#15161a', label: '#26272d', tone: 'light' },
  { id: 'verdant', skyTop: '#a9b0a0', skyMid: '#cdd1c2', horizon: '#c3c7b6', ground: '#59614d', treesFar: '#737b68', treesNear: '#36402f', fog: '#dde0d3', sun: '#fbf6e2', ink: '#141712', label: '#272b23', tone: 'light' },
  { id: 'dusk',    skyTop: '#5e5a72', skyMid: '#a98a7e', horizon: '#e0b18b', ground: '#2f3030', treesFar: '#4a4545', treesNear: '#1f1e1f', fog: '#c9a58e', sun: '#ffd9a3', ink: '#fbf4ea', label: '#f4e9dc', tone: 'dark' },
  { id: 'storm',   skyTop: '#6f777c', skyMid: '#9ea5a8', horizon: '#b8bdbd', ground: '#3d4442', treesFar: '#5c6461', treesNear: '#2a302e', fog: '#c4c8c8', sun: '#eef0ef', ink: '#f7f8f6', label: '#eef0ef', tone: 'dark' },
  { id: 'night',   skyTop: '#1b2124', skyMid: '#2d373b', horizon: '#46524f', ground: '#141a1a', treesFar: '#26302f', treesNear: '#0e1313', fog: '#4f5b59', sun: '#d9e3df', ink: '#f2f1ea', label: '#d8ddd9', tone: 'dark' },
];

// Platform UI overlays (px on a 1080x1920 canvas). "universal" is the intersection of all four,
// so one master render is safe everywhere: nothing important sits under captions, buttons or headers.
export type SafeZone = { top: number; bottom: number; left: number; right: number };
export const SAFE_ZONES: Record<string, SafeZone> = {
  tiktok:    { top: 160, bottom: 480, left: 60, right: 150 },
  instagram: { top: 220, bottom: 420, left: 60, right: 130 },
  facebook:  { top: 200, bottom: 440, left: 60, right: 130 },
  youtube:   { top: 180, bottom: 400, left: 60, right: 150 },
  universal: { top: 230, bottom: 480, left: 70, right: 150 },
};

export function hashSeed(...parts: (string | number)[]): number {
  let h = 2166136261;
  for (const ch of parts.join('|')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function rng(seed: number) {
  let s = seed || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
}

export const toArabicDigits = (n: number | string) => String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[+d]);
