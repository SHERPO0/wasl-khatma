// Keeps every Buffer channel's queue topped up with the next ayat of the khatma.
// Runs every 2 hours. Free plan holds 10 scheduled posts per channel, so we keep at most 8 queued.
//   node scripts/publish.mjs --check            → verify the key, list channels and schema enums (no posting)
//   node scripts/publish.mjs                    → top up queues (respects publisher.dryRun)
//   node scripts/publish.mjs --test 1           → post the next N ayat per channel ~20 min from now, khatma pointer untouched
import fs from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { zonedToUtcIso, todayIn } from './lib/plan.mjs';
import { captions } from './lib/content.mjs';
import { account, enums, dailyLimits, uploadVideo, createPost } from './lib/buffer.mjs';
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
if (args.includes('--check')) {
  console.log('organization:', org.name, org.id);
  for (const c of channels) console.log(`channel: ${c.service} · ${c.name} · ${c.id}${c.isLocked ? ' (locked)' : ''}${c.isDisconnected ? ' (disconnected)' : ''}`);
  console.log(JSON.stringify(await enums(['Service', 'PostType', 'PostTypeFacebook', 'YoutubePrivacy', 'ShareMode', 'SchedulingType', 'PostStatus'])));
  process.exit(0);
}

const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { platforms: {} };
const now = Date.now();
const minutes = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;
const start = new Date(`${cfg.khatma.startDate}T00:00:00Z`).getTime();
const end = start + cfg.khatma.durationDays * DAY;

function daySlots(dateStr, nextAtStart, cap) {
  const day = new Date(`${dateStr}T00:00:00Z`).getTime();
  if (day < start) return [];
  const remaining = TOTAL - nextAtStart;
  if (remaining <= 0) return [];
  const daysLeft = Math.max(1, Math.round((end - day) / DAY));
  const count = Math.min(cap, Math.ceil(remaining / daysLeft), remaining);
  const w0 = minutes(cfg.schedule.windowStart), w1 = minutes(cfg.schedule.windowEnd);
  return Array.from({ length: count }, (_, i) => zonedToUtcIso(dateStr, hhmm(count === 1 ? (w0 + w1) / 2 : w0 + ((w1 - w0) * i) / (count - 1)), cfg.schedule.timezone));
}

function metadataFor(platform, ayah, cap, seconds) {
  if (platform === 'instagram') return { instagram: { type: 'reel', shouldShareToFeed: true } };
  if (platform === 'youtube') return { youtube: { title: cap.ytTitle, categoryId: '27', privacy: 'public', madeForKids: false, notifySubscribers: true, type: seconds <= (cfg.platforms.youtube?.shortsMaxSeconds || 180) ? 'short' : 'regularVideo' } };
  if (platform === 'facebook') return { facebook: { type: 'reel' } };
  return undefined;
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
  const todaySlots = daySlots(today, st.dayStart.next, p.dailyCap);
  const slots = [...todaySlots, ...daySlots(tomorrow, st.dayStart.next + todaySlots.length, p.dailyCap)]
    .filter((iso) => { const t = new Date(iso).getTime(); return t >= lastDue && t <= now + HORIZON_H * 3600000; });
  let idx = st.next;
  for (const dueAt of slots) {
    if (free <= 0 || idx >= TOTAL) break;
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
  const ayah = ayahs[job.index];
  try {
    if (limits[job.channel.id]?.isAtLimit) { console.warn(`${job.platform}: Buffer daily posting limit reached`); blocked.add(job.platform); continue; }
    const cap = captions(ayah, cfg);
    if (dry) { console.log(`  would schedule ${ayah.key} on ${job.platform} at ${job.dueAt}`); continue; }
    let a = assets.get(job.index);
    if (!a) {
      const { file, source } = await videoFor(ayah, ayahs, cfg);
      a = { id: await uploadVideo(file, org.id), seconds: durationOf(file), source };
      assets.set(job.index, a);
    }
    const post = await createPost({
      channelId: job.channel.id, text: cap.full, schedulingType: 'automatic', mode: 'customScheduled', dueAt: job.dueAt,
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
