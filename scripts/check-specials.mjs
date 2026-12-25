// The fixed weekly videos, checked before they go out: length with every reciter, stills, and captions. Nothing is published.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { bundle } from '@remotion/bundler';
import { renderStill, selectComposition } from '@remotion/renderer';
import { loadConfig } from './lib/config.mjs';
import { planPost, ayahClip } from './lib/passage.mjs';
import { chunkCaptions } from './lib/content.mjs';
import { specialsOn, reciterOrder, openingOf, captionCfg } from './lib/specials.mjs';
import { todayIn } from './lib/plan.mjs';

const cfg = loadConfig();
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const at = (k) => ayahs.findIndex((a) => a.key === k);
const report = { ayat: {}, posts: [] };
for (const s of cfg.specials.items) for (const p of s.posts) {
  const [a, b = a] = p.range.split('-');
  for (let i = at(a); i <= at(b); i++) for (const [r, rec] of cfg.reciters.entries()) {
    const c = await ayahClip(ayahs[i], { ...cfg, rotation: { ...cfg.rotation, index: r } });
    (report.ayat[ayahs[i].key] ??= {})[rec.id] = +c.audio.duration.toFixed(1);
    fs.rmSync(path.join('public', c.audio.file), { force: true });
  }
}
const serveUrlP = [];
for (let d = -1; d < 7; d++) {
  const date = todayIn(cfg.schedule.timezone, d);
  for (const x of specialsOn(cfg, date, 'instagram')) {
    const [a, b = a] = x.post.range.split('-');
    for (const r of reciterOrder(cfg, x)) {
      const plan = await planPost(ayahs, at(a), { ...cfg, rotation: { ...cfg.rotation, index: r } }, { maxSeconds: 58, upTo: at(b), name: `check-${x.id}`, hook: openingOf(cfg, x) });
      const full = plan.indices.at(-1) === at(b) && !plan.parts;
      const cap = chunkCaptions(plan.indices.map((i) => ayahs[i]), { ...captionCfg(cfg, x), reciter: { ...cfg.reciter, nameOnScreen: `بصوت الشيخ ${cfg.reciters[r].short}` } });
      report.posts.push({ id: x.id, dueAt: x.dueAt, until: x.until, key: plan.key, reciter: cfg.reciters[r].short, hook: openingOf(cfg, x), seconds: +plan.seconds.toFixed(1), full, caption: cap.full });
      if (full) { serveUrlP.push(plan.props); break; }
    }
  }
}
const serveUrl = await bundle({ entryPoint: path.resolve('src/index.ts'), publicDir: path.resolve('public') });
fs.mkdirSync('out/review', { recursive: true });
const files = [];
for (const [n, inputProps] of serveUrlP.entries()) {
  const composition = await selectComposition({ serveUrl, id: 'Passage', inputProps });
  for (const frame of [0, 60, 130, Math.floor(composition.durationInFrames * 0.55), composition.durationInFrames - 20]) {
    const output = path.resolve(`out/special-${n}-${String(frame).padStart(4, '0')}.png`);
    await renderStill({ serveUrl, composition, inputProps, frame, output, scale: 0.3, chromiumOptions: { gl: 'swiftshader' } });
    files.push(output);
  }
}
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...files.flatMap((f) => ['-i', f]), '-filter_complex', `${files.map((_, i) => `[${i}:v]`).join('')}xstack=inputs=${files.length}:layout=${files.map((_, i) => `${(i % 10) * 324}_${Math.floor(i / 10) * 576}`).join('|')}:fill=black`, '-frames:v', '1', 'out/review/check.jpg']);
fs.writeFileSync('out/review/report.json', JSON.stringify(report, null, 1));
