// Builds public/backgrounds/library.json from the clips you drop into public/backgrounds/.
// Measures each clip's brightness behind the text area, so the text colour is chosen automatically (auto-contrast).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = 'public/backgrounds';
const files = fs.readdirSync(dir).filter((f) => /\.(mp4|mov|webm|jpg|jpeg|png)$/i.test(f));
const libFile = path.join(dir, 'library.json');
const old = fs.existsSync(libFile) ? JSON.parse(fs.readFileSync(libFile, 'utf8')) : [];
const lib = [];
for (const f of files) {
  const prev = old.find((x) => x.file === f);
  // crop the band where the Quran text sits (upper-middle third), average luma over a few frames
  const r = spawnSync('ffmpeg', ['-hide_banner', '-i', path.join(dir, f), '-vf', 'scale=270:480,crop=270:140:0:110,signalstats,metadata=print:key=lavfi.signalstats.YAVG', '-frames:v', '30', '-f', 'null', '-'], { encoding: 'utf8' });
  const ys = [...(r.stderr || '').matchAll(/YAVG=([\d.]+)/g)].map((m) => +m[1]);
  const luma = ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 128;
  const isImage = /\.(jpg|jpeg|png)$/i.test(f);
  lib.push({ file: f, type: isImage ? 'image' : 'video', tone: prev?.tone ?? (luma > 120 ? 'light' : 'dark'), luma: Math.round(luma), enabled: prev?.enabled ?? true, palette: prev?.palette ?? f.replace(/-\d+\.\w+$/, ''), horizon: prev?.horizon ?? 0.75 });
  console.log(`${f}: luma ${Math.round(luma)} → ${luma > 120 ? 'light (dark text)' : 'dark (light text)'}`);
}
fs.writeFileSync(libFile, JSON.stringify(lib, null, 2));
console.log(`${lib.length} backgrounds in library${lib.length ? '' : ' — procedural mist will be used'}`);
