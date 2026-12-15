// Splits the mushaf into passages (مقاطع) for posting: never mid-meaning.
//  • The frame is the rukūʿ — the conventional thematic sections of the mushaf (556), data/source/ruku.json.
//  • A section longer than the target is split only at ayah ends, into near-equal parts by letter mass.
//  • Short neighbouring sections (or short surahs in juz ʿamma) are joined while the result stays within the target.
//  • A single ayah longer than the target stays whole.
// Durations are estimated from letter mass (Minshawi murattal ≈ 0.35 s per letter, calibrated on Al-Fatiha = 48.4 s);
// the publisher re-checks real clip durations before joining.
import fs from 'node:fs';
import { letterCount } from './quran.mjs';

export function buildPassages(ayahs, { minSec = 45, maxSec = 90, secPerLetter = 0.35, rukuFile = 'data/source/ruku.json' } = {}) {
  const starts = JSON.parse(fs.readFileSync(rukuFile, 'utf8')).rukuStarts;
  const est = ayahs.map((a) => Math.max(1, letterCount(a.words.join(' '))) * secPerLetter + 0.6);
  const sections = starts.map((s, i) => [s, (starts[i + 1] ?? ayahs.length) - 1]);
  const secOf = (a, b) => { let t = 0; for (let i = a; i <= b; i++) t += est[i]; return t; };

  // split long sections
  const pieces = [];
  for (const [a, b] of sections) {
    const total = secOf(a, b);
    const k = Math.max(1, Math.ceil(total / maxSec));
    if (k === 1 || a === b) { pieces.push([a, b]); continue; }
    let from = a, acc = 0;
    for (let part = 1; part < k; part++) {
      const target = (total * part) / k;
      let best = -1, bestErr = Infinity, run = acc;
      for (let i = from; i < b; i++) { run += est[i]; const err = Math.abs(run - target); if (err < bestErr) { bestErr = err; best = i; } else if (run > target) break; }
      if (best < from) break;
      pieces.push([from, best]);
      for (let i = from; i <= best; i++) acc += est[i];
      from = best + 1;
    }
    pieces.push([from, b]);
  }

  // join short neighbours (never across the end of Al-Fatiha, which opens the khatma alone)
  const out = [];
  for (const p of pieces) {
    const last = out[out.length - 1];
    if (last && last[0] !== 0 && secOf(last[0], last[1]) < minSec && secOf(last[0], p[1]) <= maxSec) { last[1] = p[1]; continue; }
    out.push([...p]);
  }
  // a short final piece of a section is folded back if it still fits
  for (let i = out.length - 1; i > 0; i--) {
    const [a, b] = out[i], prev = out[i - 1];
    if (prev[0] !== 0 && secOf(a, b) < minSec * 0.5 && secOf(prev[0], b) <= maxSec * 1.15) { prev[1] = b; out.splice(i, 1); }
  }
  return out.map(([from, to]) => ({ from, to, estSeconds: secOf(from, to) }));
}
