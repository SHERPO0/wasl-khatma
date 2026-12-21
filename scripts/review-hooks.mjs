// The two openings on the same ayat and the same voice, for review (nothing is published).
//   node scripts/review-hooks.mjs 2:28   →  out/review/{line,words}.mp4
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './lib/config.mjs';
import { planPost } from './lib/passage.mjs';
import { renderPassage, closePassageBrowser } from './lib/render-passage.mjs';

const key = (process.argv[2] || '2:28').split('-')[0];
const cfg = loadConfig();
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const from = ayahs.findIndex((a) => a.key === key);
process.env.RECITER_INDEX ??= String(cfg.reciters.findIndex((r) => r.id === 'abdulbasit-murattal'));
const report = [];
for (const hook of cfg.hooks.arms) {
  const plan = await planPost(ayahs, from, cfg, { name: `hook-${hook}`, hook });
  await renderPassage(plan.props, `out/review/${hook}.mp4`);
  fs.rmSync(path.join('public', plan.props.audio), { force: true });
  report.push({ hook, key: plan.key, seconds: plan.seconds, firstWords: plan.props.ayat[0].words.slice(0, 6) });
}
await closePassageBrowser();
fs.writeFileSync('out/review/report.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
