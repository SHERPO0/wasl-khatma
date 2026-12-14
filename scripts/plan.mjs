// Show the plan:  npm run plan                 → today's (or RUN_DATE's) schedule
//                 npm run plan -- --simulate   → whole khatma, finish date per platform
import fs from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { buildPlan, loadState, todayIn } from './lib/plan.mjs';

const cfg = loadConfig();
const total = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8')).length;
const state = loadState('state/progress.json', cfg);

if (process.argv.includes('--simulate')) {
  const sim = structuredClone(state);
  const finished = {};
  let d = new Date(`${cfg.khatma.startDate}T00:00:00Z`);
  for (let i = 0; i < 1500 && Object.keys(finished).length < Object.values(cfg.platforms).filter((p) => p.enabled).length; i++) {
    const ds = d.toISOString().slice(0, 10);
    const plan = buildPlan(cfg, sim, total, ds);
    for (const [p, x] of Object.entries(plan.perPlatform)) {
      sim.platforms[p].next += x.count;
      if (sim.platforms[p].next >= total && !finished[p]) finished[p] = { date: ds, days: i + 1 };
    }
    d = new Date(d.getTime() + 86400000);
  }
  console.log(`Khatma ${cfg.khatma.startDate} → target ${cfg.khatma.durationDays} days, ${total} ayat`);
  for (const [p, f] of Object.entries(finished)) console.log(`  ${p.padEnd(10)} finishes ${f.date} (${f.days} days)`);
} else {
  const date = process.env.RUN_DATE || todayIn(cfg.schedule.timezone, cfg.schedule.renderLeadDays ?? 0);
  const plan = buildPlan(cfg, state, total, date);
  console.log(JSON.stringify({ date, daysLeft: plan.daysLeft, perPlatform: plan.perPlatform, renders: new Set(plan.jobs.map((j) => j.index)).size, note: plan.note }, null, 2));
}
