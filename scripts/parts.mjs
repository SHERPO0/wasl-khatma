// Prints the GitHub Actions matrix of parts to render.
//   node scripts/parts.mjs --select all|missing|3,7,12 [--tag khatma-minshawi-v2]
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { buildParts } from './lib/parts.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const parts = buildParts(ayahs);
const select = (arg('select', 'missing') || 'missing').trim();
let ids;
if (select === 'all') ids = parts.map((p) => p.id);
else if (select === 'missing') {
  let have = [];
  try { have = JSON.parse(execFileSync('gh', ['release', 'view', arg('tag', 'khatma-minshawi-v2'), '--json', 'assets']).toString()).assets.map((a) => a.name); } catch {}
  ids = parts.filter((p) => !have.includes(`${p.name}.zip`)).map((p) => p.id);
} else ids = select.split(',').map((x) => parseInt(x, 10)).filter((x) => x >= 1 && x <= parts.length);
console.error(`${ids.length} of ${parts.length} parts selected`);
console.log(`matrix=${JSON.stringify(ids)}`);
