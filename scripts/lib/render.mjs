// Remotion rendering: one bundle and one browser per run, reused for every ayah.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { bundle } from '@remotion/bundler';
import { openBrowser, renderMedia, renderStill, selectComposition } from '@remotion/renderer';

let serveUrl;
let browser;
const browserOpts = () => (process.env.CHROME_PATH ? { browserExecutable: process.env.CHROME_PATH, chromeMode: 'chrome-for-testing' } : {});
const QUALITY = { crf: Number(process.env.RENDER_CRF) || 23, x264Preset: process.env.RENDER_PRESET || 'medium' };

export async function getBundle() {
  if (!serveUrl) serveUrl = await bundle({ entryPoint: path.resolve('src/index.ts'), publicDir: path.resolve('public') });
  return serveUrl;
}

async function getBrowser() {
  if (!browser) {
    browser = await openBrowser('chrome', {
      ...(process.env.CHROME_PATH ? { browserExecutable: process.env.CHROME_PATH, chromeMode: 'chrome-for-testing' } : {}),
      chromiumOptions: { gl: 'swiftshader' },
    });
  }
  return browser;
}

export async function closeBrowser() {
  if (browser) { await browser.close({ silent: true }).catch(() => {}); browser = undefined; }
}

const shared = async () => ({ puppeteerInstance: await getBrowser(), ...browserOpts() });

export async function renderAyah(props, outFile, opts = {}) {
  try { return await renderOnce(props, outFile, opts); }
  catch (e) {
    console.warn(`render retry for ${props.ayah.key}: ${e.message}`);
    await closeBrowser();
    return renderOnce(props, outFile, opts);
  }
}

/** Procedural backgrounds are rendered once as a still (the expensive SVG blur), then pushed-in cheaply. */
async function bakeBackdrop(props) {
  if (props.background.type !== 'procedural') return props;
  const rel = `cache/bg/${props.paletteId}-${props.background.seed}.jpg`;
  const abs = path.resolve('public', rel);
  if (!fs.existsSync(abs)) {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const url = await getBundle();
    const bp = { paletteId: props.paletteId, seed: props.background.seed };
    const composition = await selectComposition({ serveUrl: url, id: 'Backdrop', inputProps: bp, ...(await shared()) });
    await renderStill({ composition, serveUrl: url, output: abs, inputProps: bp, imageFormat: 'jpeg', jpegQuality: 90, ...(await shared()) });
  }
  return { ...props, background: { type: 'image', src: rel } };
}

/** The bundle copies public/ when it is built; files made later (audio, baked backdrops) are staged into it. */
async function stage(props) {
  const url = await getBundle();
  const rels = [props.audio, props.background?.src].filter(Boolean);
  for (const rel of rels) {
    const src = path.resolve('public', rel);
    const dst = path.join(url, 'public', rel);
    if (!fs.existsSync(src)) throw new Error(`missing asset public/${rel}`);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

async function renderOnce(rawProps, outFile, { concurrency = Number(process.env.RENDER_CONCURRENCY) || os.cpus().length } = {}) {
  const props = await bakeBackdrop(rawProps);
  await stage(props);
  const url = await getBundle();
  const composition = await selectComposition({ serveUrl: url, id: 'Ayah', inputProps: props, ...(await shared()) });
  await renderMedia({
    composition, serveUrl: url, codec: 'h264', outputLocation: outFile, inputProps: props,
    crf: QUALITY.crf, x264Preset: QUALITY.x264Preset, pixelFormat: 'yuv420p', audioCodec: 'aac', audioBitrate: '160k',
    concurrency, chromiumOptions: { gl: 'swiftshader' }, ...(await shared()),
  });
  return outFile;
}

export async function stillAyah(rawProps, outFile, frame) {
  const props = await bakeBackdrop(rawProps);
  await stage(props);
  const url = await getBundle();
  const composition = await selectComposition({ serveUrl: url, id: 'Ayah', inputProps: props, ...(await shared()) });
  await renderStill({ composition, serveUrl: url, output: outFile, inputProps: props, frame, imageFormat: 'jpeg', jpegQuality: 88, ...(await shared()) });
  return outFile;
}

/** 4:5 still of the whole ayah in the brand's original post layout (feed image / cover). */
export async function renderPoster(rawProps, outFile) {
  const props = await bakeBackdrop({ ...rawProps, still: true, audio: null });
  await stage(props);
  const url = await getBundle();
  const composition = await selectComposition({ serveUrl: url, id: 'Poster', inputProps: props, ...(await shared()) });
  await renderStill({ composition, serveUrl: url, output: outFile, inputProps: props, imageFormat: 'png', ...(await shared()) });
  return outFile;
}
