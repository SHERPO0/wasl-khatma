// One video per post («wasl player» design): joins the ayat's audio into one track and lays the ayat out on it.
// Every complete ayah is recited by the next reciter in config.reciters (rotation by ayah index), so the voice,
// the photo and the name change with each ayah; a long ayah cut into parts keeps its one reciter.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { buildClipAudio, probeDuration } from './audio.mjs';
import { buildTimeline } from './timing.mjs';

const BASMALA = ['بِسۡمِ', 'ٱللَّهِ', 'ٱلرَّحۡمَٰنِ', 'ٱلرَّحِيمِ'];
const strip = (s) => s.replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF]/g, '').replace(/ٱ/g, 'ا');
const letters = (w) => strip(w).replace(/[^\u0621-\u064A]/g, '').length || 1;

/** the reciter of one ayah */
export function reciterFor(ayah, cfg) {
  const list = cfg.reciters?.length ? cfg.reciters : [{ id: cfg.reciter.id, name: cfg.reciter.fullName, short: cfg.reciter.nameOnScreen, audioUrlPattern: cfg.reciter.audioUrlPattern, timing: cfg.reciter.timing, photo: 'wasl2/photo.png' }];
  const mode = process.env.ROTATION || cfg.rotation?.mode;
  if (mode === 'per-ayah') return list[ayah.index % list.length];
  // per-post: one voice for the whole video; which one is picked by the caller (cfg.rotation.index)
  if (mode === 'per-post') return list[(Number(process.env.RECITER_INDEX ?? cfg.rotation?.index ?? 0) || 0) % list.length];
  return list[0];
}

/**
 * Audio profiles. «standard» = what is live (loudness match only).  «warm» = a gentle mastering chain made for phone
 * speakers and earbuds: no echo or reverb, nothing added to the recitation, no change to pitch or tempo; it only
 * removes rumble, softens harsh «s» sounds and top end, adds a little body, evens out the level, then breathes
 * between ayat.
 */
const PROFILES = {
  standard: { chain: 'loudnorm=I=-16:TP=-1.5:LRA=11', gap: 0, fadeIn: 0, fadeOut: 0 },
  warm: {
    chain: [
      'highpass=f=70',                                   // rumble and handling noise
      'deesser=i=0.3:m=0.5:f=0.5',                       // sibilance
      'equalizer=f=220:t=q:w=0.9:g=1.5',                 // body / warmth
      'equalizer=f=3200:t=q:w=1.2:g=-1.2',               // harshness on small speakers
      'highshelf=f=9000:g=-1.5',                         // hiss of old tapes
      'acompressor=threshold=-22dB:ratio=2:attack=20:release=250:makeup=1.5', // softer peaks, steadier level
      'loudnorm=I=-14:TP=-1.5:LRA=9',
    ].join(','),
    gap: 0.45, fadeIn: 0.3, fadeOut: 0.9,
  },
};
export const audioProfile = (cfg) => PROFILES[process.env.AUDIO_PROFILE || cfg.audioProfile || 'standard'] || PROFILES.standard;

const photoOf = (r) => (r.photo && fs.existsSync(path.join('public', r.photo)) ? r.photo : null);

/** spreads [0, dur] over words by letter mass (only for the basmala before a surah's first ayah) */
function spread(words, dur) {
  const total = words.reduce((s, w) => s + letters(w) + 1.5, 0);
  let c = 0.1;
  const span = dur - 0.25;
  return words.map((w) => { const d = ((letters(w) + 1.5) / total) * span; const r = [c, c + d]; c += d; return r; });
}

/** audio + word timing of one ayah, in its reciter's voice (cached per reciter) */
export async function ayahClip(ayah, cfg) {
  const r = reciterFor(ayah, cfg);
  const rc = { ...cfg, reciter: { ...cfg.reciter, ...r } };
  const audio = await buildClipAudio(ayah, rc, { outDir: 'public/audio' });
  const timing = buildTimeline(ayah, audio, rc);
  return { ayah, audio, timing, reciter: r };
}

/** cut points of a long ayah into `parts` pieces, at the reciter's pauses nearest to equal shares */
function partWindow(file, part, parts) {
  const d = probeDuration(file);
  const res = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-i', file, '-af', 'silencedetect=noise=-32dB:d=0.25', '-f', 'null', '-'], { encoding: 'utf8' });
  const pauses = [...String(res.stderr).matchAll(/silence_start: ([\d.]+)[\s\S]*?silence_end: ([\d.]+)/g)].map((m) => (Number(m[1]) + Number(m[2])) / 2);
  const cut = (j) => {
    if (j <= 0) return 0;
    if (j >= parts) return d;
    const target = (d * j) / parts;
    return pauses.filter((t) => Math.abs(t - target) < d / parts / 2).sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0] ?? target;
  };
  return [cut(part), cut(part + 1)];
}

/**
 * clips: from ayahClip(), consecutive ayat of one surah.  window: [a, b] seconds (only for one long ayah's part).
 * Returns props for the «Passage» composition; the joined audio lands in public/audio/<name>.m4a
 */
export function passagePropsFromClips(clips, cfg, { name = 'passage', window = null, partLabel = null } = {}) {
  const out = path.join('public/audio', `${name}.m4a`);
  // one track, every reciter brought to the same loudness (EBU R128) so the voice change is never a volume jump
  const inputs = clips.flatMap((c) => ['-i', path.join('public', c.audio.file)]);
  const P = audioProfile(cfg);
  const gap = window ? 0 : P.gap;
  const norm = clips.map((_, i) => `[${i}:a]${P.chain},aresample=48000${gap && i < clips.length - 1 ? `,apad=pad_dur=${gap}` : ''}[n${i}]`).join(';');
  const cat = `${clips.map((_, i) => `[n${i}]`).join('')}concat=n=${clips.length}:v=0:a=1[c]`;
  const total = clips.reduce((s, c) => s + c.audio.duration, 0) + gap * (clips.length - 1);
  const ends = P.fadeIn ? `afade=t=in:d=${P.fadeIn},afade=t=out:st=${Math.max(0, total - P.fadeOut).toFixed(3)}:d=${P.fadeOut}` : 'anull';
  const trim = window ? `;[c]atrim=${window[0].toFixed(3)}:${window[1].toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=0.08,afade=t=out:st=${Math.max(0, window[1] - window[0] - 0.25).toFixed(3)}:d=0.25[a]` : `;[c]${ends}[a]`;
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...inputs, '-filter_complex', `${norm};${cat}${trim}`, '-map', '[a]', '-c:a', 'aac', '-b:a', '192k', out]);

  const ayat = [];
  let t = 0;
  const shift = window ? window[0] : 0;
  for (const { ayah, audio, timing, reciter } of clips) {
    const b = audio.basmalahEnd || 0;
    const who = { reciterName: reciter.name, photo: photoOf(reciter) };
    if (b > 0) ayat.push({ key: `basmala-${ayah.surah}`, ayah: ayah.ayah, start: t - shift, end: t + b - shift, display: BASMALA, phrases: [[0, 1, 2, 3]], words: spread(BASMALA, b), ...who });
    ayat.push({
      key: ayah.key, ayah: ayah.ayah, start: t + b - shift, end: t + audio.duration - shift,
      display: ayah.display, phrases: ayah.phrases,
      words: timing.words.map(([s, e]) => [Math.max(0, s - b), Math.max(0.05, e - b)]),
      ...who,
    });
    t += audio.duration + gap;
  }
  const duration = probeDuration(out);
  const f = cfg.visual.font;
  return {
    surahName: strip(clips[0].ayah.surahName),
    reciterName: clips[0].reciter.name,
    photo: photoOf(clips[0].reciter),
    audio: `audio/${name}.m4a`,
    duration,
    partLabel,
    ayat: ayat.filter((a) => a.end > 0 && a.start < duration),
    swash: 10,
    nameSwash: 6,
    fonts: { quranFamily: f.quranFamily, quranFile: f.quranFile, fallbackQuranFile: f.fallbackQuranFile, fallbackRange: f.fallbackRange },
  };
}

/**
 * Plans and builds one post: starts at ayah index `from` (part `part` of a long ayah), takes as many whole ayat of
 * the same surah as fit in `maxSeconds` (real audio length, per reciter), or one part of an ayah that alone is longer.
 * Returns { props, indices, key, seconds, part, parts }
 */
export async function planPost(ayahs, from, cfg, { part = 0, maxSeconds = 58, name = 'post', upTo = Infinity } = {}) {
  const first = await ayahClip(ayahs[from], cfg);
  if (first.audio.duration > maxSeconds) {
    const parts = Math.ceil(first.audio.duration / (maxSeconds - 6));
    const p = Math.min(part, parts - 1);
    const window = partWindow(path.join('public', first.audio.file), p, parts);
    const label = `(${'٠١٢٣٤٥٦٧٨٩'[p + 1] ?? p + 1}/${'٠١٢٣٤٥٦٧٨٩'[parts] ?? parts})`;
    const props = passagePropsFromClips([first], cfg, { name, window, partLabel: label });
    fs.rmSync(path.join('public', first.audio.file), { force: true });
    return { props, indices: [from], key: `${ayahs[from].key}#${p + 1}/${parts}`, seconds: props.duration, part: p, parts };
  }
  const clips = [first];
  const gap = audioProfile(cfg).gap;
  let total = first.audio.duration;
  for (let i = from + 1; i < ayahs.length && i <= upTo && ayahs[i].surah === ayahs[from].surah; i++) {
    const c = await ayahClip(ayahs[i], cfg);
    if (total + gap + c.audio.duration > maxSeconds) { fs.rmSync(path.join('public', c.audio.file), { force: true }); break; }
    clips.push(c); total += gap + c.audio.duration;
  }
  const props = passagePropsFromClips(clips, cfg, { name });
  for (const c of clips) fs.rmSync(path.join('public', c.audio.file), { force: true });
  const indices = clips.map((c) => c.ayah.index);
  return { props, indices, key: `${ayahs[indices[0]].key}-${ayahs[indices.at(-1)].key}`, seconds: props.duration };
}

/** legacy helper (preview of a fixed range in one go) */
export async function buildPassageProps(ayahList, cfg, { name = 'passage' } = {}) {
  const clips = [];
  for (const a of ayahList) clips.push(await ayahClip(a, cfg));
  const props = passagePropsFromClips(clips, cfg, { name });
  for (const c of clips) fs.rmSync(path.join('public', c.audio.file), { force: true });
  return props;
}
