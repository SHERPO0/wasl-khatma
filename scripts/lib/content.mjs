// Per-ayah render props and per-platform captions.
import fs from 'node:fs';
import { breakCost, toArabicDigits } from './quran.mjs';
import { buildPassages } from './passages.mjs';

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

let passageStarts;
function isPassageStart(ayah, cfg) {
  if (!passageStarts) {
    const all = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
    passageStarts = new Set(buildPassages(all, cfg.passages || {}).map((p) => p.from));
  }
  return passageStarts.has(ayah.index);
}

export function buildProps(ayah, timing, audioFile, cfg, totalAyahs) {
  const theme = cfg.visual.theme || 'mist';
  const { background, paletteId } = theme === 'wasl' && cfg.visual.waslBackground === 'paper'
    ? { background: { type: 'none' }, paletteId: cfg.visual.waslInk || 'paper' }
    : backgroundFor(ayah);
  return {
    ayah: { key: ayah.key, surah: ayah.surah, ayah: ayah.ayah, surahName: ayah.surahName, page: ayah.page, juz: ayah.juz, index: ayah.index, display: ayah.display, phrases: ayah.phrases },
    timeline: timing.timeline,
    words: timing.words,
    hook: cfg.visual.hook !== false && isPassageStart(ayah, cfg),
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

// ── Words outside the video ─────────────────────────────────────────────────────────────────────────
// Captions and titles use today's spelling (ayah.plain, Tanzil): it shows correctly on every phone and is what people search for.
const bare = (s) => s.replace(/[\u064B-\u0653\u0670]/g, '');
const stripTashkeel = (s) => bare(s).replace(/ٱ/g, 'ا').replace(/[\u06D6-\u06ED\u08F0-\u08FF]/g, '');
const ayahText = (a) => a.plain.filter(Boolean).join(' ');
const STOP_SIGN = /[\u06D6-\u06D8\u06DA\u06DB]$/; // where the mushaf lets the reader stop

/**
 * The opening words of a post, cut only where the meaning allows: at the end of an ayah or at a stop sign, as many as fit.
 * If neither comes soon enough, where a line would break best, with «…» so it never reads as a finished sentence — and never
 * inside a negation or a quoted claim («لا تقربوا الصلاة…» ، «وقالت اليهود…»): then the title is just the surah and its reciter.
 */
const OPEN = /(^| )[وف]?(لا|ما|لم|لن|ليس|ليسوا|لست|لستم|ألا|لولا|قالوا|قالت|يقولون|تقولون|زعم|زعمتم|كفر|اتخذ) /;
export function headline(list, fromWord = 0, max = 50) {
  let text = '', full = '';
  const cuts = []; // [cost, text]
  for (const [n, a] of list.entries()) {
    for (let i = n ? 0 : fromWord; i < a.plain.length; i++) {
      if (a.plain[i]) text = `${text} ${bare(a.plain[i])}`.trim();
      if (text.length > max) {
        if (full.length >= 8) return full;
        const best = cuts.sort((x, y) => x[0] - y[0] || y[1].length - x[1].length)[0];
        return best && best[0] < 0.7 ? `${best[1]}…` : '';
      }
      if (i === a.plain.length - 1 || STOP_SIGN.test(a.display[i])) full = text;
      else if (text.length >= 16 && !OPEN.test(`${text} `)) cuts.push([breakCost(a.words, i), text]);
    }
  }
  return full;
}

// First line of every caption: a short, calm hook (rotates so posts don't repeat the same words).
export function leadLine(first, cfg) {
  const lines = cfg.captions.leadLines || [];
  return lines.length ? lines[first.index % lines.length] : '';
}

/** «سورة البقرة ٤–٥» */
export function rangeLabel(list) {
  const first = list[0], last = list.at(-1);
  const name = (a) => stripTashkeel(a.surahName);
  if (first.surah !== last.surah) return `سورة ${name(first)} ${toArabicDigits(first.ayah)} – سورة ${name(last)} ${toArabicDigits(last.ayah)}`;
  if (first.ayah === 1 && last.ayah === last.surahAyahCount) return `سورة ${name(first)} كاملة`;
  return `سورة ${name(first)} ${toArabicDigits(first.ayah)}${last === first ? '' : `–${toArabicDigits(last.ayah)}`}`;
}

const MAX_TAGS = 5; // Instagram and TikTok (and Buffer for them) refuse a post with more
/**
 * Caption, title and tags of one post.
 * reciter: his short name (المنشاوي) · fromWord: first word heard, when the video starts inside a long ayah · part / parts: of that ayah
 */
export function chunkCaptions(list, cfg, { reciter = null, fromWord = 0, part = 0, parts = 0 } = {}) {
  const first = list[0];
  const piece = parts ? ` (${toArabicDigits(part + 1)}/${toArabicDigits(parts)})` : '';
  const range = `${rangeLabel(list)}${piece}`;
  const body = list.length === 1 && !parts ? `﴿${ayahText(first)}﴾` : list.map((a) => `${ayahText(a)} ﴿${toArabicDigits(a.ayah)}﴾`).join(' ');
  const surahs = [...new Set(list.map((a) => stripTashkeel(a.surahName)))];
  const voice = reciter ? `بصوت الشيخ ${reciter}` : cfg.reciter.nameOnScreen.replace(/\.$/, '');
  const lead = leadLine(first, cfg);
  const own = [`#سورة_${surahs[0].replace(/\s+/g, '_')}`, ...(reciter ? [`#${reciter.replace(/\s+/g, '_')}`] : [])];
  const tags = [...cfg.captions.hashtags.slice(0, MAX_TAGS - own.length), ...own].join(' ');
  const full = [lead, body, `${range}\nالجزء ${toArabicDigits(first.juz)} · ${voice}`, cfg.captions.footer, tags].filter(Boolean).join('\n\n');
  const head = headline(list, fromWord);
  const who = reciter ? ` | ${reciter}` : '';
  const ytTitle = [head && `${head} | ${range}${who} #shorts`, head && `${head} | ${range} #shorts`, `${range}${who} | تلاوة تريح القلب #shorts`].find((t) => t && t.length <= 100);
  return { full, ytTitle, ytDescription: full, tags: ['قرآن', 'القرآن الكريم', 'ختمة', ...surahs, ...(reciter ? [reciter] : [])] };
}
export const captions = (ayah, cfg, opts) => chunkCaptions([ayah], cfg, opts);
