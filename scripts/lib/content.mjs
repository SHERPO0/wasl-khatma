// Per-ayah render props and per-platform captions.
import fs from 'node:fs';
import { toArabicDigits } from './quran.mjs';

const PALETTE_IDS = ['dawn', 'mist', 'lilac', 'verdant', 'dusk', 'storm', 'night'];
const LIGHT = ['dawn', 'mist', 'lilac', 'verdant'];
const DARK = ['dusk', 'storm', 'night'];

function hash(str) {
  let h = 2166136261;
  for (const ch of str) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function loadLibrary() {
  const f = 'public/backgrounds/library.json';
  if (!fs.existsSync(f)) return [];
  return JSON.parse(fs.readFileSync(f, 'utf8')).filter((x) => x.enabled !== false);
}

/** Palette per surah (consistent mood inside a surah); light palettes weighted 2:1 like the reference. */
export function paletteFor(ayah) {
  const weighted = [...LIGHT, ...LIGHT, ...DARK];
  return weighted[hash(`surah-${ayah.surah}`) % weighted.length];
}

export function backgroundFor(ayah) {
  const lib = loadLibrary();
  const paletteId = paletteFor(ayah);
  const plates = lib.filter((x) => x.palette === paletteId);
  if (!plates.length) return { background: { type: 'procedural', seed: hash(ayah.key) % 100000 }, paletteId };
  // one painting per run of 20 ayat: consecutive ayat share the scene (calm, continuous), long surahs still vary
  const plate = plates[(Math.floor((ayah.ayah - 1) / 20) + hash(`s${ayah.surah}`)) % plates.length];
  return {
    background: { type: plate.type || 'image', src: `backgrounds/${plate.file}`, horizon: plate.horizon ?? 0.75, tone: plate.tone || 'light' },
    paletteId,
  };
}

export function buildProps(ayah, timing, audioFile, cfg, totalAyahs) {
  const theme = cfg.visual.theme || 'mist';
  const { background, paletteId } = theme === 'wasl' && cfg.visual.waslBackground === 'paper'
    ? { background: { type: 'none' }, paletteId: cfg.visual.waslInk || 'paper' }
    : backgroundFor(ayah);
  return {
    ayah: { key: ayah.key, surah: ayah.surah, ayah: ayah.ayah, surahName: ayah.surahName, page: ayah.page, juz: ayah.juz, index: ayah.index, display: ayah.display, phrases: ayah.phrases },
    timeline: timing.timeline,
    basmalah: timing.basmalah,
    end: timing.end,
    audio: audioFile,
    paletteId,
    background,
    brand: { watermark: cfg.brand.watermark },
    reciterName: cfg.reciter.nameOnScreen,
    safeZone: 'universal',
    fonts: { ...cfg.visual.font },
    options: { showAyahNumber: cfg.visual.showAyahNumber, showProgress: cfg.visual.showProgress !== false, tailSeconds: cfg.visual.tailSeconds },
    totalAyahs,
    theme,
  };
}

const stripTashkeel = (s) => s.replace(/[ؐ-ًؚ-ٰٟۖ-ࣰۭ-ࣿ]/g, '').replace(/ٱ/g, 'ا');

export function captions(ayah, cfg) {
  const text = ayah.display.join(' ');
  const surahPlain = stripTashkeel(ayah.surahName);
  const tags = [...cfg.captions.hashtags, `#سورة_${surahPlain.replace(/\s+/g, '_')}`].join(' ');
  const meta = `سورة ${surahPlain} · الآية ${toArabicDigits(ayah.ayah)}\nالجزء ${toArabicDigits(ayah.juz)} · الصفحة ${toArabicDigits(ayah.page)} · ${cfg.reciter.nameOnScreen.replace(/\.$/, '')}`;
  const full = `﴿${text}﴾\n\n${meta}${cfg.captions.footer ? `\n\n${cfg.captions.footer}` : ''}\n\n${tags}`;
  const head = stripTashkeel(ayah.words.slice(0, 8).join(' '));
  let ytTitle = `${head} | سورة ${surahPlain} ${toArabicDigits(ayah.ayah)}`;
  if (ytTitle.length > 95) ytTitle = `${head.slice(0, 60)}… | سورة ${surahPlain} ${toArabicDigits(ayah.ayah)}`;
  return { full, ytTitle: `${ytTitle} #shorts`.slice(0, 100), ytDescription: full, tags: ['قرآن', 'القرآن الكريم', 'ختمة', surahPlain] };
}
