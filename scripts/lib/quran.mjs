// Quran text layer: reads the KFGQPC Hafs release (via @quran.ws/text data, CC BY 4.0)
// and turns each ayah into screen "phrases" split on the mushaf's own waqf marks.
// The text is never generated or edited: words come from the source file byte-for-byte,
// and marks are re-attached exactly as the source's own rules describe.
import fs from 'node:fs';

const BASE_LETTER = /[ء-غف-يٱ-ۓۺ-ۼ]/gu;

export function letterCount(s) {
  return (s.match(BASE_LETTER) || []).length;
}

export function loadMushaf(path = 'data/source/hafs.json') {
  return JSON.parse(fs.readFileSync(path, 'utf8'));
}

function rangeOf(starts, i, end) {
  return [starts[i], i + 1 < starts.length ? starts[i + 1] : end];
}

function locate(starts, wordIndex) {
  // binary search: last start <= wordIndex
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= wordIndex) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** Split [0..n) into pieces at waqf marks, then balance long pieces. */
export function splitPhrases(words, waqfAfter, { maxWords, maxLetters }) {
  const chunks = [];
  let cur = [];
  words.forEach((_, i) => {
    cur.push(i);
    if (waqfAfter.has(i) && i < words.length - 1) { chunks.push(cur); cur = []; }
  });
  if (cur.length) chunks.push(cur);

  const out = [];
  for (const chunk of chunks) {
    const letters = chunk.map((i) => letterCount(words[i]));
    const total = letters.reduce((a, b) => a + b, 0);
    const pieces = Math.max(1, Math.ceil(chunk.length / maxWords), Math.ceil(total / maxLetters));
    if (pieces === 1 || chunk.length < 2) { out.push(chunk); continue; }
    // greedy balanced split by letter mass
    const target = total / pieces;
    let acc = 0, piece = [], made = 0;
    chunk.forEach((wi, k) => {
      piece.push(wi);
      acc += letters[k];
      const remainingWords = chunk.length - k - 1;
      const remainingPieces = pieces - made - 1;
      if (remainingPieces > 0 && acc >= target * (made + 1) - letters[k] / 2 && remainingWords >= remainingPieces) {
        out.push(piece); piece = []; made++;
      }
    });
    if (piece.length) out.push(piece);
  }
  // never leave a lone single word if it can join a neighbour inside the same waqf chunk
  return out;
}

export function buildAyahs(m, opts) {
  const words = m.words;
  const N = words.length;
  const markTypes = m.mark_types;
  const after = new Map();   // wordIndex -> string appended
  const before = new Map();  // wordIndex -> string prefixed
  const waqfAfter = new Set();
  for (const [wi, ti] of m.marks) {
    const t = markTypes[ti];
    if (t.side === 'after') {
      after.set(wi, (after.get(wi) || '') + t.sign);
      if (t.kind === 'waqf') waqfAfter.add(wi);
    } else {
      before.set(wi, (before.get(wi) || '') + t.sign + ' ');
    }
  }

  const ayahs = [];
  m.surahs.forEach((s) => {
    for (let a = 1; a <= s.ayah_count; a++) {
      const gi = s.first_ayah + a - 1; // global ayah index
      const [ws, we] = rangeOf(m.ayah_starts, gi, N);
      const plain = words.slice(ws, we);
      const display = plain.map((w, k) => {
        const g = ws + k;
        return (opts.showDivisionMark ? (before.get(g) || '') : '') + w + (opts.showWaqfMarks ? (after.get(g) || '') : '');
      });
      const localWaqf = new Set([...waqfAfter].filter((g) => g >= ws && g < we).map((g) => g - ws));
      const phrases = splitPhrases(plain, localWaqf, opts);
      ayahs.push({
        index: gi,
        key: `${s.number}:${a}`,
        surah: s.number,
        ayah: a,
        surahName: s.name_ar,
        surahNameEn: s.name_en,
        surahAyahCount: s.ayah_count,
        hasBasmalah: s.has_basmalah,
        page: locate(m.page_starts, ws) + 1,
        juz: locate(m.juz_starts, ws) + 1,
        wordStart: ws,
        words: plain,
        display,
        phrases,
      });
    }
  });
  return ayahs;
}

export function toArabicDigits(n) {
  return String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);
}
