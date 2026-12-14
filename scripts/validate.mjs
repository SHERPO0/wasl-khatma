// Integrity gate: proves the rendered text is exactly the source mushaf, and that every ayah gets valid timing.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { loadMushaf, letterCount } from './lib/quran.mjs';
import { loadConfig } from './lib/config.mjs';
import { buildTimeline } from './lib/timing.mjs';

const cfg = loadConfig();
const m = loadMushaf();
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const errors = [];
const assert = (c, msg) => { if (!c) errors.push(msg); };

assert(ayahs.length === 6236, `expected 6236 ayat, got ${ayahs.length}`);
const allWords = ayahs.flatMap((a) => a.words);
assert(allWords.length === m.words.length, 'word count differs from source');
assert(allWords.every((w, i) => w === m.words[i]), 'a word differs from the source text');

for (const a of ayahs) {
  const order = a.phrases.flat();
  assert(order.length === a.words.length && order.every((v, i) => v === i), `${a.key}: phrases do not cover every word in order`);
  a.display.forEach((d, i) => assert(d.startsWith(a.words[i]) || d.includes(a.words[i]), `${a.key}: display word ${i} lost its letters`));
  // simulated recitation: ~0.11s per letter, 0.4s lead silence
  const dur = 0.8 + letterCount(a.words.join('')) * 0.11;
  try {
    buildTimeline(a, { ayahOffset: 0, duration: dur, ayahDuration: dur, basmalahEnd: 0 }, { ...cfg, reciter: { ...cfg.reciter, timing: { provider: 'proportional' } } }, { bounds: { start: 0.4, end: dur - 0.3 } });
  } catch (e) { errors.push(String(e.message)); }
}

const digest = crypto.createHash('sha256').update(allWords.join(' ')).digest('hex');
const pinned = 'data/build/text.sha256';
if (fs.existsSync(pinned)) assert(fs.readFileSync(pinned, 'utf8').trim() === digest, 'text checksum changed since it was pinned');
else fs.writeFileSync(pinned, digest + '\n');

const longest = [...ayahs].sort((x, y) => letterCount(y.words.join('')) - letterCount(x.words.join('')))[0];
console.log(`ayat: ${ayahs.length} · words: ${allWords.length} · screens: ${ayahs.reduce((n, a) => n + a.phrases.length, 0)} · longest: ${longest.key} (${longest.phrases.length} screens)`);
console.log(`text sha256: ${digest}`);
if (errors.length) { console.error(`✖ ${errors.length} problems:\n` + errors.slice(0, 30).join('\n')); process.exit(1); }
console.log('✔ text and timing checks passed for every ayah');
