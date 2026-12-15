// One-off: removes the posts still waiting in Buffer and opens the khatma with a single video of a whole passage
// (default: Al-Fatiha complete) at a given time on every channel.  node scripts/reset-start.mjs --to 7 --at 2026-12-15T04:00:00Z
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig } from './lib/config.mjs';
import { chunkCaptions } from './lib/content.mjs';
import { account, gql, inputFields, uploadVideo, createPost } from './lib/buffer.mjs';
import { videoFor, durationOf } from './lib/videos.mjs';

const cfg = loadConfig();
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const to = Number(arg('--to', 7));
const at = arg('--at');
const STATE = 'state/publish.json';
const state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const { org, channels } = await account();

// 1) find Buffer's delete mutation in the live schema
const REF = 'kind name ofType { kind name ofType { kind name } }';
const named = (t) => { while (t.ofType) t = t.ofType; return t; };
const muts = (await gql(`{ __schema { mutationType { fields { name args { name type { ${REF} } } type { ${REF} } } } } }`)).__schema.mutationType.fields;
const del = muts.find((f) => /^deletePost$/i.test(f.name)) || muts.find((f) => /delete.*post|remove.*post/i.test(f.name));
console.log('delete mutation:', del?.name, JSON.stringify(del?.args?.map((a) => a.name)));
async function deletePost(id) {
  const a = del.args[0];
  const t = named(a.type);
  let value = id;
  if (t.kind === 'INPUT_OBJECT') { const f = await inputFields(t.name); const k = Object.keys(f).find((x) => /^(id|postId)$/i.test(x)); value = { [k]: id }; }
  const ret = named(del.type);
  const sel = ret.kind === 'SCALAR' || ret.kind === 'ENUM' ? '' : ret.kind === 'UNION' || ret.kind === 'INTERFACE' ? '{ __typename ... on MutationError { message } }' : '{ __typename }';
  const typeStr = `${t.name}${a.type.kind === 'NON_NULL' ? '!' : ''}`;
  return gql(`mutation($v: ${typeStr}) { ${del.name}(${a.name}: $v) ${sel} }`, { v: value });
}

// 2) remove every queued post that has not gone out yet
const now = Date.now();
for (const [platform, st] of Object.entries(state.platforms)) {
  const keep = [];
  for (const s of st.scheduled) {
    if (new Date(s.dueAt).getTime() <= now) { keep.push(s); continue; }
    try { console.log(`  deleted ${platform} ${s.key}:`, JSON.stringify(await deletePost(s.postId))); }
    catch (e) { console.error(`  ✖ could not delete ${platform} ${s.key}: ${e.message.slice(0, 200)}`); keep.push(s); }
  }
  st.scheduled = keep;
}

// 3) one video of the whole passage (--to 0: only clear the queue)
if (to === 0) { for (const st of Object.values(state.platforms)) st.dayStart = undefined; fs.writeFileSync(STATE, JSON.stringify(state, null, 2)); console.log('queue cleared'); process.exit(0); }
const list = ayahs.slice(0, to);
const files = [];
for (const a of list) files.push((await videoFor(a, ayahs, cfg)).file);
fs.mkdirSync('.cache/chunks', { recursive: true });
const listFile = path.resolve('.cache/chunks/start.txt'), out = path.resolve('.cache/chunks/start.mp4');
fs.writeFileSync(listFile, files.map((f) => `file '${path.resolve(f)}'`).join('\n'));
execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', out]);
const seconds = durationOf(out);
const cap = chunkCaptions(list, cfg);
console.log(`passage ${list[0].key}–${list.at(-1).key}: ${seconds.toFixed(1)} s · title: ${cap.ytTitle}`);
const id = await uploadVideo(out, org.id);
const meta = {
  instagram: { instagram: { type: 'reel', shouldShareToFeed: true } },
  tiktok: { tiktok: { title: cap.full.slice(0, 90) } },
  youtube: { youtube: { title: cap.ytTitle, categoryId: '27', privacy: 'public', madeForKids: false, notifySubscribers: true, type: 'short' } },
};
const key = `${list[0].key}-${list.at(-1).key}`;
for (const platform of ['instagram', 'tiktok', 'youtube']) {
  const ch = channels.find((c) => c.service === platform && !c.isDisconnected);
  if (!ch) continue;
  try {
    const post = await createPost({ channelId: ch.id, text: cap.full, schedulingType: 'automatic', mode: 'customScheduled', dueAt: at,
      assets: [{ video: { id } }], metadata: meta[platform], needsApproval: false, source: 'wasl-khatma' });
    const st = (state.platforms[platform] ??= { scheduled: [] });
    st.next = to; st.scheduled.push({ key, dueAt: at, postId: post.id });
    st.dayStart = { date: at.slice(0, 10), next: to };
    console.log(`  ✔ ${platform} ${key} at ${at}`);
  } catch (e) { console.error(`  ✖ ${platform}: ${e.message.slice(0, 300)}`); process.exitCode = 1; }
}
fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
