// Checks on the real recordings (runs on GitHub, where they are reachable):
//   1) long ayat: where the video would be cut into parts — always between two words, at a breath, each part under a minute
//   2) endings: how much silence follows the last word, i.e. whether the closing fade ever touches the recitation
import fs from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { letterCount } from './lib/quran.mjs';
import { ayahClip, partCuts, planPost, voiceBounds } from './lib/passage.mjs';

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
      const p = partCuts(c, MAX);
      const mid = p.slice(1, -1);
      cuts.push({ key: a.key, r: cfg.reciters[r].short, d: +c.audio.duration.toFixed(1), parts: p.length - 1, lens: p.slice(1).map((x, i) => +(x.t - p[i].t).toFixed(1)), pause: mid.map((x) => +x.len.toFixed(2)), stop: mid.map((x) => !!x.stop), again: mid.map((x) => !!x.again), after: mid.map((x) => `${a.display[x.i]} | ${a.display[x.i + 1]}`) });
    }
    clean(c);
  } catch (e) { cuts.push({ key: a.key, r: cfg.reciters[r].short, error: String(e.message).slice(0, 160) }); }
}
// 2) where the voice starts and ends in the files
const ends = [];
let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const sample = Array.from({ length: Number(process.env.SAMPLE || 70) }, () => ayahs[Math.floor(rnd() * ayahs.length)]).filter((a) => letters[a.index] < 160 && a.ayah > 1);
for (const r of cfg.reciters.keys()) for (const a of sample) {
  try { const c = await ayahClip(a, at(r)); const v = voiceBounds(c), w = c.timing.words; ends.push({ key: a.key, r: cfg.reciters[r].short, d: +c.audio.duration.toFixed(2), head: +v.start.toFixed(2), tail: +(c.audio.duration - v.end).toFixed(2), beforeWord: +(w[0][0] - v.start).toFixed(2), afterWord: +(v.end - w.at(-1)[1]).toFixed(2) }); clean(c); }
  catch (e) { ends.push({ key: a.key, r: cfg.reciters[r].short, error: String(e.message).slice(0, 120) }); }
}
// 3) whole posts as they would be published: length, and the level right at the end of the voice (the fade must come after it)
const posts = [];
for (const [k, key] of (process.env.POSTS || '2:49,2:53,18:1,2:61').split(',').entries()) {
  try {
    const from = ayahs.findIndex((a) => a.key === key);
    const p = await planPost(ayahs, from, at(k % cfg.reciters.length), { name: `check-${k}`, hook: 'line' });
    const a = p.props.ayat;
    posts.push({ key: p.key, r: p.props.reciterName, seconds: +p.seconds.toFixed(2), afterLastWord: +(p.seconds - (a.at(-1).start + a.at(-1).words.at(-1)[1])).toFixed(2), firstWordAt: +(a[0].start + a[0].words[0][0]).toFixed(2), betweenAyat: a.slice(1).map((x, i) => +((x.start + x.words[0][0]) - (a[i].start + a[i].words.at(-1)[1])).toFixed(2)) });
  } catch (e) { posts.push({ key, error: String(e.message).slice(0, 200) }); }
}
const okc = cuts.filter((t) => !t.error), oke = ends.filter((t) => !t.error);
const q = (l, f, p) => { const s = l.map(f).sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const by = (list, f) => Object.fromEntries(cfg.reciters.map((r) => [r.short, f(list.filter((x) => x.r === r.short))]));
const all = okc.flatMap((c) => c.pause.map((x, i) => ({ pause: x, stop: c.stop[i], again: c.again[i] })));
const summary = {
  cuts: { videos: okc.length, overMinute: okc.filter((c) => Math.max(...c.lens) > 58.7).length, shorterThan15s: okc.filter((c) => Math.min(...c.lens) < 15).length, cuts: all.length, atPause: all.filter((x) => x.pause >= 0.2).length, atStopSign: all.filter((x) => x.stop).length, repeatsAfter: all.filter((x) => x.again).length, errors: cuts.length - okc.length },
  silence: by(oke, (l) => ({ head: [0.05, 0.5, 0.95].map((p) => q(l, (x) => x.head, p)), tail: [0.05, 0.5, 0.95].map((p) => q(l, (x) => x.tail, p)), beforeWord: q(l, (x) => x.beforeWord, 0.95), afterWord: [0.05, 0.5, 0.95].map((p) => q(l, (x) => x.afterWord, p)) })),
  posts, errors: ends.length - oke.length,
};
console.log('SUMMARY', JSON.stringify(summary));
fs.mkdirSync('out/review', { recursive: true });
fs.writeFileSync('out/review/report.json', JSON.stringify({ summary, cuts, ends }, null, 1));
