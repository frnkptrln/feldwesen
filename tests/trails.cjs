/* Check identity-preserving trails through births, removals and cloning. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const engine = fs.readFileSync(path.join(__dirname, '../web/engine.js'), 'utf8');
const World = vm.runInNewContext(engine + '\nWorld;');
const world = new World(2761, 500);
for (let tick = 0; tick < 110; tick++) world.step();

const parent = 121;
const before = world.clone();
function at(history, cell, offset = 0) {
    const slot = (world.trailHead - offset + world.trailLength) % world.trailLength;
    return history[cell * world.trailLength + slot];
}
assert.equal(at(world.trailX, parent), world.x[parent]);
assert.equal(at(world.trailY, parent), world.y[parent]);
world.offspring(parent);
const child = world.n - 1, childUid = world.uid[child];

function checkNewbornTrail(cell) {
    for (let offset = 0; offset < world.trailLength; offset++) {
        assert.equal(at(world.trailX, cell, offset), world.x[cell]);
        assert.equal(at(world.trailY, cell, offset), world.y[cell]);
    }
}
checkNewbornTrail(child);
world.remove(2);
assert.equal(world.uid[2], childUid);
checkNewbornTrail(2);
assert.equal(before.uid[parent], world.uid[parent]);
assert.notEqual(before.uid[2], childUid);
console.log('History sampling, birth, removal and cloning preserve trail identity.');
