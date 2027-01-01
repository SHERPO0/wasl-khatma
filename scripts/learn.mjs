// Joins what we tried (state/posts.jsonl) with how it did (state/analytics.json, from analytics.mjs) → state/learning.json
// and a readable Arabic report, state/learning-report.md.      node scripts/learn.mjs
import fs from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { readLedger, learn, chanceTop, slotOf, slotPriors, LEARNING, MIN_VIEWS } from './lib/learn.mjs';
import { activity, slotActivity, readPulse } from './lib/pulse.mjs';

const cfg = loadConfig();
const a = JSON.parse(fs.readFileSync('state/analytics.json', 'utf8'));
const now = Date.now(), H = 3600000;
const WINDOW_D = 60;
const JUDGE_AFTER_H = { youtube: 44, facebook: 40, instagram: 30, tiktok: 24 }; // by then a post has nearly all the views it will get

// results are kept (state/results.json): the platforms' lists only go back so far
const RESULTS = 'state/results.json';
const results = new Map(fs.existsSync(RESULTS) ? Object.entries(JSON.parse(fs.readFileSync(RESULTS, 'utf8'))) : []);
for (const r of a.facebook || []) results.set(`facebook|${r.id}`, { views: r.views ?? null, ...(r.likes != null ? { reactions: r.likes, comments: r.comments } : {}) });
for (const r of a.youtube || []) if (Date.parse(a.at) - Date.parse(r.at) > 24 * H) results.set(`youtube|${r.id}`, { views: r.views, reactions: r.likes, comments: r.comments });
for (const [service, rows] of Object.entries(a.buffer || {})) {
  if (!Array.isArray(rows) || service === 'postFields') continue;
  for (const r of rows) {
    // Buffer refreshes numbers about once a day: until it has looked well after the post went out, they say nothing
    if (!r.sentAt || !r.metricsUpdatedAt || new Date(r.metricsUpdatedAt) - new Date(r.sentAt) < 20 * H) continue;
    const m = Object.fromEntries((r.metrics || []).map((x) => [x.type, x.value]));
    const signs = (m.averageTimeWatched || 0) + (m.reactions || 0) + (m.shares || 0) + (m.comments || 0);
    // Buffer sometimes reports 0 views next to real watch time or likes: that is a missing number, not a zero
    const views = m.views == null || (m.views === 0 && signs > 0) ? null : m.views;
    results.set(`${service}|${r.id}`, { views, reactions: m.reactions, comments: m.comments, shares: m.shares, watch: m.averageTimeWatched });
  }
}
const ledger = readLedger();
const mine = new Set(ledger.map((p) => `${p.platform}|${p.postId}`));
fs.writeFileSync(RESULTS, JSON.stringify(Object.fromEntries([...results].filter(([k]) => mine.has(k))), null, 1));

// Facebook's posts count from the day visitors could see them (the publisher notes it: lib/facebook.mjs reelsPublic)
const state = fs.existsSync('state/publish.json') ? JSON.parse(fs.readFileSync('state/publish.json', 'utf8')) : { platforms: {} };
const since = { facebook: state.platforms?.facebook?.publicSince ? Date.parse(state.platforms.facebook.publicSince) : Infinity };
const local = (iso, o) => new Intl.DateTimeFormat('en-CA', { timeZone: cfg.schedule.timezone, hourCycle: 'h23', ...o }).format(new Date(iso));
const rows = ledger.filter((p) => { const t = Date.parse(p.dueAt), age = now - t; return age > (JUDGE_AFTER_H[p.platform] ?? 36) * H && age < WINDOW_D * 24 * H && t >= (since[p.platform] ?? 0); })
  .map((p) => ({ ...p, slot: slotOf(local(p.dueAt, { hour: '2-digit', minute: '2-digit' }), cfg.platforms[p.platform]?.slotPool), day: local(p.dueAt, { year: 'numeric', month: '2-digit', day: '2-digit' }), week: Math.floor((Date.parse(p.dueAt) / (24 * H) + 3) / 7),
    kind: p.scene ? 'scene' : p.special || 'khatma', open: p.scene ? p.open || 'soft' : undefined, ...(results.get(`${p.platform}|${p.postId}`) || { views: null }) }));

// days with a post every hour or two (until 21 December) say nothing about today's rhythm: most of their posts were shown to nobody, by chance
const perDay = {}; for (const r of rows) perDay[`${r.platform}|${r.day}`] = (perDay[`${r.platform}|${r.day}`] || 0) + 1;
const calm = rows.filter((r) => perDay[`${r.platform}|${r.day}`] <= 6);

const on = Object.entries(cfg.platforms).filter(([, x]) => x.enabled && x.slotPool), pulse = readPulse(), act = {}, priors = {}, slots = {};
for (const [p, x] of on) {
  const born = Object.fromEntries(ledger.filter((r) => r.platform === p).map((r) => [r.postId, Date.parse(r.dueAt)]));
  act[p] = activity(pulse.filter((r) => r.p === p), born, cfg.schedule.timezone);
  slots[p] = x.slotPool; priors[p] = slotPriors(cfg, p, slotActivity(act[p], x.slotPool));
}
const { factors, platforms } = learn(calm, { slots, priors, hooks: cfg.hooks?.arms || [], reciters: cfg.reciters.map((r) => r.id), opens: cfg.campaign?.opens || [] });
const round = (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v);
const out = { at: new Date().toISOString(), posts: ledger.length, judged: calm.filter((r) => r.views != null).length, seen: calm.filter((r) => r.views >= MIN_VIEWS).length, factors, platforms, activity: Object.fromEntries(Object.entries(act).filter(([, x]) => x)) };
fs.writeFileSync(LEARNING, JSON.stringify(out, round, 1));

// ── report ───────────────────────────────────────────────────────────────────────────────────────
const HOOK = { line: 'الآية كبيرة من أول لحظة', words: 'كلمة كلمة بحجم الشاشة', none: 'من غير افتتاحية (القديم)' }, KIND = { scene: 'المشهد (آية قصيرة)', khatma: 'الختمة', salawat: 'الصلاة على النبي ﷺ (الخميس)', kahf: 'الكهف (الجمعة)' }, NAME = { instagram: 'إنستجرام', tiktok: 'تيك توك', facebook: 'فيسبوك', youtube: 'يوتيوب' }, OPEN = { soft: 'بداية هادية (الصوت بعد نص ثانية)', quick: 'بداية سريعة (الصوت فورًا، والمشهد منوّر)' };
const who = (id) => cfg.reciters.find((r) => r.id === id)?.short || id, pct = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(Math.round((Math.exp(x) - 1) * 100))}٪`;
const table = (arms, label, k = 1) => {
  const keys = Object.keys(arms), best = chanceTop(keys, arms, k);
  return [`| الاختيار | بوستات | الفرق عن المتوسط | هامش الشك | احتمال إنه ${k > 1 ? `من أحسن ${k}` : 'الأحسن'} |`, '|---|---|---|---|---|', ...keys.sort((x, y) => arms[y].mean - arms[x].mean).map((o) => `| ${label(o)} | ${arms[o].n} | ${pct(arms[o].mean)} | ±${Math.round((Math.exp(arms[o].sd) - 1) * 100)}٪ | ${Math.round(best[o] * 100)}٪ |`)].join('\n');
};
const md = [`# وصل: إيه اللي بينجح

آخر تحديث: ${out.at.slice(0, 16).replace('T', ' ')} UTC · ${out.posts} بوست متسجل، ${out.judged} ليهم أرقام، ${out.seen} اتعرضوا على ${MIN_VIEWS} شخص أو أكتر.

الأرقام دي بتفصل تأثير كل حاجة لوحدها: اليوم، نوع الفيديو، الميعاد، القارئ والبداية، كل واحد والباقي ثابت. «هامش الشك» الكبير معناه إن لسه بدري على الحكم، والسيستم بيجرّب بنفسه لحد ما يتأكد.
`];
for (const [p, x] of on) {
  const arms = factors.slot[p], i = platforms[p];
  md.push(`## ${NAME[p]}\n`);
  if (p === 'facebook' && since.facebook === Infinity) { md.push('اللي بينزل من السيستم لسه مش ظاهر للناس (تطبيق Meta على وضع Development)، فمفيش أرقام تتحسب.\n'); continue; }
  if (!arms) { md.push('لسه مفيش بوستات كفاية.\n'); continue; }
  const k = Math.min(x.dailyCap, x.slotPool.length - 1);
  md.push(`${i.n} بوست (${i.seen} اتعرضوا على الناس).\n\n**الميعاد** (توقيت القاهرة${i.stay ? '، المشاهدات × مدة المشاهدة' : '، المشاهدات'}):\n\n${table(Object.fromEntries(x.slotPool.map((s) => [s, arms[s]])), (s) => s, k)}\n`);
  if (act[p]) md.push(`**ساعات جمهورك نفسه** (من ${act[p].views} مشاهدة في ${act[p].days} يوم): أنشط ساعات ${[...act[p].hours.keys()].sort((m, n) => act[p].hours[n] - act[p].hours[m]).slice(0, 4).sort((m, n) => m - n).map((h) => `${h}:00`).join('، ')}.\n`);
  md.push(`**نوع الفيديو** (المشاهدات):\n\n${table(factors.kind[p], (o) => KIND[o] || o)}\n`);
}
if (factors.hook) md.push(`## بداية فيديوهات الختمة\n\n${table(factors.hook, (o) => HOOK[o] || o)}\n`);
if (factors.open && Object.keys(factors.open).length > 1) md.push(`## بداية فيديوهات المشهد\n\n${table(factors.open, (o) => OPEN[o] || o)}\n`);
if (factors.reciter) md.push(`## القارئ\n\n${table(factors.reciter, who)}\n`);
md.push('المقارنة بين المشهد والختمة بالتفصيل: [trial-report.md](trial-report.md).\n');
fs.writeFileSync('state/learning-report.md', md.join('\n'));
console.log(`learning: ${out.posts} posts logged · ${out.judged} judged · ${out.seen} with ≥${MIN_VIEWS} views`);
