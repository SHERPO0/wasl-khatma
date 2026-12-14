import fs from 'node:fs';
export function loadConfig(path = 'config/channel.json') {
  const c = JSON.parse(fs.readFileSync(path, 'utf8'));
  const preset = c.reciterPresets?.[c.reciter.id];
  if (preset) c.reciter = { ...preset, ...c.reciter };
  // the brand font is licensed and only present when decrypted (FONT_KEY); otherwise use the mushaf font
  const f = c.visual.font;
  if (f && !fs.existsSync(`public/${f.quranFile}`) && f.fallbackQuranFile) {
    if (process.env.REQUIRE_BRAND_FONT === '1') throw new Error(`brand font public/${f.quranFile} is missing (set the FONT_KEY secret)`);
    console.warn(`brand font public/${f.quranFile} not found, using ${f.fallbackQuranFile}`);
    c.visual.font = { quranFamily: f.quranFamily, quranFile: f.fallbackQuranFile, uiFamily: f.uiFamily, uiFile: f.fallbackQuranFile };
  }
  return c;
}
