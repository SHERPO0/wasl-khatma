// Kashida justification — the calligrapher's way to make lines equal width:
// stretch the joint before a word's final letter with tatweel (ـ) instead of widening spaces.
// Display only: the Quran text itself is untouched (validate.mjs checks the source words).

const NON_LEFT_JOINING = new Set([...'اأإآٱٲٳٵدذرزوؤةءىۀ']);
const ALEFS = new Set([...'اأإآٱٲٳٵ']);
const isMark = (c: string) => /[ؐ-ًؚ-ٰٟۖ-ۭ࣓-ࣿ]/.test(c);
const isLetter = (c: string) => /[ء-يٱ-ۓۺ-ۼـ]/.test(c);
// letters calligraphers like to stretch before
const STRETCHY = new Set([...'سشصضطظكلبتثنفقيى']);

type Joint = { word: number; at: number; score: number };

/** positions (string index) inside a word where a tatweel may be inserted */
function jointsOf(word: string, wi: number): Joint[] {
  if (word.includes('لله')) return []; // never stretch the Name of Allah
  const chars = [...word];
  const letters: { i: number; c: string }[] = [];
  chars.forEach((c, i) => { if (isLetter(c)) letters.push({ i, c }); });
  const out: Joint[] = [];
  for (let k = 0; k < letters.length - 1; k++) {
    const cur = letters[k], next = letters[k + 1];
    if (NON_LEFT_JOINING.has(cur.c) || cur.c === 'ء') continue;
    if (cur.c === 'ل' && ALEFS.has(next.c)) continue; // keep lam-alef ligature
    // insertion point: after cur letter and all its marks
    let at = cur.i + 1;
    while (at < chars.length && isMark(chars[at])) at++;
    const isLastJoint = k === letters.length - 2;
    const score = (isLastJoint ? 3 : 1) + (STRETCHY.has(cur.c) ? 1.5 : 0) + letters.length * 0.05;
    out.push({ word: wi, at, score });
  }
  return out;
}

export function justifyLine(words: string[], target: number, measure: (s: string) => number, maxPerJoint = 9): string {
  const natural = measure(words.join(' '));
  if (natural >= target * 0.985 || natural < target * 0.6 || words.length < 2) return words.join(' ');
  const tat = measure('ـ') || 1;
  let need = Math.floor((target - natural) / tat);
  if (need <= 0) return words.join(' ');
  // pick up to 2 joints in different words, best score first, spread across the line
  const joints = words.flatMap((w, i) => jointsOf(w, i)).sort((a, b) => b.score - a.score);
  const chosen: Joint[] = [];
  for (const j of joints) {
    if (chosen.some((c) => c.word === j.word)) continue;
    chosen.push(j);
    if (chosen.length === (need > maxPerJoint ? 2 : 1)) break;
  }
  if (!chosen.length) return words.join(' ');
  const per = chosen.map((_, i) => Math.min(maxPerJoint, Math.floor(need / chosen.length) + (i < need % chosen.length ? 1 : 0)));
  const out = words.map((w) => [...w]);
  chosen.forEach((j, i) => { out[j.word].splice(j.at, 0, ...Array(per[i]).fill('ـ')); });
  return out.map((cs) => cs.join('')).join(' ');
}
