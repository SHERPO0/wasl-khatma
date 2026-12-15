import React, { useEffect, useState } from 'react';
import { AbsoluteFill, Audio, continueRender, delayRender, interpolate, staticFile, useCurrentFrame, useVideoConfig, Easing } from 'remotion';
import { PALETTES, SAFE_ZONES, toArabicDigits } from './theme';
import { Background, BackgroundSpec, Grain, Vignette } from './components/Layers';
import { WaslTheme } from './themes/Wasl';

export type AyahProps = {
  ayah: { key: string; surah: number; ayah: number; surahName: string; page: number; juz: number; index: number; display: string[]; phrases: number[][] };
  timeline: { phrase: number; from: number; to: number }[];
  words?: [number, number][];
  hook?: boolean;
  basmalah: { from: number; to: number } | null;
  end: number;
  audio: string | null;
  paletteId: string;
  background: BackgroundSpec;
  brand: { watermark: string };
  reciterName: string;
  safeZone: keyof typeof SAFE_ZONES;
  fonts: { quranFamily: string; quranFile: string; uiFamily: string; uiFile: string; fallbackQuranFile?: string; fallbackRange?: string };
  options: { showAyahNumber: boolean; showProgress: boolean; tailSeconds: number };
  totalAyahs: number;
  theme?: 'mist' | 'wasl';
  still?: boolean;
};

const BASMALAH = 'بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ';

// 'U+06E5-06E6' -> 'U+0-6E4, U+6E7-10FFFF'
function invertRange(range: string) {
  const parts = range.split(',').map((r) => r.trim().replace(/^U\+/i, '').split('-').map((h) => parseInt(h, 16))).map(([a, b]) => [a, b ?? a]).sort((x, y) => x[0] - y[0]);
  const out: string[] = []; let start = 0;
  for (const [a, b] of parts) { if (a > start) out.push(`U+${start.toString(16)}-${(a - 1).toString(16)}`); start = b + 1; }
  out.push(`U+${start.toString(16)}-10FFFF`);
  return out.join(', ');
}

function useFonts(fonts: AyahProps['fonts']) {
  const [handle] = useState(() => delayRender('Loading fonts'));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // composite font: brand calligraphy for everything, mushaf font only for the few Uthmani signs it draws poorly
    const faces = fonts.fallbackQuranFile && fonts.fallbackRange
      ? [
        new FontFace(fonts.quranFamily, `url(${staticFile(fonts.quranFile)})`, { unicodeRange: invertRange(fonts.fallbackRange) }),
        new FontFace(fonts.quranFamily, `url(${staticFile(fonts.fallbackQuranFile)})`, { unicodeRange: fonts.fallbackRange }),
      ]
      : [new FontFace(fonts.quranFamily, `url(${staticFile(fonts.quranFile)})`)];
    if (fonts.uiFamily !== fonts.quranFamily) faces.push(new FontFace(fonts.uiFamily, `url(${staticFile(fonts.uiFile)})`));
    Promise.all(faces.map((f) => f.load()))
      .then((loaded) => { loaded.forEach((f) => document.fonts.add(f)); setReady(true); continueRender(handle); })
      .catch((e) => { console.error(e); setReady(true); continueRender(handle); });
  }, [fonts, handle]);
  return ready;
}

function sizeFor(text: string) {
  const letters = (text.match(/[ء-يٱ-ۓ]/g) || []).length;
  if (letters <= 10) return 118;
  if (letters <= 16) return 104;
  if (letters <= 24) return 92;
  if (letters <= 32) return 82;
  return 74;
}

const Phrase: React.FC<{ text: string; from: number; to: number; color: string; halo: string; family: string; isLast: boolean }> = ({ text, from, to, color, halo, family, isLast }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  if (t < from - 0.01 || t > to + 0.6) return null;
  const inP = interpolate(t, [from, from + 0.6], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
  const outP = isLast ? 0 : interpolate(t, [to - 0.35, to + 0.05], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.in(Easing.quad) });
  const opacity = inP * (1 - outP);
  const blur = (1 - inP) * 12 + outP * 8;
  const y = (1 - inP) * 16 - outP * 10;
  return (
    <div style={{
      position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
      opacity, filter: `blur(${blur}px)`, transform: `translateY(${y}px)`,
    }}>
      <div dir="rtl" style={{
        fontFamily: family, fontSize: sizeFor(text), lineHeight: 1.95, color, textAlign: 'center',
        textShadow: `0 0 26px ${halo}`, maxWidth: '100%', wordSpacing: '0.06em',
      }}>{text}</div>
    </div>
  );
};

export const Ayah: React.FC<AyahProps> = (props) => {
  const fontsReady = useFonts(props.fonts);
  if (props.theme === 'wasl') {
    return (
      <AbsoluteFill>
        <WaslTheme props={props} fontsReady={fontsReady} still={props.still} />
        {props.audio && !props.still && <Audio src={staticFile(props.audio)} />}
      </AbsoluteFill>
    );
  }
  return <MistTheme {...props} />;
};

const MistTheme: React.FC<AyahProps> = (props) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames, width, height } = useVideoConfig();
  const t = frame / fps;
  const palette = PALETTES.find((p) => p.id === props.paletteId) ?? PALETTES[0];
  const sz = SAFE_ZONES[props.safeZone] ?? SAFE_ZONES.universal;
  const halo = palette.tone === 'light' ? 'rgba(255,250,240,0.35)' : 'rgba(0,0,0,0.35)';

  const fadeIn = interpolate(frame, [0, 10], [1, 0], { extrapolateRight: 'clamp' });
  const fadeOut = interpolate(frame, [durationInFrames - Math.round(props.options.tailSeconds * fps), durationInFrames - 1], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const textBox: React.CSSProperties = { position: 'absolute', left: sz.left + 20, right: sz.right + 20, top: sz.top + 120, height: (height - sz.top - sz.bottom) * 0.62 };
  const labelTop = sz.top + 120 + (height - sz.top - sz.bottom) * 0.62 + 10;
  const ui = props.fonts.uiFamily;
  const progress = (props.ayah.index + 1) / props.totalAyahs;

  return (
    <AbsoluteFill style={{ backgroundColor: palette.skyMid }}>
      <Background bg={props.background} palette={palette} />
      <Vignette strength={palette.tone === 'light' ? 0.22 : 0.4} />
      <Grain />

      {/* watermark */}
      <div dir="rtl" style={{ position: 'absolute', top: sz.top + 10, right: sz.right - 40, fontFamily: ui, fontSize: 40, color: palette.label, opacity: 0.8, textShadow: palette.tone === 'light' ? '0 0 14px rgba(255,255,255,0.5)' : '0 1px 12px rgba(0,0,0,0.3)' }}>
        {props.brand.watermark}
      </div>

      {/* Quran text */}
      <div style={textBox}>
        {props.basmalah && (
          <Phrase text={BASMALAH} from={0} to={props.basmalah.to} color={palette.ink} halo={halo} family={props.fonts.quranFamily} isLast={false} />
        )}
        {props.timeline.map((seg, k) => (
          <Phrase key={k} text={props.ayah.phrases[seg.phrase].map((i) => props.ayah.display[i]).join(' ')}
            from={seg.from} to={seg.to} color={palette.ink} halo={halo} family={props.fonts.quranFamily}
            isLast={k === props.timeline.length - 1} />
        ))}
      </div>

      {/* labels: surah + ayah, reciter */}
      <div dir="rtl" style={{ position: 'absolute', top: labelTop, left: 0, right: 0, textAlign: 'center', fontFamily: ui, color: palette.label, textShadow: palette.tone === 'light' ? '0 0 18px rgba(255,255,255,0.55)' : '0 1px 14px rgba(0,0,0,0.35)' }}>
        <div style={{ fontSize: 46, opacity: 0.95 }}>
          سُورَةُ {props.ayah.surahName}{props.options.showAyahNumber ? `  \u06DD${toArabicDigits(props.ayah.ayah)}` : ''}
        </div>
        <div style={{ fontSize: 38, opacity: 0.8, marginTop: 18 }}>{props.reciterName}</div>
      </div>

      {/* khatma progress */}
      {props.options.showProgress && (
        <div dir="rtl" style={{ position: 'absolute', bottom: sz.bottom + 10, left: width * 0.22, right: width * 0.22, fontFamily: ui, color: palette.tone === 'light' ? palette.ink : palette.label, opacity: 0.55, textAlign: 'center' }}>
          <div style={{ fontSize: 28, marginBottom: 14 }}>الجزء {toArabicDigits(props.ayah.juz)}{'\u2003'}الصفحة {toArabicDigits(props.ayah.page)}</div>
          <div style={{ height: 3, background: palette.tone === 'light' ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.22)', borderRadius: 2, overflow: 'hidden' }}>
            <div style={{ width: `${progress * 100}%`, height: '100%', background: 'currentColor', marginLeft: 'auto' }} />
          </div>
        </div>
      )}

      <AbsoluteFill style={{ backgroundColor: '#000', opacity: Math.max(fadeIn * 0.85, fadeOut) }} />
      {props.audio && <Audio src={staticFile(props.audio)} />}
    </AbsoluteFill>
  );
};
