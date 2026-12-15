// Finds the finished video of an ayah: from the khatma release (fast, identical to the download page),
// or renders it on the spot if its part is not uploaded yet.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildParts } from './parts.mjs';

const pad = (n) => String(n).padStart(3, '0');
let parts;

export async function videoFor(ayah, ayahs, cfg, { tag = process.env.RELEASE_TAG || 'khatma-minshawi-v1', cache = '.cache/parts' } = {}) {
  parts ??= buildParts(ayahs);
  const part = parts.find((p) => p.indices.includes(ayah.index));
  const file = path.join(cache, part.name, `${pad(ayah.surah)}-${pad(ayah.ayah)}.mp4`);
  if (fs.existsSync(file)) return { file, source: 'release' };
  try {
    fs.mkdirSync(cache, { recursive: true });
    execFileSync('gh', ['release', 'download', tag, '-p', `${part.name}.zip`, '-D', cache, '--clobber'], { stdio: 'inherit' });
    execFileSync('unzip', ['-q', '-o', path.join(cache, `${part.name}.zip`), '-d', cache], { stdio: 'inherit' });
    fs.rmSync(path.join(cache, `${part.name}.zip`), { force: true });
    if (fs.existsSync(file)) return { file, source: 'release' };
  } catch (e) {
    console.warn(`  ${part.name}.zip not on the release yet (${String(e.message).slice(0, 80)}), rendering ${ayah.key}`);
  }
  // fallback: render now
  const { buildClipAudio } = await import('./audio.mjs');
  const { buildTimeline } = await import('./timing.mjs');
  const { buildProps } = await import('./content.mjs');
  const { renderAyah } = await import('./render.mjs');
  const audio = await buildClipAudio(ayah, cfg);
  const timing = buildTimeline(ayah, audio, cfg);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await renderAyah(buildProps(ayah, timing, audio.file, cfg, ayahs.length), file);
  return { file, source: 'rendered' };
}

export function durationOf(file) {
  return parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString());
}
