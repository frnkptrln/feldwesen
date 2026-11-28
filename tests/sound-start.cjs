/* Exercise restricted Web Audio contexts without an audio device. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

function fixture(initialState) {
  let contexts = 0;
  let schedules = 0;
  const errors = [];
  class AudioContext {
    constructor() {
      this.state = initialState;
      this.currentTime = 0;
      this.resumes = [];
      contexts++;
    }
    resume() {
      return new Promise(resolve => this.resumes.push(resolve));
    }
    run() {
      this.state = 'running';
      this.onstatechange?.();
      for (const resolve of this.resumes.splice(0)) resolve();
    }
    close() {
      this.state = 'closed';
      return Promise.resolve();
    }
  }

  const window = { AudioContext, clearInterval() {}, setTimeout(f) { f(); }, setInterval() { return ++schedules; } };
  const code = fs.readFileSync(path.join(__dirname, '../web/sound.js'), 'utf8');
  const Sound = vm.runInNewContext(code + '\nCultureSound', { window });
  const sound = new Sound(undefined, () => errors.push('audio error'));
  sound._build = ctx => ({ ctx, level: { gain: {} }, drones: [], voices: [] });
  sound._fade = () => {};
  return { sound, errors, schedules: () => schedules, contexts: () => contexts };
}

test('permitted autoplay starts a single scheduler and mute releases it', () => {
  const { sound, schedules } = fixture('running');
  sound.start(false);
  const ctx = sound.context;
  assert.equal(sound.enabled, true);
  sound.start(true);
  assert.equal(schedules(), 1);
  sound.stop();
  assert.equal(sound.enabled, false);
  assert.equal(ctx.state, 'closed');
});

test('a suspended context starts when permission arrives and handles interruption', () => {
  const { sound, schedules } = fixture('suspended');
  sound.start(false);
  assert.equal(sound.enabled, false);
  assert.equal(sound.context.resumes.length, 0);
  sound.context.run();
  assert.equal(sound.enabled, true);
  sound.context.state = 'interrupted';
  sound.context.onstatechange();
  assert.equal(sound.enabled, false);
  sound.start(true);
  sound.context.run();
  assert.equal(sound.enabled, true);
  assert.equal(schedules(), 1);
});

test('an unresolved resume can be retried by a gesture and a stale resume cannot undo mute', async () => {
  const { sound, contexts, schedules, errors } = fixture('suspended');
  sound.start(false);
  sound.start(true);
  sound.start(true);
  assert.equal(sound.enabled, false);
  assert.equal(contexts(), 1);
  const ctx = sound.context;
  assert.equal(ctx.resumes.length, 2);
  ctx.run();
  assert.equal(sound.enabled, true);
  sound.stop();
  await Promise.resolve();
  assert.equal(sound.enabled, false);
  assert.equal(sound.context, null);
  assert.equal(schedules(), 1);
  assert.deepEqual(errors, []);
});
