// The brand Naskh font (AMoshref) is a calligrapher's font, not a mushaf font: a few Quran signs are encoded in our source
// (KFGQPC) in a way it draws as something else. This maps the DISPLAY of a word so it reads like the printed mushaf; the
// source text is never touched (validate.mjs checks it). Every word of the Quran was shaped and compared.
//   U+0652  the small circle of a letter that is written but not pronounced (قَالُواْ). On an alef the font draws the
//           sukun head instead, which reads like a madda («قَالُوآ»). U+06DF is the same circle, drawn correctly.
//   U+06E4  marks the word under the sajda line in KFGQPC fonts; here it would become a madda. The sajda sign ۩ stays.
//   ـ + ٔ   a hamza carried on the joint (بِـَٔايَٰتِ): one tatweel has no width in this font, so the hamza lands on the next
//           letter. Three make the short kashida it sits on in the mushaf.
const MARKS = '[\\u064B-\\u065F\\u0670\\u06D6-\\u06ED\\u08D3-\\u08FF]*';
const SEAT = new RegExp(`\\u0640(?=${MARKS}[\\u0654\\u0655\\u06E7\\u06E8])`, 'g');

export const brandText = (w: string) => w.replace(/\u0652/g, '\u06DF').replace(/\u06E4/g, '').replace(SEAT, '\u0640\u0640\u0640');

/** the same word without the stop sign (ۖ ۗ ۚ …) at its end, for the large opening text */
export const withoutStop = (w: string) => w.replace(/[\u06D6-\u06DB\u06E9]+$/, '');

// The small waw / yeh after a final heh (لَهُۥ ، بِهِۦ) belongs to that word. The font leaves it standing alone, so it reads as
// the next word's «و». It is tucked under its heh, and the space after the word is a little wider.
const SMALL = /^(.*\u0647[\u064B-\u0652\u06DF\u06E1]*)([\u06E5\u06E6][\u0653\u06D6-\u06DC\u06E9]*)$/;
export const TUCK = 0.1; // em
/** [word, its small last letter] — the second part is empty for most words */
export const splitSmall = (w: string): [string, string] => { const m = w.match(SMALL); return m ? [m[1], m[2]] : [w, '']; };
const endsSmall = (w: string) => /[\u06E5\u06E6][\u0653\u06D6-\u06DC\u06E9]*$/.test(w);

type Ink = { width: number; left: number; right: number };
export type Measure = (word: string) => Ink;
/** ink measure for right-to-left text, in em: advance width, and how far the ink reaches left / right of the word's right edge */
export function inkMeasure(ctx: CanvasRenderingContext2D, family: string): Measure {
  const memo = new Map<string, Ink>();
  return (s) => {
    let r = memo.get(s);
    if (!r) {
      ctx.font = `100px ${family}`; ctx.direction = 'rtl'; ctx.textAlign = 'right';
      const m = ctx.measureText(s);
      const tuck = splitSmall(s)[1] ? TUCK : 0;
      r = { width: m.width / 100 - tuck, left: m.actualBoundingBoxLeft / 100 - tuck, right: m.actualBoundingBoxRight / 100 };
      memo.set(s, r);
    }
    return r;
  };
}

/**
 * The white space between two neighbouring words, in em, beyond what the font gives, so their ink never touches: the font's
 * own space is narrow, and «إِنَّ ٱللَّهَ» came out as one word. `space` is the space already there (a space character, or none).
 */
export function gapsOf(words: string[], m: Measure, want = 0.24, space = m(' ').width) {
  return words.map((w, i) => {
    if (!i) return 0;
    const a = m(words[i - 1]), b = m(w);
    const ink = a.width - a.left + space - b.right;
    return Math.max(0, want + (endsSmall(words[i - 1]) ? 0.14 : 0) - ink);
  });
}
/** width of a line of words, in em, with the extra space between them */
export const lineWidth = (words: string[], m: Measure, want?: number, space = m(' ').width) =>
  words.reduce((x, w) => x + m(w).width, 0) + space * (words.length - 1) + gapsOf(words, m, want, space).reduce((x, g) => x + g, 0);
