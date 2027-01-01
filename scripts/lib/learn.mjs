// The learning loop: every post is an experiment (reciter × opening × time), results come back from the platforms, and
// the next posts lean towards what works while still trying the rest (Thompson sampling).
//   state/posts.jsonl     one line per scheduled post: what was tried
//   state/learning.json   what we know so far (written by scripts/learn.mjs)
import fs from 'node:fs';

export const LEDGER = 'state/posts.jsonl';
export const LEARNING = 'state/learning.json';

export const readLedger = () => (fs.existsSync(LEDGER) ? fs.readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
export const logPost = (row) => fs.appendFileSync(LEDGER, JSON.stringify(row) + '\n');
export const readLearning = () => { try { return JSON.parse(fs.readFileSync(LEARNING, 'utf8')); } catch { return { factors: {} }; } };

const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
const K = 4;           // how many «average» results each option starts with: a lucky first post cannot win alone
const SD = 0.29;       // spread of a percentile score (uniform 0..1)
export const posterior = (arm, prior = 0.5) => { const n = arm?.n || 0; return { mean: ((arm?.sum || 0) + K * prior) / (n + K), sd: SD / Math.sqrt(n + K), n }; };
export const draw = (arm, prior) => { const p = posterior(arm, prior); return p.mean + p.sd * gauss(); };

/** picks one option: the best of one random draw from what is known about each */
export function pick(options, arms = {}, priors = {}) {
  return options.map((o) => ({ o, v: draw(arms[o], priors[o] ?? 0.5) })).sort((a, b) => b.v - a.v)[0]?.o;
}
/**
 * the same, but a fair test first: until every option was used on `min` videos, the least used one goes next
 * (pure chance gave one opening 13 videos and the other 3, which says nothing about either)
 */
export function pickFair(options, counts = {}, arms = {}, { min = 12, priors = {} } = {}) {
  const c = (o) => counts[o] || 0;
  const low = Math.min(...options.map(c));
  return pick(low < min ? options.filter((o) => c(o) === low) : options, arms, priors);
}
export const tally = (values) => { const n = {}; for (const v of values) n[v] = (n[v] || 0) + 1; return n; };
/** picks `n` options (for the day's posting times), returned in their original order */
export function pickMany(options, n, arms = {}, priors = {}) {
  const top = options.map((o) => ({ o, v: draw(arms[o], priors[o] ?? 0.5) })).sort((a, b) => b.v - a.v).slice(0, n).map((x) => x.o);
  return options.filter((o) => top.includes(o));
}
/** chance that each option is the best one, by simulation */
export function chanceBest(options, arms, draws = 4000) {
  const wins = Object.fromEntries(options.map((o) => [o, 0]));
  for (let i = 0; i < draws; i++) wins[pick(options, arms)]++;
  return Object.fromEntries(options.map((o) => [o, wins[o] / draws]));
}

/** the posts around a post's own days: an account's reach moves in steps (TikTok tripled from one day to the next on 24 December), so a post
 *  ranked against all others mostly tells which week it went out in, not whether its voice, opening or hour was good */
const SPAN = 4 * 86400000;
const around = (L, r) => { if (!r.dueAt) return L; const t = Date.parse(r.dueAt), near = L.filter((x) => Math.abs(Date.parse(x.dueAt) - t) <= SPAN); return near.length >= 5 ? near : null; };
const rank = (L, r, f) => { const N = around(L, r); return N ? pct(N.map(f).filter((v) => v != null).sort((a, b) => a - b), f(r)) : null; };

const pct = (sorted, v) => { let lo = 0, eq = 0; for (const x of sorted) { if (x < v) lo++; else if (x === v) eq++; } return (lo + eq / 2) / sorted.length; };

/**
 * rows: [{ platform, reciter, hook, slot, seconds, views, reactions, shares, comments, watch }] of posts old enough to judge.
 * Each number becomes a percentile among the same platform's posts (so 100 views on TikTok and on YouTube are not mixed), then
 *   opening  ← how much of the video people stay for (only posts at least MIN_VIEWS people saw)
 *   reciter  ← staying + liking/sharing (same posts)
 *   time     ← views, per platform
 */
/** the scene videos among themselves: which landscape, look and voice people stay for and react to */
export function learnScenes(rows) {
  const factors = { scene: {}, look: {} };
  const add = (f, key, v) => { if (key == null || v == null) return; const a = (f[key] ??= { n: 0, sum: 0 }); a.n++; a.sum += v; };
  for (const platform of new Set(rows.map((r) => r.platform))) {
    const L = rows.filter((r) => r.platform === platform && r.views != null);
    if (L.length < 5) continue;
    const eng = (r) => (r.views ? ((r.reactions || 0) + 2 * (r.comments || 0) + 3 * (r.shares || 0)) / r.views : 0);
    const stay = (r) => (r.watch > 0 ? r.watch / r.seconds : null), stays = L.map(stay).filter((x) => x != null).sort((a, b) => a - b);
    for (const r of L) {
      const parts = [rank(L, r, (x) => x.views), rank(L, r, eng), ...(stay(r) != null && stays.length >= 5 ? [rank(L, r, stay)] : [])].filter((x) => x != null), v = !parts.length ? null : parts.reduce((a, b) => a + b, 0) / parts.length;
      add(factors.scene, r.scene, v); add(factors.look, r.look, v);
    }
  }
  return factors;
}
export const MIN_VIEWS = 20;
export function learn(rows) {
  const factors = { hook: {}, reciter: {}, slot: {} };
  const add = (f, key, v) => { if (key == null || v == null) return; const a = (f[key] ??= { n: 0, sum: 0 }); a.n++; a.sum += v; };
  for (const platform of new Set(rows.map((r) => r.platform))) {
    const all = rows.filter((r) => r.platform === platform);
    const known = all.filter((r) => r.views != null);
    const slots = (factors.slot[platform] = {});
    if (known.length >= 5) for (const r of known) add(slots, r.slot, rank(known, r, (x) => x.views));
    const seen = known.filter((r) => r.views >= MIN_VIEWS);
    if (seen.length < 5) continue; // too few to rank against each other
    const stay = seen.filter((r) => r.watch > 0).map((r) => r.watch).sort((a, b) => a - b); // seconds: posts differ in length far more than people's patience does
    const eng = (r) => ((r.reactions || 0) + 2 * (r.comments || 0) + 3 * (r.shares || 0)) / r.views;
    for (const r of seen) {
      const s = r.watch > 0 && stay.length >= 5 ? rank(seen.filter((x) => x.watch > 0), r, (x) => x.watch) : null, e = rank(seen, r, eng);
      add(factors.hook, r.hook, s);
      add(factors.reciter, r.reciter, e == null ? s : s == null ? e : (s + e) / 2);
    }
  }
  return factors;
}
