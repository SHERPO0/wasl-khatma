// Review set for the sound proposal (nothing is published):
//   1. per reciter, one ayah «before | after»: the live chain, then the «warm» mastering chain
//      (+ the same ayah from the higher-bitrate upload, when it is the same recording)
//   2. two posts in a row with the new proposal: «warm» sound, one voice per post, a breath between ayat
//   node scripts/review-sound.mjs 36:58 36:50   →  out/review/*
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig } from './lib/config.mjs';
import { audioProfile, planPost } from './lib/passage.mjs';
import { ayahUrl, probeDuration } from './lib/audio.mjs';
import { renderPassage, closePassageBrowser } from './lib/render-passage.mjs';

const [abKey = '36:58', postKey = '36:50'] = process.argv.slice(2);
const cfg = loadConfig();
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const OUT = 'out/review';
fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync('/tmp/ab-');
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...a]);
const get = (url, file) => { execFileSync('curl', ['-sfL', '--retry', '3', '-o', file, url]); return file; };

// higher-bitrate uploads of the same recordings on everyayah (checked by length below)
const HQ = { husary: 'Husary_128kbps', 'abdulbasit-murattal': 'Abdul_Basit_Murattal_192kbps' };

const ab = ayahs.find((a) => a.key === abKey);
const std = audioProfile({ audioProfile: 'standard' }).chain;
const warm = audioProfile({ audioProfile: 'warm' }).chain;
const report = [];
cfg.reciters.forEach((r, i) => {
  const src = get(ayahUrl(r.audioUrlPattern, ab.surah, ab.ayah), path.join(tmp, `${r.id}.mp3`));
  const parts = [[src, std], [src, warm]];
  const line = { reciter: r.short || r.name, source: r.audioUrlPattern.split('/')[4] };
  if (HQ[r.id]) {
    const hq = get(ayahUrl(`https://everyayah.com/data/${HQ[r.id]}/{SSS}{AAA}.mp3`, ab.surah, ab.ayah), path.join(tmp, `${r.id}-hq.mp3`));
    const d0 = probeDuration(src), d1 = probeDuration(hq);
    Object.assign(line, { hq: HQ[r.id], lenLive: +d0.toFixed(3), lenHQ: +d1.toFixed(3), sameRecording: Math.abs(d0 - d1) < 0.12 });
    if (line.sameRecording) parts.push([hq, warm]);
  }
  // before | 1.2 s | after [| 1.2 s | after from the HQ upload]
  const inputs = parts.flatMap(([f]) => ['-i', f]);
  const chains = parts.map(([, c], j) => `[${j}:a]${c},aresample=48000${j < parts.length - 1 ? ',apad=pad_dur=1.2' : ''}[p${j}]`).join(';');
  const file = path.join(OUT, `${i + 1}-${r.id}-before-after.m4a`);
  ff(...inputs, '-filter_complex', `${chains};${parts.map((_, j) => `[p${j}]`).join('')}concat=n=${parts.length}:v=0:a=1[a]`, '-map', '[a]', '-c:a', 'aac', '-b:a', '192k', file);
  report.push(line);
});

// two consecutive posts: warm sound, one reciter each
process.env.AUDIO_PROFILE = 'warm';
process.env.ROTATION = 'per-post';
let from = ayahs.findIndex((a) => a.key === postKey);
for (const [n, idx] of [[1, 0], [2, 1]]) {
  process.env.RECITER_INDEX = String(idx);
  const plan = await planPost(ayahs, from, cfg, { name: `review-${n}` });
  const out = path.join(OUT, `post-${n}-${cfg.reciters[idx].id}-${plan.key.replace(/:/g, '-')}.mp4`);
  await renderPassage(plan.props, out);
  fs.rmSync(path.join('public', plan.props.audio), { force: true });
  report.push({ post: n, reciter: cfg.reciters[idx].short, key: plan.key, seconds: +plan.seconds.toFixed(1) });
  from = plan.indices.at(-1) + 1;
}
await closePassageBrowser();
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
