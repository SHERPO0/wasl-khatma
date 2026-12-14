// Scheduling: each platform walks the mushaf in order with its own pointer.
// Daily count = remaining ayat / remaining days (so the khatma ends on time), capped by the platform's limit.
// A platform with a lower cap simply finishes later; it never skips or reorders an ayah.
import fs from 'node:fs';

const DAY = 86400000;

export function loadState(path = 'state/progress.json', cfg) {
  const base = { platforms: {}, startedAt: null };
  const s = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, 'utf8')) : base;
  for (const [name, p] of Object.entries(cfg.platforms)) {
    if (p.enabled && !s.platforms[name]) s.platforms[name] = { next: (cfg.khatma.startFromAyah || 1) - 1, done: false };
  }
  return s;
}

export function saveState(state, path = 'state/progress.json') {
  fs.mkdirSync('state', { recursive: true });
  fs.writeFileSync(path, JSON.stringify(state, null, 2));
}

export function appendLog(entry, path = 'state/log.jsonl') {
  fs.mkdirSync('state', { recursive: true });
  fs.appendFileSync(path, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
}

/** Wall-clock time in a timezone -> UTC ISO string */
export function zonedToUtcIso(dateStr, hhmm, timeZone) {
  const [h, m] = hhmm.split(':').map(Number);
  const guess = new Date(`${dateStr}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const parts = Object.fromEntries(fmt.formatToParts(guess).map((x) => [x.type, x.value]));
  const asZoned = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute);
  return new Date(guess.getTime() - (asZoned - guess.getTime())).toISOString();
}

function minutes(hhmm) { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; }
function hhmm(min) { return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.round(min % 60)).padStart(2, '0')}`; }

export function todayIn(timeZone, offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * DAY);
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/**
 * Returns { date, perPlatform: {name: {count, start, slots:[iso]}}, jobs: [{index, platforms:[...], at: iso}] }
 */
export function buildPlan(cfg, state, totalAyahs, dateStr) {
  const start = new Date(`${cfg.khatma.startDate}T00:00:00Z`).getTime();
  const end = start + cfg.khatma.durationDays * DAY;
  const day = new Date(`${dateStr}T00:00:00Z`).getTime();
  const perPlatform = {};
  const jobsMap = new Map();
  if (day < start) return { date: dateStr, perPlatform, jobs: [], note: 'before khatma start date' };
  const daysLeft = Math.max(1, Math.round((end - day) / DAY));
  const w0 = minutes(cfg.schedule.windowStart), w1 = minutes(cfg.schedule.windowEnd);

  for (const [name, p] of Object.entries(cfg.platforms)) {
    if (!p.enabled) continue;
    const st = state.platforms[name];
    const remaining = totalAyahs - st.next;
    if (remaining <= 0) { st.done = true; continue; }
    const pace = Math.ceil(remaining / daysLeft);
    const count = Math.min(pace, p.dailyCap, remaining);
    const slots = [];
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? (w0 + w1) / 2 : w0 + ((w1 - w0) * i) / (count - 1);
      slots.push(zonedToUtcIso(dateStr, hhmm(t), cfg.schedule.timezone));
    }
    perPlatform[name] = { count, from: st.next, pace, capped: pace > p.dailyCap, slots };
    slots.forEach((at, i) => {
      const index = st.next + i;
      const k = `${index}|${at}`;
      if (!jobsMap.has(k)) jobsMap.set(k, { index, at, platforms: [] });
      jobsMap.get(k).platforms.push(name);
    });
  }
  const jobs = [...jobsMap.values()].sort((a, b) => a.index - b.index || a.at.localeCompare(b.at));
  return { date: dateStr, daysLeft, perPlatform, jobs };
}
