// Joins what we tried (state/posts.jsonl) with how it did (state/analytics.json, from analytics.mjs) → state/learning.json
// and a readable Arabic report, state/learning-report.md.      node scripts/learn.mjs
import fs from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { readLedger, learn, learnScenes, posterior, chanceBest, LEARNING, MIN_VIEWS } from './lib/learn.mjs';

const cfg = loadConfig();
const a = JSON.parse(fs.readFileSync('state/analytics.json', 'utf8'));
const now = Date.now(), H = 3600000;
const JUDGE_AFTER_H = 36, WINDOW_D = 60;

// results are kept (state/results.json): the platforms' lists only go back so far
const RESULTS = 'state/results.json';
const results = new Map(fs.existsSync(RESULTS) ? Object.entries(JSON.parse(fs.readFileSync(RESULTS, 'utf8'))) : []);
for (const r of a.facebook || []) results.set(`facebook|${r.id}`, { views: r.views ?? null });
for (const [service, rows] of Object.entries(a.buffer || {})) {
  if (!Array.isArray(rows) || service === 'postFields') continue;
  for (const r of rows) {
    // Buffer refreshes numbers about once a day: until it has looked at least 24 h after the post went out, they say nothing
    if (!r.sentAt || !r.metricsUpdatedAt || new Date(r.metricsUpdatedAt) - new Date(r.sentAt) < 24 * H) continue;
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
const rows = ledger.filter((p) => !p.special).filter((p) => { const age = now - new Date(p.dueAt).getTime(); return age > JUDGE_AFTER_H * H && age < WINDOW_D * 24 * H; })
  .map((p) => ({ ...p, ...(results.get(`${p.platform}|${p.postId}`) || { views: null }) }));
const factors = learn(rows);
Object.assign(factors, learnScenes(ledger.filter((p) => p.scene && now - Date.parse(p.dueAt) > JUDGE_AFTER_H * H).map((p) => ({ ...p, ...(results.get(`${p.platform}|${p.postId}`) || { views: null }) }))));
const out = { at: new Date().toISOString(), posts: ledger.length, judged: rows.filter((r) => r.views != null).length, seen: rows.filter((r) => r.views >= MIN_VIEWS).length, factors };
fs.writeFileSync(LEARNING, JSON.stringify(out, null, 2));

// ── report ───────────────────────────────────────────────────────────────────────────────────────
const HOOK = { line: 'الآية كبيرة من أول لحظة', words: 'كلمة كلمة بحجم الشاشة', none: 'البداية القديمة' };
const name = (id) => cfg.reciters.find((r) => r.id === id)?.short || id;
const table = (title, arms, options, label) => {
  const best = chanceBest(options, arms);
  const lines = options.map((o) => ({ o, ...posterior(arms[o]), b: best[o] })).sort((x, y) => y.b - x.b)
    .map((x) => `| ${label(x.o)} | ${x.n} | ${x.n ? Math.round((arms[x.o].sum / x.n) * 100) : '—'} | ${Math.round(x.b * 100)}% |`);
  return `## ${title}\n\n| الاختيار | فيديوهات اتقاست | الدرجة من ١٠٠ | احتمال إنه الأحسن |\n|---|---|---|---|\n${lines.join('\n')}\n`;
};
const hooks = cfg.hooks?.arms || [];
const md = [`# وصل — إيه اللي بينجح\n\nآخر تحديث: ${out.at.slice(0, 16).replace('T', ' ')} UTC · ${out.posts} بوست متسجل، ${out.judged} ليهم أرقام، ${out.seen} شافهم ${MIN_VIEWS} شخص أو أكتر.\n\nالدرجة = ترتيب الفيديو وسط فيديوهات نفس المنصة (٥٠ = المتوسط). ما تاخدش قرار من اختيار اتقاس أقل من ٢٠ مرة.\n`];
if (hooks.length) md.push(table('البداية (الناس بتكمّل قد إيه)', factors.hook, hooks, (h) => HOOK[h] || h));
md.push(table('القارئ (بيكمّلوا + بيتفاعلوا)', factors.reciter, cfg.reciters.map((r) => r.id), name));
for (const [p, x] of Object.entries(cfg.platforms)) if (x.enabled && x.slotPool) md.push(table(`الميعاد — ${p} (مشاهدات)`, factors.slot[p] || {}, x.slotPool, (s) => s));
// a new design is judged against the same platform's ordinary posts: where would it stand among them?
const scenes = ledger.filter((p) => p.hook === 'scene').map((p) => ({ ...p, ...(results.get(`${p.platform}|${p.postId}`) || {}) })).filter((p) => p.views != null);
if (scenes.length) {
  const line = (p) => {
    const same = rows.filter((r) => r.platform === p.platform && r.views != null), rank = (k, get) => { const v = same.map(get).filter((x) => x != null); return v.length ? Math.round((v.filter((x) => x < get(p)).length / v.length) * 100) : '—'; };
    const mid = same.map((r) => r.views).sort((x, y) => x - y)[Math.floor(same.length / 2)] ?? '—';
    return `| ${p.platform} | ${p.key} | ${p.views} | ${mid} | ${rank('views', (r) => r.views)}٪ | ${p.watch ? `${Math.round((p.watch / p.seconds) * 100)}٪` : '—'} |`;
  };
  md.push(`## تجربة تصميم «المشهد»\n\n| المنصة | الآية | مشاهدات | المعتاد عندنا | أحسن من | كمّلوا قد إيه من الفيديو |\n|---|---|---|---|---|---|\n${scenes.map(line).join('\n')}\n`);
}
fs.writeFileSync('state/learning-report.md', md.join('\n'));
console.log(`learning: ${out.posts} posts logged · ${out.judged} judged · ${out.seen} with ≥${MIN_VIEWS} views`);
