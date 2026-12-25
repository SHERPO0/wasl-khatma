import React, { useEffect, useMemo, useState } from 'react';
import { AbsoluteFill, Audio, continueRender, delayRender, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { useAudioData, visualizeAudio } from '@remotion/media-utils';
import { shapeLine } from '../kashida';
import { brandText, gapsOf, inkMeasure, lineWidth } from '../brandText';
import { QuranWord } from '../QuranWord';
import { toArabicDigits } from '../theme';
import { Opening, openingProgress, type Hook } from './Opening';

// «wasl player» — design direction v2 (Figma: Design Direction 1:631).
// A leather radio/player on red felt: the screen shows the reciter, surah, ayah range, a live voice wave and
// elapsed/remaining time; the dark slot below writes the ayah word by word with the recitation.
// One video = one passage (several ayat), so time and range are true for the whole clip.

export type PassageAyah = {
  key: string;
  ayah: number;
  start: number;          // seconds from the start of the clip
  end: number;
  display: string[];
  phrases: number[][];
  groups?: number[][];    // words that belong together (على عبده), used by the large opening text
  words?: [number, number][]; // seconds relative to this ayah's start
  reciterName?: string;   // who recites this ayah (the voice changes every ayah)
  photo?: string | null;  // their photo (bloom applied), or null → a name medallion
};

export type PassageProps = {
  surahName: string;      // e.g. «يس» (no tashkeel)
  reciterName: string;    // e.g. «محمد صديق المنشاوي»
  photo: string | null;   // reciter photo, already carrying the design's bloom (static render of the Figma shader)
  partLabel?: string | null; // «(١/٢)» when one long ayah is split over several videos
  audio: string | null;   // one audio file for the whole passage
  duration: number;       // seconds
  ayat: PassageAyah[];
  swash?: number;         // TS Hikayat SWSH axis (0–10) for surah + range
  nameSwash?: number;     // SWSH for the reciter's name
  hook?: Hook | null;     // how the first seconds open (see Opening.tsx); null → straight on the player
  fonts: { quranFamily: string; quranFile: string; fallbackQuranFile?: string; fallbackRange?: string };
};

const A = (f: string) => staticFile(`wasl2/${f}`);
const LABEL = 'TSHikayat';
const NUM = 'InterMedium';
const SS = '"ss01" 1, "ss02" 1, "ss03" 1, "ss04" 1, "ss05" 1, "ss06" 1, "ss07" 1, "ss08" 1';
// TS Hikayat is a variable font (wght 300–900, SWSH 0–10): the design uses the Light weight with the swash axis on,
// which draws the long calligraphic extensions seen in Figma, plus its stylistic sets
const hikayat = (swash: number): React.CSSProperties => ({ fontFamily: 'TSHikayat', fontFeatureSettings: SS, fontVariationSettings: `"wght" 300, "SWSH" ${swash}` });
const FLIP = 'rotate(180deg) scaleY(-1)'; // Figma «-scale-y-100 rotate-180»
const beige = (deg: number): React.CSSProperties => ({
  backgroundImage: `linear-gradient(${deg}deg, rgb(218, 216, 205) 42.817%, rgb(136, 127, 128) 124.18%)`,
  WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent',
});

function invertRange(range: string) {
  const parts = range.split(',').map((r) => r.trim().replace(/^U\+/i, '').split('-').map((h) => parseInt(h, 16))).map(([a, b]) => [a, b ?? a]).sort((x, y) => x[0] - y[0]);
  const out: string[] = []; let s = 0;
  for (const [a, b] of parts) { if (a > s) out.push(`U+${s.toString(16)}-${(a - 1).toString(16)}`); s = b + 1; }
  out.push(`U+${s.toString(16)}-10FFFF`);
  return out.join(', ');
}

function useFonts(fonts: PassageProps['fonts']) {
  const [handle] = useState(() => delayRender('fonts'));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const faces = fonts.fallbackQuranFile && fonts.fallbackRange
      ? [new FontFace(fonts.quranFamily, `url(${staticFile(fonts.quranFile)})`, { unicodeRange: invertRange(fonts.fallbackRange) }),
        new FontFace(fonts.quranFamily, `url(${staticFile(fonts.fallbackQuranFile)})`, { unicodeRange: fonts.fallbackRange })]
      : [new FontFace(fonts.quranFamily, `url(${staticFile(fonts.quranFile)})`)];
    faces.push(new FontFace(LABEL, `url(${staticFile('fonts/TSHikayat-Light.ttf')})`));
    faces.push(new FontFace(NUM, `url(${staticFile('fonts/Inter-Medium.woff2')})`));
    Promise.all(faces.map((f) => f.load().catch((e) => { console.error(e); return null; })))
      .then((ls) => { ls.forEach((f) => f && document.fonts.add(f)); setReady(true); continueRender(handle); });
  }, [fonts, handle]);
  return ready;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// time that rolls: the new value fades in over a short beat each second (Figma: per-second opacity steps)
const Ticker: React.FC<{ value: (sec: number) => string; t: number; style: React.CSSProperties }> = ({ value, t, style }) => {
  const sec = Math.floor(t);
  const k = Math.min(1, (t - sec) / 0.25);
  return (
    <div style={{ position: 'relative', display: 'grid' }}>
      {sec > 0 && <p style={{ ...style, gridArea: '1/1', margin: 0, opacity: 1 - k }}>{value(sec - 1)}</p>}
      <p style={{ ...style, gridArea: '1/1', margin: 0, opacity: sec > 0 ? k : 1 }}>{value(sec)}</p>
    </div>
  );
};

const BAR_X = [110.61, 118.43, 126.25, 134.07, 141.89, 149.72, 157.54, 165.36, 173.18, 181, 188.82];
const Bars: React.FC<{ levels: number[] }> = ({ levels }) => (
  <div style={{ position: 'absolute', height: 111.728, right: -0.08, top: 0, width: 193.848 }}>
    {BAR_X.map((x, i) => {
      const h = 8 + Math.max(0, Math.min(1, levels[i] ?? 0)) * 72;
      return <div key={i} style={{ position: 'absolute', left: x, top: 55.86 - h / 2, width: 5.028, height: h, borderRadius: 19.273, backgroundImage: 'linear-gradient(155.89776554489342deg, rgb(218, 216, 205) 42.817%, rgb(136, 127, 128) 124.18%)' }} />;
    })}
  </div>
);

// live voice: bar heights follow the recitation's own energy (louder in the middle, like the design)
const AudioWave: React.FC<{ src: string }> = ({ src }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const data = useAudioData(staticFile(src));
  if (!data) return <Bars levels={BAR_X.map(() => 0)} />;
  const v = visualizeAudio({ fps, frame, audioData: data, numberOfSamples: 32, smoothing: true });
  const order = [9, 7, 5, 3, 1, 0, 2, 4, 6, 8, 10];
  return <Bars levels={order.map((i) => Math.sqrt(v[i + 1] ?? 0) * 2.2)} />;
};

const VoiceWave: React.FC<{ audio: string | null; t: number }> = ({ audio, t }) =>
  audio ? <AudioWave src={audio} /> : <Bars levels={BAR_X.map((_, i) => 0.35 + 0.3 * Math.sin(t * 6 + i * 0.9) * Math.sin(t * 2.3 + i))} />;

// the dark slot under the screen: 659×216 in the design; the ayah lives inside its inner pill
const GHOST = 0.22;
const SLOT = { left: 80 + 130.5 + 52, top: 550 + 574.7 + 22, width: 659 - 104, height: 216 - 44 };

const AyahSlot: React.FC<{ ayat: PassageAyah[]; t: number; family: string; ready: boolean }> = ({ ayat, t, family, ready }) => {
  const cur = ayat.find((a) => t >= a.start - 0.02 && t < a.end + 0.02) ?? ayat.filter((a) => t >= a.start).at(-1) ?? ayat[0];
  // one text size for the whole video, so it does not jump from ayah to ayah; only an ayah with very long lines goes below it
  const { ink, fit, common } = useMemo(() => {
    const m = inkMeasure(document.createElement('canvas').getContext('2d')!, family);
    const f = (a: PassageAyah) => Math.max(36, Math.min(66, Math.floor(SLOT.width / Math.max(...a.phrases.map((p) => lineWidth(p.map((i) => brandText(a.display[i])), m))))));
    return { ink: m, fit: f, common: Math.min(66, ...ayat.map(f).filter((s) => s >= 54)) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ayat[0]?.key, ready, family]);
  const lines = useMemo(() => {
    const phrases = cur.phrases.map((p) => p.map((i) => brandText(cur.display[i])));
    const base = Math.min(common, fit(cur));
    const perPage = Math.max(1, Math.floor(SLOT.height / (base * 1.72)));
    // a line alone on its page may be drawn a little larger when it is short, so it fills the screen it sits on
    const sizes = phrases.map((w) => (perPage > 1 ? base : Math.max(base, Math.min(74, Math.round(base * 1.28), Math.floor((SLOT.width * 0.86) / lineWidth(w, ink))))));
    const nat = phrases.map((w, k) => lineWidth(w, ink) * sizes[k]);
    const target = (pg: number) => Math.min(SLOT.width, Math.max(...nat.filter((_, k) => Math.floor(k / perPage) === pg)) * 1.06);
    return phrases.map((w, k) => {
      const sh = shapeLine(w, target(Math.floor(k / perPage)), (s) => lineWidth(s.split(' '), ink) * sizes[k]);
      const idx = cur.phrases[k];
      const from = cur.words?.[idx[0]]?.[0] ?? 0;
      return { text: sh.text, gaps: gapsOf(sh.text.split(' '), ink), ws: sh.wordSpacing, idx, page: Math.floor(k / perPage), from: cur.start + from, size: sizes[k] };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur.key, ready, family]);
  const page = Math.max(0, ...lines.filter((l) => t >= l.from - 0.01).map((l) => l.page));
  const pl = lines.filter((l) => l.page === page);
  const nextStart = lines.find((l) => l.page === page + 1)?.from ?? Infinity;
  const out = Number.isFinite(nextStart) ? interpolate(t, [nextStart - 0.4, nextStart - 0.02], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) : 0;
  const lineH = Math.max(...pl.map((l) => l.size)) * 1.72;
  const top = SLOT.top + (SLOT.height - pl.length * lineH) / 2;
  return (
    <div style={{ opacity: 1 - out, filter: `blur(${out * 4}px)` }}>
      {pl.map((l, k) => {
        const words = l.text.split(' ');
        const timed = cur.words && l.idx.length === words.length;
        return (
          <div key={`${cur.key}-${page}-${k}`} dir="rtl" style={{ position: 'absolute', left: SLOT.left, width: SLOT.width, top: top + k * lineH, height: lineH, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: family, fontSize: l.size, lineHeight: 1, whiteSpace: 'pre', color: '#DAD8CD', wordSpacing: l.ws || 0, textShadow: '0 0 22px rgba(218,216,205,0.18)' }}>
            {words.map((w, j) => {
              const [a, b] = timed ? cur.words![l.idx[j]] : [0, 0.01];
              const p = interpolate(t - cur.start, [a - 0.03, Math.max(a + 0.2, b)], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
              const edge = 12 + p * 88 - 14;
              // words not yet recited wait as a faint trace (so the first frame already shows the ayah), then fill in
              const mask = `linear-gradient(to left, #000 ${Math.max(0, edge)}%, rgba(0,0,0,${GHOST}) ${edge + 14}%)`;
              return (
                <React.Fragment key={j}>
                  {j > 0 ? ' ' : ''}
                  <span style={{ display: 'inline-block', padding: '0.75em 0.35em', margin: `-0.75em ${(l.gaps[j] || 0) - 0.35}em -0.75em -0.35em`, opacity: p <= 0 ? GHOST : 1, WebkitMaskImage: p > 0 && p < 1 ? mask : undefined, maskImage: p > 0 && p < 1 ? mask : undefined }}><QuranWord w={w} /></span>
                </React.Fragment>
              );
            })}
          </div>
        );
      })}
    </div>
  );
};

// the photo of whoever recites now; a soft crossfade when the voice changes. No photo yet → the name, written
// in TS Hikayat inside the same round frame, so the design never shows an empty circle
const Medallion: React.FC<{ name: string; hk: React.CSSProperties }> = ({ name, hk }) => {
  const parts = name.split(' ');
  const top = parts.slice(0, Math.ceil(parts.length / 2)).join(' ');
  const bottom = parts.slice(Math.ceil(parts.length / 2)).join(' ');
  return (
    <div dir="rtl" style={{ position: 'absolute', inset: 0, borderRadius: 160, background: 'radial-gradient(circle at 50% 38%, #4a3436 0%, #2a2222 70%)', border: '0.8px solid #dad8cd', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, boxSizing: 'border-box' }}>
      <span style={{ ...hk, ...beige(178), fontSize: 40, lineHeight: 1.1, whiteSpace: 'nowrap' }}>{top}</span>
      {bottom && <span style={{ ...hk, ...beige(178), fontSize: 40, lineHeight: 1.1, whiteSpace: 'nowrap' }}>{bottom}</span>}
    </div>
  );
};

const ReciterPhoto: React.FC<{ ayat: PassageAyah[]; t: number; fallback: { name: string; photo: string | null }; hk: React.CSSProperties }> = ({ ayat, t, fallback, hk }) => {
  const idx = Math.max(0, ayat.findIndex((a) => t >= a.start - 0.02 && t < a.end + 0.02));
  const cur = ayat[idx] ?? ayat[0];
  const prev = idx > 0 ? ayat[idx - 1] : null;
  const who = (a?: PassageAyah | null) => ({ name: a?.reciterName ?? fallback.name, photo: a?.photo !== undefined ? a.photo : fallback.photo });
  const now = who(cur), before = who(prev);
  const k = prev && before.name !== now.name ? Math.min(1, Math.max(0, (t - cur.start + 0.15) / 0.4)) : 1;
  const layer = (w: { name: string; photo: string | null }, o: number) => (
    <div style={{ position: 'absolute', inset: 0, opacity: o }}>
      {w.photo ? <Img src={staticFile(w.photo)} style={{ position: 'absolute', inset: 0, width: 280, height: 280, borderRadius: 160, objectFit: 'cover' }} /> : <Medallion name={w.name} hk={{ ...hk, fontVariationSettings: `"wght" 300, "SWSH" 0` }} />}
    </div>
  );
  return <>{k < 1 && layer(before, 1)}{layer(now, k)}</>;
};

const currentName = (ayat: PassageAyah[], t: number, fallback: string) => (ayat.find((a) => t >= a.start - 0.02 && t < a.end + 0.02) ?? ayat[0])?.reciterName ?? fallback;

export const WaslPlayer: React.FC<PassageProps> = (props) => {
  const ready = useFonts(props.fonts);
  const HIKAYAT = hikayat(props.swash ?? 10);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const lit = openingProgress(props.hook, props.ayat, t); // 0 during the opening → 1 on the player
  const first = props.ayat[0]?.ayah ?? 1;
  const last = props.ayat.at(-1)?.ayah ?? first;
  const range = (first === last ? `الآية ${toArabicDigits(first)}` : `الآيات من ${toArabicDigits(first)} إلى ${toArabicDigits(last)}`) + (props.partLabel ? ` ${props.partLabel}` : '');
  const num: React.CSSProperties = { fontFamily: NUM, fontWeight: 500, fontSize: 21.787, letterSpacing: '0.02em', lineHeight: 'normal', whiteSpace: 'nowrap', backgroundImage: 'linear-gradient(to bottom, #5d5455, #352f2f)', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' };

  return (
    <AbsoluteFill style={{ backgroundColor: '#5a1416' }}>
      <Img src={A('bg.jpg')} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
      {/* basmala, fixed in every clip */}
      <Img src={A('basmala.svg')} style={{ position: 'absolute', left: 540 - 84 - 668, top: -35, width: 1336, height: 693, opacity: 0.32 + 0.68 * lit }} />
      {/* everything on the player waits behind the opening, then lights up in place */}
      <AbsoluteFill style={lit < 1 ? { opacity: lit, transform: `scale(${0.93 + 0.07 * lit})`, transformOrigin: '50% 53%' } : undefined}>

      {/* the device */}
      {/* In the Figma render the strokes sit under the children (the white 3.3 px device stroke is fully covered, the
          screen's red stroke is covered by its fill and inner shadow), so they are not drawn as CSS borders here;
          children keep their authored offsets from the stroke's inner edge */}
      <div style={{ position: 'absolute', left: 80, top: 550, width: 920, height: 920, background: '#4c2f31', borderRadius: 241.576, overflow: 'hidden', boxShadow: '0px 550.26px 139.66px 0px #311d1b00, 0px 352.501px 139.66px 0px #311d1b0a, 0px 198.317px 118.99px 0px #311d1b0a, 0px 88.265px 88.265px 0px #311d1b14, 0px 21.787px 48.602px 0px #311d1b3d' }}>
        <div style={{ position: 'absolute', inset: 3.297 }}>
        <div style={{ position: 'absolute', left: -238.78, top: -3.3, width: 1404.849, height: 937.122, mixBlendMode: 'multiply' }}>
          <Img src={A('leather.jpg')} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: 0.8 }} />
        </div>
        {/* stitching + reciter name */}
        <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: 892.602, height: 887.143, border: '1.319px dashed white', borderRadius: 225.198, mixBlendMode: 'overlay', overflow: 'hidden', boxSizing: 'border-box' }}>
          <Img src={A('sewing.svg')} style={{ position: 'absolute', left: 3.73, top: 3.45, width: 880.196, height: 877.604 }} />
          <p dir="rtl" style={{ position: 'absolute', margin: 0, left: 'calc(50% - 1.38px)', top: 501.16, transform: 'translateX(-50%)', ...hikayat(props.nameSwash ?? 6), fontSize: 22.346, color: 'white', whiteSpace: 'nowrap' }}>{currentName(props.ayat, t, props.reciterName)}</p>
        </div>
        <div style={{ position: 'absolute', left: 'calc(50% + 0.64px)', top: 'calc(50% + 0.66px)', width: 598, height: 598, transform: 'translate(-50%, -50%) scaleY(-1)' }}>
          <div style={{ position: 'absolute', inset: '-55.14%' }}><Img src={A('glow.svg')} style={{ width: '100%', height: '100%', display: 'block' }} /></div>
        </div>
        <Img src={A('pill.svg')} style={{ position: 'absolute', left: 'calc(50% - 0.5px)', transform: 'translateX(-50%)', top: 574.7, width: 659, height: 216 }} />

        {/* the player (mirrored container, as authored) */}
        <div style={{ position: 'absolute', bottom: 411.67, left: '50%', width: 859.846, height: 472.233, transform: `translateX(-50%) ${FLIP}` }}>
          <div style={{ position: 'absolute', inset: 0, border: '1.319px dashed #ffffff30', borderRadius: 266.143, boxSizing: 'border-box' }} />
          <Img src={A('union.svg')} style={{ position: 'absolute', left: 7.35, top: 5.9, width: 843.873, height: 455.937 }} />
          <div style={{ position: 'absolute', left: 69.72, top: 74.82, width: 716.734, height: 321.217, borderRadius: 184, overflow: 'hidden' }}>
            <div style={{ position: 'absolute', inset: 0, borderRadius: 184, background: '#85141a' }} />
            <div style={{ position: 'absolute', inset: 0, borderRadius: 184, backgroundImage: 'linear-gradient(169.30752832259913deg, rgba(0, 0, 0, 0.3) 8.8233%, rgba(0, 0, 0, 0) 48.091%), linear-gradient(90deg, rgb(38, 34, 34) 0%, rgb(38, 34, 34) 100%)' }} />
            <div style={{ position: 'absolute', inset: 3.297 }}>
            {/* surah · range · voice */}
            <div style={{ position: 'absolute', right: 459.26, top: 'calc(50% + 22.9px)', width: 193.848, transform: `translateY(-50%) ${FLIP}` }}>
              <div dir="rtl" style={{ display: 'flex', flexDirection: 'column', gap: 5.028, alignItems: 'flex-start', ...HIKAYAT, textAlign: 'right' }}>
                <p style={{ ...beige(177.47213615345336), margin: 0, fontSize: 43.574, whiteSpace: 'nowrap' }}>سورة {props.surahName}</p>
                <p style={{ ...beige(178.7160045952874), margin: 0, fontSize: 22.346, whiteSpace: 'nowrap', fontFeatureSettings: 'normal' }}>{range}</p>
              </div>
              <div style={{ position: 'relative', height: 111.728, borderRadius: 11.173, overflow: 'hidden' }}>
                <VoiceWave audio={props.audio} t={t} />
              </div>
            </div>
            {/* remaining / elapsed */}
            <div style={{ position: 'absolute', left: 248.65, top: '50%', width: 82.679, height: 321.217, transform: `translateY(-50%) ${FLIP}` }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'space-between', height: '100%', padding: '30.167px 0', boxSizing: 'border-box' }}>
                <Ticker t={t} style={num} value={(s) => `-${clock(Math.max(0, props.duration - s))}`} />
                <Ticker t={t} style={num} value={(s) => clock(Math.min(s, props.duration))} />
              </div>
            </div>
            </div>
            <div style={{ position: 'absolute', inset: 0, borderRadius: 'inherit', boxShadow: 'inset 0px 2.235px 2.235px 0px #00000040, inset -5.276px -1.319px 5.276px 0px #00000040, inset 0px -7.604px 19.009px 0px #0000004d, inset 0px 11.406px 7.604px 0px #00000040' }} />
          </div>
          {/* reciter photo (bloom pre-rendered from the design's shader) */}
          <div style={{ position: 'absolute', left: 486.53, top: 'calc(50% - 0.12px)', width: 280, height: 280, transform: `translateY(-50%) ${FLIP}` }}>
            <ReciterPhoto ayat={props.ayat} t={t} fallback={{ name: props.reciterName, photo: props.photo }} hk={hikayat(props.nameSwash ?? 6)} />
          </div>
          <div style={{ position: 'absolute', left: 26.39, top: 20.27, width: 804.414, height: 423.83 }}>
            <div style={{ position: 'absolute', inset: '-8.7% -1.53% -8.7% -4.58%' }}><Img src={A('union1.svg')} style={{ width: '100%', height: '100%', display: 'block' }} /></div>
          </div>
          <Img src={A('dots.svg')} style={{ position: 'absolute', left: 385.15, top: 25.98, width: 62.473, height: 14.682 }} />
        </div>
        <div style={{ position: 'absolute', left: -3.3, top: -3.3, width: 1049.124, height: 1126.216, mixBlendMode: 'overlay', backgroundImage: 'linear-gradient(140.2260643302867deg, rgba(255, 200, 200, 0.59) 12.566%, rgba(0, 0, 0, 0.51) 89.528%)' }} />
        </div>
      </div>

      {/* the ayah, written with the recitation inside the dark slot */}
      <div style={{ opacity: props.hook ? interpolate(lit, [0.5, 1], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) : 1 }}>
        <AyahSlot ayat={props.ayat} t={t} family={props.fonts.quranFamily} ready={ready} />
      </div>

      <div style={{ position: 'absolute', left: -242.71, top: -217.41, width: 663.007, height: 663.007 }}><div style={{ position: 'absolute', inset: '-64.94%' }}><Img src={A('ell497.svg')} style={{ width: '100%', height: '100%', display: 'block' }} /></div></div>
      <div style={{ position: 'absolute', left: 527.93, top: 555.38, width: 663.007, height: 663.007 }}><div style={{ position: 'absolute', inset: '-64.94%' }}><Img src={A('ell498.svg')} style={{ width: '100%', height: '100%', display: 'block' }} /></div></div>
      {/* brand mark: the design had it at y 1608, under TikTok's (1600+) and Instagram's (1500+) bottom UI, so it is
          stamped into the leather under the ayah slot instead, like a maker's badge (inside every platform's safe zone) */}
      <Img src={A('logo.svg')} style={{ position: 'absolute', left: 'calc(50% + 13px)', transform: 'translateX(-50%)', top: 1384, width: 118, height: 32, opacity: 0.85, filter: 'drop-shadow(0 1px 0 rgba(255,235,225,0.18)) drop-shadow(0 -1px 0 rgba(0,0,0,0.45))' }} />
      </AbsoluteFill>
      {props.hook && lit < 1 && <Opening hook={props.hook} ayat={props.ayat} t={t} family={props.fonts.quranFamily} ready={ready} surahName={props.surahName} labelStyle={hikayat(6)} />}
      {props.audio && <Audio src={staticFile(props.audio)} />}
    </AbsoluteFill>
  );
};
