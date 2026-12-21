// Renders «Passage» videos (the «wasl player» design) with one bundle and one browser per run.
import fs from 'node:fs';
import path from 'node:path';
import { bundle } from '@remotion/bundler';
import { openBrowser, renderMedia, selectComposition } from '@remotion/renderer';

let serveUrl;
let browser;
const bx = () => (process.env.CHROME_PATH ? { browserExecutable: process.env.CHROME_PATH } : {});

export async function renderPassage(props, out) {
  serveUrl ??= await bundle({ entryPoint: path.resolve('src/index.ts'), publicDir: path.resolve('public') });
  browser ??= await openBrowser('chrome', { ...bx(), chromiumOptions: { gl: 'swiftshader' } });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  // the bundle holds a copy of public/ taken when it was built: the post's audio is made after that, so copy it in
  for (const rel of [props.audio, ...(props.ayat || []).map((a) => a.photo), props.photo].filter(Boolean)) {
    const dest = path.join(serveUrl, 'public', rel);
    if (!fs.existsSync(dest)) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(path.join('public', rel), dest); }
  }
  const composition = await selectComposition({ serveUrl, id: 'Passage', inputProps: props, puppeteerInstance: browser, ...bx() });
  await renderMedia({
    serveUrl, composition, inputProps: props, codec: 'h264', outputLocation: out, puppeteerInstance: browser, ...bx(),
    crf: Number(process.env.RENDER_CRF) || 21, x264Preset: process.env.RENDER_PRESET || 'medium', audioBitrate: '192k',
    chromiumOptions: { gl: 'swiftshader' },
  });
  if (props.audio) fs.rmSync(path.join(serveUrl, 'public', props.audio), { force: true });
  return out;
}

export async function closePassageBrowser() {
  if (browser) { await browser.close({ silent: true }).catch(() => {}); browser = undefined; }
}
