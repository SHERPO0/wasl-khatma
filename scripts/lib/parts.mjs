// The full khatma is rendered as 60 parts (each juz split in two halves by text length),
// so GitHub runs them in parallel and every part stays well inside a job's time limit.
import { letterCount } from './quran.mjs';

export function buildParts(ayahs) {
  const parts = [];
  for (let j = 1; j <= 30; j++) {
    const list = ayahs.filter((a) => a.juz === j);
    const mass = list.map((a) => letterCount(a.words.join('')));
    const total = mass.reduce((x, y) => x + y, 0);
    let acc = 0, cut = list.length;
    for (let i = 0; i < list.length; i++) { acc += mass[i]; if (acc >= total / 2) { cut = i + 1; break; } }
    [list.slice(0, cut), list.slice(cut)].forEach((chunk, h) => {
      if (!chunk.length) return;
      const id = parts.length + 1;
      parts.push({
        id, juz: j, half: h + 1,
        name: `juz${String(j).padStart(2, '0')}-${h + 1}`,
        from: chunk[0].key, to: chunk.at(-1).key,
        indices: chunk.map((a) => a.index),
      });
    });
  }
  return parts;
}
