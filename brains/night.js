// When does a brain pay? The world with day and night, measured in two ways. -> one JSON line per run, and one per price.
// Growth: brain size after so many ticks against the 64 neutral traits of control.js on the same family tree.
// Planting: then the run goes on for 1000 ticks in three copies with the same random numbers. In "plant" one organism in fifty gets a neuron that
// hunts at night (World.plant in src/sim.js), in "idle" the same organisms get it without its outgoing weight, in "cut" the hidden neurons of half
// the population no longer reach a decision but still cost. Rows: ticks since then, organisms so treated or descended from them, all organisms,
// attacks won and lost since the last row. A day is 200 ticks, so rows end alternately with the day and with the night.
// Variants: night (by day the stronger wins, at night the weaker), always (the stronger always wins), ready (as night, with a sense that says strength
// times day), lie (as night, but the sense of strength shows another pair). Prices: plant again, neurons costing that much per tick from then on.
// Usage: node brains/night.js <night|always|ready|lie> <seed> <ticks> [price ...]
// The runs behind the page:
//   { for s in $(seq 1 8); do node brains/night.js night $s 6000 0.002 0.004 0.008 0.016 0.032
//       for v in always ready lie; do node brains/night.js $v $s 6000; done; done
//     for s in 1 2; do node brains/night.js night $s 60000; done; } > brains/night.jsonl
const path = require('path');
const { World } = require(path.join(__dirname, 'src', 'sim.js'));
const { ride } = require(path.join(__dirname, 'control.js'));
const [variant, seedS, TS, ...prices] = process.argv.slice(2), seed = +seedS, T = +TS;
const opts = { night: {}, always: { night: false }, ready: { sense: 'ready' }, lie: { sense: 'lie' } }[variant];
if (!opts) throw new Error('unknown variant ' + variant);
const w = new World({ mode: 'tagnacht', seed, ...opts }), snap = ride(w, seed);
const count = u => [u.n, u.kills, u.lost];
let before = null;
const bites = { day: [0, 0, 0], night: [0, 0, 0] };      // organism-ticks, attacks won and lost in the last 1000 ticks
for (let t = 1; t <= T; t++) {
  before = count(w); w.step(); w.flash.length = 0;
  if (t > T - 1000) { const b = w.sun > 0 ? bites.day : bites.night; b[0] += before[0]; b[1] += w.kills - before[1]; b[2] += w.lost - before[2]; }
}
function copy() {
  const u = Object.create(World.prototype);
  for (const k of Object.keys(w)) if (typeof w[k] !== 'function') u[k] = ArrayBuffer.isView(w[k]) || Array.isArray(w[k]) ? w[k].slice() : w[k];
  u.c = { ...w.c }; u.reseed(seed * 2654435761 + 104729);
  return u;
}
function run(treat) {
  const u = copy(), rows = []; treat(u);
  let last = count(u); const row = t => { const c = count(u); rows.push([t, u.carriers(), c[0], c[1] - last[1], c[2] - last[2]]); last = c; };
  row(0);
  for (let t = 1; t <= 1000 && u.n > 0; t++) { u.step(); u.flash.length = 0; if (t % 100 === 0) row(t); }
  return rows;
}
const { n, H, exp, gmean, g05, g50, g95, below, depth } = snap();
console.log(JSON.stringify({ variant, seed, T, births: w.births, n, H, exp, gmean, g05, g50, g95, below, depth, bites, plant: run(u => u.plant(0.02)), idle: run(u => u.plant(0.02, true)), cut: run(u => u.cut(0.5)) }));
for (const p of prices) console.log(JSON.stringify({ variant, seed, T, price: +p, plant: run(u => { u.c.neuron = +p; u.plant(0.02); }) }));
