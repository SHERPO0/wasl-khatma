// How many finished scene videos are left, and whether the factory should make more.
//   node scripts/scene-stock.mjs            → prints the numbers
//   node scripts/scene-stock.mjs --refill   → starts the factory (.github/workflows/scenes.yml) when the stock runs low
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadConfig } from './lib/config.mjs';
import { readScenes, onShelf } from './lib/scenes.mjs';

const cfg = loadConfig(), c = cfg.campaign || {};
const st = JSON.parse(fs.readFileSync(process.env.PUBLISH || 'state/publish.json', 'utf8')).platforms;
const on = (c.platforms || []).filter((p) => cfg.platforms[p]?.enabled);
const items = readScenes().filter((s) => onShelf(s));
const daily = on.filter((p) => !cfg.platforms[p].maxPer24h), planned = (p, id) => (st[p]?.scenes || []).some((x) => x.id === id && !x.failed);
const left = Object.fromEntries(daily.map((p) => [p, items.filter((s) => !planned(p, s.id)).length]));
const low = Math.min(...Object.values(left)), until = c.until ? Date.parse(c.until) : Infinity, running = c.enabled && Date.now() < until;
// what the slots still ahead need, at most a day and a half's worth
const quota = (p) => (c.perDay && typeof c.perDay === 'object' ? c.perDay[p] ?? c.perDay.default : c.perDay) ?? cfg.platforms[p].dailyCap;
const perDay = Math.max(...daily.map(quota)), need = running ? Math.min(Math.ceil(((until - Date.now()) / 86400e3) * perDay), Math.max(2, Math.ceil(perDay * 1.5))) : 0;
console.log(`scene videos waiting: ${JSON.stringify(left)} · wanted: ${need}`);
if (process.argv.includes('--refill') && running && low < Math.min(need, Math.ceil(perDay * 0.75) + 1)) {
  const run = JSON.parse(execFileSync('gh', ['run', 'list', '--workflow', 'scenes.yml', '--limit', '3', '--json', 'status'], { encoding: 'utf8' }));
  if (run.some((r) => r.status !== 'completed')) { console.log('the factory is already at work'); process.exit(0); }
  execFileSync('gh', ['workflow', 'run', 'scenes.yml', '-f', `stock=${need}`], { stdio: 'inherit' });
  console.log(`started the factory: ${need} videos wanted`);
}
