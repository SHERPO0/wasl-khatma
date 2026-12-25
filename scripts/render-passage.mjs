// Renders one passage in the «wasl player» design to an mp4.
//   node scripts/render-passage.mjs 36:50-36:59 [out/passage.mp4]
//   node scripts/render-passage.mjs 2:49+line+tablawi    the post that starts there, with this opening and reciter
import fs from 'node:fs';
import path from 'node:path';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import { loadConfig } from './lib/config.mjs';
import { buildPassageProps, planPost } from './lib/passage.mjs';

const [asked = '36:50-36:59', outArg] = process.argv.slice(2);
const [range, hook = null, voice = null] = asked.split('+');
const [fromKey, toKey = fromKey] = range.split('-');
const cfg = loadConfig();
if (voice) cfg.rotation = { ...cfg.rotation, index: Math.max(0, cfg.reciters.findIndex((r) => r.id.startsWith(voice))) };
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const i0 = ayahs.findIndex((a) => a.key === fromKey), i1 = ayahs.findIndex((a) => a.key === toKey);
if (i0 < 0 || i1 < i0) throw new Error(`bad range ${range}`);
const list = ayahs.slice(i0, i1 + 1);
if (new Set(list.map((a) => a.surah)).size > 1) throw new Error('a passage stays inside one surah');
if (!range.includes('-')) console.log('planning the post that starts at', fromKey);

const name = `passage-${fromKey.replace(':', '-')}_${toKey.replace(':', '-')}`;
const out = outArg || `out/${name}.mp4`;
fs.mkdirSync(path.dirname(out), { recursive: true });
const t0 = Date.now();
// a single key (e.g. 36:50) = exactly what the publisher would post from there (under a minute, rotating reciters)
const props = range.includes('-') ? await buildPassageProps(list, cfg, { name }) : (await planPost(ayahs, i0, cfg, { name, hook })).props;
console.log(`▶ ${range}: ${list.length} ayat · ${props.duration.toFixed(1)} s`);
const bx = process.env.CHROME_PATH ? { browserExecutable: process.env.CHROME_PATH } : {};
const serveUrl = await bundle({ entryPoint: path.resolve('src/index.ts'), publicDir: path.resolve('public') });
const composition = await selectComposition({ serveUrl, id: 'Passage', inputProps: props, ...bx });
await renderMedia({
  serveUrl, composition, inputProps: props, codec: 'h264', outputLocation: out,
  crf: Number(process.env.RENDER_CRF) || 20, x264Preset: process.env.RENDER_PRESET || 'medium',
  audioBitrate: '192k', chromiumOptions: { gl: 'swiftshader' }, ...bx,
  onProgress: ({ progress }) => { if (Math.round(progress * 100) % 20 === 0) process.stdout.write(`\r  ${Math.round(progress * 100)}%`); },
});
fs.rmSync(path.join('public', props.audio), { force: true });
console.log(`\n✔ ${out} in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
