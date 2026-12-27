// The recitation of one short ayah in every reciter's voice, ready for a «scene» video (see src/themes/Scene.tsx):
// one .m4a per reciter, starting on the first letter, with the time of every word in out/review/report.json.
//   node scripts/scene-voices.mjs 93:5
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './lib/config.mjs';
import { ayahClip, passagePropsFromClips, voiceBounds } from './lib/passage.mjs';

const key = process.argv[2] || '93:5';
const cfg = loadConfig();
const ayah = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8')).find((a) => a.key === key);
if (!ayah) throw new Error(`no ayah ${key}`);
const dir = 'out/review';
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });

const voices = {};
for (const [i, r] of cfg.reciters.entries()) {
  try {
    const c = { ...cfg, rotation: { ...cfg.rotation, mode: 'per-post', index: i } };
    const clip = await ayahClip(ayah, c);
    const v = voiceBounds(clip);
    const props = passagePropsFromClips([clip], c, { name: `scene-${r.id}`, hook: 'scene' });
    const a = props.ayat.at(-1);
    fs.copyFileSync(path.join('public', props.audio), path.join(dir, `${r.id}.m4a`));
    voices[r.id] = { name: r.name, duration: props.duration, words: a.words.map(([s, e]) => [+(a.start + s).toFixed(3), +(a.start + e).toFixed(3)]), file: { voice: v, duration: clip.audio.duration, hq: clip.hqShift || null } };
    console.log(`${r.id}: ${props.duration.toFixed(2)} s  ${a.display.map((w, k) => `${w} ${voices[r.id].words[k].join('–')}`).join('  ')}`);
  } catch (e) { console.warn(`${r.id}: ${e.message}`); }
}
fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify({ key, words: ayah.display, voices }, null, 1));
