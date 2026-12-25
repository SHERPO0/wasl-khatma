// Checks on the real recordings (runs on GitHub, where they are reachable):
//   1) long ayat: where the video would be cut into parts — always between two words, at a breath, each part under a minute
//   2) endings: how much silence follows the last word, i.e. whether the closing fade ever touches the recitation
import fs from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { letterCount } from './lib/quran.mjs';
import { ayahClip, partCuts, voiceEnd, audioProfile } from './lib/passage.mjs';

const cfg = loadConfig();
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const letters = ayahs.map((a) => letterCount(a.words.join('')));
const MAX = 58;
const at = (r) => ({ ...cfg, rotation: { ...cfg.rotation, index: r } });
const clean = (c) => fs.rmSync(`public/${c.audio.file}`, { force: true });

// 1) the long ayat (the next ones in the khatma first)
const long = ayahs.filter((a) => letters[a.index] >= 120).slice(0, Number(process.env.LONG || 45));
const cuts = [];
for (const r of cfg.reciters.keys()) for (const a of long) { // one after the other: clips of one ayah share a file name
  try {
    const c = await ayahClip(a, at(r));
    if (c.audio.duration > MAX) {
      const parts = Math.ceil(c.audio.duration / (MAX - 6));
      const p = partCuts(c, parts, MAX);
      const lens = p.slice(1).map((x, i) => x.t - p[i].t);
      cuts.push({ key: a.key, r: cfg.reciters[r].short, d: +c.audio.duration.toFixed(1), parts, lens: lens.map((x) => +x.toFixed(1)), breath: p.slice(1, -1).map((x) => +x.len.toFixed(2)), stop: p.slice(1, -1).map((x) => !!x.stop), after: p.slice(1, -1).map((x) => a.display[x.i]) });
    }
    clean(c);
  } catch (e) { cuts.push({ key: a.key, r: cfg.reciters[r].short, error: String(e.message).slice(0, 160) }); }
}
// 2) endings
const tails = [];
let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const sample = Array.from({ length: Number(process.env.SAMPLE || 70) }, () => ayahs[Math.floor(rnd() * ayahs.length)]).filter((a) => letters[a.index] < 160);
for (const r of cfg.reciters.keys()) for (const a of sample) {
  try { const c = await ayahClip(a, at(r)); tails.push({ key: a.key, r: cfg.reciters[r].short, d: +c.audio.duration.toFixed(2), silence: +(c.audio.duration - voiceEnd(c)).toFixed(2), word: +(c.audio.duration - c.timing.words.at(-1)[1]).toFixed(2) }); clean(c); }
  catch (e) { tails.push({ key: a.key, r: cfg.reciters[r].short, error: String(e.message).slice(0, 120) }); }
}
const F = audioProfile(cfg).fadeOut;
const ok = tails.filter((t) => !t.error), okc = cuts.filter((t) => !t.error);
const by = (list, f) => Object.fromEntries(cfg.reciters.map((r) => [r.short, f(list.filter((x) => x.r === r.short))]));
const summary = {
  cuts: { videos: okc.length, overMinute: okc.filter((c) => Math.max(...c.lens) > 60).length, noBreath: okc.flatMap((c) => c.breath).filter((b) => b < 0.15).length, atStopSign: okc.flatMap((c) => c.stop).filter(Boolean).length, all: okc.flatMap((c) => c.stop).length, errors: cuts.length - okc.length },
  endings: { fadeOut: F, checked: ok.length, oldFadeTouchedVoice: by(ok, (l) => `${l.filter((t) => t.silence < F).length}/${l.length}`), byMoreThanHalf: by(ok, (l) => l.filter((t) => t.silence < F / 2).length), medianSilence: by(ok, (l) => l.map((t) => t.silence).sort((a, b) => a - b)[Math.floor(l.length / 2)]), errors: tails.length - ok.length },
};
console.log('SUMMARY', JSON.stringify(summary));
fs.mkdirSync('out/review', { recursive: true });
fs.writeFileSync('out/review/report.json', JSON.stringify({ summary, cuts, tails }, null, 1));
