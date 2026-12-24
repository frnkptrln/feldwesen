// Drift control: 64 neutral traits ride on the family tree of a measured run. -> one JSON line.
// Each neutral trait mutates by the rule of the real brain size (5 % of births, one step up or down, clipped to 0..12),
// but costs nothing and does nothing. A separate random stream keeps the world identical to the measured run.
// Usage: node brains/control.js <allein|beruehren|fressen> <seed> <ticks> [energy per neuron and tick, default 0.0004]
// The control behind the page: for s in 1 2 3 4; do for m in allein beruehren fressen; do node brains/control.js $m $s 6000; done; done > brains/control.jsonl
// The cost test behind the page (free neurons, then the usual cost for the seeds that control.jsonl lacks; seeds 1 to 8 over 6000 ticks, 9 to 32 over 2000):
//   { for s in $(seq 1 8); do node brains/control.js fressen $s 6000 0; done; for s in 5 6 7 8; do node brains/control.js fressen $s 6000; done
//     for s in $(seq 9 32); do node brains/control.js fressen $s 2000 0; done; for s in $(seq 9 32); do node brains/control.js fressen $s 2000; done; } > brains/cost.jsonl
// python3 brains/build.py computes the tests from it and prints them.
const path = require('path');
const { World } = require(path.join(__dirname, 'src', 'sim.js'));
const K = 64, P = 0.05, HMAX = 12;
// exact neutral expectation after d births along a line of descent
const Ed = [0]; { let v = new Float64Array(HMAX + 1); v[0] = 1; for (let d = 1; d <= 2000; d++) { const u = new Float64Array(HMAX + 1); for (let h = 0; h <= HMAX; h++) { const m = v[h]; if (!m) continue; u[h] += m * (1 - P); u[Math.min(HMAX, h + 1)] += m * P / 2; u[Math.max(0, h - 1)] += m * P / 2; } v = u; let e = 0; for (let h = 0; h <= HMAX; h++) e += h * v[h]; Ed.push(e); } }
// let the neutral traits ride on a fresh world; returns the function that measures them. An organism's lin becomes the slot of its traits
function ride(w, seed) {
  let a = (seed * 977 + 12345) >>> 0;
  const r = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const CAP = w.c.NMAX, Gh = new Uint8Array(CAP * K), depth = new Uint16Array(CAP), founder = new Int32Array(CAP), free = [];
  for (let i = 0; i < w.c.N0; i++) founder[i] = i;
  for (let i = CAP - 1; i >= w.c.N0; i--) free.push(i);
  const spawn0 = w.spawn, kill0 = w.kill;
  w.spawn = function (x, y, E, lin, tag, h) {
    const p = lin, id = free.pop();
    for (let k = 0; k < K; k++) { let g = Gh[p * K + k]; if (r() < P) g = Math.max(0, Math.min(HMAX, g + (r() < 0.5 ? -1 : 1))); Gh[id * K + k] = g; }
    depth[id] = depth[p] + 1; founder[id] = founder[p];
    return spawn0.call(this, x, y, E, id, tag, h);
  };
  w.kill = function (j) { free.push(this.lin[j]); kill0.call(this, j); };
  return function snap() {
    const n = w.n, m = new Float64Array(K); let d = 0, ex = 0; const fs = new Set();
    for (let j = 0; j < n; j++) { const id = w.lin[j]; for (let k = 0; k < K; k++) m[k] += Gh[id * K + k]; d += depth[id]; ex += Ed[Math.min(2000, depth[id])]; fs.add(founder[id]); }
    const g = Array.from(m, v => v / n).sort((x, y) => x - y), H = w.meanH();
    const mean = g.reduce((s, v) => s + v, 0) / K, sd = Math.sqrt(g.reduce((s, v) => s + (v - mean) ** 2, 0) / (K - 1));
    return { t: w.t, n, H: +H.toFixed(3), exp: +(ex / n).toFixed(3), gmean: +mean.toFixed(3), gsd: +sd.toFixed(3), g05: +g[3].toFixed(3), g50: +g[32].toFixed(3), g95: +g[60].toFixed(3), below: g.filter(v => v < H).length, depth: +(d / n).toFixed(1), founders: fs.size };
  };
}
module.exports = { ride, K };
if (require.main === module) {
  const [mode, seedS, TS, costS] = process.argv.slice(2), seed = +seedS, T = +TS;
  const cost = costS === undefined ? {} : { neuron: +costS };
  const w = new World({ mode, seed, ...cost }), snap = ride(w, seed), tr = [];
  for (let t = 1; t <= T; t++) { w.step(); if (t % 1000 === 0 || t === T) tr.push(snap()); }
  console.log(JSON.stringify({ mode, seed, ...cost, T, births: w.births, K, last: tr[tr.length - 1], tr }));
}
