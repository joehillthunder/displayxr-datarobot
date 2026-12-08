// A small gradient-boosted regression-tree model, trained in the browser (no dependencies).
//
// Histogram GBM with squared loss: every feature is cut into up to BINS quantile bins once, then
// each tree grows level by level from per-node gradient histograms, the way LightGBM/XGBoost-hist
// do it, just much smaller. Splits are stored as raw thresholds (x <= thr goes left), so the
// model predicts from raw feature values and partial-dependence grids can use any value.
//
// insights() computes the three views the page shows, named after the usual AutoML insights:
//   - Feature Impact: permutation importance on the holdout (RMSE increase when a column is
//     shuffled), normalised so the top feature is 100%.
//   - Partial Dependence (2-D): the mean prediction over a background sample with two features
//     forced to each grid value.
//   - Predicted vs Actual: holdout predictions and residuals.
// Everything is seeded, so a reload gives the same model.

export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Yield to the event loop between chunks of work. A MessageChannel message is not clamped or
// throttled the way setTimeout is in hidden or background pages.
const yieldNow = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });

function shuffle(arr, rand) {
  for (let i = arr.length - 1; i > 0; i--) { const j = (rand() * (i + 1)) | 0; [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}

export class GBM {
  constructor({ trees = 220, depth = 5, lr = 0.1, bins = 48, minLeaf = 15, subsample = 0.8, seed = 7 } = {}) {
    Object.assign(this, { nTrees: trees, depth, lr, bins, minLeaf, subsample, seed });
    this.trees = [];
  }

  /** X: Float32Array per feature (all rows), y: targets, rows: training row indices. */
  async fit(X, y, rows, onProgress = () => {}) {
    const F = X.length, B = this.bins, n = rows.length, rand = rng(this.seed);
    // Quantile bin edges from the training rows.
    this.edges = X.map((col) => {
      const v = Float64Array.from(rows, (r) => col[r]).sort();
      const e = [];
      for (let k = 1; k < B; k++) {
        const q = v[Math.min(n - 1, Math.floor(k * n / B))];
        if (!e.length || q > e[e.length - 1]) e.push(q);
      }
      if (e.length && e[e.length - 1] >= v[n - 1]) e.pop(); // the last bin must not be empty
      return Float64Array.from(e);
    });
    const binned = X.map((col, f) => Uint8Array.from(rows, (r) => binOf(this.edges[f], col[r])));
    const yt = Float64Array.from(rows, (r) => y[r]);
    this.base = yt.reduce((s, v) => s + v, 0) / n;
    const pred = new Float64Array(n).fill(this.base);
    const g = new Float64Array(n);
    const nodeOf = new Int32Array(n);

    for (let t = 0; t < this.nTrees; t++) {
      for (let i = 0; i < n; i++) { g[i] = yt[i] - pred[i]; nodeOf[i] = rand() < this.subsample ? 0 : -1; }
      const tree = { feat: [-1], thr: [0], left: [0], right: [0], val: [0] };
      let active = [0];
      for (let d = 0; d < this.depth && active.length; d++) {
        const slot = new Map(active.map((id, k) => [id, k]));
        const A = active.length, H = new Float64Array(A * F * B), C = new Uint32Array(A * F * B);
        const GS = new Float64Array(A), CS = new Uint32Array(A);
        for (let i = 0; i < n; i++) {
          const k = slot.get(nodeOf[i]);
          if (k === undefined) continue;
          GS[k] += g[i]; CS[k]++;
          const base = k * F * B;
          for (let f = 0; f < F; f++) { const o = base + f * B + binned[f][i]; H[o] += g[i]; C[o]++; }
        }
        const next = [];
        for (let k = 0; k < A; k++) {
          const id = active[k], Gt = GS[k], Ct = CS[k];
          tree.val[id] = Ct ? this.lr * Gt / Ct : 0;
          if (Ct < 2 * this.minLeaf) continue;
          let best = 0, bf = -1, bb = -1;
          const parent = Gt * Gt / Ct;
          for (let f = 0; f < F; f++) {
            let gl = 0, cl = 0;
            const nb = this.edges[f].length;
            for (let b = 0; b < nb; b++) {
              const o = k * F * B + f * B + b;
              gl += H[o]; cl += C[o];
              const cr = Ct - cl;
              if (cl < this.minLeaf || cr < this.minLeaf) continue;
              const gr = Gt - gl, gain = gl * gl / cl + gr * gr / cr - parent;
              if (gain > best) { best = gain; bf = f; bb = b; }
            }
          }
          if (bf < 0) continue;
          const L = tree.feat.length, R = L + 1;
          for (const a of [tree.feat, tree.left, tree.right]) a.push(-1, -1);
          tree.thr.push(0, 0); tree.val.push(0, 0);
          tree.feat[id] = bf; tree.thr[id] = this.edges[bf][bb]; tree.left[id] = L; tree.right[id] = R;
          tree._bin = tree._bin || []; tree._bin[id] = bb;
          next.push(L, R);
        }
        // Route samples into the new children.
        for (let i = 0; i < n; i++) {
          const id = nodeOf[i];
          if (id < 0 || tree.feat[id] < 0 || !slot.has(id)) continue;
          nodeOf[i] = binned[tree.feat[id]][i] <= tree._bin[id] ? tree.left[id] : tree.right[id];
        }
        active = next;
      }
      // Leaves at the last level get their values from the samples that reached them.
      if (active.length) {
        const sum = new Map(), cnt = new Map();
        for (let i = 0; i < n; i++) { const id = nodeOf[i]; if (id >= 0 && tree.feat[id] < 0) { sum.set(id, (sum.get(id) || 0) + g[i]); cnt.set(id, (cnt.get(id) || 0) + 1); } }
        for (const id of active) tree.val[id] = cnt.get(id) ? this.lr * sum.get(id) / cnt.get(id) : 0;
      }
      delete tree._bin;
      const packed = { feat: Int8Array.from(tree.feat), thr: Float64Array.from(tree.thr), left: Int16Array.from(tree.left), right: Int16Array.from(tree.right), val: Float64Array.from(tree.val) };
      this.trees.push(packed);
      // Update the training predictions (all rows, not only the subsample).
      for (let i = 0; i < n; i++) {
        let id = 0;
        while (packed.feat[id] >= 0) id = binned[packed.feat[id]][i] <= binOf(this.edges[packed.feat[id]], packed.thr[id]) ? packed.left[id] : packed.right[id];
        pred[i] += packed.val[id];
      }
      if (t % 10 === 9) { onProgress((t + 1) / this.nTrees); await yieldNow(); }
    }
    return this;
  }

  /** Predict one row given as an array of raw feature values. */
  predictRow(v) {
    let s = this.base;
    for (const t of this.trees) {
      let id = 0;
      while (t.feat[id] >= 0) id = v[t.feat[id]] <= t.thr[id] ? t.left[id] : t.right[id];
      s += t.val[id];
    }
    return s;
  }
}

/** Index of the first edge >= x (bin b means x <= edges[b]; the last bin is everything above). */
function binOf(edges, x) {
  let lo = 0, hi = edges.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (x <= edges[m]) hi = m; else lo = m + 1; }
  return lo;
}

const rowOf = (X, i, out) => { for (let f = 0; f < X.length; f++) out[f] = X[f][i]; return out; };

function rmse(model, X, y, rows, perm = null, pf = -1) {
  const v = new Float64Array(X.length);
  let se = 0;
  rows.forEach((r, k) => {
    rowOf(X, r, v);
    if (perm) v[pf] = X[pf][perm[k]];
    const e = model.predictRow(v) - y[r];
    se += e * e;
  });
  return Math.sqrt(se / rows.length);
}

/** Split, train and compute the insights. onProgress(fraction, label). */
export async function trainAndExplain(data, { trainN = 10000, holdN = 3000, seed = 11, categorical = {}, onProgress = () => {} } = {}) {
  const t0 = performance.now();
  const rand = rng(seed);
  const all = shuffle(Array.from({ length: data.n }, (_, i) => i), rand);
  const train = all.slice(0, trainN), hold = all.slice(trainN, trainN + holdN);
  const model = new GBM();
  await model.fit(data.X, data.y, train, (p) => onProgress(p * 0.8, 'Training gradient-boosted trees'));
  const trainMs = performance.now() - t0;

  // Holdout metrics and predictions.
  const v = new Float64Array(data.X.length);
  let se = 0, mean = 0;
  for (const r of hold) mean += data.y[r];
  mean /= hold.length;
  let ss = 0;
  const preds = hold.map((r) => {
    const p = model.predictRow(rowOf(data.X, r, v));
    se += (p - data.y[r]) ** 2; ss += (data.y[r] - mean) ** 2;
    return { row: r, actual: data.y[r], pred: p };
  });
  const base = Math.sqrt(se / hold.length);
  const r2 = 1 - se / ss;
  onProgress(0.85, 'Feature Impact');
  await yieldNow();

  // Permutation Feature Impact, 2 shuffles per feature.
  const raw = data.X.map((_, f) => {
    let inc = 0;
    for (let k = 0; k < 2; k++) inc += rmse(model, data.X, data.y, hold, shuffle(hold.slice(), rand), f) - base;
    return Math.max(0, inc / 2);
  });
  const top = Math.max(...raw);
  const impact = raw.map((d, f) => ({ f, rmseIncrease: d, norm: top ? d / top : 0 })).sort((a, b) => b.norm - a.norm);
  onProgress(0.95, 'Partial dependence');
  await yieldNow();

  // Background sample for partial dependence, and per-feature 5th–95th percentile ranges.
  const bg = hold.slice(0, 120);
  const range = data.X.map((col) => {
    const s = Float64Array.from(train, (r) => col[r]).sort();
    return [s[Math.floor(s.length * 0.05)], s[Math.floor(s.length * 0.95)]];
  });
  const pdCache = new Map();
  /** 2-D partial dependence on features fx, fy: { xs, ys, z (rows = ys, cols = xs), min, max }. */
  function partialDependence(fx, fy, N = 24) {
    const key = `${fx},${fy},${N}`;
    if (pdCache.has(key)) return pdCache.get(key);
    const axis = (f) => {
      // Categorical features (ocean proximity) get one grid line per category.
      if (categorical[f]) return categorical[f].slice();
      return Array.from({ length: N }, (_, i) => range[f][0] + (range[f][1] - range[f][0]) * i / (N - 1));
    };
    const xs = axis(fx), ys = axis(fy);
    const z = new Float64Array(xs.length * ys.length);
    const rows = bg.map((r) => rowOf(data.X, r, new Float64Array(data.X.length)));
    let min = Infinity, max = -Infinity;
    ys.forEach((yv, j) => xs.forEach((xv, i) => {
      let s = 0;
      for (const row of rows) { const ox = row[fx], oy = row[fy]; row[fx] = xv; row[fy] = yv; s += model.predictRow(row); row[fx] = ox; row[fy] = oy; }
      const m = s / rows.length;
      z[j * xs.length + i] = m; if (m < min) min = m; if (m > max) max = m;
    }));
    const out = { fx, fy, xs, ys, z, min, max };
    pdCache.set(key, out);
    return out;
  }
  /** A simple per-row explanation: how far the prediction moves when one feature is replaced by
   *  the background sample's values (averaged), for each feature. Positive = pushes the value up. */
  function explain(r) {
    const row = rowOf(data.X, r, new Float64Array(data.X.length));
    const p = model.predictRow(row);
    const out = data.X.map((col, f) => {
      const own = row[f];
      let s = 0;
      for (const b of bg) { row[f] = col[b]; s += model.predictRow(row); }
      row[f] = own;
      return { f, effect: p - s / bg.length };
    });
    return { pred: p, actual: data.y[r], effects: out.sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect)) };
  }
  partialDependence(0, 2); // warm the default pair
  onProgress(1, 'Done');
  return {
    model, train, hold, preds, impact, range, partialDependence, explain,
    metrics: { rmse: base, r2, trainMs, totalMs: performance.now() - t0, trees: model.nTrees, depth: model.depth, trainN: train.length, holdN: hold.length },
  };
}
