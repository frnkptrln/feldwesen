// The variant "Where brains grow": the built page is current, and the same seed gives the same world.
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'brains');
const read = name => fs.readFileSync(path.join(dir, name), 'utf8');
const digest = crypto.createHash('sha256').update(read('src/sim.js') + read('src/page.html') + read('runs.jsonl') + read('control.jsonl') + read('cost.jsonl') + read('build.py')).digest('hex');
const built = read('index.html').match(/<meta name="build-sha256" content="([0-9a-f]{64})">/);
assert(built, 'brains/index.html carries no build hash; run python3 brains/build.py');
assert.strictEqual(built[1], digest, 'brains/index.html is older than its sources; run python3 brains/build.py');

const { World } = require(path.join(dir, 'src', 'sim.js'));
function fingerprint(mode, seed) {
  const w = new World({ mode, seed, N0: 1200, NMAX: 4000 });
  for (let t = 0; t < 150; t++) w.step();
  let s = 0;
  for (let j = 0; j < w.n; j++) s += w.x[j] * 3 + w.y[j] * 7 + w.E[j] * 11 + w.h[j] * 13;
  return `${w.n}:${w.births}:${w.kills}:${s.toFixed(6)}`;
}
for (const mode of ['allein', 'beruehren', 'fressen']) {
  const a = fingerprint(mode, 7), b = fingerprint(mode, 7), c = fingerprint(mode, 8);
  assert.strictEqual(a, b, `${mode}: the same seed must give the same world`);
  assert.notStrictEqual(a, c, `${mode}: another seed should give another world`);
}
const eat = new World({ mode: 'fressen', seed: 3, N0: 1200, NMAX: 4000 });
for (let t = 0; t < 150; t++) eat.step();
assert(eat.kills > 0, 'in the eating world somebody should have bitten within 150 ticks');
const alone = new World({ mode: 'allein', seed: 3, N0: 1200, NMAX: 4000 });
for (let t = 0; t < 150; t++) alone.step();
assert.strictEqual(alone.kills, 0, 'alone, nobody can bite');
console.log('brains: build current, worlds deterministic per seed');
