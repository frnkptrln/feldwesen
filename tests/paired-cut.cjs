/* Run with Node.js. The two branches start from one cloneable world. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const engine = fs.readFileSync(path.join(__dirname, '../web/engine.js'), 'utf8');
const World = vm.runInNewContext(engine + '\nWorld;');
const world = new World(2233, 2000);
for (let tick = 0; tick < 100; tick++) world.step();

const retained = world.clone();
const erased = world.clone();
const x = world.x[12], y = world.y[12], radius = 13;
const removed = world.countIn(x, y, radius);
assert(removed > 0);
assert.equal(retained.cut(x, y, radius, false), removed);
assert.equal(erased.cut(x, y, radius, true), removed);
assert.equal(retained.countIn(x, y, radius), 0);
assert.equal(erased.countIn(x, y, radius), 0);

for (const name of ['x', 'y', 'uid', 'clade', 'energy', 'angle', 'weights', 'food']) {
    assert.deepEqual(retained[name], erased[name], name);
}
assert.deepEqual(world.food, retained.food);
let changed = 0;
for (let channel = 0; channel < world.signals.length; channel++) {
    assert.deepEqual(world.signals[channel], retained.signals[channel]);
    for (let row = 0; row < world.gh; row++) {
        for (let col = 0; col < world.gw; col++) {
            const pos = row * world.gw + col;
            const inside = world.distance2(col * 2 + 1, row * 2 + 1, x, y) <= radius * radius;
            const before = retained.signals[channel][pos];
            const after = erased.signals[channel][pos];
            if (inside) {
                assert.equal(after, 0);
                if (before !== 0) changed++;
            } else {
                assert.equal(after, before);
            }
        }
    }
}
assert(changed > 0);
console.log('The same cells were removed in both worlds. Only signals inside the cut differ.');
