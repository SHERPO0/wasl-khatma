// Does the learning find the truth? Invented channels with known answers (no network, no state).      node scripts/check-learning.mjs
import assert from 'node:assert/strict';
import { fit } from './lib/model.mjs';
import { activity, slotActivity } from './lib/pulse.mjs';
import { slotOf, pick, pickMany } from './lib/learn.mjs';

let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()), H = 3600e3;
const POOL = ['06:30', '09:30', '12:30', '15:30', '18:00', '20:30', '22:30'];

// 1) the regression: days of very different reach, two directions, seven hours. How often is the truth inside the doubt it reports?
let one = 0, two = 0, all = 0;
for (let k = 0; k < 150; k++) {
  const truth = Object.fromEntries(POOL.map((s) => [s, 0.25 * gauss()])), rows = [], mean = POOL.reduce((a, s) => a + truth[s], 0) / POOL.length;
  for (let d = 0; d < 20; d++) { const day = 0.6 * gauss(); [...POOL].sort(() => rnd() - 0.5).slice(0, 4).forEach((slot, i) => rows.push({ slot, day: d, kind: i % 2 ? 'scene' : 'khatma', y: 5 + day + truth[slot] + (i % 2 ? 0.25 : 0) + 0.4 * gauss() })); }
  const r = fit(rows, (x) => x.y, { day: { tau: 0.6 }, kind: { tau: 0.5 }, slot: { tau: 0.25, levels: POOL } });
  for (const s of POOL) { const z = Math.abs(r.effects.slot[s].mean - (truth[s] - mean)) / r.effects.slot[s].sd; all++; one += z < 1; two += z < 2; }
}
console.log(`regression: truth within 1 sd ${Math.round((100 * one) / all)}% (68 expected), within 2 sd ${Math.round((100 * two) / all)}% (95 expected)`);
assert(Math.abs(one / all - 0.68) < 0.06 && two / all > 0.9);
const never = fit([{ slot: 'a', y: 1 }, { slot: 'b', y: 1.1 }], (x) => x.y, { slot: { tau: 0.25, levels: ['a', 'b', 'q'], prior: { q: 0.2 } } }).effects.slot;
assert(never.q.n === 0 && never.q.mean > never.a.mean && never.q.sd > never.a.sd * 0.9);

// 2) the audience's hours: busiest at 21:00, quiet at 9:00; videos at drawn times, a reading every hour and a half to two hours
const truth = Array.from({ length: 24 }, (_, h) => 1 + 0.6 * Math.cos(((h - 21) / 24) * 2 * Math.PI)), t0 = Date.parse('2027-01-04T00:00:00Z'), vids = [], readings = [];
for (let d = 0; d < 8; d++) for (const s of [...POOL].sort(() => rnd() - 0.5).slice(0, 4)) vids.push({ id: `v${vids.length}`, at: t0 + d * 24 * H + (Number(s.slice(0, 2)) - 2 + Number(s.slice(3)) / 60) * H, pull: 1000 * Math.exp(0.6 * gauss()), n: 0 });
for (let prev = t0, t = t0; t < t0 + 8 * 24 * H; prev = t) {
  t += (90 + 40 * rnd()) * 60e3;
  for (const v of vids) for (let q = prev; q < t; q += H / 6) if (q > v.at) { const e = ((v.pull * Math.exp(-(q - v.at) / H / 9)) / 54) * truth[(Math.floor(q / H) + 2) % 24]; v.n += Math.max(0, Math.round(e + Math.sqrt(e) * gauss())); }
  readings.push({ t, p: 'youtube', v: Object.fromEntries(vids.filter((v) => v.at <= t && t - v.at < 96 * H).map((v) => [v.id, v.n])) });
}
const act = activity(readings, Object.fromEntries(vids.map((v) => [v.id, v.at]))), worth = slotActivity(act, POOL), top = act.hours.indexOf(Math.max(...act.hours));
console.log(`audience: busiest hour found ${top}:00 (21 expected) from ${act.views} views · best times to post`, POOL.filter((s) => worth[s] > 0.1).join(' '));
assert(Math.abs(top - 21) <= 2 && worth['18:00'] > worth['06:30']);
assert(activity([], {}) === null && slotActivity({ hours: act.hours, views: 100, days: 1 }, POOL) === null);

// 3) small things
assert(slotOf('16:08', POOL) === '15:30' && slotOf('03:30', POOL) === null && slotOf('23:47', POOL) === '22:30');
const arms = { a: { n: 9, mean: 0.5, sd: 0.05 }, b: { n: 9, mean: -0.5, sd: 0.05 } };
assert(Array.from({ length: 200 }, () => pick(['a', 'b'], arms)).every((x) => x === 'a') && pickMany(['b', 'a', 'c'], 2, { ...arms, c: { n: 1, mean: 0, sd: 0.01 } }).join() === 'a,c');
console.log('learning: ok');
