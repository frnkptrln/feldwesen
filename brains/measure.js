// One measured run -> one JSON line. Usage: node brains/measure.js <allein|beruehren|fressen> <seed> <ticks>
// The runs behind the page: for s in 1 2 3 4; do for m in allein beruehren fressen; do node brains/measure.js $m $s 6000; done; done > brains/runs.jsonl
const path = require('path');
const { World } = require(path.join(__dirname, 'src', 'sim.js'));
const [mode, seedS, ticksS] = process.argv.slice(2);
const T = +ticksS, seed = +seedS;
const w = new World({ mode, seed }); const tr = []; const t0 = Date.now();
for (let t = 1; t <= T; t++) {
  w.step();
  if (t % 100 === 0) { tr.push([t, w.n, +w.meanH().toFixed(3), w.kills, w.lineages()]); w.flash.length = 0; }
  if (w.n === 0) break;
}
console.log(JSON.stringify({ mode, seed, T, n: w.n, H: w.meanH(), hist: w.hHist(), lin: w.lineages(), kills: w.kills, births: w.births, ms: (Date.now() - t0) / w.t, tr }));
