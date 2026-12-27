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

// Where a line may end. A line never ends on a word that leans on the next one (على ، من ، الذين ، ما …), and rather ends
// before «و…» or a new clause. Words are compared by their bare letters.
const bare = (w) => w.replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF\u0640]/g, '').replace(/ٱ/g, 'ا');
const set = (s) => new Set(s.split(' '));
const LEANS = set('من ومن فمن في وفي على وعلى فعلى الى والى عن وعن ما وما فما مما ومما بما وبما فيما وفيما كما لا ولا فلا الا والا لم ولم فلم لن ولن فلن لما ولما فلما ان وان فان أن وأن فأن إن وإن فإن إنا إنما وإنما أنما إنه وإنه أنه إنهم وإنهم أنهم الذي والذي الذين والذين للذين فالذين التي والتي الاتي كل وكل بكل لكل اذا واذا فاذا إذا وإذا فإذا إذ وإذ اذ واذ ثم او أو أم ام بل حتى لو ولو فلو لولا فلولا قد وقد فقد لقد ولقد هل فهل غير وغير بغير بعد وبعد قبل وقبل بين وبين عند وعند مع دون ودون تحت فوق كيف فكيف لعل ليت أي أيها يأيها يأيتها ذي ذا ذو ذات أولي أولوا أولو بني يبني آل ءال يوم ويوم يومئذ مثل كمثل قال وقال فقال قالوا وقالوا فقالوا قل وقل فقل كان وكان كانوا وكانوا سوف فسوف بعض بعضهم إلى وإلى فإلى إلا وإلا هو وهو هم وهم هي وهي هذا وهذا ذلك وذلك يليتني إنكم وإنكم فإنكم أنكم وأنكم إني وإني فإني أني وأني إنها وإنها فإنها أنها فإنه فإنهم فإنما وأنهم وأنه إننا وإننا لكن ولكن لكنه لعلكم لعلهم ولعلكم أولم أفلم أفلا ألم ألا أليس كأن كأنما كأنهم كأنه ليس وليس نحن ونحن أنتم أنت وأنت حيث وحيث ماذا وماذا لماذا ممن عما كلما بئس لبئس فبئس نعم متى أنى أينما مهما تلك وتلك أولئك وأولئك هؤلاء هأنتم إياه أحد إحدى سواء وسواء أكثر أول خير أشد أفمن أومن أرأيت أرءيت ولئن لئن فلئن أما وأما فأما إما وإما لقوم');
const TANWIN = /[\u064B-\u064D\u08F0-\u08F2]/;
const STATE = /^و(أنتم|هم|هو|هي|أنت|أنا|نحن)$/; // «لا تقربوا الصلاة | وأنتم سكارى»: the state belongs to the «لا» before it
// words that hang on what comes before them: a line never starts with «به» or «عليهم», nor with the Name after its verb
const HANGS = new RegExp('^(الله|(ب|ل|من|علي|إلي|في|عن)(ه|هم|هما|هن|ها|كم|كما|ك|نا)|لي|بي|مني|عني|علي|إلي)$');
const NUMBER = /^[وفب]?(مائة|مئة|ألف|ألفا|عشرة|عشر|عشرين|(ثلاث|أربع|خمس|سبع|تسع|ثمان)(ة|ين|ون|ي)?|ستة|ستين|اثنا|اثنتا|اثني|اثنتي)$/;
const VERB = /^[وفسل]*[يت].{2,}ون(ه|ها|هم|كم|ك|نا|ني)?$/; // present-tense verbs of a group: their object usually follows
/** cost of ending a line after word i (0 = free, 1 = avoid) */
export function breakCost(words, i) {
  const a = bare(words[i]), b = bare(words[i + 1]);
  let c = LEANS.has(a) && !(i > 0 && a === 'هو' && /^(الا|إلا)$/.test(bare(words[i - 1]))) ? 1 : 0;
  const genitive = /\u0650[\u06E5\u06E6]?$/.test(words[i + 1]) || /ين$/.test(b);
  if (!c && /^(ال|لل)/.test(b) && genitive && !/^(و|ف|ب|ك|ل)?ال/.test(a) && !TANWIN.test(words[i])) c = 0.7; // رسولِ اللهِ ، يومِ الدينِ
  if (!c && /[كه](ُ|ِ)م(ُ|ِ)$/.test(words[i]) && /^ال/.test(b)) c = 0.7;                 // باتخاذكمُ العجل ، عليهمُ الذلة
  if (!c && NUMBER.test(a) && !/^و/.test(b)) c = 0.7;                                     // أربعين ليلة
  if (!c && /\u0653[\u06E5\u06E6]?$/.test(words[i])) c = 0.35;                            // a long vowel read into the next word: وأغرقنآ ءال
  if (!c && VERB.test(a) && !LEANS.has(b) && !/^[وف]/.test(b)) c = 0.45;                  // يذبّحون أبناءَكم
  if (/^و?الذين$/.test(a) && b === 'قالوا') c = 0.3;                                // الذين | قالوا …
  if (/^(الا|إلا|غير(ه|ي|ك|نا))$/.test(b)) c += 1.2;                                   // never «لا إله» | «إلا هو»
  else if (/^و./.test(b) || /^فَ[ٱأإ]/.test(words[i + 1])) c -= 0.25;
  else if (HANGS.test(b)) c += 0.5;
  else if (/^[ف]?(قال|قالوا|قالت|قل)$/.test(b)) c -= 0.35;
  else if (LEANS.has(b)) c -= 0.12;
  return c;
}

// Words that must stay on one screen, because half of them says the opposite or stands as a claim on its own:
// «قالوا اتخذ الله ولدا» never without «قالوا», «الله لا يهدي القوم الظالمين», «ما لكم من إله غيره».
const TOGETHER = [
  /(?:^| )[وف]?(?:قالوا|يقولون) (?:اتخذ (?:الله|الرحمن) ولدا|إن الله (?:هو المسيح ابن مريم|ثالث ثلثة|فقير ونحن أغنياء))/g,
  /(?:^| )وقالت (?:اليهود (?:يد الله مغلولة|عزير ابن الله)|النصرى المسيح ابن الله)/g,
  /(?:^| )(?:(?:[وف]?[إأ]ن|إلا|لكن|ولكن) )?[وف]?الله لا (?:إله إلا هو|\S+ \S+(?: \S+)?)/g,
  /(?:^| )ما لكم من إله غيره/g, /(?:^| )من إله غير\S*(?: الله)?/g,
  /(?:^| )(?:[وف]?ما كان|[وف]?ما) (?:الله|ربك|لنبي|محمد) \S+(?: وأنت فيهم| وهم يستغفرون)?/g,
  /(?:^| )\S*[ينأ]حي و\S*ميت/g,
  /(?:^| )(?:فقال )?أنا ربكم الأعلى/g, /(?:^| )(?:قال )?إني كفرت بما أشركتمون/g, /(?:^| )(?:نحن )?أبنؤا الله وأحبؤه/g,
];
/** word positions (inside `chunk`) after which the line may not end */
export function boundPairs(words, chunk) {
  const b = chunk.map((i) => bare(words[i])), text = b.join(' '), bound = new Set();
  const startOf = []; let c = 0; for (const w of b) { startOf.push(c); c += w.length + 1; }
  for (const re of TOGETHER) for (const m of text.matchAll(re)) {
    const from = m.index + (m[0].startsWith(' ') ? 1 : 0), to = m.index + m[0].length;
    startOf.forEach((s, k) => { if (s >= from && k + 1 < b.length && startOf[k + 1] < to) bound.add(k); });
  }
  return bound;
}

/** Split [0..n) into lines: at every stop sign, then long pieces into even lines that end where the meaning allows. */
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
    const n = chunk.length;
    const sum = [0];
    chunk.forEach((i, k) => sum.push(sum[k] + letterCount(words[i])));
    const total = sum[n];
    if (n <= maxWords && total <= maxLetters) { out.push(chunk); continue; }
    const pieces = Math.max(2, Math.ceil(n / maxWords), Math.ceil(total / maxLetters));
    const even = total / pieces;
    const bound = boundPairs(words, chunk);
    // best[k] = [cost, start of the last line] for the first k words
    const best = [[0, 0]];
    for (let k = 1; k <= n; k++) {
      best[k] = [Infinity, k - 1];
      for (let s = k - 1; s >= 0; s--) {
        const L = sum[k] - sum[s];
        const over = Math.max(0, L - maxLetters) + 4 * Math.max(0, k - s - maxWords);
        if (over && s < k - 1 && L > maxLetters * 1.5) break;
        const c = best[s][0] + 0.12 + ((L - even) / even) ** 2 + over * 0.6 + (k - s === 1 ? 0.5 : 0) + (k < n ? breakCost(words, chunk[k - 1]) + (STATE.test(bare(words[chunk[k]])) && chunk.slice(s, k).some((i) => /^[وف]?(لا|ما|لم|لن)$/.test(bare(words[i]))) ? 0.8 : 0) + (bound.has(k - 1) ? 6 : 0) : 0);
        if (c < best[k][0]) best[k] = [c, s];
      }
    }
    const lines = [];
    for (let k = n; k > 0; k = best[k][1]) lines.unshift(chunk.slice(best[k][1], k));
    out.push(...lines);
  }
  return out;
}

// three names are written in the source in a declined or old spelling (سَبَإٖ ، الشُّورَي ، النَّبَإِ)
const SURAH_NAME = { 34: 'سَبَأ', 42: 'الشُّورَى', 78: 'النَّبَأ' };

/**
 * Words that belong together inside a line, for the large opening text: a leaning word goes with the one it leans on, and a
 * negation with its exception («لا إله إلا هو» is one piece, never «لا إله»).
 */
export function groupsOf(words, phrases) {
  return phrases.flatMap((p) => {
    const out = [[p[0]]];
    p.slice(1).forEach((i) => { if (breakCost(words, i - 1) >= 0.7) out.at(-1).push(i); else out.push([i]); });
    return out;
  });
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
        surahName: SURAH_NAME[s.number] || s.name_ar,
        surahNameEn: s.name_en,
        surahAyahCount: s.ayah_count,
        hasBasmalah: s.has_basmalah,
        page: locate(m.page_starts, ws) + 1,
        juz: locate(m.juz_starts, ws) + 1,
        wordStart: ws,
        words: plain,
        display,
        phrases,
        groups: groupsOf(plain, phrases),
      });
    }
  });
  return ayahs;
}

export function toArabicDigits(n) {
  return String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);
}
