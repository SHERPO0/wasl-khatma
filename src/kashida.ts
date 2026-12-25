// Kashida (مدّ / تطويل) — the calligrapher's way to shape a line: stretch letter joints with tatweel (ـ)
// instead of widening spaces. Display only: the Quran text itself is untouched (validate.mjs checks the source words).
//
// Rules, following Naskh practice (and the wasl posts):
//  • lines of a page are brought to one width, so every screen reads as a calm, justified block;
//  • short lines still get one graceful stretch, so no line looks bare;
//  • at most one stretch per word, preferably its last joint (before the final letter),
//    on letters that carry a kashida well (ب ت ث ن ي س ش ص ض ط ظ ف ق ك ل ه);
//  • the longest stretch goes near the end of the line, smaller ones before it;
//  • never inside the Name of Allah, never breaking lam-alef, never in 2-letter words, never after a non-joining letter.

const NON_LEFT_JOINING = new Set([...'اأإآٱٲٳٵدذرزوؤةءىۀ']);
const ALEFS = new Set([...'اأإآٱٲٳٵ']);
const isMark = (c: string) => /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF]/.test(c);
const isLetter = (c: string) => /[\u0621-\u064A\u0671-\u06D3\u06FA-\u06FC]/.test(c);
const STRETCHY = new Set([...'بتثنيىسشصضطظفقكله']);
const GOOD_FINALS = new Set([...'دذرزنيىلمهةبتق']); // finals that sit well after a stretch

// الحروف المقطعة are spelled letters, not a word: never stretched
const OPENING_LETTERS = new Set(['الم', 'المص', 'الر', 'المر', 'كهيعص', 'طه', 'طسم', 'طس', 'يس', 'حم', 'عسق']);

type Joint = { word: number; at: number; score: number };

/** good joints inside a word where a tatweel may be inserted, best first (at most 2, never neighbours) */
function jointsOf(word: string, wi: number, wordCount: number): Joint[] {
  const bare = word.replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF]/g, '');
  if (bare.includes('لله') || bare.includes('ـ') || OPENING_LETTERS.has(bare)) return [];
  const chars = [...word];
  const letters: { i: number; c: string }[] = [];
  chars.forEach((c, i) => { if (isLetter(c)) letters.push({ i, c }); });
  if (letters.length < 3) return [];
  const all: (Joint & { k: number })[] = [];
  for (let k = 0; k < letters.length - 1; k++) {
    const cur = letters[k], next = letters[k + 1];
    if (NON_LEFT_JOINING.has(cur.c)) continue;
    if (cur.c === 'ل' && ALEFS.has(next.c)) continue; // keep lam-alef
    if (k === 0 && letters.length > 3) continue; // stretching right after the first letter looks clumsy
    let at = cur.i + 1;
    while (at < chars.length && isMark(chars[at])) at++; // after the letter and its harakat
    const last = k === letters.length - 2;
    const score = (last ? 4 : 1) + (STRETCHY.has(cur.c) ? 1.5 : 0) + (last && GOOD_FINALS.has(next.c) ? 1 : 0)
      + letters.length * 0.08 + (wi / Math.max(1, wordCount - 1)) * 0.8; // slight preference for the end of the line
    all.push({ word: wi, at, score, k });
  }
  all.sort((a, b) => b.score - a.score);
  const out: (Joint & { k: number })[] = all.slice(0, 1);
  // long words may carry a second (and very long ones a third) stretch, never on neighbouring joints
  const extra = letters.length >= 7 ? 2 : letters.length >= 5 ? 1 : 0;
  for (const x of all.slice(1)) {
    if (out.length > extra) break;
    if (out.every((o) => Math.abs(((o as Joint & { k: number }).k) - x.k) > 1)) out.push({ ...x, score: x.score - 2.5 * out.length });
  }
  return out;
}

function withTatweel(word: string, ins: { at: number; n: number }[]) {
  const cs = [...word];
  for (const { at, n } of [...ins].sort((a, b) => b.at - a.at)) if (n > 0) cs.splice(at, 0, ...Array(n).fill('ـ'));
  return cs.join('');
}

export type Shaped = { text: string; wordSpacing: number };

/**
 * Shapes one line the way a calligrapher justifies Naskh: first with the font's own kashida, then — only for
 * what is left — a touch of extra word space, so the lines of a page meet the same edge.
 * AMoshref Naskh turns 1–3 tatweels into stretched letter forms (fixed levels); more would be drawn as a flat
 * line, so only the levels the font really draws are used — measured per joint, so any font works.
 * Lines far shorter than the target (or with no target) get one graceful stretch instead.
 */
export function shapeLine(words: string[], target: number, measure: (s: string) => number): Shaped {
  const plain = words.join(' ');
  const natural = measure(plain);
  type Cand = { i: number; j: Joint; gains: number[]; lv: number[] }; // gains[s] = extra width at step s, using lv[s] tatweels
  const cands: Cand[] = [];
  words.forEach((w, i) => {
    const base = measure(w);
    for (const j of jointsOf(w, i, words.length)) {
      // levels 1–3 are the font's own stretched forms (mad glyphs); beyond 3 it would draw a flat line
      const gains = [0];
      const lv = [0];
      for (let n = 1; n <= 3; n++) {
        const g = measure(withTatweel(w, [{ at: j.at, n }])) - base;
        if (g > gains[gains.length - 1] + 0.5) { gains.push(g); lv.push(n); }
      }
      if (gains.length > 1) cands.push({ i, j, gains, lv });
    }
  });
  const level = new Map<Cand, number>();
  const build = () => words.map((w, i) => withTatweel(w, cands.filter((c) => c.i === i && level.get(c)).map((c) => ({ at: c.j.at, n: c.lv[level.get(c)!] })))).join(' ');
  if (!cands.length) return { text: plain, wordSpacing: 0 };
  cands.sort((a, b) => b.j.score - a.j.score);

  const ratio = target > 0 ? natural / target : 0;
  if (ratio >= 0.985) return { text: plain, wordSpacing: 0 };
  if (ratio >= 0.5) {
    let need = target - natural;
    for (const c of cands) {
      let n = 0;
      while (n + 1 < c.gains.length && c.gains[n + 1] <= need + 1) n++;
      if (n) { level.set(c, n); need -= c.gains[n]; }
      if (need < 2) break;
    }
    let text = build();
    let w = measure(text);
    for (let guard = 0; guard < 8 && w > target * 1.003; guard++) {
      const k = [...level.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])[0];
      if (!k) break;
      level.set(k[0], k[1] - 1); text = build(); w = measure(text);
    }
    // what kashida could not fill goes to the spaces, but only a little (≤ 0.35 of a space-width per gap)
    const gaps = words.length - 1;
    const space = measure(' ') || 1;
    const wordSpacing = gaps > 0 ? Math.max(0, Math.min((target - w) / gaps, (measure('م') || space * 2) * 0.45)) : 0;
    return { text, wordSpacing };
  }
  const c = cands[0];
  let n = c.gains.length - 1;
  while (n > 1 && c.gains[n] > natural * 0.35) n--;
  level.set(c, n);
  return { text: build(), wordSpacing: 0 };
}

export function justifyLine(words: string[], target: number, measure: (s: string) => number): string {
  return shapeLine(words, target, measure).text;
}
