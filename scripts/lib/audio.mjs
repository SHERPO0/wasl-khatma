// Audio: download per-ayah recitation, prepend basmalah at surah starts, measure speech bounds.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const pad3 = (n) => String(n).padStart(3, '0');

export function ayahUrl(pattern, surah, ayah) {
  return pattern.replace('{SSS}', pad3(surah)).replace('{AAA}', pad3(ayah));
}

async function download(url, dest, tries = 4) {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1000) return dest;
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1000) throw new Error(`file too small (${buf.length} bytes) for ${url}`);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
      return dest;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  throw lastErr;
}

/** primary source first, then mirrors (same EveryAyah file layout) */
export function urlsFor(reciter, surah, ayah) {
  return [reciter.audioUrlPattern, ...(reciter.audioMirrors || [])].map((p) => ayahUrl(p, surah, ayah));
}

async function downloadAny(urls, dest) {
  let last;
  for (const u of urls) {
    try { return await download(u, dest, 3); } catch (e) { last = e; }
  }
  throw last;
}

export function probeDuration(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString();
  return parseFloat(out);
}

/** Returns {start, end} of speech in seconds, trimming leading/trailing silence. */
export function speechBounds(file, duration) {
  const res = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'silencedetect=noise=-38dB:d=0.2', '-f', 'null', '-'], { encoding: 'utf8' });
  const log = (res.stderr || '') + (res.stdout || '');
  const starts = [...log.matchAll(/silence_start: ([\d.]+)/g)].map((m) => +m[1]);
  const ends = [...log.matchAll(/silence_end: ([\d.]+)/g)].map((m) => +m[1]);
  let s = 0, e = duration;
  if (starts.length && starts[0] < 0.05 && ends.length) s = ends[0];
  const lastStart = starts.at(-1);
  if (lastStart !== undefined && lastStart > s && lastStart > duration - 3 && (ends.length < starts.length || ends.at(-1) >= duration - 0.05)) e = lastStart;
  if (e - s < 0.5) { s = 0; e = duration; }
  // internal pauses (the reciter stops at waqf marks): used to snap screen changes to real breaths
  const pauses = [];
  starts.forEach((st, i) => { const en = ends[i]; if (en !== undefined && st > s + 0.2 && en < e - 0.2) pauses.push([st, en]); });
  return { start: s, end: e, pauses };
}

/**
 * Build the clip's audio: [basmalah?] + ayah. Writes public/audio/<key>.m4a
 * Returns {file (relative to public), duration, basmalahEnd, ayahOffset, ayahFile}
 */
export async function buildClipAudio(ayah, cfg, { cacheDir = '.cache/audio', outDir = 'public/audio' } = {}) {
  const r = cfg.reciter;
  const ayahFile = await downloadAny(urlsFor(r, ayah.surah, ayah.ayah), path.join(cacheDir, r.id, `${pad3(ayah.surah)}${pad3(ayah.ayah)}.mp3`));
  const withBasmalah = cfg.khatma.basmalahAtSurahStart && ayah.ayah === 1 && ayah.hasBasmalah && ayah.surah !== 1;
  const parts = [];
  let basmalahEnd = 0;
  if (withBasmalah) {
    const bFile = await downloadAny(urlsFor(r, 1, 1), path.join(cacheDir, r.id, 'basmalah.mp3'));
    parts.push(bFile);
    basmalahEnd = probeDuration(bFile);
  }
  parts.push(ayahFile);
  fs.mkdirSync(outDir, { recursive: true });
  const outName = `${ayah.surah}-${ayah.ayah}.m4a`;
  const out = path.join(outDir, outName);
  const inputs = parts.flatMap((p) => ['-i', p]);
  const filter = parts.map((_, i) => `[${i}:a]`).join('') + `concat=n=${parts.length}:v=0:a=1,aresample=48000[a]`;
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...inputs, '-filter_complex', filter, '-map', '[a]', '-c:a', 'aac', '-b:a', '192k', out]);
  return {
    file: `audio/${outName}`,
    duration: probeDuration(out),
    basmalahEnd,
    ayahOffset: basmalahEnd,
    ayahFile,
    ayahDuration: probeDuration(ayahFile),
  };
}
