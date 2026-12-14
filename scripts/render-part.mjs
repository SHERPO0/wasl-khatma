// Renders one part of the khatma into out/parts/<name>/SSS-AAA.mp4 (+ manifest.json).
//   node scripts/render-part.mjs 1          (part 1 = juz 1, first half)
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './lib/config.mjs';
import { buildParts } from './lib/parts.mjs';
import { buildClipAudio } from './lib/audio.mjs';
import { buildTimeline } from './lib/timing.mjs';
import { buildProps } from './lib/content.mjs';
import { renderAyah, closeBrowser } from './lib/render.mjs';

const cfg = loadConfig();
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const part = buildParts(ayahs).find((p) => p.id === Number(process.argv[2]));
if (!part) throw new Error(`unknown part ${process.argv[2]}`);
const dir = path.join('out/parts', part.name);
fs.mkdirSync(dir, { recursive: true });
const pad = (n) => String(n).padStart(3, '0');
const manifest = [];
const failed = [];
const t0 = Date.now();
console.log(`▶ ${part.name}: ${part.indices.length} ayat (${part.from} → ${part.to})`);

const limit = Number(process.env.PART_LIMIT) || Infinity; // for quick tests
for (const [n, idx] of part.indices.slice(0, limit).entries()) {
  const ayah = ayahs[idx];
  const file = path.join(dir, `${pad(ayah.surah)}-${pad(ayah.ayah)}.mp4`);
  let ok = false;
  for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
    try {
      const audio = await buildClipAudio(ayah, cfg);
      const timing = buildTimeline(ayah, audio, cfg);
      const props = buildProps(ayah, timing, audio.file, cfg, ayahs.length);
      await renderAyah(props, file);
      manifest.push({ key: ayah.key, surah: ayah.surah, ayah: ayah.ayah, surahName: ayah.surahName, juz: ayah.juz, page: ayah.page, file: path.basename(file), seconds: +audio.duration.toFixed(2), timing: timing.source, palette: props.paletteId });
      ok = true;
    } catch (e) {
      console.warn(`  ${ayah.key} attempt ${attempt} failed: ${String(e.message).slice(0, 200)}`);
      await closeBrowser();
      await new Promise((r) => setTimeout(r, 3000 * attempt));
    }
  }
  if (!ok) failed.push(ayah.key);
  if ((n + 1) % 10 === 0 || n + 1 === part.indices.length) {
    const mins = (Date.now() - t0) / 60000;
    console.log(`  ${n + 1}/${part.indices.length} done · ${mins.toFixed(1)} min`);
  }
  fs.rmSync(`public/audio/${ayah.surah}-${ayah.ayah}.m4a`, { force: true });
}
await closeBrowser();
fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ part: part.name, reciter: cfg.reciter.id, ayat: manifest }, null, 1));
if (failed.length) { console.error(`✖ failed: ${failed.join(', ')}`); process.exit(1); }
console.log(`✔ ${part.name} complete in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
