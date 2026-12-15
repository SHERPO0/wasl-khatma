import React, { useMemo } from 'react';
import { AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { PALETTES, SAFE_ZONES, toArabicDigits } from '../theme';
import { justifyLine } from '../kashida';
import { Background, FogDrift, Grain, Vignette } from '../components/Layers';
import type { AyahProps } from '../Ayah';

// "wasl" — the brand's paper look (from the original Facebook posts), now in motion:
// basmala header in Thulth, the ayah writes itself line by line in sync with the recitation,
// lines justified with kashida like a calligrapher's page, the wasl mark as a faint seal.
export const WASL_INKS = {
  paper: { bg: '#EEEBEA', ink: '#0E0D0C', soft: 'rgba(14,13,12,0.55)', seal: 0.13, grain: 0.07 },
  night: { bg: '#141312', ink: '#EEEAE4', soft: 'rgba(238,234,228,0.55)', seal: 0.16, grain: 0.1 },
};

type Line = { text: string; from: number; to: number; page: number };

const stripTashkeel = (s: string) => s.replace(/[ؐ-ًؚ-ٰٟۖ-ۭ]/g, '');

const Mask: React.FC<{ src: string; color: string; style: React.CSSProperties }> = ({ src, color, style }) => (
  <div style={{ ...style, backgroundColor: color, WebkitMaskImage: `url(${staticFile(src)})`, maskImage: `url(${staticFile(src)})`, WebkitMaskSize: 'contain', maskSize: 'contain', WebkitMaskRepeat: 'no-repeat', maskRepeat: 'no-repeat', WebkitMaskPosition: 'center', maskPosition: 'center' }} />
);

export const WaslTheme: React.FC<{ props: AyahProps; fontsReady: boolean; still?: boolean }> = ({ props, fontsReady, still }) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const t = still ? 1e9 : frame / fps;
  // three looks: brand paper · procedural mist · painted plate (the first direction, with real paintings)
  const bg = props.background;
  const plate = (bg.type === 'image' || bg.type === 'video') && typeof bg.horizon === 'number';
  const scenic = bg.type !== 'none';
  const pal = PALETTES.find((p) => p.id === props.paletteId) ?? PALETTES[0];
  const plateTone = plate ? (bg.tone ?? 'light') : pal.tone;
  const ink = plate
    ? (plateTone === 'light'
      ? { bg: pal.skyMid, ink: '#17140F', soft: 'rgba(23,20,15,0.62)', seal: 0.2, grain: 0.08 }
      : { bg: pal.skyMid, ink: '#F5F0E7', soft: 'rgba(245,240,231,0.68)', seal: 0.22, grain: 0.09 })
    : scenic
      ? { bg: pal.skyMid, ink: pal.ink, soft: 'rgba(246,241,231,0.8)', seal: pal.tone === 'light' ? 0.22 : 0.2, grain: 0.09 }
      : props.paletteId === 'night' ? WASL_INKS.night : WASL_INKS.paper;
  const labelColor = plate ? ink.ink : scenic ? '#F4EFE6' : ink.ink;
  const halo = plateTone === 'light' ? 'rgba(255,251,244,0.55)' : 'rgba(0,0,0,0.5)';
  const labelShadow = plate ? `0 0 18px ${halo}` : scenic ? '0 1px 16px rgba(0,0,0,0.4)' : 'none';
  const textHalo = scenic ? `0 0 34px ${halo}` : 'none';
  const portrait = height / width > 1.5;
  const sz = portrait ? SAFE_ZONES[props.safeZone] ?? SAFE_ZONES.universal : { top: 90, bottom: 80, left: 90, right: 90 };
  const qf = props.fonts.quranFamily;

  // ---- layout: font size fitted to the widest screen-phrase, pages of N lines
  const textWidth = width - sz.left - sz.right - (portrait ? 40 : 60);
  const basW = portrait ? 640 : 560;
  const basH = Math.round(basW * 0.274);
  const basTop = sz.top + (portrait ? 50 : 20);
  const areaTop = basTop + basH + (portrait ? 110 : 80);
  // scenic: labels sit on the tree line (like the reference), the ayah in the sky above it
  const scenicRef = Math.round(height * (portrait ? 0.605 : 0.83));
  const horizonY = plate ? Math.round(height * (bg.horizon as number)) : scenicRef;
  const areaBottom = plate
    ? Math.min(horizonY - (portrait ? 210 : 130), height - sz.bottom - 260)
    : scenic ? scenicRef - (portrait ? 70 : 60) : height - sz.bottom - (portrait ? 110 : 90) - (portrait ? 170 : 150);
  const areaH = areaBottom - areaTop;

  const layout = useMemo(() => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    const phrases = props.ayah.phrases.map((p) => p.map((i) => props.ayah.display[i]));
    const measureAt = (s: string, px: number) => { ctx.font = `${px}px ${qf}`; return ctx.measureText(s).width; };
    const widest = Math.max(...phrases.map((w) => measureAt(w.join(' '), 100)));
    if (still) {
      // poster: reflow the whole ayah into a justified block, like a calligrapher's page
      const words = props.ayah.display;
      for (let px = portrait ? 92 : 84; px >= 26; px -= 2) {
        const m = (s: string) => measureAt(s, px);
        const rows: string[][] = [[]];
        for (const w of words) {
          const row = rows[rows.length - 1];
          if (row.length && m([...row, w].join(' ')) > textWidth) rows.push([w]); else row.push(w);
        }
        const lh = px * 1.95;
        if (rows.length * lh <= areaH || px <= 26) {
          const lines: Line[] = rows.map((r, k) => ({ text: k < rows.length - 1 ? justifyLine(r, textWidth, m) : r.join(' '), from: 0, to: 0, page: 0 }));
          return { size: px, lineH: lh, perPage: rows.length, lines, pages: 1 };
        }
      }
    }
    const size = Math.max(52, Math.min(portrait ? 92 : 96, Math.floor((textWidth / widest) * 100)));
    const lineH = size * 1.95;
    const perPage = Math.max(1, Math.floor(areaH / lineH));
    const blockW = Math.min(textWidth, Math.max(...phrases.map((w) => measureAt(w.join(' '), size))));
    const measure = (s: string) => measureAt(s, size);
    const lines: Line[] = phrases.map((w, k) => ({
      text: justifyLine(w, blockW, measure),
      from: props.timeline[k]?.from ?? 0,
      to: props.timeline[k]?.to ?? props.end,
      page: Math.floor(k / perPage),
    }));
    return { size, lineH, perPage, lines, pages: Math.ceil(lines.length / perPage) };
    // fontsReady: re-measure once the real font is loaded
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.ayah.key, fontsReady, width, height, still]);

  const { lines, lineH, size } = layout;
  const current = still ? 0 : Math.max(0, ...lines.filter((l) => t >= l.from - 0.01).map((l) => l.page));
  const pageLines = lines.filter((l) => l.page === current);
  const nextPageStart = lines.find((l) => l.page === current + 1)?.from ?? Infinity;
  const pageOut = still || !Number.isFinite(nextPageStart) ? 0 : interpolate(t, [nextPageStart - 0.45, nextPageStart - 0.02], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const blockH = Math.min(layout.perPage, lines.length) * lineH;
  const blockTop = areaTop + (areaH - blockH) / 2;
  const pageTop = blockTop + (blockH - pageLines.length * lineH) / 2;
  const logoTop = height - sz.bottom - (portrait ? 30 : 10) - 56;
  const refTop = plate
    ? Math.min(blockTop + blockH + (portrait ? 46 : 36), horizonY - (portrait ? 140 : 95), logoTop - 140)
    : scenic ? scenicRef : Math.min(blockTop + blockH + (portrait ? 50 : 40), logoTop - (still ? 90 : 140));

  // ---- header: basmala (not for at-Tawbah, not when the ayah is the basmala itself)
  const showBasmalaHeader = props.ayah.surah !== 9 && props.ayah.key !== '1:1';
  const headerReveal = still ? 1 : props.basmalah
    ? interpolate(t, [0.1, Math.max(0.8, props.basmalah.to * 0.8)], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.sin) })
    : plate ? 1 : interpolate(t, [0, 0.9], [0, 1], { extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });

  const endFade = still ? 0 : interpolate(frame, [durationInFrames - Math.round(props.options.tailSeconds * fps), durationInFrames - 1], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const sway = Math.sin((Math.PI * frame) / Math.max(1, durationInFrames)); // 0 → 1 → 0
  const breathe = still ? 1 : plate ? 1 : interpolate(frame, [0, Math.max(1, durationInFrames)], [1, 1.025]);
  const plateScale = still ? 1.02 : 1.02 + 0.035 * sway;
  // ayah text leaves gently at the very end; the scene stays (no dip to black)
  const textOut = still || !plate ? 0 : interpolate(frame, [durationInFrames - Math.round(props.options.tailSeconds * fps), durationInFrames - 1], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const surahPlain = stripTashkeel(props.ayah.surahName);

  return (
    <AbsoluteFill style={{ backgroundColor: ink.bg }}>
      {plate && (
        <AbsoluteFill style={{ transform: `scale(${plateScale})`, transformOrigin: `50% ${(bg.horizon as number) * 100}%` }}>
          <Img src={staticFile((bg as { src: string }).src)} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: portrait ? 'center' : 'center 70%' }} />
        </AbsoluteFill>
      )}
      {plate && <FogDrift y={horizonY + (portrait ? 70 : 40)} tone={plateTone} />}
      {scenic && !plate && <Background bg={props.background} palette={pal} objectPosition={portrait ? 'center' : 'center top'} />}
      {scenic && <Vignette strength={plateTone === 'light' ? 0.16 : 0.32} />}
      <AbsoluteFill style={{ transform: `scale(${breathe})` }}>
        {showBasmalaHeader && (
          <Mask src="brand/basmala.png" color={ink.ink} style={{
            position: 'absolute', top: basTop, left: '50%', width: basW, height: basH,
            transform: 'translateX(-50%)', clipPath: `inset(0 0 0 ${(1 - headerReveal) * 100}%)`, opacity: 0.2 + 0.8 * headerReveal,
          }} />
        )}

        {/* ayah: lines write themselves right-to-left as the reciter reaches them */}
        <div style={{ opacity: (1 - pageOut) * (1 - textOut), filter: `blur(${pageOut * 5 + textOut * 4}px)`, transform: `translateY(${-pageOut * 14}px)` }}>
          {pageLines.map((l, k) => {
            const dur = Math.min(1.4, Math.max(0.6, (l.to - l.from) * 0.5));
            const p = still ? 1 : interpolate(t, [l.from - 0.05, l.from + dur], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.sin) });
            if (p <= 0) return null;
            const edge = p * 130 - 15; // feathered reveal from the right, 15% soft edge
            const mask = `linear-gradient(to left, #000 ${edge}%, transparent ${edge + 15}%)`;
            return (
              <div key={`${current}-${k}`} dir="rtl" style={{
                position: 'absolute', left: 0, right: 0, top: pageTop + k * lineH, height: lineH,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontFamily: qf, fontSize: size, color: ink.ink, whiteSpace: 'nowrap', lineHeight: 1, textShadow: textHalo,
                WebkitMaskImage: p < 1 ? mask : undefined, maskImage: p < 1 ? mask : undefined,
                opacity: 0.35 + 0.65 * Math.min(1, p * 1.6), transform: `translateY(${(1 - p) * 6}px)`,
              }}>{l.text}</div>
            );
          })}
        </div>

        {/* reference + reciter, the original "يوسف : ﴿١٠١﴾" signature */}
        <div dir="rtl" style={{ position: 'absolute', top: refTop, left: 0, right: 0, textAlign: 'center', fontFamily: props.fonts.uiFamily, color: labelColor, textShadow: labelShadow, opacity: still || plate ? 1 : interpolate(t, [0.4, 1.2], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) }}>
          <div style={{ fontSize: 40 }}>
            {surahPlain}{' '}<span style={{ fontFamily: qf, fontSize: 52 }}>{`۝${toArabicDigits(props.ayah.ayah)}`}</span>
          </div>
          {props.reciterName && !still && <div style={{ fontSize: 30, color: plate ? ink.soft : scenic ? labelColor : ink.soft, opacity: scenic && !plate ? 0.85 : 1, marginTop: 14 }}>{props.reciterName}</div>}
        </div>

        <Mask src="brand/logo.png" color={scenic && !portrait ? labelColor : ink.ink} style={{ position: 'absolute', bottom: portrait ? sz.bottom + 30 : 34, left: '50%', width: 190, height: 56, transform: 'translateX(-50%)', opacity: scenic && !portrait ? 0.55 : ink.seal }} />
      </AbsoluteFill>

      {props.options.showProgress && !still && (
        <div style={{ position: 'absolute', bottom: sz.bottom - 6, left: width * 0.3, right: width * 0.3, height: 2, background: ink.soft, opacity: 0.25 }}>
          <div style={{ width: `${((props.ayah.index + 1) / props.totalAyahs) * 100}%`, height: '100%', background: ink.ink, marginLeft: 'auto' }} />
        </div>
      )}
      <Grain opacity={ink.grain} />
      {!plate && <AbsoluteFill style={{ backgroundColor: scenic ? '#000' : ink.bg, opacity: still ? 0 : Math.max(interpolate(frame, [0, 8], [1, 0], { extrapolateRight: 'clamp' }), endFade) }} />}
    </AbsoluteFill>
  );
};
