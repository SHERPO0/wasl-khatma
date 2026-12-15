// Timing: when each screen (phrase) of an ayah appears, in seconds of the clip audio.
// Providers, best first:
//   1. quran-align word timestamps (CC BY 4.0, github.com/cpfair/quran-align) when a file exists for the reciter
//   2. proportional: distributes the measured speech time by letter mass, with extra weight at waqf pauses
// Output is always validated: monotonic, inside the audio, every phrase present.
import fs from 'node:fs';
import { letterCount } from './quran.mjs';
import { speechBounds } from './audio.mjs';

const alignCache = new Map();
function loadAlign(file) {
  if (!file || !fs.existsSync(file)) return null;
  if (!alignCache.has(file)) {
    const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    const map = new Map();
    for (const r of rows) map.set(`${r.surah}:${r.ayah}`, r.segments);
    alignCache.set(file, map);
  }
  return alignCache.get(file);
}

/** word-level [start,end] seconds from quran-align segments, mapped onto our word count */
function wordsFromAlign(segments, wordCount) {
  if (!segments || !segments.length) return null;
  const srcCount = Math.max(...segments.map((s) => s[1]));
  const scale = srcCount === wordCount ? 1 : wordCount / srcCount;
  const times = new Array(wordCount).fill(null);
  for (const [ws, we, st, en] of segments) {
    const a = Math.floor(ws * scale), b = Math.max(a + 1, Math.round(we * scale));
    for (let i = a; i < Math.min(b, wordCount); i++) {
      const f0 = (i - a) / (b - a), f1 = (i - a + 1) / (b - a);
      times[i] = [(st + (en - st) * f0) / 1000, (st + (en - st) * f1) / 1000];
    }
  }
  // fill gaps by interpolation
  for (let i = 0; i < wordCount; i++) {
    if (times[i]) continue;
    const prev = times.slice(0, i).reverse().find(Boolean);
    const next = times.slice(i + 1).find(Boolean);
    const s = prev ? prev[1] : next ? next[0] : 0;
    const e = next ? next[0] : s + 0.4;
    times[i] = [s, Math.max(s + 0.05, e)];
  }
  return { times, source: srcCount === wordCount ? 'quran-align' : 'quran-align-scaled' };
}

function wordsProportional(ayah, bounds) {
  const waqfEnds = new Set(ayah.phrases.slice(0, -1).map((p) => p.at(-1)));
  const weights = ayah.words.map((w, i) => letterCount(w) + 1.2 + (waqfEnds.has(i) ? 3.5 : 0));
  const total = weights.reduce((a, b) => a + b, 0);
  const span = bounds.end - bounds.start;
  let t = bounds.start;
  const times = weights.map((w) => { const s = t; t += (w / total) * span; return [s, t]; });
  return { times, source: 'proportional', pauses: bounds.pauses || [] };
}

/**
 * Returns { source, timeline: [{phrase, from, to}], basmalah: {from,to}|null, end }
 * Times are seconds on the clip's audio (which may start with a basmalah).
 */
export function buildTimeline(ayah, audio, cfg, { bounds } = {}) {
  const offset = audio.ayahOffset;
  const align = cfg.reciter.timing?.provider !== 'proportional' ? loadAlign(cfg.reciter.timing?.quranAlignFile) : null;
  let words = align ? wordsFromAlign(align.get(ayah.key), ayah.words.length) : null;
  if (!words && process.env.REQUIRE_WORD_TIMING === '1') throw new Error(`${ayah.key}: no word timing (quran-align file ${cfg.reciter.timing?.quranAlignFile} missing or incomplete)`);
  if (!words) words = wordsProportional(ayah, bounds || speechBounds(audio.ayahFile, audio.ayahDuration));

  // snap estimated phrase starts to the reciter's real pauses (only for estimated timing)
  if (words.source === 'proportional' && words.pauses?.length) {
    ayah.phrases.slice(1).forEach((p) => {
      const est = words.times[p[0]][0];
      const near = words.pauses.map(([a, b]) => ({ b, d: Math.abs((a + b) / 2 - est) })).sort((x, y) => x.d - y.d)[0];
      if (near && near.d < 1.5) words.times[p[0]] = [near.b, Math.max(near.b + 0.05, words.times[p[0]][1])];
    });
  }
  const timeline = ayah.phrases.map((p, k) => ({
    phrase: k,
    from: offset + words.times[p[0]][0],
    to: offset + words.times[p.at(-1)][1],
  }));
  // hold each phrase until the next one starts; enforce a minimum on-screen time
  for (let k = 0; k < timeline.length; k++) {
    if (k + 1 < timeline.length) timeline[k].to = Math.max(timeline[k].to, timeline[k + 1].from);
    else timeline[k].to = audio.duration;
    timeline[k].from = Math.max(0, timeline[k].from - 0.12);
  }
  for (let k = 1; k < timeline.length; k++) {
    if (timeline[k].from < timeline[k - 1].from + 0.6) timeline[k].from = timeline[k - 1].from + 0.6;
    timeline[k - 1].to = timeline[k].from;
  }
  timeline[0].from = Math.min(timeline[0].from, offset + 0.05);
  validate(timeline, audio, ayah);
  // per-word times on the clip, for word-by-word writing in sync with the recitation
  let last = 0;
  const wordTimes = words.times.map(([a, b]) => {
    const s = Math.min(audio.duration - 0.05, Math.max(last, offset + a));
    const e = Math.min(audio.duration, Math.max(s + 0.12, offset + b));
    last = s;
    return [Math.round(s * 1000) / 1000, Math.round(e * 1000) / 1000];
  });
  return {
    source: words.source,
    timeline,
    words: wordTimes,
    basmalah: audio.basmalahEnd > 0 ? { from: 0, to: audio.basmalahEnd } : null,
    end: audio.duration,
  };
}

function validate(tl, audio, ayah) {
  if (tl.length !== ayah.phrases.length) throw new Error(`${ayah.key}: phrase count mismatch`);
  for (let k = 0; k < tl.length; k++) {
    const x = tl[k];
    if (!(x.from >= 0 && x.to > x.from && x.to <= audio.duration + 0.01)) throw new Error(`${ayah.key}: bad timing at phrase ${k}: ${JSON.stringify(x)}`);
    if (k && x.from < tl[k - 1].from) throw new Error(`${ayah.key}: non-monotonic timing`);
  }
}
