import React, { useMemo } from 'react';
import { AbsoluteFill, Easing, interpolate } from 'remotion';
import { toArabicDigits } from '../theme';
import { brandText, gapsOf, inkMeasure, lineWidth, withoutStop } from '../brandText';
import { QuranWord } from '../QuranWord';
import type { PassageAyah } from './WaslPlayer';

// The first ~3 seconds. The recitation starts on frame 0 (see passage.mjs: leading silence is trimmed) and its first
// words are written large on the red felt, then settle into the player's slot while the player lights up.
//   line  — the whole opening line, readable from the very first frame, lit word by word with the voice
//   words — one giant word (or two or three that belong together) at a time, in the recited order
export type Hook = 'line' | 'words';

const BOX = { left: 120, width: 840, cy: 960 };   // inside TikTok's and Instagram's safe zones
const SLOT_CY = 550 + 574.7 + 108;                // centre of the player's ayah slot
const REVEAL = 0.6;
const STOP = /[\u06D6-\u06D8\u06DA\u06DB]$/;
const GAP = 0.26;                                 // white space between the large words, in em
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

/**
 * What the reciter is saying when the video starts, in pieces of words that belong together — a video can start in the
 * middle of a long ayah (part ٢/٢). It runs up to a stop sign or six words, so the opening says something whole.
 * line: all of it; words: its first three pieces.
 */
const openedGroups = (hook: Hook, a: PassageAyah): number[][] => {
  const all = a.phrases.flat();
  const at = Math.max(0, all.findIndex((i) => { const w = a.words?.[i]; return !!w && a.start + (w[0] + w[1]) / 2 > 0; }));
  const k0 = Math.max(0, a.phrases.findIndex((ph) => ph.includes(all[at])));
  const take = new Set(a.phrases[k0].slice(a.phrases[k0].indexOf(all[at])));
  for (let k = k0 + 1; k < a.phrases.length && take.size + a.phrases[k].length <= 6 && !STOP.test(a.display[a.phrases[k - 1].at(-1)!]); k++) a.phrases[k].forEach((i) => take.add(i));
  const pieces = (a.groups ?? all.map((i) => [i])).map((g) => g.filter((i) => take.has(i))).filter((g) => g.length);
  return hook === 'words' ? pieces.slice(0, 3) : pieces;
};
const opened = (hook: Hook, a: PassageAyah) => openedGroups(hook, a).flat();

/** when the large text hands over to the player (seconds) */
export function openingEnd(hook: Hook | null | undefined, ayat: PassageAyah[]) {
  const a = ayat[0];
  if (!hook || !a?.words) return 0;
  const idx = opened(hook, a);
  const end = a.start + (a.words[idx.at(-1) ?? 0]?.[1] ?? 2);
  return Math.max(1.6, Math.min(3.6, end));
}
/** 0 while the opening is up → 1 when the player is fully lit */
export const openingProgress = (hook: Hook | null | undefined, ayat: PassageAyah[], t: number) => {
  const T = openingEnd(hook, ayat);
  return T ? interpolate(t, [T - 0.1, T - 0.1 + REVEAL], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) }) : 1;
};

export const Opening: React.FC<{ hook: Hook; ayat: PassageAyah[]; t: number; family: string; ready: boolean; surahName: string; labelStyle: React.CSSProperties }> = ({ hook, ayat, t, family, ready, surahName, labelStyle }) => {
  const a = ayat[0];
  const groups = openedGroups(hook, a);
  const idx = groups.flat();
  const starts = new Set(groups.map((g) => g[0]));
  const show = (i: number) => brandText(withoutStop(a.display[i]));
  const p = openingProgress(hook, ayat, t);
  const CY = BOX.cy + (hook === 'words' ? 95 : 0); // room for the previous word under the basmala
  const lay = useMemo(() => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    const ink = inkMeasure(ctx, family);
    if (hook === 'words') { const w = groups.map((g) => g.map(show)); return { lines: groups, size: w.map((g) => Math.min(285, (BOX.width * 0.94) / lineWidth(g, ink, GAP, 0))), gaps: w.map((g) => gapsOf(g, ink, GAP, 0)) }; }
    // balanced lines of about three words, cut only between pieces (never «من» | «آل فرعون»)
    const n = Math.max(1, Math.min(groups.length, Math.ceil(idx.length / 3)));
    let best: { lines: number[][]; w: number } | null = null;
    const cut = (rest: number[], k: number, acc: number[][]) => {
      if (k === 1) { const ls = [...acc, rest]; const w = Math.max(...ls.map((l) => lineWidth(l.map(show), ink, GAP, 0))); if (!best || w < best.w) best = { lines: ls, w }; return; }
      for (let c = 1; c < rest.length; c++) if (starts.has(rest[c])) cut(rest.slice(c), k - 1, [...acc, rest.slice(0, c)]);
    };
    cut(idx, n, []);
    const b = best as unknown as { lines: number[][]; w: number };
    const size = Math.min(190, BOX.width / b.w);
    return { lines: b.lines, size: b.lines.map(() => size), gaps: b.lines.map((l) => gapsOf(l.map(show), ink, GAP, 0)) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.key, hook, ready, family]);
  if (p >= 1) return null;

  const word = (i: number) => a.words?.[i] ?? [0, 0.3];
  const local = t - a.start;
  const light = (i: number) => { const [s, e] = word(i); return interpolate(local, [s - 0.04, Math.max(s + 0.18, Math.min(e, s + 0.45))], [0, 1], clamp); };
  // the block shrinks and drops into the slot
  const scale = interpolate(p, [0, 1], [1, 0.4]);
  const dy = interpolate(p, [0, 1], [0, SLOT_CY - CY]);
  const fade = interpolate(p, [0.45, 0.95], [1, 0], clamp);
  const text = (i: number, size: number, ghost: number, gap = 0) => (
    <span key={i} style={{ display: 'inline-block', fontSize: size, opacity: ghost + (1 - ghost) * light(i), textShadow: `0 0 ${50 * light(i)}px rgba(218,216,205,0.32), 0 6px 30px rgba(0,0,0,0.5)`, marginRight: `${gap}em` }}><QuranWord w={show(i)} /></span>
  );

  let body: React.ReactNode;
  if (hook === 'line') {
    const lh = lay.size[0] * 1.62;
    body = lay.lines.map((l, k) => (
      <div key={k} style={{ position: 'absolute', left: 0, width: BOX.width, top: (k - lay.lines.length / 2) * lh, height: lh, display: 'flex', alignItems: 'center', justifyContent: 'center', whiteSpace: 'nowrap' }}>
        {l.map((i, j) => text(i, lay.size[k], 0.5, lay.gaps[k][j]))}
      </div>
    ));
  } else {
    // the word being recited sits in the centre; the ones before it move up and stay legible, so the order is kept
    const STEP = 440;
    const pos = groups.reduce((c, [i], k) => (k === 0 ? 0 : c + interpolate(local, [word(i)[0] - 0.12, word(i)[0] + 0.2], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) })), 0);
    body = groups.map((g, k) => {
      const d = k - pos; // 0 = centre
      if (d > 0.99) return null;
      const o = d > 0 ? Math.max(0, 1 - 1.8 * d) : interpolate(d, [-1.6, -1, 0], [0, 0.5, 1], clamp);
      return (
        <div key={g[0]} style={{ position: 'absolute', left: 0, width: BOX.width, top: d * STEP * (d < 0 ? 0.87 : 0.9) - 300, height: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', whiteSpace: 'nowrap', opacity: o, transform: `scale(${d < 0 ? interpolate(d, [-1, 0], [0.42, 1], clamp) : 1 + d * 0.12})` }}>
          {g.map((i, j) => text(i, lay.size[k], g.length > 1 ? 0.55 : 0.88, lay.gaps[k][j]))}
        </div>
      );
    });
  }
  const isBasmala = a.key.startsWith('basmala');
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ opacity: 1 - p, background: 'radial-gradient(ellipse 95% 60% at 50% 50%, rgba(30,6,8,0.20) 0%, rgba(30,6,8,0.62) 100%)' }} />
      <div dir="rtl" style={{ position: 'absolute', left: BOX.left, width: BOX.width, top: CY, height: 0, fontFamily: family, lineHeight: 1, color: '#DAD8CD', opacity: fade, transform: `translateY(${dy}px) scale(${scale})`, transformOrigin: '50% 0' }}>{body}</div>
      <p dir="rtl" style={{ ...labelStyle, position: 'absolute', margin: 0, left: BOX.left, width: BOX.width, top: 1370, textAlign: 'center', fontSize: 44, color: '#DAD8CD', opacity: 0.72 * (1 - p) }}>سورة {surahName}{isBasmala ? null : <span style={{ fontFeatureSettings: 'normal' }}>{`، الآية ${toArabicDigits(a.ayah)}`}</span>}</p>
    </AbsoluteFill>
  );
};
