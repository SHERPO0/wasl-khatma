// Weekly fixed videos (config.specials), outside the khatma's order: e.g. الأحزاب ٥٦ on Thursday night, the opening
// of الكهف on Friday. They take the place of that day's khatma posts (same number of posts a day) and never move
// the khatma's pointer. Every video of a weekend has a different reciter, and each one's reciter changes every week.
// An item with `date` instead of `weekday` goes out once, and one with `file` is a finished video (from the `scenes` release)
// rather than a passage to render: that is how a test in a new design is posted.
import { zonedToUtcIso } from './plan.mjs';

const DAY = 86400000;
const addDays = (date, n) => new Date(new Date(`${date}T00:00:00Z`).getTime() + n * DAY).toISOString().slice(0, 10);
export const weekOf = (date) => Math.floor((new Date(`${date}T00:00:00Z`).getTime() / DAY + 3) / 7); // weeks start on Monday
const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

/** the fixed videos of a local date on a platform */
export function specialsOn(cfg, date, platform) {
  if (cfg.specials?.enabled === false && !process.env.SPECIALS_PREVIEW) return [];
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sunday … 4 = Thursday, 5 = Friday
  const tz = cfg.schedule.timezone;
  const out = [];
  for (const s of cfg.specials?.items || []) {
    if (s.enabled === false || (s.date ? s.date !== date : s.weekday !== weekday)) continue;
    // youtube: { post: 0, time: "daily" } — a platform that takes one video per 24 hours gets this one, at its usual daily time
    const only = s[platform], turns = s.rotate?.includes(platform); // rotate: [platforms] that take one part a week, the parts in turn (the others take them all)
    s.posts.forEach((p, k) => {
      if (only ? only.post !== k : turns && weekOf(date) % s.posts.length !== k) return;
      const time = only ? (only.time === 'daily' ? cfg.platforms[platform].times[0] : only.time) : p.time;
      const [untilTime, plus] = s.until.split('+'); // "04:00+1" = 4 am the next day
      const until = zonedToUtcIso(addDays(date, plus ? Number(plus) : 0), untilTime, tz);
      out.push({ id: `${s.id}-${date}-${k + 1}`, special: s, post: p, k, date, time, single: Boolean(only || turns) || s.posts.length === 1, dueAt: zonedToUtcIso(date, time, tz), until });
    });
  }
  return out;
}

/** khatma times that stay clear of the day's fixed videos */
export const clearOf = (pool, specials, gap = 75) => pool.filter((t) => specials.every((x) => Math.abs(mins(t) - mins(x.time)) >= gap));

/** reciter order to try for a fixed video: this week's voice first, the others if the passage would run over a minute */
export function reciterOrder(cfg, x) {
  if (x.special.reciter) return [cfg.reciters.findIndex((r) => r.id === x.special.reciter)];
  const order = (cfg.rotation?.order || cfg.reciters.map((r) => r.id)).map((id) => cfg.reciters.findIndex((r) => r.id === id));
  const at = weekOf(x.date) + (x.special.voice || 0) + x.k;
  return order.map((_, i) => order[(at + i) % order.length]);
}
export function openingOf(cfg, x) {
  if (x.special.file) return 'scene';
  if (!cfg.hooks?.enabled) return null;
  return x.special.hook || cfg.hooks.arms[(weekOf(x.date) + x.k) % cfg.hooks.arms.length];
}

/** the caption settings of a fixed video: its own first line (changes weekly) and hashtags */
export function captionCfg(cfg, x) {
  const lines = x.special.leadLines;
  let lead = lines[weekOf(x.date) % lines.length];
  if (!x.single) lead += ` (${'٠١٢٣٤٥٦٧٨٩'[x.k + 1]}/${'٠١٢٣٤٥٦٧٨٩'[x.special.posts.length]})`;
  if (x.special.quote) lead += `\n${x.special.quote}`;
  return { ...cfg, captions: { ...cfg.captions, leadLines: [lead], hashtags: x.special.hashtags } };
}
