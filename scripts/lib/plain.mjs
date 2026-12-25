// The same words in today's spelling (Tanzil «Simple» text, tanzil.net, CC BY 3.0), one entry per word of the mushaf text.
// Used only outside the video: captions and titles, where phones may lack the mushaf's special signs and people search in
// today's spelling (الصلاة، الكتاب، آمنوا). Both texts are only read here, never changed.
import fs from 'node:fs';

const STOP = /^[\u06D6-\u06DC\u06DE\u06E9]+$/;
const MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06E7\u06E9-\u06ED\u08D3-\u08FF\u0640\s]/g;
/** the consonants both spellings share */
export const skeleton = (s) => s.replace(/\u06E8/g, 'ن').replace(MARKS, '').replace(/[أإآٱءؤئاوىي]/g, '').replace(/ة/g, 'ه').replace(/ص/g, 'س').replace(/ل+/g, 'ل');

/** words[] of the mushaf text → plain[] of the same length (يَٰٓأَيُّهَا → «يَا أَيُّهَا»; a word written joined to the one before it is '') */
export function alignPlain(ayah, line) {
  let t = line.split(' ').filter((x) => x && !STOP.test(x));
  if (ayah.ayah === 1 && ayah.surah !== 1 && ayah.surah !== 9) t = t.slice(4); // the basmala written before the surah
  const u = ayah.words, out = [];
  let j = 0;
  for (let k = 0; k < u.length; k++) {
    const want = skeleton(u[k]);
    let cur = t[j++];
    if (cur === undefined) break;
    while (skeleton(cur) !== want && j < t.length && want.startsWith(skeleton(cur + t[j]))) cur += ` ${t[j++]}`;
    if (skeleton(cur) !== want && u[k + 1] && skeleton(cur) === skeleton(u[k] + u[k + 1])) { out.push(cur, ''); k++; continue; }
    if (skeleton(cur) !== want && ayah.key === '72:16' && k === 0) { out.push(`${cur} ${t[j++]}`); continue; } // وَأَلَّوِ = وَأَنْ لَوِ
    if (skeleton(cur) !== want) throw new Error(`${ayah.key}: «${u[k]}» does not match «${cur}»`);
    out.push(cur);
  }
  if (out.length !== u.length || j !== t.length) throw new Error(`${ayah.key}: ${out.length}/${u.length} words, ${t.length - j} left over`);
  return out;
}

export function addPlain(ayahs, file = 'data/source/tanzil-simple.json') {
  const lines = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (lines.length !== ayahs.length) throw new Error(`plain text has ${lines.length} ayat, expected ${ayahs.length}`);
  for (const a of ayahs) a.plain = alignPlain(a, lines[a.index]);
  return ayahs;
}
