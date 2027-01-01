// The scene factory: makes the next «scene» videos by itself — picks the ayah, the landscape, the look and the voice, renders, checks,
// and lists what passed in state/scenes.json. Runs on GitHub (.github/workflows/scenes.yml); the publisher takes them from there.
//   node scripts/scene-make.mjs --count 4                    make four
//   node scripts/scene-make.mjs --stock 6                    make as many as are missing to have six waiting
//   node scripts/scene-make.mjs --only 26-62:moonsea:moon:abdulbasit-murattal,…     exactly these (a fifth part sets the opening: quick or soft)
//   … --plan   only say what would be made
// Videos land in out/scenes/<file>.mp4 (and a small sheet of frames of each, for review).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { loadConfig } from './lib/config.mjs';
import { sceneVoice } from './lib/scene-voice.mjs';
import { sceneWords } from './lib/scene-text.mjs';
import { readLearning, pick, tally } from './lib/learn.mjs';
import { CATALOGUE, onShelf } from './lib/scenes.mjs';

const arg = (k, d = null) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : (process.argv[i + 1] ?? true); };
const PLAN = process.argv.includes('--plan');
const PACKS = process.env.SCENE_PACKS || 'scene/packs';
const cfg = loadConfig();
const ayahs = new Map(JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8')).map((a) => [a.key, a]));
const AYAT = JSON.parse(fs.readFileSync('data/scenes/ayat.json', 'utf8'));
const SCENES = JSON.parse(fs.readFileSync('data/scenes/scenes.json', 'utf8'));
const cat = fs.existsSync(CATALOGUE) ? JSON.parse(fs.readFileSync(CATALOGUE, 'utf8')) : { items: [] };
const bare = (s) => s.replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF]/g, '').replace(/ٱ/g, 'ا');
const LEARN = readLearning().factors || {};
const MAX_S = 24; // seconds of recitation

/** how many finished videos the platform that is furthest ahead still has: one that is behind (YouTube) must not pass its backlog for stock */
function waiting() {
  const st = JSON.parse(fs.readFileSync('state/publish.json', 'utf8')).platforms, on = (cfg.campaign?.platforms || []).filter((p) => cfg.platforms[p]?.enabled && !cfg.platforms[p].maxPer24h);
  const used = (p, id) => (st[p]?.scenes || []).some((x) => x.id === id && !x.failed);
  return Math.min(...on.map((p) => cat.items.filter((s) => onShelf(s) && !used(p, s.id)).length));
}

// ── choosing ───────────────────────────────────────────────────────────────────────────────────────
// Everything takes turns: an ayah is not repeated until the whole list has been heard, neighbours never share a landscape, a look or
// a voice, and what people stay for longer comes up a little more (the same learning loop as the khatma).
const recent = (k, n) => cat.items.slice(-n).map((s) => s[k]);
function choose(skip) {
  const times = tally(cat.items.map((s) => s.ayah)), low = Math.min(...AYAT.filter((e) => !e.off).map((e) => times[e.id] || 0));
  const lastMoods = recent('mood', 2), free = AYAT.filter((e) => !e.off && !skip.has(e.id) && (times[e.id] || 0) === low && e.voices?.length);
  if (!free.length) return null;
  const rank = free.filter((e) => e.rank != null).sort((a, b) => a.rank - b.rank)[0]; // the hand-picked ones first, in order
  const pool = free.filter((e) => !e.moods.some((m) => lastMoods.includes(m)));
  const e = rank || (pool.length ? pool : free)[Math.floor(Math.random() * (pool.length || free.length))];
  return { e, ...dress(e) };
}
function dress(e, want = {}) {
  const lastScenes = recent('scene', 5), lastLooks = recent('look', 3), lastVoice = recent('reciter', 1)[0];
  const fits = Object.entries(SCENES).filter(([, s]) => !s.off);
  const byMood = fits.filter(([, s]) => s.moods.some((m) => e.moods.includes(m)));
  const fresh = (list) => { const f = list.filter(([n]) => !lastScenes.includes(n)); return f.length ? f : list; };
  const prefer = want.scene || (SCENES[e.scene] && !lastScenes.slice(-3).includes(e.scene) ? e.scene : null);
  const names = fresh(byMood.length ? byMood : fits).map(([n]) => n);
  const scene = prefer || pick(names, LEARN.scene || {});
  const looks = SCENES[scene].looks, okLooks = looks.filter((l) => !lastLooks.includes(l));
  const look = want.look || (e.look && scene === e.scene ? e.look : null) || (okLooks.length ? okLooks[Math.floor(Math.random() * okLooks.length)] : looks[0]);
  const voices = e.voices.filter((v) => v !== lastVoice);
  const reciter = want.reciter || (e.reciter && e.reciter !== lastVoice ? e.reciter : null) || pick(voices.length ? voices : e.voices, LEARN.reciter || {});
  return { scene, look, reciter, open: want.open || opening() };
}
/** how the film opens (scene/make.py). Both are made equally often until each has had ten videos; after that the numbers decide */
function opening() {
  const arms = cfg.campaign?.opens?.length ? cfg.campaign.opens : ['soft'], n = tally(cat.items.filter((s) => s.open).map((s) => s.open)), low = Math.min(...arms.map((o) => n[o] || 0));
  if (low < 10) { const left = arms.filter((o) => (n[o] || 0) === low); return left[Math.floor(Math.random() * left.length)]; }
  return pick(arms, LEARN.open || {}, {}, 0.15);
}

// ── making one ─────────────────────────────────────────────────────────────────────────────────────
const next = () => String(Math.max(0, ...cat.items.map((s) => Number(s.id) || 0)) + 1).padStart(3, '0');
async function make({ e, scene, look, reciter, open = 'soft' }) {
  const id = next(), name = `${id}-${e.id}-${scene}-${look}`, out = path.resolve(`out/scenes/${name}.mp4`), tmp = path.resolve(`out/scenes/tmp-${id}`);
  fs.mkdirSync(tmp, { recursive: true });
  const v = await sceneVoice(e, ayahs, cfg, cfg.reciters.findIndex((r) => r.id === reciter), { out: `${tmp}/voice.wav` });
  if (!v.ok) return { ok: false, why: v.why };
  if (v.seconds > MAX_S) return { ok: false, why: `${v.seconds.toFixed(1)} s is too long` };
  const { words, costs } = sceneWords(e, ayahs);
  const spec = { id: name, words, costs, voice: v.words, spoken: v.spoken, wav: v.file, surah: bare(ayahs.get(e.ayat[0]).surahName), pack: path.resolve(PACKS, scene), look, open, seed: Number(id), job: `${tmp}/job` };
  fs.writeFileSync(`${tmp}/spec.json`, JSON.stringify(spec));
  const r = spawnSync('python3', ['scene/make.py', `${tmp}/spec.json`, out], { stdio: ['ignore', 'inherit', 'inherit'], timeout: 40 * 60000 });
  const rep = fs.existsSync(`${out}.json`) ? JSON.parse(fs.readFileSync(`${out}.json`, 'utf8')) : null;
  if (r.status !== 0) { fs.rmSync(out, { force: true }); fs.rmSync(tmp, { recursive: true, force: true }); return { ok: false, why: rep?.problems?.join(' · ') || `the renderer stopped (${r.status ?? r.signal})`, hard: !rep }; }
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', out, '-vf', `select='eq(n,0)+gt(n,14)*not(mod(n-15,${Math.max(12, Math.round((rep.seconds * 30 - 15) / 6))}))',scale=270:-1,tile=7x1`, '-frames:v', '1', '-q:v', '4', out.replace(/\.mp4$/, '.jpg')]);
  fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(`${out}.json`, { force: true });
  return { ok: true, item: { id, file: `${name}.mp4`, ayah: e.id, range: e.ayat.length > 1 ? `${e.ayat[0]}-${e.ayat.at(-1)}` : e.ayat[0], ayat: e.ayat, from: e.from, to: e.to, mood: e.moods[0], reciter, scene, look, open, seconds: rep.seconds, cover: rep.cover, contrast: rep.contrast, lead: e.lead || '', made: new Date().toISOString().slice(0, 16), ...(process.env.GITHUB_RUN_ID ? { run: process.env.GITHUB_RUN_ID } : {}) } };
}

const only = arg('only');
const goal = only ? String(only).split(',').filter(Boolean).length : arg('stock') ? Math.max(0, Number(arg('stock')) - waiting()) : Number(arg('count', 1));
console.log(`${cat.items.length} made so far · ${waiting()} waiting · to make now: ${goal}`);
fs.mkdirSync('out/scenes', { recursive: true });
const list = only ? String(only).split(',').filter(Boolean).map((x) => { const [a, scene, look, reciter, open] = x.split(':'); const e = AYAT.find((y) => y.id === a); if (!e) throw new Error(`no ayah ${a} in the list`); return { e, ...dress(e, { scene, look, reciter, open }) }; }) : null;
let made = 0, tries = 0; const skip = new Set(), problems = [];
while (made < goal && tries < goal * 3 + 2) {
  const c = list ? list.shift() : choose(skip);
  if (!c) break;
  tries++; skip.add(c.e.id);
  console.log(`\n▶ ${c.e.id} · ${c.scene}/${c.look} · ${c.reciter} · ${c.open}${c.e.lead ? ` · ${c.e.lead}` : ''}`);
  if (PLAN) { cat.items.push({ id: next(), ayah: c.e.id, mood: c.e.moods[0], scene: c.scene, look: c.look, reciter: c.reciter, open: c.open }); made++; continue; }
  let r = await make(c).catch((err) => ({ ok: false, why: String(err.message).slice(0, 300), hard: true }));
  for (let again = 0; !r.ok && again < 2; again++) { // a second and third dress before giving the ayah up for now
    problems.push(`${c.e.id} ${c.scene}/${c.look} ${c.reciter}: ${r.why}`); console.warn(`  ✖ ${r.why}`);
    const others = Object.entries(SCENES).filter(([n, s]) => n !== c.scene && !s.off && s.moods.some((m) => c.e.moods.includes(m)));
    if (/pause|repeats|too long|LUFS|voice|sound/.test(r.why)) { const left = c.e.voices.filter((v) => v !== c.reciter); if (!left.length) break; c.reciter = left[0]; } else if (others.length) { const [n, s] = others[Math.floor(Math.random() * others.length)]; c.scene = n; c.look = s.looks[0]; } else break;
    console.log(`  again: ${c.scene}/${c.look} · ${c.reciter}`);
    r = await make(c).catch((err) => ({ ok: false, why: String(err.message).slice(0, 300), hard: true }));
  }
  if (!r.ok) { problems.push(`${c.e.id}: given up (${r.why})`); console.warn(`  ✖ ${r.why}`); continue; }
  cat.items.push(r.item); made++;
  fs.writeFileSync(CATALOGUE, JSON.stringify(cat, null, 1));
  console.log(`  ✔ ${r.item.file} (${r.item.seconds} s)`);
}
console.log(`\nmade ${made} of ${goal}`);
if (problems.length) console.log(`problems on the way:\n  ${problems.join('\n  ')}`);
if (!PLAN && made < goal) process.exitCode = made ? 0 : 1;
