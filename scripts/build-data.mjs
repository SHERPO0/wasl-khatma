// Builds data/build/ayahs.json (6236 entries) from the source mushaf. Run once, or after changing visual text options.
import fs from 'node:fs';
import { loadMushaf, buildAyahs } from './lib/quran.mjs';
import { loadConfig } from './lib/config.mjs';
import { addPlain } from './lib/plain.mjs';

const cfg = loadConfig();
const m = loadMushaf();
const ayahs = buildAyahs(m, {
  showWaqfMarks: cfg.visual.showWaqfMarks,
  showDivisionMark: false,
  maxWords: cfg.visual.maxWordsPerScreen,
  maxLetters: cfg.visual.maxLettersPerScreen,
});
addPlain(ayahs); // today's spelling, for captions and titles
fs.mkdirSync('data/build', { recursive: true });
fs.writeFileSync('data/build/ayahs.json', JSON.stringify(ayahs));
const phrases = ayahs.reduce((n, a) => n + a.phrases.length, 0);
console.log(`ayahs: ${ayahs.length}, words: ${ayahs.reduce((n, a) => n + a.words.length, 0)}, screens: ${phrases}`);
