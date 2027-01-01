// The audience's own hours. YouTube tells a video's views at any moment, so every publisher run (about every two hours) writes down the views of the
// recent videos; from one reading to the next we see WHEN people watched, not only how much. A few days of that say more about the best hours
// than months of comparing posts, where one lucky video hides the hour.
//   state/pulse.jsonl     { t, p: platform, v: { videoId: views } }   one line per reading, the last 30 days
import fs from 'node:fs';

export const PULSE = 'state/pulse.jsonl';
const H = 3600e3, KEEP_D = 30, TRACK_H = 96; // a Short collects nearly everything in its first two days
export const readPulse = () => (fs.existsSync(PULSE) ? fs.readFileSync(PULSE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

/** videos: [{ id, at: ISO, views }] of one platform, now */
export function logPulse(platform, videos, now = Date.now()) {
  const v = Object.fromEntries(videos.filter((x) => now - Date.parse(x.at) < TRACK_H * H && Date.parse(x.at) <= now).map((x) => [x.id, x.views]));
  if (!Object.keys(v).length) return 0;
  const old = readPulse().filter((x) => now - x.t < KEEP_D * 24 * H);
  fs.writeFileSync(PULSE, [...old, { t: now, p: platform, v }].map((x) => JSON.stringify(x)).join('\n') + '\n');
  return Object.keys(v).length;
}

const AGES = [0, 1, 2, 4, 6, 9, 12, 18, 24, 36, 48, 72, 96], bin = (a) => { let i = 0; while (i < AGES.length - 2 && a >= AGES[i + 1]) i++; return i; };
/**
 * How busy the audience is at each hour of the day (average 1), from the readings: views gained = the video's pull × how old it is × the hour.
 * The three are solved together, so a video posted in the evening does not make the evening look good by itself. born: { videoId: ms }
 * returns { hours: [24 numbers], views, days } or null when there is nothing to go by
 */
export function activity(readings, born, tz = 'Africa/Cairo') {
  const hourOf = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }), R = [...readings].sort((a, b) => a.t - b.t), steps = [], last = {}, days = new Set();
  for (const r of R) for (const [id, v] of Object.entries(r.v)) {
    const a = last[id]; last[id] = { t: r.t, v };
    if (!a || !born[id] || r.t - a.t > 4.5 * H || r.t <= a.t) continue;
    const parts = []; // the stretch between two readings, cut into quarter hours
    const n = Math.max(1, Math.round((r.t - a.t) / (H / 4)));
    for (let k = 0; k < n; k++) { const t = a.t + ((k + 0.5) * (r.t - a.t)) / n; if (t > born[id]) parts.push([Number(hourOf.format(t)), bin((t - born[id]) / H), (r.t - a.t) / n / H]); }
    if (parts.length) { steps.push({ id, gain: Math.max(0, v - a.v), parts }); days.add(new Date(r.t).toISOString().slice(0, 10)); }
  }
  const views = steps.reduce((s, x) => s + x.gain, 0);
  if (!steps.length || !views) return null;
  const g = Array(24).fill(1), f = Array(AGES.length - 1).fill(1), V = {};
  for (const s of steps) V[s.id] = 1;
  const CALM = 150; // views' worth of doubt added to every hour: a quiet start cannot make an hour look great or terrible
  for (let it = 0; it < 200; it++) {
    const got = (key, n) => { const num = Array(n).fill(0), den = Array(n).fill(0); for (const s of steps) { const e = s.parts.map(([h, a, d]) => V[s.id] * f[a] * g[h] * d), all = e.reduce((x, y) => x + y, 0) || 1e-9; s.parts.forEach((q, i) => { num[q[key]] += (s.gain * e[i]) / all; den[q[key]] += e[i] / (key === 0 ? g[q[0]] : f[q[1]]); }); } return [num, den]; };
    for (const id of Object.keys(V)) { let n = 0, d = 0; for (const s of steps) if (s.id === id) { n += s.gain; d += s.parts.reduce((x, [h, a, dt]) => x + f[a] * g[h] * dt, 0); } V[id] = d ? n / d : 0; }
    let [n, d] = got(1, f.length); for (let i = 0; i < f.length; i++) if (d[i] > 0) f[i] = Math.max(n[i] / d[i], 1e-6);
    [n, d] = got(0, 24); for (let i = 0; i < 24; i++) g[i] = (n[i] + CALM) / (d[i] + CALM);
    // the two ring-neighbours smooth an hour a little: audiences do not change from one hour to the next by themselves
    const sm = g.map((x, i) => 0.25 * g[(i + 23) % 24] + 0.5 * x + 0.25 * g[(i + 1) % 24]), avg = sm.reduce((a, b) => a + b, 0) / 24; for (let i = 0; i < 24; i++) g[i] = sm[i] / avg;
  }
  return { hours: g, views, days: days.size };
}

/**
 * What posting at each time of the pool is worth by that: the hours right after the post count, the first ones most (half of a Short's views come
 * in its first hours). In log units, for lib/learn.mjs slotPriors. Nothing until there are enough views and days to go by.
 */
export function slotActivity(act, pool, { minViews = 2500, minDays = 6 } = {}) {
  if (!act || act.views < minViews || act.days < minDays) return null;
  const w = (k) => Math.exp(-k / 5), at = (s) => { const h = Number(s.slice(0, 2)) + Number(s.slice(3)) / 60; let n = 0, d = 0; for (let k = 0; k < 14; k++) { n += w(k) * act.hours[Math.floor(h + k + 0.5) % 24]; d += w(k); } return n / d; };
  const v = Object.fromEntries(pool.map((s) => [s, Math.log(at(s))])), avg = pool.reduce((a, s) => a + v[s], 0) / pool.length;
  return Object.fromEntries(pool.map((s) => [s, v[s] - avg]));
}
