// What the lettering of a scene needs to know about its words: which ones, and how much a line break after each would hurt the meaning.
import { breakCost, boundPairs } from './quran.mjs';
export function sceneWords(e, ayahs) {
  const words = [], costs = [], plain = [];
  e.ayat.forEach((key, n) => {
    const a = ayahs.get(key), f = n === 0 ? e.from : 0, t = n === e.ayat.length - 1 ? e.to : a.words.length - 1;
    const idx = Array.from({ length: t - f + 1 }, (_, i) => f + i), bound = boundPairs(a.words, idx);
    idx.forEach((i, k) => {
      words.push(a.display[i]); plain.push(a.plain[i]);
      costs.push(i === t ? -0.6 : Math.max(-0.3, breakCost(a.words, i)) + (bound.has(k) ? 3 : 0) + (/[\u06D6-\u06D8\u06DA\u06DB]$/.test(a.display[i]) ? -0.5 : 0));
    });
  });
  return { words, costs, plain };
}
