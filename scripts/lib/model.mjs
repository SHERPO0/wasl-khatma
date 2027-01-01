// What each choice adds to a post's result, with everything else held: a small Bayesian regression.
//   log(result) = base + its week + its day + its kind (scene / khatma / weekly) + its hour + its reciter + its opening … + chance
// Why not simply «average per hour»: the accounts' reach moves in steps (TikTok tripled overnight on 24 December), some hours only ever had
// scene videos, one reciter happened to fall on the good days. Here the day, the direction and the hour are told apart, and a choice with
// few posts stays close to what was assumed before (its prior) instead of winning by luck.
const inverse = (M) => { // Gauss-Jordan; the matrix is symmetric and positive definite, a few dozen rows at most
  const n = M.length, A = M.map((r, i) => [...r, ...r.map((_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    const d = A[c][c]; for (let j = 0; j < 2 * n; j++) A[c][j] /= d;
    for (let r = 0; r < n; r++) if (r !== c && A[r][c]) { const f = A[r][c]; for (let j = 0; j < 2 * n; j++) A[r][j] -= f * A[c][j]; }
  }
  return A.map((r) => r.slice(n));
};

/**
 * rows: the posts · y(row): the log of the result · groups: { name: { tau, levels?, prior? } }
 *   tau     how far a level of this group may plausibly be from the average, in log units (0.25 ≈ ±28%)
 *   levels  every option there is, so one never tried comes back with its prior and a wide spread
 *   prior   { level: log effect assumed before seeing any post }
 * returns { n, noise, effects: { group: { level: { n, mean, sd } } } }: mean is relative to the group's average, in log units
 */
export function fit(rows, y, groups) {
  const names = [];
  for (const [g, o] of Object.entries(groups)) for (const l of new Set([...(o.levels || []), ...rows.map((r) => r[g]).filter((v) => v != null)])) names.push([g, l]);
  const p = names.length + 1, at = new Map(names.map(([g, l], i) => [`${g}|${l}`, i + 1]));
  const X = rows.map((r) => [0, ...Object.keys(groups).filter((g) => r[g] != null).map((g) => at.get(`${g}|${r[g]}`))]), Y = rows.map(y);
  const prec = [1e-4, ...names.map(([g]) => 1 / groups[g].tau ** 2)], m0 = [0, ...names.map(([g, l]) => groups[g].prior?.[l] ?? 0)];
  let s2 = 0.35 ** 2, V, b;
  for (let k = 0; k < 40; k++) {
    const A = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => (i === j ? prec[i] : 0))), c = prec.map((q, i) => q * m0[i]);
    X.forEach((ix, n) => { for (const i of ix) { c[i] += Y[n] / s2; for (const j of ix) A[i][j] += 1 / s2; } });
    V = inverse(A); b = V.map((r) => r.reduce((s, v, j) => s + v * c[j], 0));
    let e2 = 0, used = 0;
    X.forEach((ix, n) => { const e = Y[n] - ix.reduce((s, i) => s + b[i], 0); e2 += e * e; for (const i of ix) for (const j of ix) used += V[i][j] / s2; });
    const next = Math.max(e2 / Math.max(3, rows.length - used), 0.0225); // never surer than ±15% about one post
    if (Math.abs(next - s2) < 1e-6) break;
    s2 = next;
  }
  const effects = {};
  for (const g of Object.keys(groups)) {
    const mine = names.map(([a, l], i) => [a, l, i + 1]).filter(([a]) => a === g), k = mine.length; if (!k) continue;
    const avg = mine.reduce((s, [, , i]) => s + b[i], 0) / k;
    effects[g] = Object.fromEntries(mine.map(([, l, i]) => { // spread of (this level − the group's average)
      const cov = mine.reduce((s, [, , j]) => s + V[i][j], 0) / k, all = mine.reduce((s, [, , a]) => s + mine.reduce((z, [, , j]) => z + V[a][j], 0), 0) / k ** 2;
      return [l, { n: rows.filter((r) => r[g] === l).length, mean: b[i] - avg, sd: Math.sqrt(Math.max(V[i][i] - 2 * cov + all, 1e-6)) }];
    }));
  }
  return { n: rows.length, noise: Math.sqrt(s2), effects };
}

/** several readings of the same choices (people stay longer · more views · more likes), each with its own doubt, made into one */
export function blend(parts, extra = 0.1) { // extra: what is good for one result is not exactly as good for another
  const levels = new Set(parts.flatMap((p) => Object.keys(p.effects || {})));
  return Object.fromEntries([...levels].map((l) => {
    const L = parts.map((p) => ({ ...(p.effects?.[l] || {}), w: p.weight ?? 1 })).filter((x) => x.mean != null);
    const W = L.map((x) => x.w / (x.sd ** 2 + extra ** 2)), t = W.reduce((a, c) => a + c, 0);
    return [l, { n: Math.max(...L.map((x) => x.n)), mean: L.reduce((s, x, i) => s + x.mean * W[i], 0) / t, sd: 1 / Math.sqrt(t) }];
  }));
}
/** two results that both count, added up (views × time watched) */
export const plus = (a, b, wb = 1) => Object.fromEntries(Object.keys(a || {}).map((l) => [l, b?.[l] ? { n: a[l].n, mean: a[l].mean + wb * b[l].mean, sd: Math.hypot(a[l].sd, wb * b[l].sd) } : a[l]]));
