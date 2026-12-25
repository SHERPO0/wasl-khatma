// Stills of the «wasl player» design for review (no audio; word times estimated from letter counts).
//   node scripts/preview-passage.mjs 36:50 36:59 out/preview
import fs from 'node:fs';
import path from 'node:path';
import { bundle } from '@remotion/bundler';
import { renderStill, selectComposition } from '@remotion/renderer';

const [fromKey = '36:50', toKey = '36:59', outDir = 'out/preview'] = process.argv.slice(2);
const cfg = JSON.parse(fs.readFileSync('config/channel.json', 'utf8'));
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const i0 = ayahs.findIndex((a) => a.key === fromKey), i1 = ayahs.findIndex((a) => a.key === toKey);
const strip = (s) => s.replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF]/g, '').replace(/ٱ/g, 'ا');
let t = 0;
const ayat = ayahs.slice(i0, i1 + 1).map((a) => {
  const lens = a.display.map((w) => strip(w).length * 0.35 + 0.15);
  let c = 0; const words = lens.map((l) => { const w = [c, c + l]; c += l; return w; });
  const r = cfg.reciters[a.index % cfg.reciters.length];
  const item = { key: a.key, ayah: a.ayah, start: t, end: t + c + 0.6, display: a.display, phrases: a.phrases, groups: a.groups, words, reciterName: r.name, photo: fs.existsSync('public/' + r.photo) ? r.photo : (r.id === 'minshawi-murattal' ? 'wasl2/photo.png' : null) };
  t = item.end; return item;
});
const props = {
  surahName: strip(ayahs[i0].surahName), reciterName: 'محمد صديق المنشاوي', photo: 'wasl2/photo.png', audio: null,
  duration: t, ayat, swash: 10, nameSwash: 6, hook: process.env.HOOK || null, fonts: { quranFamily: cfg.visual.font.quranFamily, quranFile: cfg.visual.font.quranFile, fallbackQuranFile: cfg.visual.font.fallbackQuranFile, fallbackRange: cfg.visual.font.fallbackRange },
};
fs.mkdirSync(outDir, { recursive: true });
const serveUrl = await bundle({ entryPoint: path.resolve('src/index.ts'), publicDir: path.resolve('public') });
const bx = process.env.CHROME_PATH ? { browserExecutable: process.env.CHROME_PATH } : {};
const composition = await selectComposition({ serveUrl, id: 'Passage', inputProps: props, ...bx });
const at = (s) => Math.round(s * 30);
const only = process.env.SHOTS ? process.env.SHOTS.split(',') : null;
const shots0 = { first: 0, mid1: at(ayat[0].start + (ayat[0].end - ayat[0].start) * 0.55), long: at(Math.max(...ayat.map((a) => a.end - a.start)) ? ayat.reduce((m, a) => (a.end - a.start > m.end - m.start ? a : m)).start + 2.2 : 10), late: at(t * 0.8) };
for (const f of (process.env.FRAMES || '').split(',').filter(Boolean)) shots0[`f${f}`] = Number(f);
const shots = Object.fromEntries(Object.entries(shots0).filter(([k]) => (process.env.FRAMES ? k.startsWith('f') && k !== 'first' : !only || only.includes(k))));
for (const [name, frame] of Object.entries(shots)) {
  await renderStill({ serveUrl, composition, inputProps: props, frame, output: path.join(outDir, `${name}.png`), chromiumOptions: { gl: 'swiftshader' }, ...bx });
  console.log('✔', name, frame);
}
