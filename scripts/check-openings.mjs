// Stills of the openings on the awkward starts (basmala, second half of a long ayah, very long ayah, short words), with the
// real recitation and timing. Nothing is published.   node scripts/check-openings.mjs → out/review/check.jpg + report.json
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { bundle } from '@remotion/bundler';
import { renderStill, selectComposition } from '@remotion/renderer';
import { loadConfig } from './lib/config.mjs';
import { planPost } from './lib/passage.mjs';

const cfg = loadConfig();
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const CASES = [['2:26', 1, 'line', 1], ['2:26', 1, 'words', 1], ['3:1', 0, 'line', 0], ['3:1', 0, 'words', 0], ['2:282', 1, 'line', 2], ['2:27', 0, 'line', 3], ['2:27', 0, 'words', 3], ['2:282', 2, 'words', 3]];
const report = [], plans = [];
for (const [key, part, hook, r] of CASES) {
  process.env.RECITER_INDEX = String(r);
  const p = await planPost(ayahs, ayahs.findIndex((a) => a.key === key), cfg, { part, name: `check-${plans.length}`, hook });
  plans.push(p.props);
  const a = p.props.ayat[0];
  report.push({ key, part, hook, reciter: cfg.reciters[r].short, seconds: +p.seconds.toFixed(1), ayat: p.props.ayat.map((x) => x.key), start: +a.start.toFixed(2),
    firstWords: a.phrases.flat().filter((i) => a.words?.[i] && a.start + (a.words[i][0] + a.words[i][1]) / 2 > 0).slice(0, 5).map((i) => [a.display[i], ...(a.words?.[i] || []).map((x) => +(x + a.start).toFixed(2))].join(' ')) });
}
const serveUrl = await bundle({ entryPoint: path.resolve('src/index.ts'), publicDir: path.resolve('public') });
fs.mkdirSync('out/review', { recursive: true });
const files = [];
for (const [n, inputProps] of plans.entries()) {
  const composition = await selectComposition({ serveUrl, id: 'Passage', inputProps });
  for (const frame of [0, 40, 85, 130]) {
    const output = path.resolve(`out/check-${n}-${String(frame).padStart(3, '0')}.png`);
    await renderStill({ serveUrl, composition, inputProps, frame, output, scale: 0.25, chromiumOptions: { gl: 'swiftshader' } });
    files.push(output);
  }
}
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...files.flatMap((f) => ['-i', f]), '-filter_complex', `${files.map((_, i) => `[${i}:v]`).join('')}xstack=inputs=${files.length}:layout=${files.map((_, i) => `${(i % 8) * 270}_${Math.floor(i / 8) * 480}`).join('|')}`, '-frames:v', '1', 'out/review/check.jpg']);
fs.writeFileSync('out/review/report.json', JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
