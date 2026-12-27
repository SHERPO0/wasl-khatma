// Which reciters read each short ayah of data/scenes/ayat.json so that it can stand alone: an excerpt is only used in a voice
// that really pauses at both of its edges, and never where he goes back and repeats. Writes, per reciter, the piece of the
// file to take and the time of every word inside it.
//   RECITER_INDEX=0 node scripts/scene-audit.mjs   →  out/audit-0.json
import fs from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { sceneVoice } from './lib/scene-voice.mjs';

const i = Number(process.env.RECITER_INDEX || 0);
const cfg = loadConfig();
const ayahs = new Map(JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8')).map((a) => [a.key, a]));
const out = {};
for (const e of JSON.parse(fs.readFileSync('data/scenes/ayat.json', 'utf8'))) {
  try {
    const v = await sceneVoice(e, ayahs, cfg, i, { audio: false });
    out[e.id] = v;
    console.log(`${e.id} ${cfg.reciters[i].id}: ${v.ok ? '✔' : '✖ ' + v.why} ${v.seconds?.toFixed(1)} s`);
  } catch (err) { out[e.id] = { ok: false, why: err.message.slice(0, 120) }; console.warn(`${e.id}: ${err.message.slice(0, 200)}`); }
}
fs.mkdirSync('out', { recursive: true });
fs.writeFileSync(`out/audit-${i}.json`, JSON.stringify(out));
