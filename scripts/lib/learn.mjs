// The learning loop: every post is an experiment (hour × direction × reciter × opening), results come back from the platforms, and the next
// posts lean towards what works while still trying the rest (Thompson sampling).
//   state/posts.jsonl     one line per scheduled post: what was tried
//   state/learning.json   what we know so far (written by scripts/learn.mjs; the arithmetic is in lib/model.mjs)
// Every option («arm») is { n, mean, sd }: its effect on the result against the average of its group, in log units, and how sure that is.
import fs from 'node:fs';
import { fit, blend, plus } from './model.mjs';

export const LEDGER = 'state/posts.jsonl';
export const LEARNING = 'state/learning.json';

export const readLedger = () => (fs.existsSync(LEDGER) ? fs.readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
export const logPost = (row) => fs.appendFileSync(LEDGER, JSON.stringify(row) + '\n');
export const readLearning = () => { try { return JSON.parse(fs.readFileSync(LEARNING, 'utf8')); } catch { return { factors: {} }; } };

// ── choosing ───────────────────────────────────────────────────────────────────────────────────────
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
const TAU = 0.25; // an option nothing is known about: anywhere within about ±28%
export const draw = (arm, prior = 0) => (arm?.mean != null ? arm.mean + arm.sd * gauss() : prior + TAU * gauss());

/** picks one option: the best of one random draw from what is known about each. explore: how often to pick blindly instead, so nothing dies out */
export function pick(options, arms = {}, priors = {}, explore = 0) {
  if (explore && Math.random() < explore) return options[Math.floor(Math.random() * options.length)];
  return options.map((o) => ({ o, v: draw(arms[o], priors[o] ?? 0) })).sort((a, b) => b.v - a.v)[0]?.o;
}
export const tally = (values) => { const n = {}; for (const v of values) n[v] = (n[v] || 0) + 1; return n; };
/** picks `n` options (the day's posting times), returned in their original order. boosts: what this weekday adds to an option */
export function pickMany(options, n, arms = {}, priors = {}, boosts = {}) {
  const top = options.map((o) => ({ o, v: draw(arms[o], priors[o] ?? 0) + (boosts[o] ?? 0) })).sort((a, b) => b.v - a.v).slice(0, n).map((x) => x.o);
  return options.filter((o) => top.includes(o));
}
/** chance that each option is among the `k` best ones, by simulation */
export function chanceTop(options, arms, k = 1, priors = {}, draws = 4000) {
  const wins = Object.fromEntries(options.map((o) => [o, 0]));
  for (let i = 0; i < draws; i++) for (const o of pickMany(options, k, arms, priors)) wins[o]++;
  return Object.fromEntries(options.map((o) => [o, wins[o] / draws]));
}

// ── posting times ──────────────────────────────────────────────────────────────────────────────────
const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
/** the time of the pool a post belongs to: the nearest one, if it is within an hour and a half */
export function slotOf(local, pool) {
  const near = (pool || []).map((s) => { const d = Math.abs(mins(s) - mins(local)); return [Math.min(d, 1440 - d), s]; }).sort((a, b) => a[0] - b[0])[0];
  return near && near[0] <= 90 ? near[1] : null;
}
/**
 * What is assumed about the day's times before any post is measured, in log units. config.schedule.engagement holds how busy each hour is
 * (studies + the region's habits); the hour matters much less than the video, so a busy hour is taken to help a little, not in proportion.
 * activity: the audience's own hours when they are known (YouTube: lib/pulse.mjs)
 */
export function slotPriors(cfg, platform, activity = null) {
  const pool = cfg.platforms[platform]?.slotPool || [], curve = cfg.schedule.engagement?.[platform] || {};
  const raw = Object.fromEntries(pool.map((s) => [s, 0.35 * Math.log(curve[String(Number(s.slice(0, 2)))] ?? 1) + (activity?.[s] ?? 0)]));
  const avg = pool.reduce((a, s) => a + raw[s], 0) / (pool.length || 1);
  return Object.fromEntries(pool.map((s) => [s, raw[s] - avg]));
}
/** config.schedule.dayBoost: { platform: { weekday (0 = Sunday): { time: factor } } } */
export function dayBoost(cfg, platform, date) {
  const b = cfg.schedule.dayBoost?.[platform]?.[new Date(`${date}T00:00:00Z`).getUTCDay()] || {};
  return Object.fromEntries(Object.entries(b).map(([s, f]) => [s, Math.log(f)]));
}

// ── what the numbers say ───────────────────────────────────────────────────────────────────────────
export const MIN_VIEWS = 20;   // fewer views than this is «nobody was shown it»: 0, 1 or 2 mean the same thing
const ENOUGH = 100;            // how many people must have seen a post before its seconds and likes say anything
const reach = (r) => Math.log(Math.max(r.views, MIN_VIEWS));
const stay = (r) => Math.log(r.watch);
const warm = (r) => Math.log(((r.reactions || 0) + 2 * (r.comments || 0) + 3 * (r.shares || 0) + 1) / r.views);

/**
 * rows: [{ platform, day, week, slot, kind, reciter, hook, scene, look, open, seconds, views, watch, reactions, comments, shares }], old enough to judge
 * options: { slot: { platform: [times] }, priors: { platform: { time: log effect } }, hook, reciter }
 * returns { factors, platforms: { name: { n, seen, noise, kind, stayKind } } }
 */
export function learn(rows, { slots = {}, priors = {}, hooks = [], reciters = [], opens = [] } = {}) {
  const out = { factors: { slot: {}, kind: {} }, platforms: {} }, forHook = [], forReciter = [], forScene = { scene: [], look: [], open: [] };
  for (const p of new Set(rows.map((r) => r.platform))) {
    const L = rows.filter((r) => r.platform === p && r.views != null).map((r) => ({ ...r, hook: r.kind === 'scene' ? null : r.hook }));
    if (L.length < 5) continue;
    const slot = { tau: 0.25, levels: slots[p] || [], prior: priors[p] || {} }, who = { tau: 0.2, levels: reciters }, open = { tau: 0.2, levels: hooks };
    const common = { kind: { tau: 0.5 }, slot, reciter: who, hook: open };
    const R = fit(L, reach, { week: { tau: 0.5 }, day: { tau: 0.6 }, ...common });
    const seen = L.filter((r) => r.views >= ENOUGH), timed = seen.filter((r) => r.watch > 0);
    const S = timed.length >= 8 ? fit(timed, stay, common) : null, E = seen.length >= 8 ? fit(seen, warm, common) : null;
    // the hour: who was shown it and, where the platform tells, how long they stayed (TikTok shows every post to the same first few hundred people
    // whatever the hour, so there the staying is what tells the hours apart)
    out.factors.slot[p] = S ? plus(R.effects.slot, S.effects.slot) : R.effects.slot;
    out.factors.kind[p] = R.effects.kind;
    out.platforms[p] = { n: L.length, seen: L.filter((r) => r.views >= MIN_VIEWS).length, noise: R.noise, stay: S ? { slot: S.effects.slot, kind: S.effects.kind, hook: S.effects.hook, reciter: S.effects.reciter } : null, like: E ? { kind: E.effects.kind } : null };
    if (seen.length >= 8) {
      for (const [list, g] of [[forHook, 'hook'], [forReciter, 'reciter']]) { list.push({ effects: R.effects[g] }); if (S) list.push({ effects: S.effects[g] }); }
      if (E) forReciter.push({ effects: E.effects.reciter, weight: 0.5 });
    }
    // the scene videos among themselves: which landscape, look and opening people stay for
    const Q = L.filter((r) => r.kind === 'scene'), g = { week: { tau: 0.5 }, day: { tau: 0.4 }, scene: { tau: 0.2 }, look: { tau: 0.2 }, open: { tau: 0.2, levels: opens }, reciter: who };
    if (Q.filter((r) => r.views >= ENOUGH).length >= 6) {
      const a = fit(Q, reach, g), T = Q.filter((r) => r.views >= ENOUGH && r.watch > 0), b = T.length >= 6 ? fit(T.map((r) => ({ ...r, watch: r.watch / Math.sqrt(r.seconds / 10) })), stay, { ...g, week: { tau: 0.2 }, day: { tau: 0.1 } }) : null;
      for (const k of ['scene', 'look', 'open']) { forScene[k].push({ effects: a.effects[k] }); if (b) forScene[k].push({ effects: b.effects[k] }); }
    }
  }
  if (forHook.length) out.factors.hook = blend(forHook);
  if (forReciter.length) out.factors.reciter = blend(forReciter);
  for (const k of ['scene', 'look', 'open']) if (forScene[k].length) out.factors[k] = blend(forScene[k]);
  return out;
}
