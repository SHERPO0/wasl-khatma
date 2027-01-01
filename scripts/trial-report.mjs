// The trial of the «scene» direction against the khatma's usual videos, in numbers: state/trial-report.md (and a short version in the log).
// Views keep growing after a post goes out, so posts are compared at the same age: every reading of the numbers is kept with its hour
// (state/metrics.jsonl, one line per post and reading), and the value at a given age is read between two of them.
//   node scripts/trial-report.mjs
import fs from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { readLedger } from './lib/learn.mjs';

const cfg = loadConfig(), H = 3600e3, now = Date.now(), c = cfg.trial, mix = cfg.campaign;
const LOG = 'state/metrics.jsonl';
const ledger = readLedger(), byId = new Map(ledger.map((p) => [`${p.platform}|${p.postId}`, p]));

// ── keep today's reading ───────────────────────────────────────────────────────────────────────────
const a = JSON.parse(fs.readFileSync('state/analytics.json', 'utf8')), at = Date.parse(a.at);
const seen = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
const have = new Set(seen.map((r) => `${r.k}|${r.t}`)), add = [];
const keep = (k, t, m) => { const p = byId.get(k); if (!p || !t || have.has(`${k}|${t}`) || t < Date.parse(p.dueAt)) return; have.add(`${k}|${t}`); add.push({ k, t, ...m }); };
for (const r of a.facebook || []) keep(`facebook|${r.id}`, at, { v: r.views ?? null, ...(r.likes != null ? { r: r.likes, c: r.comments || 0 } : {}) });
for (const r of a.youtube || []) keep(`youtube|${r.id}`, at, { v: r.views, r: r.likes, c: r.comments });
for (const [s, rows] of Object.entries(a.buffer || {})) if (Array.isArray(rows) && s !== 'postFields') for (const r of rows) {
  const m = Object.fromEntries((r.metrics || []).map((x) => [x.type, x.value])), signs = (m.averageTimeWatched || 0) + (m.reactions || 0) + (m.shares || 0) + (m.comments || 0);
  if (r.metricsUpdatedAt) keep(`${s}|${r.id}`, Date.parse(r.metricsUpdatedAt), { v: m.views == null || (m.views === 0 && signs > 0) ? null : m.views, r: m.reactions || 0, c: m.comments || 0, s: m.shares || 0, w: m.averageTimeWatched || 0 });
}
if (add.length) fs.appendFileSync(LOG, add.map((x) => JSON.stringify(x)).join('\n') + '\n');
const all = [...seen, ...add].sort((x, y) => x.t - y.t), read = new Map();
for (const x of all) (read.get(x.k) || read.set(x.k, []).get(x.k)).push(x);

/** a post's views at an age in hours: between the readings around it; the last reading if it is not much younger than that */
function viewsAt(k, age) {
  const t0 = Date.parse(byId.get(k).dueAt), t = t0 + age * H, R = (read.get(k) || []).filter((x) => x.v != null);
  if (!R.length) return null;
  const after = R.find((x) => x.t >= t), before = R.filter((x) => x.t < t).at(-1);
  if (after && before) return before.v + ((after.v - before.v) * (t - before.t)) / (after.t - before.t);
  if (after) return after.v * Math.min(1, age / ((after.t - t0) / H)) ** 0.35; // first read later than that age: most views come early
  return (before.t - t0) / H > age * 0.7 ? before.v : null;
}
const med = (x) => { const s = [...x].sort((p, q) => p - q), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const mean = (x) => (x.length ? x.reduce((s, v) => s + v, 0) / x.length : null), f = (x, d = 0) => (x == null ? '—' : x.toFixed(d));
/** chance that a random post of A did better than a random post of B (ties count half): 50% = no difference */
const beats = (A, B) => (A.length && B.length ? A.reduce((s, x) => s + B.reduce((z, y) => z + (x > y ? 1 : x === y ? 0.5 : 0), 0), 0) / (A.length * B.length) : null);

// The fair comparison: the khatma's posts of the DAYS right before the trial and right after it. Older days do not count: the accounts'
// reach itself changed (TikTok went from ~120 to ~350 views a post on 24 December, before the trial), which has nothing to do with the videos.
const from = Date.parse(c.from), to = Date.parse(c.until), DAYS = Math.max(3, Math.round((to - from) / (24 * H))), AGE = 24;
const SIDES = { youtube: 30 }; // one post a day or less: a wider window, or there is nothing to compare with
const NAME = { instagram: 'إنستجرام', tiktok: 'تيك توك', facebook: 'فيسبوك', youtube: 'يوتيوب' };
const detail = [];
/** one table: the scene videos against the khatma's, each side chosen by the time it went out */
function compare(platforms, isScene, isKhatma) {
 const rows = [];
 for (const p of platforms) {
  const pick = (g) => ledger.filter((x) => x.platform === p && g(x)).map((x) => ({ ...x, k: `${p}|${x.postId}` }));
  const at = (x) => Date.parse(x.dueAt), S = pick((x) => x.scene && isScene(at(x), p)), K = pick((x) => !x.special && isKhatma(at(x), p));
  const val = (L) => L.map((x) => viewsAt(x.k, AGE)).filter((v) => v != null), sv = val(S), kv = val(K);
  const last = (x) => (read.get(x.k) || []).at(-1), stay = (L) => L.map((x) => [last(x), x]).filter(([m]) => m?.w > 0).map(([m, x]) => m.w), full = (L) => L.map((x) => [last(x), x]).filter(([m]) => m?.w > 0).map(([m, x]) => (100 * m.w) / x.seconds);
  const sum = (L, k) => L.map(last).filter(Boolean).reduce((s, m) => s + (m[k] || 0), 0), likes = (L) => (sum(L, 'v') ? f((100 * sum(L, 'r')) / sum(L, 'v')) : '—'), shares = (L) => (L.length ? f(sum(L, 's') / L.length, 1) : '—');
  rows.push(`| ${NAME[p]} | ${sv.length} / ${kv.length} | **${f(med(sv))}** / ${f(med(kv))} | ${f(mean(sv), 1)} / ${f(mean(kv), 1)} | ${sv.length && kv.length ? `${f(100 * beats(sv, kv))}٪` : '—'} | ${f(med(stay(S)), 1)} / ${f(med(stay(K)), 1)} | ${f(med(full(S)))}٪ / ${f(med(full(K)))}٪ | ${likes(S)} / ${likes(K)} | ${shares(S)} / ${shares(K)} |`);
  for (const x of S) detail.push({ ...x, v: viewsAt(x.k, AGE) ?? last(x)?.v ?? null, w: last(x)?.w ? (100 * last(x).w) / x.seconds : null });
 }
 return `| المنصة | عدد البوستات | وسيط المشاهدات | المتوسط | فرصة إن المشهد يكسب | ثواني مشاهدة | كمّلوا من الفيديو | لايك لكل ١٠٠ مشاهدة | شير للبوست |\n|---|---|---|---|---|---|---|---|---|\n${rows.join('\n')}`;
}
const win = (p) => (SIDES[p] || DAYS) * 24 * H;
const trial = compare(c.platforms, (t) => t < to, (t, p) => (t < from && t > from - win(p)) || (t >= to && t < to + win(p)));
const since = Date.parse(mix?.perDay ? mix.from : 'x'), mixed = mix?.enabled && since < now ? compare(mix.platforms, (t) => t >= since, (t) => t >= since) : null;
const one = new Map(); for (const d of detail) { const o = one.get(d.sceneId) || one.set(d.sceneId, { key: d.key, scene: d.scene, look: d.look, reciter: d.reciter, v: {}, w: [] }).get(d.sceneId); o.v[d.platform] = d.v; if (d.w) o.w.push(d.w); }
const md = `# الاتجاه الجديد (المشهد) ضد مقاطع الختمة

آخر قراءة: ${a.at.slice(0, 16).replace('T', ' ')} UTC · كل المشاهدات عند عمر ${AGE} ساعة للبوست. كل خانة: **المشهد** / الختمة.

${mixed ? `## الخلطة: من ${mix.from.slice(0, 10)}\n\nالاتنين بينزلوا في نفس الأيام وبيتبادلوا نفس المواعيد، فدي المقارنة الأدق. استنى ٢٠ بوست على الأقل من كل نوع قبل أي قرار.\n\n${mixed}\n` : ''}
## تجربة الـ ${DAYS} أيام

الختمة هنا = بوستات الـ ${DAYS} أيام اللي قبل التجربة والـ ${DAYS} اللي بعدها (يوتيوب: كل اللي نزل، عشان بوستاته قليلة).

${trial}

(«فرصة إن المشهد يكسب»: لو خدنا بوست عشوائي من كل نوع؛ ٥٠٪ = مفيش فرق.)

## كل فيديو لوحده

| الآية | المشهد | القارئ | إنستجرام | تيك توك | فيسبوك | يوتيوب | كمّلوا |
|---|---|---|---|---|---|---|---|
${[...one.values()].map((o) => `| ${o.key} | ${o.scene}/${o.look} | ${cfg.reciters.find((r) => r.id === o.reciter)?.short} | ${['instagram', 'tiktok', 'facebook', 'youtube'].map((p) => f(o.v[p])).join(' | ')} | ${o.w.length ? `${f(mean(o.w))}٪` : '—'} |`).join('\n')}
`;
fs.writeFileSync('state/trial-report.md', md);
console.log(`trial: ${add.length} new readings kept (${all.length} in all)`);
