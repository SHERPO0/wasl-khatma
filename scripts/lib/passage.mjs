// One video per passage («wasl player» design): joins the ayat's audio into one track and lays the ayat out on it.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildClipAudio, probeDuration } from './audio.mjs';
import { buildTimeline } from './timing.mjs';

const BASMALA = ['بِسۡمِ', 'ٱللَّهِ', 'ٱلرَّحۡمَٰنِ', 'ٱلرَّحِيمِ'];
const strip = (s) => s.replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF]/g, '').replace(/ٱ/g, 'ا');
const letters = (w) => strip(w).replace(/[^\u0621-\u064A]/g, '').length || 1;

/** spreads [0, dur] over words by letter mass (only for the basmala before a surah's first ayah) */
function spread(words, dur) {
  const total = words.reduce((s, w) => s + letters(w) + 1.5, 0);
  let c = 0.1;
  const span = dur - 0.25;
  return words.map((w) => { const d = ((letters(w) + 1.5) / total) * span; const r = [c, c + d]; c += d; return r; });
}

/**
 * ayahList: ayah records (data/build/ayahs.json) in recitation order.
 * Returns props for the «Passage» composition; the joined audio lands in public/audio/<name>.m4a
 */
export async function buildPassageProps(ayahList, cfg, { name = 'passage' } = {}) {
  const clips = [];
  for (const ayah of ayahList) {
    const audio = await buildClipAudio(ayah, cfg);
    const timing = buildTimeline(ayah, audio, cfg);
    clips.push({ ayah, audio, timing });
  }
  // one track: concat the clips (each already 48 kHz AAC from buildClipAudio)
  const out = path.join('public/audio', `${name}.m4a`);
  const inputs = clips.flatMap((c) => ['-i', path.join('public', c.audio.file)]);
  const filter = clips.map((_, i) => `[${i}:a]`).join('') + `concat=n=${clips.length}:v=0:a=1[a]`;
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...inputs, '-filter_complex', filter, '-map', '[a]', '-c:a', 'aac', '-b:a', '192k', out]);
  for (const c of clips) fs.rmSync(path.join('public', c.audio.file), { force: true });

  const ayat = [];
  let t = 0;
  for (const { ayah, audio, timing } of clips) {
    const b = audio.basmalahEnd || 0;
    if (b > 0) ayat.push({ key: `basmala-${ayah.surah}`, ayah: ayah.ayah, start: t, end: t + b, display: BASMALA, phrases: [[0, 1, 2, 3]], words: spread(BASMALA, b) });
    ayat.push({
      key: ayah.key, ayah: ayah.ayah, start: t + b, end: t + audio.duration,
      display: ayah.display, phrases: ayah.phrases,
      words: timing.words.map(([s, e]) => [Math.max(0, s - b), Math.max(0.05, e - b)]),
    });
    t += audio.duration;
  }
  const duration = probeDuration(out);
  const f = cfg.visual.font;
  return {
    surahName: strip(ayahList[0].surahName),
    reciterName: cfg.reciter.fullName || 'محمد صديق المنشاوي',
    photo: 'wasl2/photo.png',
    audio: `audio/${name}.m4a`,
    duration,
    ayat,
    swash: 10,
    nameSwash: 6,
    fonts: { quranFamily: f.quranFamily, quranFile: f.quranFile, fallbackQuranFile: f.fallbackQuranFile, fallbackRange: f.fallbackRange },
  };
}
