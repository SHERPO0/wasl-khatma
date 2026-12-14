// Verifies a font can draw every character the Quran text uses (waqf signs, small letters, open tanwin...).
// Run it before switching to a new font:  npm run check:font -- public/fonts/MyFont.ttf
import fs from 'node:fs';
import * as fontkit from 'fontkit';
import { loadConfig } from './lib/config.mjs';

const cfg = loadConfig();
const file = process.argv[2] || `public/${cfg.visual.font.quranFile}`;
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const chars = new Set();
for (const a of ayahs) for (const d of a.display) for (const ch of d) chars.add(ch);
const font = fontkit.openSync(file);
const missing = [...chars].filter((ch) => !font.hasGlyphForCodePoint(ch.codePointAt(0)));
console.log(`${file}: ${font.familyName} — ${chars.size} characters used, ${missing.length} missing`);
if (missing.length) {
  const affected = ayahs.filter((a) => a.display.some((d) => [...d].some((c) => missing.includes(c)))).length;
  console.log('missing:', missing.map((c) => `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')} ${c}`).join('  '));
  console.log(`✖ ${affected} ayat would show gaps with this font`);
  process.exit(1);
}
const labels = new Set([...'سُورَةُ\u06DD٠١٢٣٤٥٦٧٨٩الجزءالصفحة', ...cfg.reciter.nameOnScreen, ...cfg.brand.watermark].filter((c) => c.trim()));
const labelMissing = [...labels].filter((ch) => !font.hasGlyphForCodePoint(ch.codePointAt(0)));
if (labelMissing.length) console.log(`note: label characters drawn by a fallback font: ${labelMissing.join(' ')}`);
console.log('✔ font covers the whole mushaf');
