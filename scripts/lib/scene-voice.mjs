// The recitation of one short ayah (or a complete phrase of a longer one, or two or three very short ayat) for a «scene» video.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ayahClip, pausesOf, voiceBounds, audioProfile } from './passage.mjs';
import { probeDuration } from './audio.mjs';

const EDGE = 0.18; // shortest real pause (s) an excerpt may be cut in
const GAP = 0.45;  // breath between two ayat

/**
 * e: { ayat: [keys], from, to } — words from..to (from counts in the first ayah, to in the last)
 * → { ok, why, seconds, words: [[start, end], …] on the piece's own clock, file? }
 */
export async function sceneVoice(e, ayahs, cfg, reciterIndex, { audio = true, out = 'out/voice.m4a' } = {}) {
  const c = { ...cfg, rotation: { ...cfg.rotation, mode: 'per-post', index: reciterIndex } };
  const pieces = [];
  let why = null;
  for (const [n, key] of e.ayat.entries()) {
    const ayah = ayahs.get(key);
    const clip = await ayahClip({ ...ayah, hasBasmalah: false }, c);
    const v = voiceBounds(clip), w = clip.timing.words, P = pausesOf(clip), last = ayah.words.length - 1;
    const f = n === 0 ? e.from : 0, t = n === e.ayat.length - 1 ? e.to : last;
    let a = Math.max(0, v.start - 0.05), b = Math.min(clip.audio.duration, v.end + 0.5);
    if (f > 0) { const p = P[f - 1]; if (p.len < EDGE) why ??= `no pause before word ${f} (${p.len.toFixed(2)} s)`; if (p.again) why ??= 'repeats before the excerpt'; a = p.t + p.len / 2 - 0.05; }
    if (t < last) { const p = P[t]; if (p.len < EDGE) why ??= `no pause after word ${t} (${p.len.toFixed(2)} s)`; if (p.again) why ??= 'repeats after the excerpt'; b = p.t - p.len / 2 + Math.min(0.4, p.len * 0.7); }
    for (let i = f; i < t; i++) if (P[i].again) why ??= `repeats after word ${i}`;
    // the last word's sound ends where the voice falls, not where the timing says
    const end = t < last ? P[t].t - P[t].len / 2 : v.end;
    const words = w.slice(f, t + 1).map(([s, x]) => [Math.max(0, s - a), Math.max(0.05, x - a)]);
    words[0][0] = f > 0 ? 0.05 : Math.max(0, v.start - a); words[words.length - 1][1] = Math.max(words.at(-1)[1], end - a);
    pieces.push({ file: path.join('public', clip.audio.file), a, b, words, pauses: P.slice(f, t).map((p) => [+(p.t - p.len / 2 - a).toFixed(3), +(p.len).toFixed(3)]) });
    if (audio) { const keep = `${out}.${n}.wav`; execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', a.toFixed(3), '-to', b.toFixed(3), '-i', pieces[n].file, '-ar', '48000', '-ac', '1', keep]); pieces[n].wav = keep; }
  }
  const words = [], cuts = [];
  let t = 0;
  pieces.forEach((p, n) => { for (const [s, x] of p.words) words.push([+(s + t).toFixed(3), +(x + t).toFixed(3)]); t += p.b - p.a; cuts.push(+t.toFixed(3)); if (n < pieces.length - 1) t += GAP; });
  const res = { ok: !why, why, seconds: +t.toFixed(3), spoken: words.at(-1)[1], words };
  if (audio) {
    const chain = audioProfile({ ...cfg, audioProfile: 'warm' }).chain;
    const f = pieces.map((p, i) => `[${i}:a]afade=t=in:d=0.03,afade=t=out:st=${Math.max(0, p.b - p.a - 0.18).toFixed(3)}:d=0.18${i < pieces.length - 1 ? `,apad=pad_dur=${GAP}` : ''}[p${i}]`).join(';');
    execFileSync('ffmpeg', ['-y', '-v', 'error', ...pieces.flatMap((p) => ['-i', p.wav]), '-filter_complex', `${f};${pieces.map((_, i) => `[p${i}]`).join('')}concat=n=${pieces.length}:v=0:a=1,${chain},aresample=48000[o]`, '-map', '[o]', '-c:a', 'pcm_s16le', out.replace(/\.\w+$/, '.wav')]);
    for (const p of pieces) fs.rmSync(p.wav, { force: true });
    res.file = out.replace(/\.\w+$/, '.wav'); res.duration = probeDuration(res.file);
  }
  return res;
}
