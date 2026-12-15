// Keeps every Buffer channel's queue topped up with the next ayat of the khatma.
// Runs every 2 hours. Free plan holds 10 scheduled posts per channel, so we keep at most 8 queued.
//   node scripts/publish.mjs --check            → verify the key, list channels and schema enums (no posting)
//   node scripts/publish.mjs                    → top up queues (respects publisher.dryRun)
//   node scripts/publish.mjs --test 1           → post the next N ayat per channel ~20 min from now, khatma pointer untouched
//   node scripts/publish.mjs --status           → show what Buffer says about the posts we scheduled (scheduled / sent / error)
import fs from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { zonedToUtcIso, todayIn } from './lib/plan.mjs';
import { captions, chunkCaptions } from './lib/content.mjs';
import { letterCount } from './lib/quran.mjs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { account, enums, inputFields, queryFields, gql, dailyLimits, uploadVideo, createPost } from './lib/buffer.mjs';
import { videoFor, durationOf } from './lib/videos.mjs';
import { notify } from './lib/publish.mjs';

const cfg = loadConfig();
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const TOTAL = ayahs.length;
const STATE = 'state/publish.json';
const args = process.argv.slice(2);
const testN = args.includes('--test') ? Number(args[args.indexOf('--test') + 1] || 1) : 0;
const dry = !testN && (cfg.publisher.dryRun || process.env.DRY_RUN === '1');
const MAX_QUEUE = Number(process.env.MAX_QUEUE) || 8;
const HORIZON_H = Number(process.env.HORIZON_HOURS) || 12;
const DAY = 86400000;

// our platform names ↔ Buffer service names
const SERVICE = { instagram: 'instagram', tiktok: 'tiktok', youtube: 'youtube', facebook: 'facebook' };

const { org, channels } = process.env.MOCK_BUFFER
  ? { org: { id: 'org', name: 'mock' }, channels: ['instagram', 'tiktok', 'youtube'].map((service) => ({ id: `ch-${service}`, service, name: service })) }
  : await account();
console.log('organization:', org.name, org.id);
for (const c of channels) console.log(`channel: ${c.service} · ${c.name} · ${c.id}${c.isLocked ? ' (locked)' : ''}${c.isDisconnected ? ' (disconnected)' : ''}`);

// Read Buffer's live schema for post metadata so field names and enum values always match what the API expects.
async function metadataSchema() {
  if (process.env.MOCK_BUFFER) return null;
  try {
    const root = await inputFields('CreatePostInput');
    const metaType = root.metadata?.type;
    if (!metaType) return null;
    const meta = await inputFields(metaType);
    const out = {};
    for (const platform of ['instagram', 'youtube', 'tiktok', 'facebook']) {
      const key = Object.keys(meta).find((k) => k.toLowerCase().startsWith(platform));
      if (key && meta[key].type) out[platform] = { key, fields: await inputFields(meta[key].type) };
    }
    return out;
  } catch (e) { console.warn('schema introspection unavailable, using built-in metadata:', e.message.slice(0, 160)); return null; }
}
const schema = await metadataSchema();
if (schema) for (const [p, m] of Object.entries(schema)) console.log(`metadata ${p} (${m.key}):`, JSON.stringify(m.fields));

if (args.includes('--check')) {
  console.log(JSON.stringify(await enums(['Service', 'PostType', 'PostTypeFacebook', 'YoutubePrivacy', 'ShareMode', 'SchedulingType', 'PostStatus'])));
  process.exit(0);
}

if (args.includes('--status')) {
  const st = fs.existsSync('state/publish.json') ? JSON.parse(fs.readFileSync('state/publish.json', 'utf8')) : { platforms: {} };
  try { console.log('post queries:', JSON.stringify(await queryFields(/^posts?$/))); } catch (e) { console.warn(e.message.slice(0, 200)); }
  const shapes = ['id status dueAt sentAt error { message }', 'id status dueAt sentAt', 'id status dueAt', 'id status'];
  for (const [platform, s] of Object.entries(st.platforms)) {
    for (const item of s.scheduled.slice(0, 4)) {
      let line = 'unknown';
      for (const shape of shapes) {
        try { line = JSON.stringify((await gql(`query($input: PostInput!) { post(input: $input) { ${shape} } }`, { input: { id: item.postId } })).post); break; }
        catch (e) { line = e.message.slice(0, 200); }
      }
      console.log(`status ${platform} ${item.key} due ${item.dueAt}: ${line}`);
    }
  }
  process.exit(0);
}

if (cfg.publisher.hold && !testN) { console.log('publisher on hold (config publisher.hold) — nothing scheduled'); process.exit(0); }

const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { platforms: {} };
const now = Date.now();
const localDate = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: cfg.schedule.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const minutes = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;
const start = new Date(`${cfg.khatma.startDate}T00:00:00Z`).getTime();
const end = start + cfg.khatma.durationDays * DAY;

// Engagement-weighted slots: each post of the day gets an equal share of the audience's activity curve,
// so posts are denser in peak hours (after Isha) and sparser in lulls. Curves live in config/channel.json.
function daySlots(dateStr, nextAtStart, cap, platform) {
  const day = new Date(`${dateStr}T00:00:00Z`).getTime();
  if (day < start) return [];
  const remaining = TOTAL - nextAtStart;
  if (remaining <= 0) return [];
  const daysLeft = Math.max(1, Math.round((end - day) / DAY));
  const count = Math.min(cap, Math.ceil(remaining / daysLeft), remaining);
  const fixed = cfg.platforms[platform]?.times;
  if (fixed?.length) return fixed.slice(0, count).map((t) => zonedToUtcIso(dateStr, t, cfg.schedule.timezone));
  const w0 = minutes(cfg.schedule.windowStart), w1 = minutes(cfg.schedule.windowEnd);
  const curve = cfg.schedule.engagement?.[platform] || {};
  const weight = (m) => curve[String(Math.floor(m / 60))] ?? 1;
  const cdf = [];
  let total = 0;
  for (let m = w0; m < w1; m++) { total += weight(m); cdf.push(total); }
  const out = [];
  let prev = -Infinity;
  for (let i = 0; i < count; i++) {
    const target = Math.max(1, (i / count) * total); // first post opens the window
    let m = w0 + cdf.findIndex((v) => v >= target);
    m = Math.max(m, prev + 20); // never closer than 20 minutes
    prev = m;
    out.push(zonedToUtcIso(dateStr, hhmm(Math.min(m, w1)), cfg.schedule.timezone));
  }
  return out;
}

function builtinMetadata(platform, cap, seconds) {
  if (platform === 'instagram') return { instagram: { type: 'reel', shouldShareToFeed: true } };
  if (platform === 'youtube') return { youtube: { title: cap.ytTitle, categoryId: '27', privacy: 'public', madeForKids: false, notifySubscribers: true, type: seconds <= (cfg.platforms.youtube?.shortsMaxSeconds || 180) ? 'short' : 'regularVideo' } };
  if (platform === 'facebook') return { facebook: { type: 'reel' } };
  return undefined;
}

// What we want on each platform, matched against the live schema: unknown fields are dropped, enum values matched by meaning.
function metadataFor(platform, ayah, cap, seconds) {
  if (!schema?.[platform]) return builtinMetadata(platform, cap, seconds);
  const { key, fields } = schema[platform];
  const isShort = seconds <= (cfg.platforms.youtube?.shortsMaxSeconds || 180);
  const coverMs = Math.round(Math.min(cfg.publisher.coverAtSeconds ?? 3, seconds / 2) * 1000);
  const want = {
    instagram: { type: [/^reels?$/i, /reel/i], shouldShareToFeed: true },
    youtube: { title: cap.ytTitle, categoryId: '27', privacy: [/^public$/i, /public/i], madeForKids: false, notifySubscribers: true,
      type: isShort ? [/^shorts?$/i, /short/i] : [/regular/i, /^video$/i], tags: cfg.publisher.youtubeTags },
    tiktok: { title: cap.full.slice(0, 90) },
    facebook: { type: [/^reels?$/i, /reel/i] },
  }[platform] || {};
  const out = {};
  for (const [name, f] of Object.entries(fields)) {
    let v = want[name];
    if (v === undefined && /thumb|cover/i.test(name) && /Int|Float/.test(f.type || '')) v = /second/i.test(name) ? coverMs / 1000 : coverMs;
    if (v === undefined && f.required && f.kind === 'ENUM') v = [/^public|everyone|reel|short/i, /./];
    if (v === undefined) continue;
    if (f.kind === 'ENUM') {
      const values = Array.isArray(f.values) ? f.values : [];
      const pats = Array.isArray(v) ? v : [new RegExp(`^${v}$`, 'i')];
      const hit = pats.map((re) => values.find((x) => re.test(x))).find(Boolean);
      if (!hit) { console.warn(`  ${platform}.${name}: no enum value matches (${values.join(', ')})`); continue; }
      v = hit;
    }
    out[name] = v;
  }
  for (const [name, f] of Object.entries(fields)) if (f.required && out[name] === undefined) console.warn(`  ${platform}.${name} is required by Buffer but not set`);
  return { [key]: out };
}

function clip(text, limit) {
  const max = limit || cfg.publisher.maxCaptionChars || 2100;
  if (text.length <= max) return text;
  const tail = text.slice(text.lastIndexOf('\n\n'));
  return text.slice(0, max - tail.length - 2) + '…﴾' + tail;
}

// YouTube (2 posts/day on Buffer free): each Short is a run of consecutive ayat, sized so the khatma still ends on time.
const letters = ayahs.map((a) => Math.max(1, letterCount(a.words.join(' '))));
const MAX_SHORT_S = Number(cfg.platforms.youtube?.chunkMaxSeconds) || 170;
function chunkPlan(from, dueIso) {
  const remainingLetters = letters.slice(from).reduce((a, b) => a + b, 0);
  const postsLeft = Math.max(1, Math.floor((end - new Date(dueIso).getTime()) / DAY) * (cfg.platforms.youtube?.dailyCap || 2) + 1);
  const budget = remainingLetters / postsLeft;
  const out = [];
  let sum = 0;
  for (let i = from; i < TOTAL; i++) {
    if (out.length && sum + letters[i] / 2 > budget) break; // stop nearer the budget
    out.push(i); sum += letters[i];
  }
  return out;
}
async function buildChunk(from, dueIso) {
  let idx = chunkPlan(from, dueIso);
  const clips = [];
  for (const i of idx) { const { file } = await videoFor(ayahs[i], ayahs, cfg); clips.push({ i, file, s: durationOf(file) }); }
  while (clips.length > 1 && clips.reduce((a, c) => a + c.s, 0) > MAX_SHORT_S) clips.pop(); // Shorts must stay under 3 minutes
  const seconds = clips.reduce((a, c) => a + c.s, 0);
  if (clips.length === 1) return { indices: [clips[0].i], file: clips[0].file, seconds };
  fs.mkdirSync('.cache/chunks', { recursive: true });
  const list = path.resolve(`.cache/chunks/${ayahs[clips[0].i].key.replace(':', '-')}.txt`);
  const file = list.replace(/\.txt$/, '.mp4');
  fs.writeFileSync(list, clips.map((c) => `file '${path.resolve(c.file)}'`).join('\n'));
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', file]);
  return { indices: clips.map((c) => c.i), file, seconds: durationOf(file) };
}

// which ayat to schedule, per platform
const jobs = [];
const today = todayIn(cfg.schedule.timezone);
const tomorrow = todayIn(cfg.schedule.timezone, 1);
for (const [platform, p] of Object.entries(cfg.platforms)) {
  if (!p.enabled) continue;
  const channel = channels.find((c) => c.service === SERVICE[platform] && !c.isDisconnected);
  if (!channel) { console.warn(`no connected Buffer channel for ${platform}, skipped`); continue; }
  const st = (state.platforms[platform] ??= { next: (cfg.khatma.startFromAyah || 1) - 1, scheduled: [] });
  st.scheduled = st.scheduled.filter((s) => new Date(s.dueAt).getTime() > now - DAY); // keep a day of history
  if (testN) {
    for (let i = 0; i < testN; i++) jobs.push({ platform, channel, index: st.next + i, dueAt: new Date(now + (20 + i * 10) * 60000).toISOString(), test: true });
    continue;
  }
  if (st.dayStart?.date !== today) st.dayStart = { date: today, next: st.next };
  const pending = st.scheduled.filter((s) => new Date(s.dueAt).getTime() > now).length;
  let free = MAX_QUEUE - pending;
  const lastDue = Math.max(now + 20 * 60000, ...st.scheduled.map((s) => new Date(s.dueAt).getTime() + 60000));
  const used = {};
  const todaySlots = daySlots(today, st.dayStart.next, p.dailyCap, platform);
  const slots = [...todaySlots, ...daySlots(tomorrow, st.dayStart.next + todaySlots.length, p.dailyCap, platform)]
    .filter((iso) => { const t = new Date(iso).getTime(); return t >= lastDue && t <= now + HORIZON_H * 3600000; })
    .filter((iso) => { // never exceed the platform's daily cap on a local day, counting posts already scheduled
      const d = localDate(iso);
      used[d] ??= st.scheduled.filter((x) => localDate(x.dueAt) === d).length;
      if (used[d] >= p.dailyCap) return false;
      used[d]++; return true;
    });
  let idx = st.next;
  for (const dueAt of slots) {
    if (free <= 0 || idx >= TOTAL) break;
    if (platform === 'youtube' && cfg.platforms.youtube?.chunked) { jobs.push({ platform, channel, index: TOTAL + jobs.length, dueAt, chunk: true }); free--; continue; }
    jobs.push({ platform, channel, index: idx++, dueAt });
    free--;
  }
}

console.log(`${dry ? '[dry run] ' : ''}${jobs.length} posts to schedule`);
if (!jobs.length) process.exit(0);

const limits = dry ? {} : await dailyLimits([...new Set(jobs.map((j) => j.channel.id))]);
const assets = new Map();
const done = [], failed = [];
const blocked = new Set();
jobs.sort((a, b) => a.index - b.index || a.dueAt.localeCompare(b.dueAt));
for (const job of jobs) {
  if (blocked.has(job.platform)) continue;
  if (job.chunk) {
    const st = state.platforms[job.platform];
    const label = () => `${ayahs[st.next]?.key}…`;
    try {
      if (st.next >= TOTAL) continue;
      if (limits[job.channel.id]?.isAtLimit) { console.warn(`${job.platform}: Buffer daily posting limit reached`); blocked.add(job.platform); continue; }
      if (dry) { const plan = chunkPlan(st.next, job.dueAt); console.log(`  would schedule ${ayahs[plan[0]].key}–${ayahs[plan.at(-1)].key} (${plan.length} ayat) on youtube at ${job.dueAt}`); st.next = plan.at(-1) + 1; continue; }
      const c = await buildChunk(st.next, job.dueAt);
      const list = c.indices.map((i) => ayahs[i]);
      const cap = chunkCaptions(list, cfg);
      const id = await uploadVideo(c.file, org.id);
      const post = await createPost({
        channelId: job.channel.id, text: clip(cap.full, 4800), schedulingType: 'automatic', mode: 'customScheduled', dueAt: job.dueAt,
        assets: [{ video: { id } }], metadata: metadataFor('youtube', list[0], cap, c.seconds), needsApproval: false, source: 'wasl-khatma',
      });
      const key = `${list[0].key}-${list.at(-1).key}`;
      st.next = c.indices.at(-1) + 1;
      st.scheduled.push({ key, dueAt: job.dueAt, postId: post.id });
      fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
      done.push(`youtube ${key} → ${job.dueAt}`);
      console.log(`  ✔ youtube ${key} (${list.length} ayat, ${c.seconds.toFixed(0)}s) at ${job.dueAt}`);
    } catch (e) {
      console.error(`  ✖ youtube ${label()}: ${e.message}`);
      failed.push(`youtube ${label()}: ${String(e.message).slice(0, 160)}`);
      blocked.add(job.platform);
    }
    continue;
  }
  const ayah = ayahs[job.index];
  try {
    if (limits[job.channel.id]?.isAtLimit) { console.warn(`${job.platform}: Buffer daily posting limit reached`); blocked.add(job.platform); continue; }
    const cap = captions(ayah, cfg);
    if (dry) { console.log(`  would schedule ${ayah.key} on ${job.platform} at ${job.dueAt}`, JSON.stringify(metadataFor(job.platform, ayah, cap, 60))); continue; }
    let a = assets.get(job.index);
    if (!a) {
      const { file, source } = await videoFor(ayah, ayahs, cfg);
      a = { id: await uploadVideo(file, org.id), seconds: durationOf(file), source };
      assets.set(job.index, a);
    }
    const post = await createPost({
      channelId: job.channel.id, text: clip(cap.full), schedulingType: 'automatic', mode: 'customScheduled', dueAt: job.dueAt,
      assets: [{ video: { id: a.id } }], metadata: metadataFor(job.platform, ayah, cap, a.seconds), needsApproval: false, source: 'wasl-khatma',
    });
    const st = state.platforms[job.platform];
    if (!job.test) { st.next = job.index + 1; st.scheduled.push({ key: ayah.key, dueAt: job.dueAt, postId: post.id }); }
    done.push(`${job.platform} ${ayah.key} → ${job.dueAt}`);
    console.log(`  ✔ ${job.platform} ${ayah.key} at ${job.dueAt} (${a.source})`);
    if (!job.test) fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
  } catch (e) {
    console.error(`  ✖ ${job.platform} ${ayah.key}: ${e.message}`);
    failed.push(`${job.platform} ${ayah.key}: ${String(e.message).slice(0, 160)}`);
    blocked.add(job.platform); // keep mushaf order: stop this platform until the next run
  }
}
if (!dry) fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
const progress = Object.entries(state.platforms).map(([p, s]) => `${p}: ${s.next}/${TOTAL}`).join(' · ');
if (done.length || failed.length) await notify(`📖 وصل${testN ? ' (تجربة)' : ''}: اتجدول ${done.length}${failed.length ? ` · فشل ${failed.length}\n${failed.join('\n')}` : ''}\n${progress}`);
if (failed.length) process.exitCode = 1;
