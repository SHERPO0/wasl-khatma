// The «scene» direction: one short ayah over a real landscape, lit by the recitation.
//   state/scenes.json       the catalogue: every finished video, in the order it goes out
//   the finished files      kept with the factory run that made them (an artifact, two weeks); the first one is on the branch `scenes`
//   config.campaign         when and where they go out (no `until` = for good): they take the khatma's posting times, all or some of them.
// The khatma keeps its place and goes on from there afterwards. If no scene video is ready the khatma posts as usual, so a
// posting time is never left empty.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { toArabicDigits } from './quran.mjs';

export const CATALOGUE = 'state/scenes.json';
export const readScenes = () => (fs.existsSync(CATALOGUE) ? JSON.parse(fs.readFileSync(CATALOGUE, 'utf8')).items : []);

/** is this moment inside the campaign on this platform? */
export function inCampaign(cfg, platform, t) {
  const c = cfg.campaign;
  return Boolean(c?.enabled) && c.platforms.includes(platform) && t >= Date.parse(c.from) && (!c.until || t < Date.parse(c.until));
}
/**
 * which of a day's posting times (ISO) take a scene video. config.campaign.perDay: missing = all of them; a number = that many, the busiest
 * hours first, or with `alternate` turn about with the khatma (today the 1st and 3rd time, tomorrow the 2nd and 4th), so both directions get
 * the same hours and can be compared fairly; 0.5 = one every other day; or per platform: { "default": 1, "youtube": 0.5 }
 */
export function sceneTimes(cfg, platform, date, isos) {
  const q = cfg.campaign?.perDay, n = q && typeof q === 'object' ? q[platform] ?? q.default : q;
  if (n == null) return isos;
  if (n < 1) return n > 0 && Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400e3) % Math.round(1 / n) === 0 ? isos.slice(0, 1) : [];
  if (cfg.campaign.alternate) { const r = n / cfg.platforms[platform].dailyCap, d = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400e3); return [...isos].sort().filter((_, i) => Math.floor((i + d + 1) * r) > Math.floor((i + d) * r)); }
  const curve = cfg.schedule.engagement?.[platform] || {}, hour = (iso) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: cfg.schedule.timezone, hour: '2-digit' }).format(new Date(iso)));
  return [...isos].sort((a, b) => (curve[hour(b)] ?? 1) - (curve[hour(a)] ?? 1)).slice(0, n);
}
const TRIES = 2, FRESH_DAYS = 12; // the files are kept for 14 days
export const onShelf = (s, now = Date.now()) => !s.off && (!s.run || now - Date.parse(`${s.made}Z`) < FRESH_DAYS * 86400e3);
/** the next finished video this platform has not posted yet (one that failed to go out is tried once more). score: { id: number } = best first */
export function nextScene(scenes, st, reserved, now = Date.now(), score = null) {
  const mine = st.scenes || [], order = score ? [...scenes].sort((a, b) => (score[b.id] ?? 0) - (score[a.id] ?? 0)) : scenes;
  return order.filter((s) => onShelf(s, now)).find((s) => !reserved.has(s.id) && !mine.some((x) => x.id === s.id && !x.failed) && mine.filter((x) => x.id === s.id && !x.limit).length < TRIES) || null;
}
/**
 * How every scene video did where it already went out, against the other scene videos there (0 = average, in log units): views on YouTube,
 * seconds watched on TikTok. A platform that takes few videos (config.campaign.provenFirst) gets the best of them instead of the next in line.
 */
export function provenScores(ledger, results) {
  const med = (L) => [...L].sort((a, b) => a - b)[L.length >> 1], sums = {};
  for (const [platform, f] of [['youtube', (r) => (r.views >= 20 ? Math.log(r.views) + 2 * ((r.reactions || 0) / r.views) : null)], ['tiktok', (r, p) => (r.views >= 100 && r.watch > 0 ? Math.log(r.watch / Math.sqrt((p.seconds || 10) / 10)) : null)]]) {
    const L = ledger.filter((p) => p.platform === platform && p.sceneId).map((p) => [p.sceneId, f(results[`${platform}|${p.postId}`] || {}, p)]).filter(([, v]) => v != null);
    if (L.length < 4) continue;
    const m = med(L.map(([, v]) => v)); for (const [id, v] of L) (sums[id] ??= []).push(v - m);
  }
  return Object.fromEntries(Object.entries(sums).map(([id, v]) => [id, v.reduce((a, b) => a + b, 0) / v.length]));
}
/** the shape the publisher's fixed videos have, so a scene goes out through the same code */
export const sceneJob = (cfg, s) => ({
  id: `scene-${s.id}`, single: true, k: 0, scene: s,
  post: { range: s.range }, special: { id: cfg.campaign?.id || 'scene', file: s.file, cover: s.cover, reciter: s.reciter },
});

/** the finished file */
export function sceneFile(s) {
  const dir = path.resolve('.cache/scenes'), file = path.join(dir, s.file), there = () => fs.existsSync(file) && fs.statSync(file).size > 1e5;
  if (there()) return file;
  fs.mkdirSync(dir, { recursive: true });
  const repo = process.env.GITHUB_REPOSITORY || 'SHERPO0/wasl-khatma';
  if (s.run) execFileSync('gh', ['run', 'download', String(s.run), '-R', repo, '-n', 'scenes', '-D', dir], { stdio: 'inherit' });
  else execFileSync('curl', ['-fsSL', '--retry', '5', '--retry-all-errors', '-o', file, `https://raw.githubusercontent.com/${repo}/scenes/${s.file}`], { stdio: 'inherit' });
  if (!there()) throw new Error(`${s.file}: the finished video could not be fetched`);
  return file;
}

const bare = (s) => s.replace(/[\u064B-\u065F\u0670]/g, '').replace(/ٱ/g, 'ا').replace(/[\u06D6-\u06ED\u08F0-\u08FF]/g, '');
/** caption and YouTube title: the words heard in the video, and no others */
export function sceneCaption(cfg, s, ayahs) {
  const list = s.ayat.map((k) => ayahs.find((a) => a.key === k));
  const first = list[0], last = list.at(-1);
  const words = list.map((a, n) => a.plain.slice(n === 0 ? s.from : 0, a === last ? s.to + 1 : undefined).filter(Boolean).join(' '));
  const body = list.length === 1 ? `﴿${words[0]}﴾` : words.map((w, n) => `${w} ﴿${toArabicDigits(list[n].ayah)}﴾`).join(' ');
  const surah = bare(first.surahName), num = `${toArabicDigits(first.ayah)}${list.length > 1 ? `–${toArabicDigits(last.ayah)}` : ''}`;
  const who = cfg.reciters.find((r) => r.id === s.reciter).short;
  const own = [`#سورة_${surah.replace(/\s+/g, '_')}`, `#${who.replace(/\s+/g, '_')}`];
  const base = s.hashtags || cfg.campaign?.hashtags || ['#قرآن', '#القرآن_الكريم', '#تلاوة'];
  const full = [s.lead, body, `سورة ${surah} ${num} · بصوت الشيخ ${who}`, [...base.slice(0, 5 - own.length), ...own].join(' ')].filter(Boolean).join('\n\n');
  const text = bare(words.join(' ')), room = 100 - ' #shorts'.length;
  const ytTitle = `${[`${text} | سورة ${surah} | ${who}`, `${text} | سورة ${surah}`, `سورة ${surah} ${num} | ${who} | تلاوة تريح القلب`].find((t) => t.length <= room)} #shorts`;
  return { full, ytTitle, ytDescription: full };
}
