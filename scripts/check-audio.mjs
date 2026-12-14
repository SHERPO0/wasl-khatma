// Confirms the configured reciter has audio for the whole mushaf (first, middle, last ayah of every surah).
import fs from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { urlsFor } from './lib/audio.mjs';

const cfg = loadConfig();
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const probes = [];
for (let s = 1; s <= 114; s++) {
  const n = ayahs.find((a) => a.surah === s).surahAyahCount;
  for (const a of new Set([1, Math.ceil(n / 2), n])) probes.push([s, a]);
}
let missing = 0;
for (let i = 0; i < probes.length; i += 12) {
  await Promise.all(probes.slice(i, i + 12).map(async ([s, a]) => {
    const urls = urlsFor(cfg.reciter, s, a);
    for (const url of urls) {
      try { const r = await fetch(url, { method: 'HEAD' }); if (r.ok) return; } catch {}
    }
    missing++; console.log(`✖ ${s}:${a} not found at ${urls.join(' | ')}`);
  }));
}
console.log(missing ? `✖ ${missing}/${probes.length} probes failed for ${cfg.reciter.id}` : `✔ ${cfg.reciter.id}: audio found for all ${probes.length} probes`);
process.exit(missing ? 1 : 0);
