// Publishes Facebook's next queued reel right now (a live test), keeping mushaf order:
// the scheduled copy of that passage is removed first, so nothing is posted twice.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig } from './lib/config.mjs';
import { chunkCaptions } from './lib/content.mjs';
import { videoFor } from './lib/videos.mjs';
import { publishReel } from './lib/facebook.mjs';

const cfg = loadConfig();
const token = process.env.FB_PAGE_TOKEN;
const pageId = cfg.platforms.facebook.pageId;
const V = process.env.FB_GRAPH_VERSION || 'v27.0';
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const STATE = 'state/publish.json';
const state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const fb = state.platforms.facebook;
const item = fb.scheduled.find((x) => !x.ok && new Date(x.dueAt).getTime() > Date.now());
if (!item) { console.log('nothing queued on facebook'); process.exit(0); }

const res = await fetch(`https://graph.facebook.com/${V}/${item.postId}?access_token=${encodeURIComponent(token)}`, { method: 'DELETE' });
console.log(`removed scheduled ${item.key}:`, res.status, (await res.text()).slice(0, 120));

const [a, b] = item.key.split('-');
const from = ayahs.findIndex((x) => x.key === a), to = ayahs.findIndex((x) => x.key === b);
const files = [];
for (let i = from; i <= to; i++) files.push((await videoFor(ayahs[i], ayahs, cfg)).file);
fs.mkdirSync('.cache/chunks', { recursive: true });
const list = path.resolve('.cache/chunks/fb-now.txt'), out = path.resolve('.cache/chunks/fb-now.mp4');
fs.writeFileSync(list, files.map((f) => `file '${path.resolve(f)}'`).join('\n'));
execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', out]);
const cap = chunkCaptions(ayahs.slice(from, to + 1), cfg);
const r = await publishReel({ pageId, token, file: out, description: cap.full });
item.postId = r.videoId; item.dueAt = new Date().toISOString();
fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
console.log(`✔ facebook ${item.key} published now · video ${r.videoId}`);
