// Writes the release page text: one download link per part, with the surah/ayah range it covers.
//   node scripts/release-notes.mjs <owner/repo> <tag> > notes.md
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { buildParts } from './lib/parts.mjs';
import { loadConfig } from './lib/config.mjs';

const [repo, tag] = process.argv.slice(2);
const cfg = loadConfig();
const ayahs = JSON.parse(fs.readFileSync('data/build/ayahs.json', 'utf8'));
const parts = buildParts(ayahs);
let assets = [];
try { assets = JSON.parse(execFileSync('gh', ['release', 'view', tag, '--json', 'assets']).toString()).assets; } catch {}
const byName = Object.fromEntries(assets.map((a) => [a.name, a]));
const done = parts.filter((p) => byName[`${p.name}.zip`]).length;
const label = (key) => { const a = ayahs.find((x) => x.key === key); return `${a.surahName.replace(/[ً-ٰٟ]/g, '')} ${a.ayah}`; };
const gb = assets.reduce((n, a) => n + (a.size || 0), 0) / 1e9;

let md = `# ختمة وصل — القرآن الكريم آية آية\n\n`;
md += `**${ayahs.length} فيديو** (فيديو لكل آية) · بصوت ${cfg.reciter.nameOnScreen} · 1080×1920 · MP4\n\n`;
md += `الحالة: **${done} / ${parts.length}** جزء جاهز للتحميل${done < parts.length ? ' (الباقي بيترندر دلوقتي)' : ' ✅'} · الحجم الكلي ${gb.toFixed(1)} GB\n\n`;
md += `كل ملف = نص جزء. اسم كل فيديو جوه الملف \`سورة-آية.mp4\` (مثلًا \`012-101.mp4\` = يوسف ١٠١).\n\n`;
md += `| الجزء | من | إلى | عدد الآيات | تحميل |\n|---|---|---|---|---|\n`;
for (const p of parts) {
  const a = byName[`${p.name}.zip`];
  const link = a ? `[${p.name}.zip](https://github.com/${repo}/releases/download/${tag}/${p.name}.zip) (${(a.size / 1e6).toFixed(0)} MB)` : '⏳';
  md += `| ${p.juz}${p.half === 1 ? ' (١)' : ' (٢)'} | ${label(p.from)} | ${label(p.to)} | ${p.indices.length} | ${link} |\n`;
}
md += `\nالنص: مصحف مجمع الملك فهد (حفص) — CC BY 4.0. الصوت: EveryAyah. التصميم والأتمتة: وصل.\n`;
process.stdout.write(md);
