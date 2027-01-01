// Removes every post still waiting to go out (Buffer and Facebook) and rewinds each platform to the first of them,
// so the next normal run re-plans them on the current schedule (used when the rhythm changes, e.g. to hourly).
// Nothing is skipped: the pointer goes back to the earliest unsent key.   node scripts/requeue.mjs
import fs from 'node:fs';
import { deletePost } from './lib/buffer.mjs';
import { deleteReel } from './lib/facebook.mjs';
import { deleteShort } from './lib/youtube.mjs';

const STATE = 'state/publish.json';
const state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const token = process.env.FB_PAGE_TOKEN;
const KEEP = Object.fromEntries((process.env.KEEP || '').split(',').filter(Boolean).map((x) => x.split(':'))); // KEEP="tiktok:1": leave that many of the earliest
const now = Date.now() + 5 * 60000; // leave alone anything due in the next 5 minutes

const remove = (platform, s) => (platform === 'facebook' ? deleteReel(s.postId, token) : platform === 'youtube' ? deleteShort(s.postId) : deletePost(s.postId));

for (const [platform, st] of Object.entries(state.platforms)) {
  // the weekly fixed videos: a removed one is simply planned again by the next run, inside its own window
  for (const s of (st.specials || []).filter((x) => !x.ok && new Date(x.dueAt).getTime() > now)) {
    try { await remove(platform, s); st.specials = st.specials.filter((x) => x !== s); console.log(`  deleted ${platform} ${s.id} (was ${s.dueAt})`); }
    catch (e) { console.error(`  ✖ could not delete ${platform} ${s.id}: ${e.message.slice(0, 200)}`); }
  }
  for (const s of (st.scenes || []).filter((x) => !x.ok && new Date(x.dueAt).getTime() > now)) {
    try { await remove(platform, s); st.scenes = st.scenes.filter((x) => x !== s); console.log(`  deleted ${platform} scene ${s.id} (was ${s.dueAt})`); }
    catch (e) { console.error(`  ✖ could not delete ${platform} scene ${s.id}: ${e.message.slice(0, 200)}`); }
  }
  const future = st.scheduled.filter((s) => new Date(s.dueAt).getTime() > now).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  for (const s of future.splice(0, Number(KEEP[platform]) || 0)) s.extra = true; // kept, and not counted in the day's cap
  if (!future.length) continue;
  const removed = [];
  for (const s of [...future].reverse()) { // latest first, so a failure leaves a clean, ordered queue
    try {
      await remove(platform, s);
      removed.push(s);
      console.log(`  deleted ${platform} ${s.key} (was ${s.dueAt})`);
    } catch (e) { console.error(`  ✖ could not delete ${platform} ${s.key}: ${e.message.slice(0, 200)}`); break; } // keep order: stop at the first failure
  }
  if (!removed.length) continue;
  const first = removed.at(-1).key; // the earliest one removed
  st.scheduled = st.scheduled.filter((s) => !removed.includes(s));
  st.next = ayahs.findIndex((a) => a.key === first.split(/[-#]/)[0]);
  st.part = first.includes('#') ? Number(first.split('#')[1].split('/')[0]) - 1 : 0;
  st.dayStart = undefined;
  console.log(`${platform}: rewound to ${first} (${removed.length} removed)`);
}
// ALIGN="restart": every platform starts the khatma again from Al-Fatiha (and the reciter plan starts fresh)
if ((process.env.ALIGN || '').split(',').includes('restart')) {
  for (const [platform, st] of Object.entries(state.platforms)) { st.next = 0; st.part = 0; st.dayStart = undefined; console.log(`${platform}: restarting from 1:1`); }
  state.reciterPlan = {};
}
// ALIGN="facebook=instagram": the first platform continues from the second's position (so both post the same video)
for (const pair of (process.env.ALIGN || '').split(',').filter((x) => x.includes('='))) {
  const [a, b] = pair.split('=');
  if (state.platforms[a] && state.platforms[b]) {
    state.platforms[a].next = state.platforms[b].next; state.platforms[a].part = state.platforms[b].part || 0; state.platforms[a].dayStart = undefined;
    console.log(`${a}: aligned to ${b} at ${ayahs[state.platforms[b].next]?.key}`);
  }
}
fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
