// Render sample clips for review:  npm run sample -- 30:4 2:255 96:1
// Uses the real recitation when reachable; otherwise a quiet placeholder tone of realistic length
// so the visual timing can still be reviewed offline.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig } from './lib/config.mjs';
import { buildClipAudio, probeDuration } from './lib/audio.mjs';
import { buildTimeline } from './lib/timing.mjs';
import { buildProps } from './lib/content.mjs';
import { renderAyah, stillAyah, renderPoster } from './lib/render.mjs';
import { letterCount } from './lib/quran.mjs';

const cfg = loadConfig();
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const atArg = process.argv.includes('--at') ? process.argv[process.argv.indexOf('--at') + 1] : null;
const keys = process.argv.slice(2).filter((a) => !a.startsWith('--') && a !== atArg);
const stillsOnly = process.argv.includes('--stills');
const poster = process.argv.includes('--poster');
fs.mkdirSync('out/samples', { recursive: true });

function placeholder(ayah) {
  const withB = cfg.khatma.basmalahAtSurahStart && ayah.ayah === 1 && ayah.hasBasmalah && ayah.surah !== 1;
  const b = withB ? 4.2 : 0;
  const d = b + 0.9 + letterCount(ayah.words.join('')) * 0.12;
  fs.mkdirSync('public/audio', { recursive: true });
  const file = `audio/${ayah.surah}-${ayah.ayah}.m4a`;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=stereo`, '-t', String(d), '-c:a', 'aac', `public/${file}`]);
  return { file, duration: probeDuration(`public/${file}`), basmalahEnd: b, ayahOffset: b, ayahFile: `public/${file}`, ayahDuration: d - b, placeholder: true };
}

for (const key of keys) {
  const ayah = ayahs.find((a) => a.key === key);
  if (!ayah) { console.error(`unknown ayah ${key}`); continue; }
  let audio;
  try { if (process.env.OFFLINE) throw new Error('offline mode'); audio = await buildClipAudio(ayah, cfg); } catch (e) { console.warn(`${key}: recitation not reachable here (${e.message.slice(0, 80)}), using placeholder`); audio = placeholder(ayah); }
  const timing = buildTimeline(ayah, audio, cfg, audio.placeholder ? { bounds: { start: 0.45, end: audio.ayahDuration - 0.35 } } : {});
  const props = buildProps(ayah, timing, audio.file, cfg, ayahs.length);
  const base = path.join('out/samples', key.replace(':', '-'));
  const fps = cfg.visual.fps;
  const marks = timing.timeline.map((s) => Math.round((s.to - 0.15) * fps));
  if (timing.basmalah) marks.unshift(Math.round(timing.basmalah.to * 0.6 * fps));
  if (poster) await renderPoster(props, `${base}-poster.png`);
  const picks = atArg ? atArg.split(',').map((x) => Math.round(Number(x) * fps)) : marks.slice(0, 4);
  for (const [i, f] of picks.entries()) await stillAyah(props, `${base}-still${i + 1}.jpg`, f);
  if (!stillsOnly) await renderAyah(props, `${base}.mp4`);
  await (await import("./lib/render.mjs")).closeBrowser();
  console.log(`✔ ${key} (${timing.source}, ${timing.timeline.length} screens, ${audio.duration.toFixed(1)}s, palette ${props.paletteId})`);
}
