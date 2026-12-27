// One video per post («wasl player» design): joins the ayat's audio into one track and lays the ayat out on it.
// Every complete ayah is recited by the next reciter in config.reciters (rotation by ayah index), so the voice,
// the photo and the name change with each ayah; a long ayah cut into parts keeps its one reciter.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildClipAudio, probeDuration, speechBounds } from './audio.mjs';
import { pickFair, tally } from './learn.mjs';
import { buildTimeline } from './timing.mjs';
import { breakCost } from './quran.mjs';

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
 * per-post rotation: the reciter of the video that starts at ayah index `from`.  `plan` (kept in state) maps a start
 * to { r, to }: a start that was planned before keeps its reciter (so every platform posts the same video); a new one
 * gets a reciter different from the video that ended just before it — the surah's preference first, else the next in order.
 */
export function chooseReciter(from, cfg, plan, ayahs, arms = null) {
  const list = cfg.reciters;
  if (plan[from]) return plan[from].r;
  const order = (cfg.rotation?.order || list.map((r) => r.id)).map((id) => list.findIndex((r) => r.id === id)).filter((i) => i >= 0);
  const prevEntry = Object.values(plan).find((e) => e.to === from - 1);
  const prev = prevEntry ? prevEntry.r : -1;
  const prefs = (cfg.rotation?.prefs?.[String(ayahs[from].surah)] || []).map((id) => list.findIndex((r) => r.id === id)).filter((i) => i >= 0 && i !== prev);
  if (prefs.length) return prefs[0];
  // the audience's vote: reciters people stay with and like come up more often (never the same voice twice in a row)
  if (arms) { const id = pickFair(order.filter((i) => i !== prev).map((i) => list[i].id), tally(Object.values(plan).map((e) => list[e.r]?.id)), arms); return list.findIndex((r) => r.id === id); }
  if (prev < 0) return order[from % order.length];
  return order[(order.indexOf(prev) + 1) % order.length];
}

// ── higher-bitrate uploads of the same recordings: used only when they line up with the timed recording ─────────
function envelope(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { maxBuffer: 1 << 28 });
  const n = raw.length >> 1, F = 80, env = []; // 10 ms frames
  for (let i = 0; i + F <= n; i += F) { let q = 0; for (let j = 0; j < F; j++) { const v = raw.readInt16LE((i + j) * 2); q += v * v; } env.push(Math.sqrt(q / F)); }
  return env;
}
/** how many seconds `b` runs later than `a`, and how well they match (Pearson r at that lag) */
function lagOf(a, b) {
  const z = (x) => { const mu = x.reduce((s, v) => s + v, 0) / x.length; return x.map((v) => v - mu); };
  const A = z(a), B = z(b);
  let best = { lag: 0, r: -1 };
  for (let L = -30; L <= 30; L++) {
    let sab = 0, saa = 0, sbb = 0;
    for (let i = Math.max(0, -L); i < A.length && i + L < B.length; i++) { const x = A[i], y = B[i + L]; sab += x * y; saa += x * x; sbb += y * y; }
    const r = sab / Math.sqrt(saa * sbb || 1);
    if (r > best.r) best = { lag: L / 100, r };
  }
  return best;
}

/**
 * Audio profiles. «standard» = what is live (loudness match only).  «warm» = a gentle mastering chain made for phone
 * speakers and earbuds: no echo or reverb, nothing added to the recitation, no change to pitch or tempo; it only
 * removes rumble, softens harsh «s» sounds and top end, adds a little body, evens out the level, then breathes
 * between ayat.
 */
const PROFILES = {
  standard: { chain: 'loudnorm=I=-16:TP=-1.5:LRA=11', gap: 0, fadeIn: 0 },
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
    gap: 0.55, fadeIn: 0.3,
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
  let audio = await buildClipAudio(ayah, rc, { outDir: 'public/audio' });
  let shift = 0;
  if (r.hqAudioUrlPattern && process.env.HQ_AUDIO !== '0') {
    // the word timing was measured on the lower-bitrate file: use the better upload only when it lines up with it
    try {
      const hc = { ...rc, reciter: { ...rc.reciter, id: `${r.id}-hq`, audioUrlPattern: r.hqAudioUrlPattern, audioMirrors: r.hqAudioMirrors || [] } };
      const lo = audio;
      const hi = await buildClipAudio(ayah, hc, { outDir: 'public/audio' });
      const m = lagOf(envelope(lo.ayahFile), envelope(hi.ayahFile));
      if (m.r > 0.85 && Math.abs(m.lag) <= 0.15 && Math.abs(hi.ayahDuration - lo.ayahDuration) < 0.2) { audio = hi; shift = m.lag; }
      else { console.warn(`  ${ayah.key} ${r.id}: HQ upload does not line up (lag ${m.lag}s, r ${m.r.toFixed(2)}) — using the timed file`); audio = await buildClipAudio(ayah, rc, { outDir: 'public/audio' }); }
    } catch (e) { console.warn(`  ${ayah.key} ${r.id}: HQ upload unavailable (${e.message.slice(0, 80)}) — using the timed file`); audio = await buildClipAudio(ayah, rc, { outDir: 'public/audio' }); }
  }
  const timing = buildTimeline(ayah, audio, rc);
  if (shift) timing.words = timing.words.map(([a, b]) => [Math.max(0, a + shift), Math.max(0.05, b + shift)]);
  return { ayah, audio, timing, reciter: r, hqShift: shift };
}

const STOP_SIGN = /[\u06D6-\u06D8\u06DA\u06DB]$/;
const fileOf = (clip) => path.join('public', clip.audio.file);

/** loudness of a clip in 10 ms steps, with the level of the voice and of the recording's own background */
export function levels(clip) {
  if (clip.levels) return clip.levels;
  const env = envelope(fileOf(clip));
  const sorted = [...env].sort((a, b) => a - b);
  const voice = sorted[Math.floor(env.length * 0.7)] || 1, noise = sorted[Math.floor(env.length * 0.04)] || 0;
  const at = (i, w = 4) => { let q = 0, n = 0; for (let k = i - w; k <= i + w; k++) if (env[k] !== undefined) { q += env[k]; n++; } return n ? q / n : 0; };
  return (clip.levels = { n: env.length, at, quiet: Math.max(noise * 1.8, voice * 0.12), still: Math.max(noise * 1.5, voice * 0.045) });
}

/** the quietest moment around each word's end, and how long that quiet lasts: where the reciter really pauses */
export function pausesOf(clip) {
  const { n, at, quiet } = levels(clip);
  const w = clip.timing.words;
  return w.slice(0, -1).map(([, end], i) => {
    const next = Math.max(end, w[i + 1][0]);
    let best = Math.round(end * 100), v = Infinity;
    for (let f = Math.round((end - 0.25) * 100); f <= (Math.min(next, end + 1.2) + 0.2) * 100; f++) { const x = at(f); if (x < v) { v = x; best = f; } }
    let a = best, b = best;
    if (v <= quiet) { while (a > 0 && at(a - 1) <= quiet) a--; while (b < n - 1 && at(b + 1) <= quiet) b++; }
    // a long gap in the timing that is not silent: the reciter went back a few words after his breath
    return { i, t: (a + b) / 200, len: (b - a) / 100, stop: STOP_SIGN.test(clip.ayah.display[i]), again: next - end > Math.max(2, (b - a) / 100 + 1.2) };
  });
}

/**
 * Cuts a long ayah into pieces under a minute: always between two words, where the reciter pauses, best at a stop sign of the
 * mushaf, never after a word that leans on the next one, and in as few, as even pieces as that allows.
 */
export function partCuts(clip, maxSeconds = 58) {
  const d = clip.audio.duration, end = Math.min(d, voiceBounds(clip).end + TAIL);
  const pts = [{ t: 0 }, ...pausesOf(clip), { t: end }];
  const share = end / Math.ceil(end / (maxSeconds - 6));
  const cost = (p) => (p.len >= 0.4 ? 0 : p.len >= 0.25 ? 0.6 : p.len >= 0.12 ? 1.5 : 3) + (p.stop ? 0 : 0.5 + Math.max(0, breakCost(clip.ayah.words, p.i))) + (p.again ? 0.6 : 0) - Math.min(p.len || 0, 1) * 0.1;
  const best = [{ c: 0, from: -1 }];
  for (let k = 1; k < pts.length; k++) {
    best[k] = { c: Infinity, from: 0 };
    for (let s = k - 1; s >= 0; s--) {
      const len = pts[k].t - pts[s].t;
      if (len > maxSeconds) break;
      const c = best[s].c + 0.5 + ((len - share) / share) ** 2 * 0.8 + (len < 12 ? 1 : 0) + (k < pts.length - 1 ? cost(pts[k]) : 0);
      if (c < best[k].c) best[k] = { c, from: s };
    }
  }
  const out = [];
  for (let k = pts.length - 1; k >= 0; k = best[k].from) out.unshift(pts[k]);
  return out;
}

const TAIL = 0.6; // seconds kept after the last word, faded
/**
 * Where the voice starts and ends inside a clip's file: when its level rises over the recording's own background for the first
 * time and falls back for the last (the echo of the last word included), never inside the timed words.
 */
export function voiceBounds(clip) {
  if (clip.voice) return clip.voice;
  const { n, at, still } = levels(clip);
  const d = clip.audio.duration, w = clip.timing.words || [];
  let a = 0, b = n - 1;
  while (a < n && !(at(a, 1) > still && at(a + 3, 1) > still)) a++;
  while (b > a && !(at(b, 1) > still && at(b - 3, 1) > still)) b--;
  const first = clip.audio.basmalahEnd ? 0 : w[0]?.[0] ?? 0, last = w.at(-1)?.[1] ?? d;
  return (clip.voice = { start: Math.max(0, clip.audio.basmalahEnd ? a / 100 : Math.min(a / 100, first)), end: Math.min(d, Math.max((b + 1) / 100, last)) });
}
/** the piece of a clip's file that goes in the video: the voice with a breath around it, not the dead air some recordings have */
const pieceOf = (clip, { first = false, last = false, hook = false } = {}) => {
  const v = voiceBounds(clip);
  return { a: first && !hook ? 0 : Math.max(0, v.start - (first ? 0.06 : 0.15)), b: Math.min(clip.audio.duration, v.end + (last ? TAIL : 0.35)) };
};

/**
 * clips: from ayahClip(), consecutive ayat of one surah.  window: [a, b] seconds (only for one long ayah's part).
 * Returns props for the «Passage» composition; the joined audio lands in public/audio/<name>.m4a
 */
export function passagePropsFromClips(clips, cfg, { name = 'passage', window = null, partLabel = null, hook = null } = {}) {
  const out = path.join('public/audio', `${name}.m4a`);
  // one track, every reciter brought to the same loudness (EBU R128) so the voice change is never a volume jump
  const inputs = clips.flatMap((c) => ['-i', path.join('public', c.audio.file)]);
  const P = audioProfile(cfg);
  const gap = window ? 0 : P.gap;
  const pieces = clips.map((c, i) => (window ? { a: 0, b: c.audio.duration } : pieceOf(c, { first: i === 0, last: i === clips.length - 1, hook })));
  const norm = clips.map((_, i) => `[${i}:a]${window ? '' : `atrim=${pieces[i].a.toFixed(3)}:${pieces[i].b.toFixed(3)},asetpts=PTS-STARTPTS,`}${P.chain},aresample=48000${gap && i < clips.length - 1 ? `,apad=pad_dur=${gap}` : ''}[n${i}]`).join(';');
  const cat = `${clips.map((_, i) => `[n${i}]`).join('')}concat=n=${clips.length}:v=0:a=1[c]`;
  const total = pieces.reduce((s, p) => s + p.b - p.a, 0) + gap * (clips.length - 1);
  // the closing fade starts only when the last word has fully ended; a recording that stops right on it gets a short tail
  const lastVoice = voiceBounds(clips.at(-1)).end;
  const closes = !window || window[1] > lastVoice; // the last part of a long ayah ends like any other video
  const len = window ? window[1] - window[0] : total;
  const spoken = window ? lastVoice - window[0] : total - (pieces.at(-1).b - lastVoice);
  const fadeAt = closes ? spoken + 0.05 : len - 0.1;
  const pad = closes ? Math.max(0, spoken + TAIL - len) : 0;
  const cutOut = window ? `atrim=${window[0].toFixed(3)}:${window[1].toFixed(3)},asetpts=PTS-STARTPTS,` : '';
  const trim = `;[c]${cutOut}apad=pad_dur=${pad.toFixed(3)},afade=t=in:d=${hook || window ? 0.04 : P.fadeIn || 0.04},afade=t=out:st=${Math.max(0, fadeAt).toFixed(3)}:d=${(len + pad - fadeAt).toFixed(3)}[a]`;
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...inputs, '-filter_complex', `${norm};${cat}${trim}`, '-map', '[a]', '-c:a', 'aac', '-b:a', '192k', out]);

  // with an opening, the voice starts on the first frame: cut the silence before it (never the recitation itself)
  let lead = 0;
  if (hook) {
    lead = Math.max(0, Math.min(1.5, speechBounds(out, probeDuration(out)).start - 0.06));
    if (lead > 0.03) {
      const tmp = out.replace(/\.m4a$/, '-t.m4a');
      execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', out, '-af', `atrim=start=${lead.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=0.04`, '-c:a', 'aac', '-b:a', '192k', tmp]);
      fs.renameSync(tmp, out);
    } else lead = 0;
  }

  const ayat = [];
  let t = 0;
  const shift = (window ? window[0] : 0) + lead;
  for (const [i, { ayah, audio, timing, reciter }] of clips.entries()) {
    const b = audio.basmalahEnd || 0;
    t -= pieces[i].a; // times below are on the clip's own file
    const who = { reciterName: reciter.name, photo: photoOf(reciter) };
    if (b > 0) ayat.push({ key: `basmala-${ayah.surah}`, ayah: ayah.ayah, start: t - shift, end: t + b - shift, display: BASMALA, phrases: [[0, 1, 2, 3]], groups: [[0, 1], [2], [3]], words: spread(BASMALA, b), ...who });
    ayat.push({
      key: ayah.key, ayah: ayah.ayah, start: t + b - shift, end: t + pieces[i].b - shift,
      display: ayah.display, phrases: ayah.phrases, groups: ayah.groups,
      words: timing.words.map(([s, e]) => [Math.max(0, s - b), Math.max(0.05, e - b)]),
      ...who,
    });
    t += pieces[i].b + gap;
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
    hook,
    fonts: { quranFamily: f.quranFamily, quranFile: f.quranFile, fallbackQuranFile: f.fallbackQuranFile, fallbackRange: f.fallbackRange },
  };
}

/**
 * Plans and builds one post: starts at ayah index `from` (part `part` of a long ayah), takes as many whole ayat of
 * the same surah as fit in `maxSeconds` (real audio length, per reciter), or one part of an ayah that alone is longer.
 * Returns { props, indices, key, seconds, part, parts }
 */
export async function planPost(ayahs, from, cfg, { part = 0, maxSeconds = 58, name = 'post', upTo = Infinity, hook = null } = {}) {
  const first = await ayahClip(ayahs[from], cfg);
  const lengthOf = (c, o) => { const p = pieceOf(c, o); return p.b - p.a; };
  if (lengthOf(first, { first: true, last: true, hook }) > maxSeconds) {
    const cuts = partCuts(first, maxSeconds);
    const parts = cuts.length - 1;
    const p = Math.min(part, parts - 1);
    const window = [cuts[p].t, cuts[p + 1].t];
    const label = `(${'٠١٢٣٤٥٦٧٨٩'[p + 1] ?? p + 1}/${'٠١٢٣٤٥٦٧٨٩'[parts] ?? parts})`;
    const props = passagePropsFromClips([first], cfg, { name, window, partLabel: label, hook });
    fs.rmSync(path.join('public', first.audio.file), { force: true });
    const a = props.ayat.at(-1); // the first word heard in this part (its title starts there)
    const fromWord = Math.max(0, a.words.findIndex(([s, e]) => a.start + (s + e) / 2 > 0));
    return { props, indices: [from], key: `${ayahs[from].key}#${p + 1}/${parts}`, seconds: props.duration, part: p, parts, fromWord };
  }
  const clips = [first];
  const gap = audioProfile(cfg).gap;
  let total = lengthOf(first, { first: true, hook });
  for (let i = from + 1; i < ayahs.length && i <= upTo && ayahs[i].surah === ayahs[from].surah; i++) {
    const c = await ayahClip(ayahs[i], cfg);
    if (total + gap + lengthOf(c, { last: true }) > maxSeconds) { fs.rmSync(path.join('public', c.audio.file), { force: true }); break; }
    clips.push(c); total += gap + lengthOf(c);
  }
  const props = passagePropsFromClips(clips, cfg, { name, hook });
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
