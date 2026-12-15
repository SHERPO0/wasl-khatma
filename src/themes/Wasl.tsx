import React, { useMemo } from 'react';
import { AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { PALETTES, SAFE_ZONES, toArabicDigits } from '../theme';
import { justifyLine, shapeLine } from '../kashida';
import { Background, FogDrift, Grain, Vignette } from '../components/Layers';
import type { AyahProps } from '../Ayah';

// "wasl" — the brand's paper look (from the original Facebook posts), now in motion:
// basmala header in Thulth, the ayah writes itself line by line in sync with the recitation,
// lines justified with kashida like a calligrapher's page, the wasl mark as a faint seal.
export const WASL_INKS = {
  paper: { bg: '#EEEBEA', ink: '#0E0D0C', soft: 'rgba(14,13,12,0.55)', seal: 0.13, grain: 0.07 },
  night: { bg: '#141312', ink: '#EEEAE4', soft: 'rgba(238,234,228,0.55)', seal: 0.16, grain: 0.1 },
};

type Line = { text: string; from: number; to: number; page: number; idx?: number[]; ws?: number };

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
  // surah + reciter are pinned just above the wasl mark (same place in every clip)
  const logoTop = height - sz.bottom - (portrait ? 30 : 10) - 56;
  const labelsTop = logoTop - (portrait ? 150 : 128);
  const areaH = Math.min(areaBottom, labelsTop - (portrait ? 70 : 50)) - areaTop;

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
    const measure = (s: string) => measureAt(s, size);
    // each page is its own justified block: its lines meet the edge of its longest line (a touch wider,
    // so that line too carries a kashida) — like the lines of a written page
    const natural = phrases.map((w) => measure(w.join(' ')));
    const pageTarget = (pg: number) => Math.min(textWidth, Math.max(...natural.filter((_, k) => Math.floor(k / perPage) === pg)) * 1.06);
    const lines: Line[] = phrases.map((w, k) => {
      const sh = shapeLine(w, pageTarget(Math.floor(k / perPage)), measure);
      return {
        text: sh.text, ws: sh.wordSpacing,
        from: props.timeline[k]?.from ?? 0,
        to: props.timeline[k]?.to ?? props.end,
        page: Math.floor(k / perPage),
        idx: props.ayah.phrases[k],
      };
    });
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
  const refTop = still && !plate ? Math.min(blockTop + blockH + (portrait ? 50 : 40), logoTop - 90) : labelsTop;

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
  const HOOK = 1.1;
  const hk = still || !props.hook ? 1 : interpolate(t, [0, HOOK], [0, 1], { extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
  const sweep = still || !props.hook ? -1 : interpolate(t, [0.05, 1.25], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.sin) });

  return (
    <AbsoluteFill style={{ backgroundColor: ink.bg }}>
      {plate && (
        <AbsoluteFill style={{ transform: `scale(${plateScale + (1 - hk) * 0.09})`, transformOrigin: `50% ${(bg.horizon as number) * 100}%`, filter: hk < 1 ? `blur(${(1 - hk) * 9}px) brightness(${1 + (1 - hk) * 0.22})` : undefined }}>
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

        {/* ayah: every word writes itself right-to-left exactly while the sheikh recites it (quran-align word timings) */}
        <div style={{ opacity: (1 - pageOut) * (1 - textOut), filter: `blur(${pageOut * 5 + textOut * 4}px)`, transform: `translateY(${-pageOut * 14}px)` }}>
          {pageLines.map((l, k) => {
            const words = l.text.split(' ');
            const timed = !still && props.words && l.idx && l.idx.length === words.length;
            const lineStyle: React.CSSProperties = {
              position: 'absolute', left: 0, right: 0, top: pageTop + k * lineH, height: lineH,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontFamily: qf, fontSize: size, color: ink.ink, whiteSpace: 'pre', lineHeight: 1, textShadow: textHalo, wordSpacing: l.ws || 0,
            };
            if (!timed) {
              const dur = Math.min(1.4, Math.max(0.6, (l.to - l.from) * 0.5));
              const p = still ? 1 : interpolate(t, [l.from - 0.05, l.from + dur], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.sin) });
              if (p <= 0) return null;
              const edge = p * 130 - 15;
              const mask = `linear-gradient(to left, #000 ${edge}%, transparent ${edge + 15}%)`;
              return <div key={`${current}-${k}`} dir="rtl" style={{ ...lineStyle, WebkitMaskImage: p < 1 ? mask : undefined, maskImage: p < 1 ? mask : undefined }}>{l.text}</div>;
            }
            return (
              <div key={`${current}-${k}`} dir="rtl" style={lineStyle}>
                {words.map((w, j) => {
                  const [a, b] = props.words![l.idx![j]];
                  // the word is drawn across the time it is recited: letter after letter, right to left
                  const p = interpolate(t, [a - 0.03, Math.max(a + 0.2, b)], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
                  // padding is ~0.35em on each side: map the pen from the glyphs' right edge to their left edge
                  const edge = 12 + p * 88 - 14; // soft pen edge
                  const mask = `linear-gradient(to left, #000 ${Math.max(0, edge)}%, transparent ${edge + 14}%)`;
                  return (
                    <React.Fragment key={j}>
                      {j > 0 ? ' ' : ''}
                      <span style={{
                        // the box is padded well past the glyphs so harakat above/below and letter tails are never cut by the mask
                        display: 'inline-block', padding: '0.75em 0.35em', margin: '-0.75em -0.35em',
                        visibility: p <= 0 ? 'hidden' : 'visible', WebkitMaskImage: p < 1 ? mask : undefined, maskImage: p < 1 ? mask : undefined,
                      }}>{w}</span>
                    </React.Fragment>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/* reference + reciter, the original "يوسف : ﴿١٠١﴾" signature */}
        <div dir="rtl" style={{ position: 'absolute', top: refTop, left: 0, right: 0, textAlign: 'center', fontFamily: props.fonts.uiFamily, color: labelColor, textShadow: labelShadow, opacity: still || plate ? 1 : interpolate(t, [0.4, 1.2], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }), height: 140 }}>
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
      {props.hook && !still && hk < 1 && (
        <>
          <AbsoluteFill style={{ background: 'radial-gradient(ellipse 70% 55% at 50% 42%, rgba(255,250,240,0.9), rgba(255,250,240,0) 70%)', mixBlendMode: 'screen', opacity: (1 - hk) * 0.55, pointerEvents: 'none' }} />
          <AbsoluteFill style={{ background: `linear-gradient(115deg, rgba(255,255,255,0) ${sweep * 160 - 60}%, rgba(255,248,232,0.38) ${sweep * 160 - 40}%, rgba(255,255,255,0) ${sweep * 160 - 20}%)`, mixBlendMode: 'screen', pointerEvents: 'none' }} />
        </>
      )}
      <Grain opacity={ink.grain} />
      {!plate && <AbsoluteFill style={{ backgroundColor: scenic ? '#000' : ink.bg, opacity: still ? 0 : Math.max(interpolate(frame, [0, 8], [1, 0], { extrapolateRight: 'clamp' }), endFade) }} />}
    </AbsoluteFill>
  );
};
