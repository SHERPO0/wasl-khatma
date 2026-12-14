// The daily job: plan today's ayat → audio → timing → render → schedule on every platform → save progress.
// Safe to re-run: progress only moves forward after a successful upload, in mushaf order, per platform.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './lib/config.mjs';
import { buildPlan, loadState, saveState, appendLog, todayIn } from './lib/plan.mjs';
import { buildClipAudio } from './lib/audio.mjs';
import { buildTimeline } from './lib/timing.mjs';
import { buildProps, captions } from './lib/content.mjs';
import { renderAyah } from './lib/render.mjs';
import { publishVideo, notify } from './lib/publish.mjs';

const cfg = loadConfig();
if (!fs.existsSync('data/build/ayahs.json')) throw new Error('Run "npm run build:data" first');
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const state = loadState('state/progress.json', cfg);
const date = process.env.RUN_DATE || todayIn(cfg.schedule.timezone, cfg.schedule.renderLeadDays ?? 0);
const limit = process.env.MAX_JOBS ? +process.env.MAX_JOBS : Infinity;
const dry = cfg.publisher.dryRun || process.env.DRY_RUN === '1';

const plan = buildPlan(cfg, state, ayahs.length, date);
console.log(`Plan for ${date}:`, JSON.stringify(plan.perPlatform, (k, v) => (k === 'slots' ? `${v.length} slots` : v)));
if (!plan.jobs.length) { await notify(`📖 ${date}: لا يوجد نشر (${plan.note || 'الختمة اكتملت'})`); process.exit(0); }

const outDir = path.join('out', date);
fs.mkdirSync(outDir, { recursive: true });
const blocked = new Set();
const cursor = Object.fromEntries(Object.entries(state.platforms).map(([p, s]) => [p, s.next]));
const rendered = new Map();
const summary = { ok: 0, failed: 0, platforms: {} };

for (const job of plan.jobs.slice(0, limit)) {
  const targets = job.platforms.filter((p) => !blocked.has(p) && cursor[p] === job.index);
  if (!targets.length) continue;
  const ayah = ayahs[job.index];
  try {
    let file = rendered.get(job.index);
    let duration;
    if (!file) {
      const audio = await buildClipAudio(ayah, cfg);
      const timing = buildTimeline(ayah, audio, cfg);
      const props = buildProps(ayah, timing, audio.file, cfg, ayahs.length);
      file = path.join(outDir, `${ayah.surah}-${ayah.ayah}.mp4`);
      await renderAyah(props, file);
      rendered.set(job.index, file);
      duration = audio.duration;
      appendLog({ type: 'render', key: ayah.key, timing: timing.source, seconds: +audio.duration.toFixed(2) });
    }
    // YouTube Shorts are limited to 3 minutes; a longer ayah still goes to YouTube as a regular video.
    const res = await publishVideo({ file, platforms: targets, at: job.at, caption: captions(ayah, cfg), ayah, durationSec: duration }, cfg);
    const okPlatforms = res.ok ? targets : targets.filter((p) => !(res.failed || []).includes(p));
    for (const p of targets) {
      if (okPlatforms.includes(p)) {
        cursor[p] = job.index + 1;
        if (!dry) state.platforms[p].next = job.index + 1;
        summary.platforms[p] = (summary.platforms[p] || 0) + 1;
      } else blocked.add(p);
    }
    if (!dry) saveState(state);
    appendLog({ type: 'publish', key: ayah.key, scheduledFor: res.when, platforms: okPlatforms, failed: res.failed || [], dryRun: !!res.dryRun });
    summary.ok++;
  } catch (e) {
    console.error(`✖ ${ayah.key}:`, e);
    targets.forEach((p) => blocked.add(p));
    appendLog({ type: 'error', key: ayah.key, platforms: targets, error: String(e.message || e).slice(0, 500) });
    summary.failed++;
  }
}

if (!process.env.KEEP_OUTPUT) {
  fs.rmSync('public/audio', { recursive: true, force: true });
  fs.rmSync(outDir, { recursive: true, force: true });
}
const progress = Object.entries(state.platforms).map(([p, s]) => `${p}: ${s.next}/${ayahs.length}`).join(' · ');
await notify(`📖 ${date}${dry ? ' (تجربة)' : ''}\nتم: ${summary.ok} · فشل: ${summary.failed}${blocked.size ? `\n⚠️ متوقف: ${[...blocked].join(', ')}` : ''}\n${progress}`);
if (summary.failed) process.exitCode = 1;
