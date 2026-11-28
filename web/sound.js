class CultureSound {
  constructor(onChange = () => {}, onError = () => {}) {
    this.context = null;
    this.onChange = onChange;
    this.onError = onError;
    this.paused = false;
    this.rig = null;
    this.world = null;
    this.rank = [0, 1, 2, 3, 4, 5, 6, 7];
    this.counts = new Uint32Array(8);
    this.shares = new Float32Array(8);
    this.tuning = [1, 9 / 8, 6 / 5, 4 / 3, 3 / 2, 8 / 5, 9 / 5, 15 / 8];
    this.motif = [0, 2, 1, 3, 0, 1, 2, 1];
    this.field = 0;
    this.activity = 0;
    this.lastTick = -1;
    this.lastBirths = 0;
    this.lastSample = -Infinity;
    this.beat = 0;
  }

  get enabled() {
    return this.rig !== null && this.context?.state === 'running';
  }

  start(fromGesture) {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    let ctx = this.context;
    try {
      if (!ctx) {
        ctx = new Audio();
        this.context = ctx;
        ctx.onstatechange = () => this._syncContext(ctx);
      }
      this._syncContext(ctx);
      // A permitted context starts on creation. A restricted one may keep
      // resume() pending until a gesture; the button must remain usable.
      if (fromGesture && this.context === ctx && ctx.state !== 'running') {
        ctx.resume().then(() => this._syncContext(ctx), () => {
          if (this.context === ctx && !this.enabled) this.onError();
        });
      }
    } catch {
      if (this.context === ctx) this.stop();
      this.onError();
    }
  }

  _syncContext(ctx) {
    if (this.context !== ctx) return;
    if (ctx.state === 'closed') {
      this.stop();
      return;
    }
    if (ctx.state === 'running' && !this.rig) {
      try {
        this.rig = this._build(ctx);
        if (this.world) this._sample(this.world);
        this.setPaused(this.paused);
        const rig = this.rig;
        rig.timer = window.setInterval(() => this._schedule(rig), 55);
        this._schedule(rig);
      } catch {
        this.stop();
        this.onError();
        return;
      }
    }
    this.onChange();
  }

  stop() {
    const ctx = this.context;
    this.context = null;
    if (ctx) ctx.onstatechange = null;
    if (this.rig) this._release(this.rig);
    else if (ctx && ctx.state !== 'closed') ctx.close().catch(() => {});
    this.onChange();
  }

  _build(ctx) {
    const bus = ctx.createGain();
    const level = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -18;
    limiter.knee.value = 12;
    limiter.ratio.value = 4;
    level.gain.value = 0;
    bus.connect(limiter);
    limiter.connect(level);
    level.connect(ctx.destination);

    const echo = ctx.createDelay(1);
    const mellow = ctx.createBiquadFilter();
    const feedback = ctx.createGain();
    echo.delayTime.value = 0.337;
    feedback.gain.value = 0.24;
    mellow.type = 'lowpass';
    mellow.frequency.value = 1450;
    echo.connect(mellow);
    mellow.connect(feedback);
    feedback.connect(echo);
    feedback.connect(bus);

    const droneFilter = ctx.createBiquadFilter();
    const droneGain = ctx.createGain();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 190;
    droneFilter.Q.value = 0.7;
    droneGain.gain.value = 0;
    droneFilter.connect(droneGain);
    droneGain.connect(bus);
    const drones = ['triangle', 'sine'].map((shape, index) => {
      const osc = ctx.createOscillator();
      osc.type = shape;
      osc.frequency.value = index === 0 ? 55 : 82.5;
      osc.detune.value = index === 0 ? -3 : 2;
      osc.connect(droneFilter);
      osc.start();
      return osc;
    });
    return {ctx, bus, level, echo, droneFilter, droneGain, drones, voices: new Set(), timer: 0, next: ctx.currentTime + 0.04};
  }

  _release(rig) {
    if (!rig || rig.released) return;
    rig.released = true;
    if (this.rig === rig) this.rig = null;
    window.clearInterval(rig.timer);
    const {ctx, level} = rig;
    if (ctx.state === 'closed') return;
    this._fade(level.gain, 0, ctx.currentTime, 0.035);
    // Keep the old graph isolated if the switch is toggled during its fade.
    window.setTimeout(() => {
      for (const osc of rig.drones) osc.stop();
      for (const osc of rig.voices) {
        try { osc.stop(); } catch (_) {}
      }
      if (ctx.state !== 'closed') ctx.close().catch(() => {});
    }, 210);
  }

  _fade(param, value, now, duration) {
    if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now);
    else {
      const held = param.value;
      param.cancelScheduledValues(now);
      param.setValueAtTime(held, now);
    }
    param.setTargetAtTime(value, now, duration);
  }

  setPaused(on) {
    this.paused = Boolean(on);
    if (!this.rig) return;
    const now = this.rig.ctx.currentTime;
    this._fade(this.rig.level.gain, this.paused ? 0 : 0.64, now, 0.06);
    this.rig.next = now + 0.05;
  }

  update(world) {
    const changed = this.world !== world || (world && world.tick < this.lastTick);
    this.world = world;
    if (changed) {
      this.lastTick = -1;
      this.lastSample = -Infinity;
      this.activity = 0;
    }
    if (!this.enabled || !world || !this.rig) return;
    const now = this.rig.ctx.currentTime;
    if (now - this.lastSample < 0.18 || this.lastTick === world.tick) return;
    this._sample(world);
  }

  _sample(w) {
    if (!this.rig) return;
    this.lastSample = this.rig.ctx.currentTime;
    this.counts.fill(0);
    // Evenly spread sample across packed slots, including younger lineages.
    const samples = Math.min(384, w.n);
    let signal = 0;
    const channels = w.signals || [];
    for (let k = 0; k < samples; k++) {
      const i = Math.floor(k * w.n / samples);
      const clade = w.clade[i] & 7;
      this.counts[clade]++;
      if (!channels.length) continue;
      const cellX = Math.min(w.gw - 1, Math.max(0, Math.floor(w.x[i] * w.gw / w.W)));
      const cellY = Math.min(w.gh - 1, Math.max(0, Math.floor(w.y[i] * w.gh / w.H)));
      const local = channels[clade % channels.length][cellY * w.gw + cellX];
      signal += Math.abs(local || 0);
    }
    for (let i = 0; i < this.counts.length; i++) this.shares[i] = this.counts[i] / Math.max(1, samples);
    this.rank.sort((a, b) => this.counts[b] - this.counts[a] || a - b);
    const density = signal / Math.max(1, samples);
    this.field = density / (0.16 + density);
    if (this.lastTick >= 0 && w.tick > this.lastTick) {
      const divisions = Math.max(0, w.births - this.lastBirths);
      const birthsPerStep = divisions / (w.tick - this.lastTick);
      const relative = birthsPerStep / Math.max(1, w.n * 0.001);
      this.activity = this.activity * 0.65 + 0.35 * relative / (1 + relative);
    }
    this.lastTick = w.tick;
    this.lastBirths = w.births;
    const {ctx, drones, droneGain, droneFilter} = this.rig;
    const now = ctx.currentTime;
    const root = 55 * this.tuning[this.rank[0]];
    drones[0].frequency.setTargetAtTime(root, now, 0.95);
    drones[1].frequency.setTargetAtTime(root * 1.5, now, 1.08);
    droneFilter.frequency.setTargetAtTime(170 + 660 * this.field, now, 0.36);
    droneGain.gain.setTargetAtTime(w.n ? 0.022 + 0.019 * this.field : 0, now, 0.3);
  }

  _schedule(rig) {
    if (this.rig !== rig || !this.enabled || this.paused || !this.world || !this.world.n) return;
    const now = rig.ctx.currentTime;
    if (rig.ctx.state !== 'running') return;
    if (rig.next < now) rig.next = now + 0.015;
    while (rig.next < now + 0.14) {
      const beat = this.beat++;
      const pos = beat % this.motif.length;
      const line = this.rank[this.motif[pos]];
      const strong = pos === 0 || pos === 4;
      if (this.shares[line] > 0) {
        const octave = pos === 3 || pos === 7 ? 2 : 1;
        const pitch = 165 * this.tuning[line] * octave;
        const amp = (strong ? 0.115 : 0.077) * (0.65 + this.shares[line] + 0.42 * this.activity);
        this._pluck(rig, rig.next, pitch, amp, (line / 7 - 0.5) * 1.1, false);
      }
      if (pos === 0 || (pos === 4 && this.activity > 0.22)) {
        this._pluck(rig, rig.next, 55 * this.tuning[this.rank[0]], 0.09, 0, true);
      }
      const spacing = 0.279 - this.activity * 0.09;
      rig.next += spacing * (beat % 2 ? 0.95 : 1.05);
    }
  }

  _pluck(rig, t, pitch, amp, pan, bass) {
    const {ctx} = rig;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const release = bass ? 0.52 : 0.39 + 0.18 * this.field;
    osc.type = bass ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(bass ? pitch * 1.45 : pitch, t);
    if (bass) osc.frequency.exponentialRampToValueAtTime(pitch, t + 0.054);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(Math.max(0.001, amp), t + (bass ? 0.012 : 0.018));
    env.gain.exponentialRampToValueAtTime(0.0001, t + release);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(5000, pitch * (4.5 + this.field * 4)), t);
    filter.frequency.exponentialRampToValueAtTime(pitch * 1.4, t + release);
    osc.connect(filter);
    filter.connect(env);
    const out = ctx.createStereoPanner ? ctx.createStereoPanner() : env;
    if (out !== env) {
      out.pan.value = pan;
      env.connect(out);
    }
    out.connect(rig.bus);
    if (!bass) out.connect(rig.echo);
    rig.voices.add(osc);
    osc.onended = () => {
      rig.voices.delete(osc);
      osc.disconnect();
      filter.disconnect();
      env.disconnect();
      if (out !== env) out.disconnect();
    };
    osc.start(t);
    osc.stop(t + release + 0.015);
  }
}
