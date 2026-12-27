// What the lettering of a scene needs to know about its words: which ones, and how much a line break after each would hurt the meaning.
// The whole ayah stands on one picture, so a line only has to read well: it never ends on a leaning word nor inside «رَبِّ ٱلۡعَٰلَمِينَ»,
// and may well open with the exception («… لِلۡإِنسَٰنِ / إِلَّا مَا سَعَىٰ»); only «لا إله إلا هو» always stays whole.
// "lines": [2, 3] on an ayah in data/scenes/ayat.json sets the number of words of every line by hand.
import { breakCost } from './quran.mjs';
const bare = (w) => w.replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF\u0640]/g, '').replace(/ٱ/g, 'ا');
export function sceneWords(e, ayahs) {
  const words = [], costs = [], plain = [];
  e.ayat.forEach((key, n) => {
    const a = ayahs.get(key), f = n === 0 ? e.from : 0, t = n === e.ayat.length - 1 ? e.to : a.words.length - 1;
    for (let i = f; i <= t; i++) {
      words.push(a.display[i]); plain.push(a.plain[i]);
      if (i === t) { costs.push(-0.6); continue; }
      let c = breakCost(a.words, i);
      if (/^(الا|إلا)$/.test(bare(a.words[i + 1]))) c += bare(a.words[i]) === 'إله' ? 2 : -1.4;
      if (/[\u06D6-\u06D8\u06DA\u06DB]$/.test(a.display[i])) c -= 0.5;
      costs.push(Math.max(-0.6, c));
    }
  });
  if (e.lines) {
    let s = 0; const ends = new Set(e.lines.map((k) => (s += k) - 1));
    if (s !== words.length) throw new Error(`${e.id}: "lines" counts ${s} words, the ayah has ${words.length}`);
    costs.forEach((_, i) => { costs[i] = ends.has(i) ? -1.5 : 9; });
  }
  return { words, costs, plain };
}
