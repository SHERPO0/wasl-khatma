// Fetches every finished scene video that is still waiting, the way the publisher will, and says what is in it. Posts nothing.
//   node scripts/check-scenes.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { readScenes, onShelf, sceneFile } from './lib/scenes.mjs';

const st = JSON.parse(fs.readFileSync('state/publish.json', 'utf8')).platforms;
let bad = 0;
for (const s of readScenes().filter((x) => onShelf(x))) {
  const left = ['instagram', 'tiktok', 'facebook', 'youtube'].filter((p) => !(st[p]?.scenes || []).some((x) => x.id === s.id && !x.failed));
  if (!left.length) continue;
  try { const f = sceneFile(s); console.log(`✔ ${s.id} ${s.range} ${s.scene}/${s.look} ${s.reciter} · ${execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,nb_frames:format=duration,size', '-of', 'csv=p=0', f]).toString().trim().replace(/\n/g, ' · ')} · waiting on ${left.join(', ')}`); }
  catch (e) { bad++; console.error(`✖ ${s.id} ${s.file}: ${e.message.slice(0, 200)}`); }
}
process.exitCode = bad ? 1 : 0;
