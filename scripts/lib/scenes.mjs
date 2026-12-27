// The «scene» direction: one short ayah over a real landscape, lit by the recitation.
//   state/scenes.json       the catalogue: every finished video, in the order it goes out
//   branch `scenes`         the finished files, until every platform has posted them
//   config.campaign         when and where they go out: in that window they take the khatma's posting times, one for one.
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
  return Boolean(c?.enabled) && c.platforms.includes(platform) && t >= Date.parse(c.from) && t < Date.parse(c.until);
}
const TRIES = 2;
/** the next finished video this platform has not posted yet (one that failed to go out is tried once more) */
export function nextScene(scenes, st, reserved) {
  const mine = st.scenes || [];
  return scenes.find((s) => !s.off && !reserved.has(s.id) && !mine.some((x) => x.id === s.id && !x.failed) && mine.filter((x) => x.id === s.id && !x.limit).length < TRIES) || null;
}
/** the shape the publisher's fixed videos have, so a scene goes out through the same code */
export const sceneJob = (cfg, s) => ({
  id: `scene-${s.id}`, single: true, k: 0, scene: s,
  post: { range: s.range }, special: { id: cfg.campaign?.id || 'scene', file: s.file, cover: s.cover, reciter: s.reciter },
});

/** the file, from the `scenes` branch */
export function sceneFile(name) {
  const file = path.resolve('.cache/scenes', name);
  if (fs.existsSync(file) && fs.statSync(file).size > 1e5) return file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const repo = process.env.GITHUB_REPOSITORY || 'SHERPO0/wasl-khatma';
  execFileSync('curl', ['-fsSL', '--retry', '5', '--retry-all-errors', '-o', file, `https://raw.githubusercontent.com/${repo}/scenes/${name}`], { stdio: 'inherit' });
  if (fs.statSync(file).size < 1e5) throw new Error(`${name}: the file on the scenes branch is not a video`);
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
