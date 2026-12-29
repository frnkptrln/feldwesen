// A-Life v1 core: brains of heritable size in a world made of the others. No DOM; runs in a worker, a page or Node.
(function (root) {
  'use strict';
  const NO = 5, HMAX = 12;
  const NA = 3;                    // affinity genes: c0, c1, s1
  // Senses, reflex and genome: NI = 8 senses, two more in the world with day and night (see World).
  // ND = NO * (NI + 1)            reflex: per output NI weights and a bias
  // NH = NI + 1 + NO              per hidden neuron: NI in-weights, bias, NO out-weights
  const TAU = 6.283185307179586;
  const KIN = Math.cos(TAU * 0.1), NONKIN = Math.cos(TAU * 0.15);

  function rng32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const DEF = {
    G: 160, N0: 5000, NMAX: 16000,
    src: 14, sig: 4.5, rate: 210, srcV: 0.2, fDecay: 0.008, fDiff: 0.02,
    eatMax: 0.25, eatFrac: 0.5, basal: 0.012, move: 0.02, neuron: 0.0004,
    vmax: 0.8, turn: 0.35, fric: 0.7,
    Rn: 2.5, r0: 0.7, kRep: 0.3, kAtt: 0.12,
    bite: 0.6, eff: 0.7, attackCost: 0.01, rBite: 1.4,
    Erep: 2.4, birth: 0.15, E0: 1.0, mutK: 1.5, mutS: 0.3, pStruct: 0.05, tagS: 0.012,
    kF: 6.0, kFg: 10.0,
    // mode 'tagnacht': everybody is an opponent. By day the stronger (more energy) takes the bite from the weaker,
    // at night the weaker from the stronger, whoever attacks. Two more senses: strength against the nearest other, day or night.
    // For the controls: night false = the stronger always wins; sense 'ready' = one more sense, strength times day; 'lie' = the strength of another pair
    day: 200, kS: 4, Emax: 4, night: true, sense: 'true',
    mode: 'fressen', h0max: 0, seed: 1
  };

  function World(opt) {
    const c = Object.assign({}, DEF, opt || {});
    this.c = c;
    const G = c.G, N = G * G, M = c.NMAX;
    this.dn = c.mode === 'tagnacht'; this.sun = 1;
    const NI = this.NI = 8 + (this.dn ? (c.sense === 'ready' ? 3 : 2) : 0), ND = this.ND = NO * (NI + 1), NH = this.NH = NI + 1 + NO;
    const GLEN = this.GLEN = NA + ND + HMAX * NH;
    this.reseed(c.seed * 2654435761 + 7919);
    this.F = new Float32Array(N); this.tmp = new Float32Array(N);
    const f64 = () => new Float64Array(M);
    this.x = f64(); this.y = f64(); this.vx = f64(); this.vy = f64(); this.th = f64(); this.E = f64(); this.age = f64();
    this.tag = f64(); this.ct = f64(); this.st = f64();
    this.h = new Uint8Array(M); this.lin = new Int32Array(M); this.rep = new Uint8Array(M);
    this.mark = new Uint8Array(M);   // 1 = carries a planted neuron, 2 = hidden neurons cut; inherited, no effect on the other worlds
    this.stick = new Float32Array(M);
    this.g = new Float32Array(M * GLEN);
    // per-tick sensing
    this.fx = f64(); this.fy = f64(); this.nb = new Float32Array(M); this.kin = new Float32Array(M);
    this.tg = new Int32Array(M); this.tdx = new Float32Array(M); this.tdy = new Float32Array(M); this.td = new Float32Array(M);
    // neighbour grid
    this.nc = Math.max(3, Math.floor(G / c.Rn)); this.cs = G / this.nc;
    this.cnt = new Int32Array(this.nc * this.nc + 1); this.fill = new Int32Array(this.nc * this.nc);
    this.cellOf = new Int32Array(M); this.cellIdx = new Int32Array(M);
    this.inp = new Float64Array(NI); this.acc = new Float64Array(NO); this.out = new Float64Array(NO);
    this.n = 0; this.t = 0; this.births = 0; this.deaths = 0; this.kills = 0; this.lost = 0; this.blocked = 0;
    this.flash = []; // x,y pairs of successful bites since last take
    this.sx = []; this.sy = []; this.sa = [];
    for (let i = 0; i < c.src; i++) { this.sx.push(this.rand() * G); this.sy.push(this.rand() * G); this.sa.push(this.rand() * TAU); }
    const R = Math.ceil(c.sig * 2.5); this.R = R; const k = []; let s = 0;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const w = Math.exp(-(dx * dx + dy * dy) / (2 * c.sig * c.sig)); k.push(w); s += w; }
    this.k = new Float32Array(k.map(w => w / s));
    for (let i = 0; i < 150; i++) { this.inject(); this.diffuse(); }
    for (let i = 0; i < c.N0; i++) {
      const j = this.spawn(this.rand() * G, this.rand() * G, c.E0, i, this.rand(), Math.floor(this.rand() * (c.h0max + 1)));
      const o = j * GLEN, L = NA + ND + this.h[j] * NH;
      for (let q = 0; q < L; q++) this.g[o + q] = this.gauss() * 0.8;
    }
  }
  const P = World.prototype;
  P.reseed = function (s) { this.rand = rng32(s >>> 0); };
  P.gauss = function () { const u = this.rand() || 1e-12, v = this.rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v); };
  P.setTag = function (j, t) { t -= Math.floor(t); this.tag[j] = t; this.ct[j] = Math.cos(TAU * t); this.st[j] = Math.sin(TAU * t); };
  P.spawn = function (x, y, E, lin, tag, h) {
    const G = this.c.G, j = this.n++;
    this.x[j] = ((x % G) + G) % G; this.y[j] = ((y % G) + G) % G; this.vx[j] = 0; this.vy[j] = 0;
    this.th[j] = this.rand() * TAU; this.E[j] = E; this.age[j] = 0; this.lin[j] = lin; this.rep[j] = 0;
    this.h[j] = h; this.stick[j] = 0.5; this.mark[j] = 0; this.setTag(j, tag);
    return j;
  };
  P.kill = function (j) {
    const l = --this.n, GLEN = this.GLEN;
    if (j === l) return;
    const a = ['x', 'y', 'vx', 'vy', 'th', 'E', 'age', 'tag', 'ct', 'st', 'h', 'lin', 'rep', 'stick', 'mark'];
    for (let q = 0; q < a.length; q++) { const A = this[a[q]]; A[j] = A[l]; }
    this.g.copyWithin(j * GLEN, l * GLEN, (l + 1) * GLEN);
  };
  P.inject = function () {
    const c = this.c, G = c.G, R = this.R, k = this.k, F = this.F, per = c.rate / c.src;
    for (let s = 0; s < c.src; s++) {
      this.sa[s] += this.gauss() * 0.08;
      this.sx[s] = (this.sx[s] + Math.cos(this.sa[s]) * c.srcV + G) % G;
      this.sy[s] = (this.sy[s] + Math.sin(this.sa[s]) * c.srcV + G) % G;
      const cx = Math.floor(this.sx[s]), cy = Math.floor(this.sy[s]); let i = 0;
      for (let dy = -R; dy <= R; dy++) {
        const yy = (((cy + dy) % G) + G) % G * G;
        for (let dx = -R; dx <= R; dx++, i++) F[yy + ((((cx + dx) % G) + G) % G)] += per * k[i];
      }
    }
  };
  P.diffuse = function () {
    const c = this.c, G = c.G, A = this.F, T = this.tmp, D = c.fDiff, keep = 1 - c.fDecay;
    for (let y = 0; y < G; y++) {
      const ym = ((y - 1 + G) % G) * G, yp = ((y + 1) % G) * G, yr = y * G;
      for (let x = 0; x < G; x++) {
        const xm = (x - 1 + G) % G, xp = (x + 1) % G, v = A[yr + x];
        T[yr + x] = (v + D * (A[yr + xm] + A[yr + xp] + A[ym + x] + A[yp + x] - 4 * v)) * keep;
      }
    }
    A.set(T);
  };
  P.at = function (x, y) {
    const G = this.c.G; let i = Math.floor(x) % G, j = Math.floor(y) % G;
    if (i < 0) i += G; if (j < 0) j += G;
    return this.F[j * G + i];
  };
  P.grid = function () {
    const nc = this.nc, cs = this.cs, cnt = this.cnt, n = this.n;
    cnt.fill(0);
    for (let i = 0; i < n; i++) {
      let cx = (this.x[i] / cs) | 0, cy = (this.y[i] / cs) | 0;
      if (cx >= nc) cx = nc - 1; if (cy >= nc) cy = nc - 1;
      const k = cy * nc + cx; this.cellOf[i] = k; cnt[k + 1]++;
    }
    for (let k = 0; k < nc * nc; k++) cnt[k + 1] += cnt[k];
    this.fill.set(cnt.subarray(0, nc * nc));
    for (let i = 0; i < n; i++) this.cellIdx[this.fill[this.cellOf[i]]++] = i;
  };
  // forces from the others and what an organism perceives of them
  P.social = function () {
    const c = this.c, G = c.G, half = G / 2, nc = this.nc, Rn = c.Rn, Rn2 = Rn * Rn, r0 = c.r0, n = this.n;
    const x = this.x, y = this.y, ct = this.ct, st = this.st, g = this.g, cnt = this.cnt, idx = this.cellIdx, GLEN = this.GLEN;
    const span = Rn - r0, foe = this.dn ? 2 : NONKIN;
    for (let i = 0; i < n; i++) {
      const xi = x[i], yi = y[i], ci = ct[i], si = st[i], o = i * GLEN;
      const a0 = g[o], a1 = g[o + 1], a2 = g[o + 2], sk = this.stick[i];
      const cell = this.cellOf[i], cx = cell % nc, cy = (cell / nc) | 0;
      let fx = 0, fy = 0, m = 0, ks = 0, best = Rn2, bj = -1, bdx = 0, bdy = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = ((cy + dy + nc) % nc) * nc;
        for (let dx = -1; dx <= 1; dx++) {
          const k = yy + (cx + dx + nc) % nc, e = cnt[k + 1];
          for (let p = cnt[k]; p < e; p++) {
            const j = idx[p]; if (j === i) continue;
            let ddx = x[j] - xi, ddy = y[j] - yi;
            if (ddx > half) ddx -= G; else if (ddx < -half) ddx += G;
            if (ddy > half) ddy -= G; else if (ddy < -half) ddy += G;
            const d2 = ddx * ddx + ddy * ddy;
            if (d2 >= Rn2 || d2 < 1e-10) continue;
            const d = Math.sqrt(d2);
            const cd = ct[j] * ci + st[j] * si, sd = st[j] * ci - ct[j] * si;
            m++; ks += cd;
            let F;
            if (d < r0) F = c.kRep * (d / r0 - 1);
            else {
              let aff = a0 + a1 * cd + a2 * sd; if (aff > 1) aff = 1; else if (aff < -1) aff = -1;
              F = c.kAtt * aff * sk * (1 - Math.abs(2 * d - Rn - r0) / span);
            }
            fx += F * ddx / d; fy += F * ddy / d;
            if (cd < foe && d2 < best) { best = d2; bj = j; bdx = ddx; bdy = ddy; }
          }
        }
      }
      this.fx[i] = fx; this.fy[i] = fy; this.nb[i] = m; this.kin[i] = m ? ks / m : 0;
      this.tg[i] = bj; this.tdx[i] = bdx; this.tdy[i] = bdy; this.td[i] = bj >= 0 ? Math.sqrt(best) : Rn;
    }
  };
  P.think = function (i) {
    const c = this.c, inp = this.inp, acc = this.acc, out = this.out, g = this.g, NI = this.NI;
    const x = this.x[i], y = this.y[i], th = this.th[i], cs = Math.cos(th), sn = Math.sin(th), d = 2;
    inp[0] = Math.tanh(this.at(x, y) * c.kF);
    inp[1] = Math.tanh((this.at(x + cs * d, y + sn * d) - this.at(x - cs * d, y - sn * d)) * c.kFg);
    inp[2] = Math.tanh((this.at(x - sn * d, y + cs * d) - this.at(x + sn * d, y - cs * d)) * c.kFg);
    inp[3] = Math.tanh(this.nb[i] / 8);
    inp[4] = this.kin[i];
    if (this.tg[i] >= 0) { const dd = this.td[i] || 1e-6; inp[5] = (-sn * this.tdx[i] + cs * this.tdy[i]) / dd; inp[6] = 1 - dd / c.Rn; }
    else { inp[5] = 0; inp[6] = 0; }
    inp[7] = 2 * Math.tanh(this.E[i] / c.Erep) - 1;
    if (this.dn) {
      let a = i;
      if (c.sense === 'lie' && this.tg[i] >= 0) { let tries = 0; do a = Math.floor(this.rand() * this.n); while (this.tg[a] < 0 && ++tries < 50); }
      inp[8] = this.tg[a] >= 0 ? Math.tanh(c.kS * (this.E[a] - this.E[this.tg[a]])) : 0;
      inp[9] = this.sun;
      if (c.sense === 'ready') inp[10] = inp[8] * this.sun;
    }
    let o = i * this.GLEN + NA;
    for (let q = 0; q < NO; q++) { let a = 0; for (let k = 0; k < NI; k++) a += g[o++] * inp[k]; acc[q] = a + g[o++]; }
    const hN = this.mark[i] & 2 ? 0 : this.h[i];
    for (let k = 0; k < hN; k++) {
      let a = 0; for (let m = 0; m < NI; m++) a += g[o++] * inp[m];
      const hv = Math.tanh(a + g[o++]);
      for (let q = 0; q < NO; q++) acc[q] += g[o++] * hv;
    }
    for (let q = 0; q < NO; q++) out[q] = Math.tanh(acc[q]);
  };
  P.step = function () {
    const c = this.c, G = c.G, F = this.F, out = this.out, social = c.mode !== 'allein', dn = this.dn, eat = c.mode === 'fressen' || dn;
    if (dn) this.sun = this.t % c.day < c.day / 2 ? 1 : -1;
    this.inject(); this.diffuse();
    if (social) { this.grid(); this.social(); }
    else { this.fx.fill(0, 0, this.n); this.fy.fill(0, 0, this.n); this.nb.fill(0, 0, this.n); this.kin.fill(0, 0, this.n); this.tg.fill(-1, 0, this.n); }
    const vmax = c.vmax, fr = c.fric;
    for (let i = 0; i < this.n; i++) {
      this.think(i);
      const th = (this.th[i] + out[0] * c.turn) % TAU, thrust = (out[1] + 1) * 0.5 * vmax;
      this.stick[i] = (out[2] + 1) * 0.5;
      let vx = this.vx[i] * fr + (1 - fr) * Math.cos(th) * thrust + this.fx[i];
      let vy = this.vy[i] * fr + (1 - fr) * Math.sin(th) * thrust + this.fy[i];
      const sp2 = vx * vx + vy * vy, cap = 1.5 * vmax;
      if (sp2 > cap * cap) { const s = cap / Math.sqrt(sp2); vx *= s; vy *= s; }
      let x = (this.x[i] + vx) % G, y = (this.y[i] + vy) % G; if (x < 0) x += G; if (y < 0) y += G;
      let ix = Math.floor(x), iy = Math.floor(y); if (ix >= G) ix -= G; if (iy >= G) iy -= G;
      const ci = iy * G + ix; let take = F[ci] * c.eatFrac; if (take > c.eatMax) take = c.eatMax; F[ci] -= take;
      let e = this.E[i] + take - c.basal - c.move * (vx * vx + vy * vy) / (vmax * vmax) - c.neuron * this.h[i];
      if (eat && out[3] > 0) {
        e -= c.attackCost;
        const v = this.tg[i];
        if (dn) {
          if (v >= 0 && this.td[i] < c.rBite && this.E[v] > 0) {
            if (e >= this.E[v] === (this.sun > 0 || !c.night)) { const b = Math.min(c.bite, this.E[v]); this.E[v] -= b; e += b * c.eff; this.kills++; }
            else { const b = Math.max(0, Math.min(c.bite, e)); e -= b; this.E[v] = Math.min(c.Emax, this.E[v] + b * c.eff); this.lost++; }
            if (this.flash.length < 4000) this.flash.push(this.x[v], this.y[v]);
          }
        } else if (v >= 0 && this.td[i] < c.rBite && this.E[v] > 0) {
          const guard = this.nb[v] * Math.max(0, this.kin[v]);
          if (this.rand() < 1 / (1 + 0.5 * guard)) {
            const b = Math.min(c.bite, this.E[v]); this.E[v] -= b; e += b * c.eff; this.kills++;
            if (this.flash.length < 4000) this.flash.push(this.x[v], this.y[v]);
          }
        }
      }
      if (dn && e > c.Emax) e = c.Emax;
      this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy; this.th[i] = th; this.E[i] = e; this.age[i] += 1;
      this.rep[i] = out[4] > 0 ? 1 : 0;
    }
    // births
    const n0 = this.n, GLEN = this.GLEN, ND = this.ND, NH = this.NH;
    for (let j = 0; j < n0; j++) {
      if (!this.rep[j] || this.E[j] <= c.Erep) continue;
      if (this.n >= c.NMAX) { this.blocked++; continue; }
      const half = (this.E[j] - c.birth) * 0.5; this.E[j] = half;
      let h = this.h[j];
      if (this.rand() < c.pStruct) h = Math.max(0, Math.min(HMAX, h + (this.rand() < 0.5 ? -1 : 1)));
      const k = this.spawn(this.x[j] + this.gauss() * 0.4, this.y[j] + this.gauss() * 0.4, half, this.lin[j], this.tag[j] + this.gauss() * c.tagS, h);
      this.vx[k] = this.vx[j]; this.vy[k] = this.vy[j]; this.mark[k] = this.mark[j];
      const src = j * GLEN, dst = k * GLEN;
      this.g.copyWithin(dst, src, src + GLEN);
      if (h > this.h[j]) { const b = dst + NA + ND + (h - 1) * NH; for (let q = 0; q < NH; q++) this.g[b + q] = this.gauss() * 0.1; }
      const L = NA + ND + h * NH, pm = c.mutK / L;
      for (let q = 0; q < L; q++) if (this.rand() < pm) this.g[dst + q] += this.gauss() * c.mutS;
      this.births++;
    }
    for (let j = this.n - 1; j >= 0; j--) if (this.E[j] <= 0) { this.kill(j); this.deaths++; }
    this.t++;
  };
  // Plant one neuron in a share of the organisms: with it the weaker one also hunts at night. idle: the same neuron without its outgoing weight
  P.plant = function (share, idle) {
    const r = rng32((this.c.seed * 7001 + 99991) >>> 0), NI = this.NI, g = this.g;
    for (let j = 0; j < this.n; j++) {
      if (r() >= share) continue;
      if (this.h[j] === HMAX) this.h[j]--;
      const o = j * this.GLEN + NA, b = o + this.ND + this.h[j]++ * this.NH;
      g.fill(0, b, b + this.NH); this.mark[j] = 1;
      if (idle) continue;
      g[b + 8] = -3; g[b + 9] = -3; g[b + NI] = -4;           // fires when weaker and at night
      g[b + NI + 1 + 3] = 4; g[o + 3 * (NI + 1) + NI] += 4;   // then bite; the bias evens out its resting value
    }
  };
  // Cut the hidden neurons of a share of the organisms: they cost as before but reach no decision
  P.cut = function (share) { const r = rng32((this.c.seed * 7001 + 99991) >>> 0); for (let j = 0; j < this.n; j++) if (r() < share) this.mark[j] = 2; };
  P.carriers = function () { let k = 0; for (let j = 0; j < this.n; j++) if (this.mark[j]) k++; return k; };
  P.meanH = function () { let s = 0; for (let j = 0; j < this.n; j++) s += this.h[j]; return this.n ? s / this.n : 0; };
  P.hHist = function () { const r = new Array(HMAX + 1).fill(0); for (let j = 0; j < this.n; j++) r[this.h[j]]++; return r; };
  P.lineages = function () {
    const m = this._m || (this._m = new Uint8Array(this.c.N0)); m.fill(0); let k = 0;
    for (let j = 0; j < this.n; j++) { const l = this.lin[j]; if (!m[l]) { m[l] = 1; k++; } }
    return k;
  };
  const api = { World, DEF, NO, HMAX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ALife1 = api;
})(typeof self !== 'undefined' ? self : this);
