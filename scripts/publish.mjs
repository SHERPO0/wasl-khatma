// Keeps every Buffer channel's queue topped up with the next passages (مقاطع) of the khatma.
// Runs every 2 hours. Free plan holds 10 scheduled posts per channel, so we keep at most 8 queued.
//   node scripts/publish.mjs --check            → verify the key, list channels and schema enums (no posting)
//   node scripts/publish.mjs                    → top up queues (respects publisher.dryRun)
//   node scripts/publish.mjs --status           → show what Buffer says about the posts we scheduled (scheduled / sent / error)
import fs from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { zonedToUtcIso, todayIn } from './lib/plan.mjs';
import { chunkCaptions } from './lib/content.mjs';
import { buildPassages } from './lib/passages.mjs';
import { letterCount } from './lib/quran.mjs';
import { publishReel, reelStatus, deleteReel, reelsPublic, accessUntil } from './lib/facebook.mjs';
import { publishShort, shortStatus, deleteShort, youtubeChannel, youtubeMissing } from './lib/youtube.mjs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { account, enums, inputFields, queryFields, gql, channelPosts, uploadVideo, createPost, deletePost, postStatus, postStatuses, usage } from './lib/buffer.mjs';
import { videoFor, durationOf } from './lib/videos.mjs';
import { notify } from './lib/publish.mjs';
import { planPost, reciterFor, chooseReciter } from './lib/passage.mjs';
import { renderPassage, closePassageBrowser } from './lib/render-passage.mjs';
import { logPost, readLearning, readLedger, pick, pickMany, slotPriors, dayBoost } from './lib/learn.mjs';
import { specialsOn, clearOf, reciterOrder, openingOf, captionCfg } from './lib/specials.mjs';
import { readScenes, inCampaign, sceneTimes, nextScene, provenScores, sceneJob, sceneFile, sceneCaption } from './lib/scenes.mjs';

const cfg = loadConfig();
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const TOTAL = ayahs.length;
const STATE = 'state/publish.json';
const args = process.argv.slice(2);
const dry = (cfg.publisher.dryRun || process.env.DRY_RUN === '1');
const MAX_QUEUE = Number(process.env.MAX_QUEUE) || 8;
const PASSAGE = (cfg.render?.mode === 'passage');
// render-at-publish: every post is rendered on the runner, so look only a few hours ahead per run
const HORIZON_H = Number(process.env.HORIZON_HOURS) || 14; // posts are on the platforms' own schedules half a day ahead: a few dead hours on GitHub cost nothing
const DAY = 86400000;

// our platform names ↔ Buffer service names
const SERVICE = { instagram: 'instagram', tiktok: 'tiktok', youtube: 'youtube', facebook: 'facebook' };

// Buffer's free plan has a small API quota, so answers that rarely change are cached in state/buffer-cache.json
// (committed by the workflow): the account and channels for 6 hours, the post schema for a week.
const CACHE = 'state/buffer-cache.json';
const cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {};
async function cached(name, hours, fn) {
  const hit = cache[name];
  if (hit && Date.now() - new Date(hit.at).getTime() < hours * 3600000 && !process.env.REFRESH_CACHE) return structuredClone(hit.value);
  const value = await fn();
  if (value != null) { cache[name] = { at: new Date().toISOString(), value }; if (!dry) fs.writeFileSync(CACHE, JSON.stringify(cache, null, 2)); }
  return structuredClone(value);
}
const { org, channels } = process.env.MOCK_BUFFER
  ? { org: { id: 'org', name: 'mock' }, channels: ['instagram', 'tiktok', 'youtube'].map((service) => ({ id: `ch-${service}`, service, name: service })) }
  : await cached('account', 6, account);
console.log('organization:', org.name, org.id);
// Facebook Page: published directly through Meta's API (Buffer's free plan has no 4th channel)
const FB = cfg.platforms.facebook || {};
const FB_TOKEN = process.env.FB_PAGE_TOKEN;
if (FB.enabled && FB.pageId && FB_TOKEN) channels.push({ id: `fb:${FB.pageId}`, service: 'facebook', name: 'Facebook Page (direct)', direct: true });
else if (FB.enabled) console.warn('facebook: enabled but FB_PAGE_TOKEN secret or pageId missing — skipped');
// YouTube: also direct, through Google's own API (Buffer's free plan stopped publishing to YouTube at the end of December 2026).
// With no working login YouTube is left out of the run, nothing else changes; a login that stopped working turns the run red.
let ytTrouble = null;
if (cfg.platforms.youtube?.direct) {
  for (let i = channels.length - 1; i >= 0; i--) if (channels[i].service === 'youtube') channels.splice(i, 1);
  const missing = process.env.MOCK_BUFFER ? [] : youtubeMissing();
  if (missing.length) console.warn(`youtube: not connected yet (secrets missing: ${missing.join(', ')}), skipped`);
  else {
    try { const y = process.env.MOCK_BUFFER ? { id: 'mock', name: 'mock' } : await youtubeChannel(cfg.platforms.youtube.channelId); channels.push({ id: `yt:${y.id}`, service: 'youtube', name: `${y.name} (direct)`, direct: true }); }
    catch (e) { ytTrouble = e.message.slice(0, 160); console.error(`youtube: ${ytTrouble}`); }
  }
}
const DIRECT = new Set(['facebook', ...(cfg.platforms.youtube?.direct ? ['youtube'] : [])]); // platforms Buffer has no part in
const connected = (platform) => channels.some((c) => c.service === platform);
/** posts a finished video on a direct platform; returns { id, scheduled } */
async function publishDirect(platform, file, cap, dueAt) {
  if (platform === 'youtube') return { id: await publishShort({ file, title: cap.ytTitle, description: clip(cap.full, 4800), tags: cfg.publisher.youtubeTags, dueAt }), scheduled: true };
  const r = await publishReel({ pageId: FB.pageId, token: FB_TOKEN, file, description: clip(cap.full), dueAt });
  return { id: r.videoId, scheduled: r.scheduled };
}
/** a post's state on a direct platform, or null when it cannot be told */
const directStatus = async (platform, id) => (!connected(platform) ? null : platform === 'youtube' ? shortStatus(id) : reelStatus(id, FB_TOKEN));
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
const schema = process.env.MOCK_BUFFER ? null : await cached('schema', 24 * 7, metadataSchema);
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

if (cfg.publisher.hold) { console.log('publisher on hold (config publisher.hold) — nothing scheduled'); process.exit(0); }

const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { platforms: {} };
const now = Date.now();
const LEARN = readLearning();
const localTime = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: cfg.schedule.timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const localDate = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: cfg.schedule.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const minutes = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;
const start = new Date(`${cfg.khatma.startDate}T00:00:00Z`).getTime();
const end = start + cfg.khatma.durationDays * DAY;

function builtinMetadata(platform, cap, seconds) {
  if (platform === 'instagram') return { instagram: { type: 'reel', shouldShareToFeed: true } };
  if (platform === 'youtube') return { youtube: { title: cap.ytTitle, categoryId: '27', privacy: 'public', madeForKids: false, notifySubscribers: true, type: seconds <= (cfg.platforms.youtube?.shortsMaxSeconds || 180) ? 'short' : 'regularVideo' } };
  if (platform === 'facebook') return { facebook: { type: 'reel' } };
  return undefined;
}

// What we want on each platform, matched against the live schema: unknown fields are dropped, enum values matched by meaning.
function metadataFor(platform, ayah, cap, seconds, cover = cfg.publisher.coverAtSeconds ?? 3) {
  if (!schema?.[platform]) return builtinMetadata(platform, cap, seconds);
  const { key, fields } = schema[platform];
  const isShort = seconds <= (cfg.platforms.youtube?.shortsMaxSeconds || 180);
  const coverMs = Math.round(Math.min(cover, seconds * 0.9) * 1000);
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

// ── Passages ───────────────────────────────────────────────────────────────────────────────────────
// Every post is a whole passage (مقطع): thematic sections (rukūʿ) split only at ayah ends, ~60–90 s (scripts/lib/passages.mjs).
const passages = buildPassages(ayahs, cfg.passages || {});
const ayahEst = ayahs.map((a) => Math.max(1, letterCount(a.words.join(' '))) * (cfg.passages?.secPerLetter || 0.35) + 0.6);
const passageAt = new Map(passages.map((p, i) => [p.from, i]));
const passageIndexFor = (ayahIdx) => passageAt.get(ayahIdx) ?? passages.findIndex((p) => p.from <= ayahIdx && ayahIdx <= p.to);
const passagesLeft = (ayahIdx) => (ayahIdx >= TOTAL ? 0 : passages.length - passageIndexFor(ayahIdx));
const MAX_SHORT_S = Number(cfg.platforms.youtube?.chunkMaxSeconds) || 55;

// YouTube: a Short over 1 minute with any Content ID claim is blocked worldwide, so every YouTube video stays
// under a minute: passages split at ayah ends into ≤55 s pieces; an ayah longer than that is cut at the
// reciter's own pauses into parts (#1/2, #2/2).
// Platforms that take under-a-minute videos (config: platforms.<name>.underMinute)
const isShort = (platform) => PASSAGE || Boolean(cfg.platforms[platform]?.underMinute);
const shortUnits = [];
for (const p of passages) {
  let cur = null;
  for (let i = p.from; i <= p.to; i++) {
    const s = ayahEst[i];
    if (s > MAX_SHORT_S) {
      if (cur) { shortUnits.push(cur); cur = null; }
      const parts = Math.ceil(s / (MAX_SHORT_S - 3));
      for (let j = 0; j < parts; j++) shortUnits.push({ from: i, to: i, part: j, parts, estSeconds: s / parts });
      continue;
    }
    if (cur && cur.estSeconds + s > MAX_SHORT_S) { shortUnits.push(cur); cur = null; }
    if (!cur) cur = { from: i, to: i, estSeconds: 0 };
    cur.to = i; cur.estSeconds += s;
  }
  if (cur) shortUnits.push(cur);
}
const shortIndexFor = (ayahIdx, part = 0) => {
  const covers = (u) => u.from <= ayahIdx && ayahIdx <= u.to;
  const k = shortUnits.findIndex((u) => covers(u) && (u.parts ? u.part === part : true));
  // a slow reciter can need more parts than these estimates say (2:61: three, not two). The last estimated part then stands
  // for the rest: without this the platform looked finished («nothing left») and silently stopped posting
  return k >= 0 ? k : shortUnits.findLastIndex(covers);
};
const shortLeft = (ayahIdx, part = 0) => (ayahIdx >= TOTAL ? 0 : shortUnits.length - shortIndexFor(ayahIdx, part));

// Engagement-weighted slots: each post of the day gets an equal share of the audience's activity curve,
// so posts are denser in peak hours (after Isha) and sparser in lulls. Curves live in config/channel.json.
function daySlots(dateStr, remainingPosts, fullCap, platform) {
  const fixedToday = specialsOn(cfg, dateStr, platform); // the day's fixed videos take the place of khatma posts
  const cap = Math.max(0, fullCap - fixedToday.length);
  const day = new Date(`${dateStr}T00:00:00Z`).getTime();
  if (day < start || remainingPosts <= 0) return [];
  const daysLeft = Math.max(1, Math.round((end - day) / DAY));
  const count = Math.min(cap, Math.ceil(remainingPosts / daysLeft), remainingPosts);
  const fixed = cfg.platforms[platform]?.times;
  if (fixed?.length) return fixed.slice(0, count).map((t) => zonedToUtcIso(dateStr, t, cfg.schedule.timezone));
  // A few posts a day at the times that work best: the day's times are drawn from the pool once (a day ahead, kept in
  // state): good hours come up more, the others are still tried now and then. The activity curve is the first guess.
  const pool = clearOf(cfg.platforms[platform]?.slotPool || [], fixedToday);
  if (pool.length) {
    const plan = ((state.slotPlan ??= {})[platform] ??= {});
    const n = Math.min(cap, remainingPosts);
    if (!plan[dateStr] || plan[dateStr].length < n) {
      plan[dateStr] = pickMany(pool, n, LEARN.factors?.slot?.[platform], slotPriors(cfg, platform), dayBoost(cfg, platform, dateStr));
      for (const d of Object.keys(plan)) if (d < localDate(new Date(now - 7 * DAY).toISOString())) delete plan[d];
    }
    return clearOf(plan[dateStr], fixedToday).map((s) => zonedToUtcIso(dateStr, s, cfg.schedule.timezone)); // a fixed video may have been added after the day's times were drawn
  }
  const w0 = minutes(cfg.schedule.windowStart), w1 = minutes(cfg.schedule.windowEnd);
  // Steady rhythm (e.g. every 60 min): one post every N minutes from the window's start, as many as the cap allows.
  // This is not paced to the khatma's end date; it simply posts at that rhythm until the khatma is done.
  const every = cfg.platforms[platform]?.everyMinutes;
  if (every) {
    const out = [];
    for (let m = w0; m <= w1 && out.length < Math.min(cap, remainingPosts); m += every) out.push(zonedToUtcIso(dateStr, hhmm(m), cfg.schedule.timezone));
    return out;
  }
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
    m = Math.max(m, prev + 20);
    prev = m;
    out.push(zonedToUtcIso(dateStr, hhmm(Math.min(m, w1)), cfg.schedule.timezone));
  }
  return out;
}

// What one post of `platform` covers, starting at ayah index `from`.
function unitPlan(platform, from, dueIso, part = 0) {
  if (isShort(platform)) {
    const u = shortUnits[shortIndexFor(from, part)];
    return [u.parts ? u : { ...u, from }];
  }
  const pi = passageIndexFor(from);
  return [{ from, to: passages[pi].to, estSeconds: passages[pi].estSeconds }];
}

// Cuts one long ayah clip into `parts` pieces at the reciter's pauses nearest to equal shares.
function cutAtPauses(file, part, parts, key) {
  const d = durationOf(file);
  let pauses = [];
  try {
    const log = execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-i', file, '-af', 'silencedetect=noise=-32dB:d=0.25', '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] }).toString();
    pauses = [...log.matchAll(/silence_start: ([\d.]+)[\s\S]*?silence_end: ([\d.]+)/g)].map((m) => (Number(m[1]) + Number(m[2])) / 2);
  } catch (e) { pauses = []; }
  const cut = (j) => {
    if (j === 0) return 0;
    if (j === parts) return d;
    const target = (d * j) / parts;
    const near = pauses.filter((t) => Math.abs(t - target) < d / parts / 2).sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0];
    return near ?? target;
  };
  const a = cut(part), b = cut(part + 1);
  fs.mkdirSync('.cache/chunks', { recursive: true });
  const out = path.resolve(`.cache/chunks/${key.replace(/[:#/]/g, '_')}.mp4`);
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-ss', a.toFixed(3), '-to', b.toFixed(3), '-i', file,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out]);
  return out;
}

// «wasl player» design: render the post now — as many whole ayat as fit under a minute in the reciters' real
// voices (one reciter per ayah, rotating), or one part of an ayah that alone runs longer. Renders are cached per
// start (Instagram and Facebook post the same video, so it is rendered once).
const rendered = new Map();
async function renderMediaFor(from, part = 0) {
  const id = `${from}#${part}`;
  if (rendered.has(id)) return rendered.get(id);
  const name = `post-${ayahs[from].key.replace(':', '-')}-${part}`;
  // one reciter per video, a different one from the video before (stored so every platform gets the same video)
  let pc = cfg;
  if (cfg.rotation?.mode === 'per-post') {
    state.reciterPlan ??= {};
    const r = chooseReciter(from, cfg, state.reciterPlan, ayahs, LEARN.factors?.reciter || {});
    pc = { ...cfg, rotation: { ...cfg.rotation, index: r } };
  }
  // the opening is drawn once per video and kept, so every platform tests the same thing on the same ayat
  let hook = null;
  if (cfg.hooks?.enabled && cfg.hooks.arms?.length) hook = (state.hookPlan ??= {})[id] ??= pick(cfg.hooks.arms, LEARN.factors?.hook, {}, 0.1);
  const plan = await planPost(ayahs, from, pc, { part, maxSeconds: 58, name, hook });
  if (pc !== cfg) state.reciterPlan[from] = { r: pc.rotation.index, to: plan.indices.at(-1) };
  const file = path.resolve(`.cache/renders/${plan.key.replace(/[:#/]/g, '_')}-${pc.rotation?.index ?? 'x'}-${cfg.audioProfile || 'std'}-${hook || 'none'}.mp4`);
  if (!fs.existsSync(file)) { const t0 = Date.now(); await renderPassage(plan.props, file); console.log(`  rendered ${plan.key} (${plan.seconds.toFixed(0)}s) in ${((Date.now() - t0) / 60000).toFixed(1)} min`); }
  fs.rmSync(path.join('public', plan.props.audio), { force: true });
  const reciters = [...new Set(plan.indices.map((i) => reciterFor(ayahs[i], pc).short))];
  const m = { key: plan.key, indices: plan.indices, file, seconds: plan.seconds, part: plan.part, parts: plan.parts, fromWord: plan.fromWord, reciters, reciter: reciterFor(ayahs[plan.indices[0]], pc).id, hook: hook || 'none' };
  rendered.set(id, m);
  return m;
}

/** a fixed weekly video: its whole range in one voice, or the next voice if this one would run over a minute */
async function renderSpecial(x) {
  const [a, b = a] = x.post.range.split('-');
  const from = ayahs.findIndex((y) => y.key === a), to = ayahs.findIndex((y) => y.key === b);
  const hook = openingOf(cfg, x);
  if (x.special.file) { // a finished video: nothing to render
    const file = sceneFile(x.scene || x.special), r = reciterOrder(cfg, x)[0];
    return { key: x.post.range, indices: Array.from({ length: to - from + 1 }, (_, i) => from + i), file, seconds: durationOf(file), reciters: [cfg.reciters[r].short], reciter: cfg.reciters[r].id, hook, cover: x.special.cover };
  }
  for (const r of reciterOrder(cfg, x)) {
    const plan = await planPost(ayahs, from, { ...cfg, rotation: { ...cfg.rotation, index: r } }, { maxSeconds: 58, upTo: to, name: x.id, hook });
    if (plan.indices.at(-1) !== to || plan.parts) { console.warn(`  ${x.id}: ${cfg.reciters[r].short} runs over a minute, trying the next reciter`); fs.rmSync(path.join('public', plan.props.audio), { force: true }); continue; }
    const file = path.resolve(`.cache/renders/${x.id}-${r}.mp4`);
    const t0 = Date.now();
    await renderPassage(plan.props, file);
    console.log(`  rendered ${x.id} ${plan.key} (${plan.seconds.toFixed(0)}s) in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
    fs.rmSync(path.join('public', plan.props.audio), { force: true });
    return { key: plan.key, indices: plan.indices, file, seconds: plan.seconds, reciters: [cfg.reciters[r].short], reciter: cfg.reciters[r].id, hook: hook || 'none' };
  }
  throw new Error(`${x.post.range} does not fit under a minute with any reciter`);
}

// Builds the video of a unit from the per-ayah clips (lossless join; they were rendered to play back to back).
async function buildMedia(platform, from, dueIso, part = 0) {
  if (PASSAGE) return renderMediaFor(from, part);
  let units = unitPlan(platform, from, dueIso, part);
  if (units[0].parts) {
    const u = units[0];
    const { file } = await videoFor(ayahs[u.from], ayahs, cfg);
    const key = `${ayahs[u.from].key}#${u.part + 1}/${u.parts}`;
    const out = cutAtPauses(file, u.part, u.parts, key);
    return { key, indices: [u.from], file: out, seconds: durationOf(out), part: u.part, parts: u.parts };
  }
  const clipsOf = async (u) => { const c = []; for (let i = u.from; i <= u.to; i++) { const { file } = await videoFor(ayahs[i], ayahs, cfg); c.push({ i, file, s: durationOf(file) }); } return c; };
  let clips = [];
  for (const u of units) clips.push(...await clipsOf(u));
  const sum = () => clips.reduce((a, c) => a + c.s, 0);
  if (isShort(platform)) { // stay under one minute: drop whole ayat from the end if the real length runs over
    while (clips.length > 1 && sum() > 58) clips.pop();
  }
  const indices = clips.map((c) => c.i);
  const key = `${ayahs[indices[0]].key}-${ayahs[indices.at(-1)].key}`;
  if (clips.length === 1) return { key, indices, file: clips[0].file, seconds: sum() };
  fs.mkdirSync('.cache/chunks', { recursive: true });
  const list = path.resolve(`.cache/chunks/${key.replace(/:/g, '_')}.txt`);
  const file = list.replace(/\.txt$/, '.mp4');
  if (!fs.existsSync(file)) {
    fs.writeFileSync(list, clips.map((c) => `file '${path.resolve(c.file)}'`).join('\n'));
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', file]);
  }
  return { key, indices, file, seconds: durationOf(file) };
}

// ── Self-heal: check posts that should have gone out ─────────────────────────────────────────────────
// A post that failed at send time (lost authorization, rejected video…) rewinds its platform to that passage,
// removes the posts queued after it (order is sacred) and, for an authorization problem, pauses the platform
// for 6 hours (then it tries again by itself; reconnecting the channel in Buffer fixes it for good).
const failed = [];   // problems that need a look: the run ends red and GitHub sends a mail
const healed = [];   // problems this run already fixed by itself (scheduled again): only logged
const paused = new Set();
const specialTrouble = new Map(); // fixed videos that failed at send time: settled below, once we know if they can go out again
if (ytTrouble) failed.push(`youtube: ${ytTrouble}`);
const removePost = (platform, id) => (platform === 'facebook' ? deleteReel(id, FB_TOKEN) : DIRECT.has(platform) ? deleteShort(id) : deletePost(id));
/** posted directly, its time came more than 45 minutes ago, and the platform still has not shown it (an upload YouTube locked as private, say) */
const stuck = (platform, x, p) => DIRECT.has(platform) && p.status !== 'sent' && p.status !== 'error' && now - new Date(x.dueAt).getTime() > 45 * 60000;
const isLimit = (msg) => /posting limit|limit of \d+ posts|per 24 hours/i.test(msg || '');
if (!dry && !process.env.MOCK_BUFFER) {
  const isDue = (x) => !x.ok && new Date(x.dueAt).getTime() < now - 5 * 60000;
  const bufferIds = Object.entries(state.platforms).filter(([p]) => !DIRECT.has(p)).flatMap(([, st]) => st.scheduled.filter(isDue).map((x) => x.postId));
  const statuses = await postStatuses(bufferIds); // one request for all of them
  for (const [platform, st] of Object.entries(state.platforms)) {
    if (st.paused && new Date(st.paused.until).getTime() > now) { paused.add(platform); console.warn(`${platform}: paused until ${st.paused.until} (${st.paused.reason})`); continue; }
    delete st.paused;
    const due = st.scheduled.filter((x) => !x.ok && new Date(x.dueAt).getTime() < now - 5 * 60000).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
    for (const x of due) {
      const p = DIRECT.has(platform) ? await directStatus(platform, x.postId) : statuses[x.postId];
      if (!p) continue;
      if (p.sentAt) x.sentAt = p.sentAt;
      if (p.status === 'sent') { x.ok = true; continue; }
      if (stuck(platform, x, p)) failed.push(`${platform} ${x.key}: its time has passed and it is still not public`);
      if (p.status !== 'error') continue;
      const msg = p.error?.message || 'unknown error';
      console.error(`  ✖ ${platform} ${x.key} failed at send time: ${msg}`);
      for (const later of st.scheduled.filter((y) => y.dueAt > x.dueAt)) { try { await removePost(platform, later.postId); } catch (e) { console.warn(`  could not delete ${later.key}: ${e.message.slice(0, 80)}`); } }
      st.scheduled = st.scheduled.filter((y) => y.dueAt < x.dueAt);
      const [startKey, piece] = x.key.split('#'); // «2:46-2:48» or «2:19#1/2»
      const [part, parts] = piece ? piece.split('/').map(Number) : [1, 1];
      st.next = ayahs.findIndex((a) => a.key === startKey.split('-')[0]);
      st.part = part - 1;
      st.dayStart = undefined;
      // the same video refused again: a new one is made (another voice and opening); after the third time the khatma moves on
      const auth = !isLimit(msg) && /authori|reconnect|permission|token|expired/i.test(msg);
      if (!isLimit(msg) && !auth) {
        st.tries = { key: x.key, n: (st.tries?.key === x.key ? st.tries.n : 0) + 1 };
        if (st.tries.n === 2) { delete state.reciterPlan?.[st.next]; delete state.hookPlan?.[`${st.next}#${st.part}`]; }
        if (st.tries.n >= 3) {
          if (part < parts) st.part = part; else { st.next = ayahs.findIndex((a) => a.key === startKey.split('-').at(-1)) + 1; st.part = 0; }
          failed.push(`${platform} ${x.key}: refused ${st.tries.n} times, skipped on this platform`);
        }
      }
      // the failed copy would stay in Buffer with a «Retry» button; it is posted again from here, so it is removed there
      await removePost(platform, x.postId).catch((e) => console.warn(`  could not remove the failed copy: ${e.message.slice(0, 80)}`));
      (auth ? failed : healed).push(`${platform} ${x.key}: ${msg.slice(0, 140)}`); // anything but a lost connection is posted again by itself
      if (auth) {
        st.paused = { until: new Date(now + 6 * 3600000).toISOString(), reason: msg.slice(0, 120) };
        paused.add(platform);
      }
      break;
    }
  }
  // fixed weekly videos: a failed one is only marked, so it can be tried again the same day; the khatma is not touched
  const dueS = (x) => !x.ok && !x.failed && new Date(x.dueAt).getTime() < now - 5 * 60000;
  const all = Object.entries(state.platforms).flatMap(([platform, st]) => [...(st.specials || []), ...(st.scenes || [])].filter(dueS).map((x) => ({ platform, x, scene: (st.scenes || []).includes(x) })));
  const sStat = all.length ? await postStatuses(all.filter((a) => !DIRECT.has(a.platform)).map((a) => a.x.postId)) : {};
  for (const { platform, x, scene } of all) {
    const p = DIRECT.has(platform) ? await directStatus(platform, x.postId) : sStat[x.postId];
    if (p?.sentAt) x.sentAt = p.sentAt;
    if (p?.status === 'sent') x.ok = true;
    else if (p && stuck(platform, x, p)) failed.push(`${platform} ${x.id}: its time has passed and it is still not public`);
    else if (p?.status === 'error') {
      const msg = String(p.error?.message);
      x.failed = true;
      if (isLimit(msg)) x.limit = true; // too soon after another post, not a problem with the video: does not count as a try
      console.error(`  ✖ ${platform} ${x.id} failed at send time: ${msg}`);
      await removePost(platform, x.postId).catch((e) => console.warn(`  could not remove the failed copy: ${e.message.slice(0, 80)}`));
      if (scene) (state.platforms[platform].scenes.filter((y) => y.id === x.id && y.failed && !y.limit).length < 2 ? healed : failed).push(`${platform} scene ${x.id}: ${msg.slice(0, 140)}`); // goes out again at the next posting time, once
      else specialTrouble.set(`${platform} ${x.id}`, msg.slice(0, 140));
    }
  }
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
}

// ── Buffer's limits are per rolling 24 hours, not per calendar day ─────────────────────────────────────
// Set per platform with platforms.<name>.maxPer24h (none needs it now that YouTube is posted directly). A post that
// breaks it is accepted when scheduled and fails when its time comes, so the spacing is checked here, against the
// channel's real history in Buffer. Buffer forgives a previous post that went out a few minutes late, so the same
// time every day is fine: times are compared by when posts were due.
const H24 = DAY;
const busy = {}; // platform → times (ms) of posts that went out in the last two days or are queued
async function loadBusy(platform, channel) {
  if (busy[platform]) return busy[platform];
  const st = state.platforms[platform] || {};
  const own = [...(st.scheduled || []), ...(st.specials || []).filter((x) => !x.failed), ...(st.scenes || []).filter((x) => !x.failed)].map((x) => new Date(x.dueAt).getTime());
  let live = [];
  if (!process.env.MOCK_BUFFER && !channel.direct) {
    try { live = (await channelPosts(org.id, channel.id)).map((p) => new Date(p.dueAt || p.sentAt).getTime()); }
    catch (e) { console.warn(`${platform}: could not read the channel's history (${e.message.slice(0, 100)}), using our own record`); }
  }
  return (busy[platform] = [...new Set(live.length ? live : own)].filter((t) => t > now - 2 * DAY).sort((a, b) => a - b));
}
/** the first moment from `t` on that keeps every 24-hour window within the limit, or null if that is more than `slack` later */
function nextFree(platform, t, slack) {
  const max = cfg.platforms[platform]?.maxPer24h;
  if (!max) return t;
  const times = busy[platform] || [];
  const ok = (x) => [x, ...times.filter((u) => u > x && u < x + H24)].every((end) => [...times, x].filter((u) => u > end - H24 && u <= end).length <= max);
  for (const c of [t, ...times.map((u) => u + H24).filter((u) => u > t).sort((a, b) => a - b)]) { if (c > t + slack) return null; if (ok(c)) return c; }
  return null;
}
const SLACK = 20 * 60000; // a slot may move this much to keep the distance; more than that and the day is skipped

// ── Which slots to fill ─────────────────────────────────────────────────────────────────────────────
const today = todayIn(cfg.schedule.timezone);
const tomorrow = todayIn(cfg.schedule.timezone, 1);
const active = []; // platforms that can post now: [platform, settings, channel, state]
for (const [platform, p] of Object.entries(cfg.platforms)) {
  if (!p.enabled || paused.has(platform)) continue;
  const channel = channels.find((c) => c.service === SERVICE[platform] && !c.isDisconnected);
  if (!channel) { console.warn(`no connected Buffer channel for ${platform}, skipped`); continue; }
  active.push([platform, p, channel, (state.platforms[platform] ??= { next: (cfg.khatma.startFromAyah || 1) - 1, scheduled: [] })]);
}

// The first run with YouTube connected directly: it joins the others where they are now (the khatma is shared from here on). In the
// middle of an ayah that is posted in parts it starts at the ayah after it, never with half an ayah.
{
  const y = state.platforms.youtube, lead = state.platforms.instagram;
  if (cfg.platforms.youtube?.direct && active.some(([n]) => n === 'youtube') && y && !y.direct) {
    if (lead) { y.next = lead.next + (lead.part ? 1 : 0); y.part = 0; y.dayStart = undefined; y.scheduled = (y.scheduled || []).filter((x) => new Date(x.dueAt).getTime() < now); }
    y.direct = new Date(now).toISOString();
    console.log(`youtube: connected directly, continues with the others from ${ayahs[y.next]?.key}`);
  }
}

// Facebook: is what we post shown to people? A Meta app in «Development» mode posts for its own admin only (lib/facebook.mjs). Until it is live one
// khatma video a day goes out, just to notice the moment it changes; the scene videos and the other times wait, or they would be spent on nobody.
const hidden = new Set();
if (!dry && !process.env.MOCK_BUFFER && active.some(([n]) => n === 'facebook') && FB.publicControl) {
  const st = state.platforms.facebook, out = [...st.scheduled, ...(st.specials || []), ...(st.scenes || [])].filter((x) => x.ok).sort((a, b) => b.dueAt.localeCompare(a.dueAt)).slice(0, 2);
  const seen = await reelsPublic(out.map((x) => x.postId), FB.publicControl);
  if (seen === true && !st.publicSince) { st.publicSince = new Date(now).toISOString(); console.log('facebook: visitors can see our reels now, back to the full rhythm'); }
  if (seen === false) { delete st.publicSince; hidden.add('facebook'); }
  if (seen === null) console.warn('facebook: could not tell today whether visitors see our reels');
} else if (process.env.FB_HIDDEN) hidden.add('facebook'); // rehearsal
if (hidden.has('facebook')) console.warn('facebook: NOBODY BUT THE ADMIN CAN SEE OUR REELS: the Meta app «wasl publisher» is not live yet (developers.facebook.com → the app → Publish). One video a day until then.');
// Meta's permission has an end date of its own (90 days after it was given): said once a day in its last ten days, while there is time to renew it
if (!dry && !process.env.MOCK_BUFFER && active.some(([n]) => n === 'facebook')) {
  const st = state.platforms.facebook;
  if (st.keyChecked !== today) {
    const until = await accessUntil(FB_TOKEN); st.keyChecked = today;
    if (until && until - now < 10 * DAY) failed.push(`facebook: the access given to «wasl publisher» ends on ${new Date(until).toISOString().slice(0, 10)}: make a new FB_PAGE_TOKEN before that`);
  }
}
const capOf = (platform) => (hidden.has(platform) ? 1 : cfg.platforms[platform].dailyCap);

// 1) the fixed weekly videos due in this window (yesterday's too: Thursday night runs past midnight)
const specialJobs = [];
for (const [platform, p, channel, st] of active) {
  st.specials = (st.specials || []).filter((x) => new Date(x.dueAt).getTime() > now - 8 * DAY);
  for (const x of [todayIn(cfg.schedule.timezone, -1), today, tomorrow].flatMap((d) => specialsOn(cfg, d, platform))) {
    const mine = st.specials.filter((y) => y.id === x.id);
    if (mine.some((y) => !y.failed) || mine.filter((y) => !y.limit).length >= 2 || mine.length >= 5) continue; // done, or already tried twice
    let t = Math.max(new Date(x.dueAt).getTime(), now + 12 * 60000);
    if (t > now + HORIZON_H * 3600000 || t > new Date(x.until).getTime()) continue;
    if (p.maxPer24h) {
      await loadBusy(platform, channel);
      const f = nextFree(platform, t, new Date(x.until).getTime() - t); // may move as late as the video still makes sense
      if (f === null) { console.warn(`${platform}: ${x.id} does not fit: ${p.maxPer24h} post(s) per 24 h and another one is too close`); continue; }
      t = f; busy[platform].push(t);
    }
    specialJobs.push({ platform, channel, dueAt: new Date(t).toISOString(), x });
    if (specialTrouble.has(`${platform} ${x.id}`)) { healed.push(`${platform} ${x.id}: ${specialTrouble.get(`${platform} ${x.id}`)} → again at ${new Date(t).toISOString()}`); specialTrouble.delete(`${platform} ${x.id}`); }
  }
}
for (const [k, msg] of specialTrouble) failed.push(`${k}: ${msg}`); // could not be planned again in its day
specialJobs.sort((a, b) => a.dueAt.localeCompare(b.dueAt));

// 2) the khatma
const jobs = [];
const SCENES = readScenes();
const PROVEN = (cfg.campaign?.provenFirst || []).length ? provenScores(readLedger(), fs.existsSync('state/results.json') ? JSON.parse(fs.readFileSync('state/results.json', 'utf8')) : {}) : {};
for (const [platform, p, channel, st] of active) {
  st.scheduled = st.scheduled.filter((s) => new Date(s.dueAt).getTime() > now - DAY); // keep a day of history
  // Khatmas run back to back forever: when one ends, the next starts from Al-Fatiha on the next run.
  if (st.next >= TOTAL) { st.khatma = (st.khatma || 1) + 1; st.next = 0; st.part = 0; st.dayStart = undefined; console.log(`${platform}: khatma ${st.khatma - 1} complete — starting khatma ${st.khatma}`); }
  if (st.dayStart?.date !== today) st.dayStart = { date: today, next: st.next, part: st.part || 0 };
  const posted = [...st.scheduled, ...(st.scenes || [])].filter((s) => !s.failed); // khatma posts and scene videos share the day's times
  const reserved = new Set(); // scene videos taken by an earlier slot of this run
  const pending = posted.filter((s) => new Date(s.dueAt).getTime() > now).length;
  let free = MAX_QUEUE - pending;
  const lastDue = Math.max(now + 12 * 60000, ...posted.map((s) => new Date(s.dueAt).getTime() + 45 * 60000)); // ≥45 min after the previous post
  const left = isShort(platform) ? shortLeft(st.dayStart.next, st.dayStart.part || 0) : passagesLeft(st.dayStart.next);
  const used = {};
  const todaySlots = daySlots(today, left, capOf(platform), platform);
  const nextSlots = daySlots(tomorrow, left - todaySlots.length, capOf(platform), platform);
  const forScenes = new Set(hidden.has(platform) ? [] : [...sceneTimes(cfg, platform, today, todaySlots), ...sceneTimes(cfg, platform, tomorrow, nextSlots)]); // the times a scene video takes
  const slots = [...todaySlots, ...nextSlots]
    .filter((iso) => { const t = new Date(iso).getTime(); return t >= lastDue && t <= now + HORIZON_H * 3600000; })
    .filter((iso) => { // never exceed the platform's daily cap on a local day, counting posts already scheduled
      const d = localDate(iso);
      used[d] ??= posted.filter((x) => localDate(x.dueAt) === d && !x.extra).length;
      if (used[d] >= capOf(platform) - specialsOn(cfg, d, platform).length) return false;
      used[d]++; return true;
    });
  for (const iso of slots) {
    if (free-- <= 0) break;
    let t = new Date(iso).getTime();
    if (p.maxPer24h) {
      await loadBusy(platform, channel);
      const f = nextFree(platform, t, SLACK);
      if (f === null) { console.warn(`${platform}: slot ${iso} skipped: another post is less than 24 h before it (${p.maxPer24h} per 24 h)`); continue; }
      t = f; busy[platform].push(t);
    }
    const wants = forScenes.has(iso) && inCampaign(cfg, platform, t), scene = wants ? nextScene(SCENES, st, reserved, now, cfg.campaign.provenFirst?.includes(platform) ? PROVEN : null) : null;
    if (scene) { reserved.add(scene.id); specialJobs.push({ platform, channel, dueAt: new Date(t).toISOString(), x: sceneJob(cfg, scene) }); continue; }
    if (wants) { // none is ready: wait for the next run while there is time for one, then the khatma takes it
      if (t > now + 2.4 * 3600000) { console.log(`${platform}: ${new Date(t).toISOString()} waits for a scene video`); continue; }
      console.warn(`${platform}: no scene video is ready for ${new Date(t).toISOString()}, the khatma takes this time`);
    }
    jobs.push({ platform, channel, dueAt: new Date(t).toISOString() });
  }
}
specialJobs.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
jobs.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
console.log(`${dry ? '[dry run] ' : ''}${jobs.length} posts to schedule · ${passages.length} passages in the khatma`);
if (specialJobs.length) console.log(`fixed videos and scenes: ${specialJobs.map((j) => `${j.platform} ${j.x.id} at ${j.dueAt}`).join(' · ')}`);

/** the end of every run: what healed is only logged; what needs a person turns the run red (GitHub mails it) */
async function finish(done = []) {
  if (!dry) fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
  if (!process.env.MOCK_BUFFER) console.log(`Buffer API: ${usage.calls} requests this run`, JSON.stringify(usage.headers));
  for (const h of healed) console.log(`healed: ${h}`);
  const progress = Object.entries(state.platforms).map(([p, s]) => `${p}: ${s.next}/${TOTAL}`).join(' · ');
  if (done.length || failed.length) await notify(`📖 وصل: اتجدول ${done.length}${failed.length ? ` · فشل ${failed.length}\n${failed.join('\n')}` : ''}\n${progress}`);
  if (failed.length) { console.error(`needs a look:\n  ${failed.join('\n  ')}`); process.exitCode = 1; }
}
if (!jobs.length && !specialJobs.length) { await finish(); process.exit(); }

// ── Schedule ───────────────────────────────────────────────────────────────────────────────────────
/** rendering takes minutes: a time that has nearly passed by now moves to a couple of minutes ahead */
const stillAhead = (iso) => new Date(Math.max(new Date(iso).getTime(), Date.now() + 2 * 60000)).toISOString();
const ledger = (job, m, postId) => { if (m.reciter) logPost({ platform: job.platform, postId, key: m.key, dueAt: job.dueAt, slot: localTime(job.dueAt), reciter: m.reciter, hook: m.hook, seconds: Math.round(m.seconds), ...(job.x ? { special: job.x.special.id } : {}), ...(job.x?.scene ? { scene: job.x.scene.scene, look: job.x.scene.look, sceneId: job.x.scene.id, open: job.x.scene.open || 'soft' } : {}) }); };
const uploaded = new Map(); // video key → Buffer asset id (IG and TikTok share the same passage video)
const done = [];
const specialMedia = new Map();
for (const job of specialJobs) {
  const { platform, channel, x } = job;
  let { dueAt } = job;
  const st = state.platforms[platform];
  try {
    if (dry) { if (x.scene) console.log(sceneCaption(cfg, x.scene, ayahs)); console.log(`  would schedule ${x.id} (${x.post.range}) on ${platform} at ${dueAt} · ${reciterOrder(cfg, x).map((r) => cfg.reciters[r].short)[0]} · ${openingOf(cfg, x)}`); continue; }
    if (!specialMedia.has(x.id)) specialMedia.set(x.id, await renderSpecial(x));
    const m = specialMedia.get(x.id);
    const list = m.indices.map((i) => ayahs[i]);
    const cap = x.scene ? sceneCaption(cfg, x.scene, ayahs) : chunkCaptions(list, captionCfg(cfg, x), { reciter: m.reciters[0] });
    if (!x.scene) cap.ytTitle = `${x.special.ytTitle} #shorts`.slice(0, 100);
    dueAt = job.dueAt = stillAhead(dueAt);
    let postId;
    if (DIRECT.has(platform)) postId = (await publishDirect(platform, m.file, cap, dueAt)).id;
    else {
      if (!uploaded.has(x.id)) uploaded.set(x.id, await uploadVideo(m.file, org.id));
      postId = (await createPost({ channelId: channel.id, text: clip(cap.full, platform === 'youtube' ? 4800 : undefined), schedulingType: 'automatic', mode: 'customScheduled', dueAt,
        assets: [{ video: { id: uploaded.get(x.id) } }], metadata: metadataFor(platform, list[0], cap, m.seconds, m.cover), needsApproval: false, source: 'wasl-khatma' })).id;
    }
    if (x.scene) (st.scenes ??= []).push({ id: x.scene.id, key: m.key, dueAt, postId });
    else st.specials.push({ id: x.id, key: m.key, dueAt, postId });
    ledger(job, m, postId);
    fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
    done.push(`${platform} ${x.id} → ${dueAt}`);
    console.log(`  ✔ ${platform} ${x.id} ${m.key} (${m.reciters[0]}, ${m.hook}, ${m.seconds.toFixed(0)}s) at ${dueAt}`);
  } catch (e) {
    console.error(`  ✖ ${platform} ${x.id}: ${e.message}`); // the khatma goes on; the next run tries again
    failed.push(`${platform} ${x.id}: ${String(e.message).slice(0, 160)}`);
  }
}
const blocked = new Set();
for (const job of jobs) {
  const st = state.platforms[job.platform];
  if (blocked.has(job.platform) || st.next >= TOTAL) continue;
  const label = ayahs[st.next].key;
  try {
    if (dry) {
      const u = unitPlan(job.platform, st.next, job.dueAt, st.part || 0);
      const secs = u.reduce((a, x) => a + x.estSeconds, 0);
      console.log(`  would schedule ${ayahs[u[0].from].key}–${ayahs[u.at(-1).to].key} (~${secs.toFixed(0)}s) on ${job.platform} at ${job.dueAt}`);
      if (u[0].parts && u[0].part < u[0].parts - 1) st.part = u[0].part + 1; else { st.next = u.at(-1).to + 1; st.part = 0; }
      continue;
    }
    const m = await buildMedia(job.platform, st.next, job.dueAt, st.part || 0);
    const list = m.indices.map((i) => ayahs[i]);
    const cap = chunkCaptions(list, m.reciters?.length > 1 ? { ...cfg, reciter: { ...cfg.reciter, nameOnScreen: `بأصوات: ${m.reciters.join(' · ')}` } } : cfg,
      { reciter: m.reciters?.length === 1 ? m.reciters[0] : null, fromWord: m.fromWord, part: m.part, parts: m.parts });
    job.dueAt = stillAhead(job.dueAt);
    if (DIRECT.has(job.platform)) {
      const r = await publishDirect(job.platform, m.file, cap, job.dueAt);
      if (m.parts && m.part < m.parts - 1) st.part = m.part + 1; else { st.next = m.indices.at(-1) + 1; st.part = 0; }
      st.scheduled.push({ key: m.key, dueAt: r.scheduled ? job.dueAt : new Date().toISOString(), postId: r.id });
      ledger(job, m, r.id);
      fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
      done.push(`${job.platform} ${m.key} → ${job.dueAt}`);
      console.log(`  ✔ ${job.platform} ${m.key} (${list.length} ayat, ${m.seconds.toFixed(0)}s) ${r.scheduled ? 'scheduled at ' + job.dueAt : 'published now'}`);
      continue;
    }
    if (!uploaded.has(m.key)) uploaded.set(m.key, await uploadVideo(m.file, org.id));
    const post = await createPost({
      channelId: job.channel.id, text: clip(cap.full, job.platform === 'youtube' ? 4800 : undefined), schedulingType: 'automatic', mode: 'customScheduled', dueAt: job.dueAt,
      assets: [{ video: { id: uploaded.get(m.key) } }], metadata: metadataFor(job.platform, list[0], cap, m.seconds), needsApproval: false, source: 'wasl-khatma',
    });
    if (m.parts && m.part < m.parts - 1) st.part = m.part + 1; else { st.next = m.indices.at(-1) + 1; st.part = 0; }
    st.scheduled.push({ key: m.key, dueAt: job.dueAt, postId: post.id });
    ledger(job, m, post.id);
    fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
    done.push(`${job.platform} ${m.key} → ${job.dueAt}`);
    console.log(`  ✔ ${job.platform} ${m.key} (${list.length} ayat, ${m.seconds.toFixed(0)}s) at ${job.dueAt}`);
  } catch (e) {
    console.error(`  ✖ ${job.platform} ${label}: ${e.message}`);
    failed.push(`${job.platform} ${label}: ${String(e.message).slice(0, 160)}`);
    blocked.add(job.platform); // keep mushaf order: stop this platform until the next run
  }
}
await closePassageBrowser();
await finish(done);
