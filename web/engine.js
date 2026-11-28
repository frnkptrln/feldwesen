// A small field-mediated ecology. Positions wrap across both edges of the dish.
const COLONY_ANGLES = 4096, COLONY_ANGLE_SCALE = COLONY_ANGLES / (2 * Math.PI);
const COLONY_SIN = Float32Array.from({length: COLONY_ANGLES}, (_, i) => Math.sin(i / COLONY_ANGLE_SCALE));
const COLONY_COS = Float32Array.from({length: COLONY_ANGLES}, (_, i) => Math.cos(i / COLONY_ANGLE_SCALE));
const COLONY_PARAMS = 133; // (10 inputs + bias) × 8 hidden, (8 hidden + bias) × 5 outputs
const COLONY_STATE = ['x','y','angle','energy','age','clade','generation','turn','stride','secrete','split','memory','uid'];
function colonySquash(v) { return v / (1 + Math.abs(v)); }
function colonySeed(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value >>> 0;
  let hash = 2166136261;
  for (const c of String(value)) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return hash >>> 0;
}
class World {
  constructor(seed = 2761, initialPopulation = 8500) {
    this.W = 420; this.H = 250; this.gw = 210; this.gh = 125;
    this.seed = seed; this.rng = colonySeed(seed) || 0x10baed5;
    this.params = COLONY_PARAMS; this.capacity = 18000;
    this.n = 0; this.serial = 0; this.tick = 0; this.births = 0; this.deaths = 0; this.maxGeneration = 0;
    this.hidden = new Float32Array(8);
    this.outputs = new Float32Array(5);
    this.weights = new Float32Array(this.capacity * this.params);
    for (const key of COLONY_STATE) {
      const ArrayType = key === 'clade' ? Uint8Array : ['generation','age','uid'].includes(key) ? Uint32Array : Float32Array;
      this[key] = new ArrayType(this.capacity);
    }
    // Ten positions per live identity, sampled every other step for the microscope.
    this.trailLength = 10; this.trailHead = 0;
    this.trailX = new Float32Array(this.capacity * this.trailLength);
    this.trailY = new Float32Array(this.capacity * this.trailLength);
    const cells = this.gw * this.gh;
    this.food = new Float32Array(cells);
    this.signals = Array.from({length: 4}, () => new Float32Array(cells));
    this.buffers = Array.from({length: 4}, () => new Float32Array(cells));
    this.fertility = new Float32Array(cells);
    this.west = new Int32Array(cells); this.east = new Int32Array(cells);
    this.north = new Int32Array(cells); this.south = new Int32Array(cells);
    const phases = Array.from({length: 6}, () => this.random() * 6.2831853);
    for (let j = 0; j < this.gh; j++) {
      for (let i = 0; i < this.gw; i++) {
        const k = j * this.gw + i, u = i * 2 * Math.PI / this.gw, v = j * 2 * Math.PI / this.gh;
        this.west[k] = j*this.gw + (i+this.gw-1)%this.gw;
        this.east[k] = j*this.gw + (i+1)%this.gw;
        this.north[k] = (j+this.gh-1)%this.gh*this.gw+i;
        this.south[k] = (j+1)%this.gh*this.gw+i;
        const landscape = (Math.sin(2*u+v+phases[0]) + Math.cos(u-2*v+phases[1]) +
          0.6*Math.sin(3*u-2*v+phases[2]) + 0.4*Math.cos(4*u+3*v+phases[3])) / 3;
        this.fertility[k] = 0.031 + 0.0185 * landscape;
        this.food[k] = 0.63 + 0.32 * landscape;
      }
    }
    this.initialize(Math.max(0, Math.min(this.capacity, Math.floor(initialPopulation))));
  }

  random() {
    let u = this.rng;
    u ^= u << 13; u ^= u >>> 17; u ^= u << 5;
    this.rng = u >>> 0;
    return this.rng / 4294967296;
  }

  // Founders inherit a chemotactic reflex common to each clade. Every
  // founder has independently perturbed weights. Selection acts on descendants.
  founderTemplate(clade) {
    const a = Float32Array.from({length: this.params}, () => (this.random() - .5) * .32);
    a[0] += 3.8;                 // difference across left and right signal receptors
    a[11 + 2] += 3.2;            // difference in a different chemical channel
    a[22 + 3] += 3.6;            // difference in nutrients
    a[33 + 1] += 2.0;            // forward probe vs. side probes
    a[44 + 6] += 2.8;            // energy reserve
    a[55 + 4] += 2.6;            // local trail concentration
    a[66 + 7] += 2.0;            // local nutrients
    a[77 + 8] += 1.7; a[77 + 9] += .8; // recurrent state and previous turn
    a[88] += 3.25; a[89] += clade % 3 === 0 ? .85 : -1.5;
    a[90] += clade % 2 ? 1.45 : .9; a[95] += .45;
    a[97 + 5] -= .8; a[97 + 3] += .65;  // slow down on dense trails
    a[106 + 4] += .7; a[106 + 5] -= 1.05;
    a[115 + 4] += 2.4; a[115 + 6] += .6;
    a[124 + 7] += 1.9; a[124] += 1.5;
    return a;
  }

  initialize(n) {
    const templates = Array.from({length: 8}, (_, c) => this.founderTemplate(c));
    const pools = [];
    for (let j = 0; j < 4; j++) for (let i = 0; i < 7; i++) {
      pools.push({
        x: (i + .12 + .76 * this.random()) * this.W / 7,
        y: (j + .12 + .76 * this.random()) * this.H / 4,
        angle: 2*Math.PI*this.random(), width: 8+this.random()*17, height: 5+this.random()*15,
        clade: (i * 3 + j * 5 + (this.rng & 1)) & 7
      });
    }
    this.n = n;
    for (let i = 0; i < n; i++) {
      const pool = pools[(this.random()*pools.length)|0], isWanderer = this.random() < .16;
      const spread = Math.sqrt(this.random()), theta = this.random()*2*Math.PI;
      const dx = Math.cos(theta)*spread*pool.width, dy = Math.sin(theta)*spread*pool.height;
      this.x[i] = isWanderer ? this.random()*this.W : (pool.x+dx*Math.cos(pool.angle)-dy*Math.sin(pool.angle)+this.W)%this.W;
      this.y[i] = isWanderer ? this.random()*this.H : (pool.y+dx*Math.sin(pool.angle)+dy*Math.cos(pool.angle)+this.H)%this.H;
      this.resetTrail(i);
      this.angle[i] = isWanderer ? theta : pool.angle + (this.random()-.5)*2.2;
      const group = isWanderer || this.random()<.12 ? (this.random()*8)|0 : pool.clade;
      this.uid[i] = ++this.serial;
      this.clade[i] = group;
      this.energy[i] = .39 + this.random()*.91; this.age[i] = (this.random()*185)|0;
      this.stride[i] = .56; this.secrete[i] = .10; this.split[i] = 1.42;
      for (let p = 0, base = i*this.params; p < this.params; p++)
        this.weights[base+p] = templates[group][p] + (this.random()-.5)*.55;
      const k = this.index(this.x[i],this.y[i]), trail = this.signals[group&3];
      trail[k] += .08*(1-trail[k]);
    }
  }

  resetTrail(i) {
    const start = i*this.trailLength;
    this.trailX.fill(this.x[i],start,start+this.trailLength);
    this.trailY.fill(this.y[i],start,start+this.trailLength);
  }

  recordTrails() {
    this.trailHead=(this.trailHead+1)%this.trailLength;
    for(let i=0,p=this.trailHead; i<this.n; i++,p+=this.trailLength) {
      this.trailX[p]=this.x[i];
      this.trailY[p]=this.y[i];
    }
  }

  index(x,y) {
    let i = Math.floor(x*.5), j = Math.floor(y*.5);
    if (i<0) i += this.gw; else if (i>=this.gw) i -= this.gw;
    if (j<0) j += this.gh; else if (j>=this.gh) j -= this.gh;
    return j*this.gw+i;
  }

  updateField() {
    const west = this.west, east = this.east, north = this.north, south = this.south;
    for (let channel=0; channel<4; channel++) {
      const a = this.signals[channel], b = this.buffers[channel];
      for (let k=0; k<a.length; k++)
        b[k] = .649*a[k] + .082*(a[west[k]]+a[east[k]]+a[north[k]]+a[south[k]]);
      this.signals[channel] = b; this.buffers[channel] = a;
    }
    const food = this.food, rate = this.fertility;
    for (let k=0; k<food.length; k++) food[k] += (1-food[k])*rate[k];
  }

  perceive(i, center, direction, group) {
    const x = this.x[i], y = this.y[i], see = 5.3 + (group % 4)*1.15;
    const offset = 385 + (group & 1)*56;
    const right = (direction + offset) & 4095, left = (direction - offset) & 4095;
    const ri = this.index(x + see*COLONY_COS[right], y + see*COLONY_SIN[right]);
    const li = this.index(x + see*COLONY_COS[left], y + see*COLONY_SIN[left]);
    const fi = this.index(x + see*COLONY_COS[direction], y + see*COLONY_SIN[direction]);
    const own = this.signals[group & 3], other = this.signals[(group + 1 + (group >> 2)) & 3];
    const sl = own[li], sr = own[ri], sf = own[fi], ol = other[li], or = other[ri];
    const fl = this.food[li], fr = this.food[ri];
    const a0=(sr-sl)/(.065+sr+sl), a1=(2*sf-sl-sr)/(.12+2*sf+sl+sr);
    const a2=(or-ol)/(.105+or+ol), a3=(fr-fl)/(.1+fr+fl);
    const a4=own[center]*2-.55, a5=other[center]*2-.5;
    const a6=this.energy[i]-.7, a7=this.food[center]*2-1, a8=this.memory[i], a9=this.turn[i];
    const w=this.weights, h=this.hidden, out=this.outputs;
    let p=i*this.params;
    for (let k=0; k<8; k++,p+=11) {
      h[k]=colonySquash(w[p]*a0+w[p+1]*a1+w[p+2]*a2+w[p+3]*a3+w[p+4]*a4+
        w[p+5]*a5+w[p+6]*a6+w[p+7]*a7+w[p+8]*a8+w[p+9]*a9+w[p+10]);
    }
    for (let k=0; k<5; k++,p+=9) {
      out[k]=colonySquash(w[p]*h[0]+w[p+1]*h[1]+w[p+2]*h[2]+w[p+3]*h[3]+w[p+4]*h[4]+
        w[p+5]*h[5]+w[p+6]*h[6]+w[p+7]*h[7]+w[p+8]);
    }
    this.turn[i]=.72*out[0];
    this.stride[i]=.68+.49*out[1];
    this.secrete[i]=.12+.10*out[2];
    this.split[i]=1.50-.33*out[3];
    this.memory[i]=out[4];
  }

  offspring(parent) {
    const i = this.n++;
    this.uid[i] = ++this.serial;
    this.clade[i]=this.clade[parent]; this.generation[i]=this.generation[parent]+1;
    if (this.generation[i]>this.maxGeneration) this.maxGeneration=this.generation[i];
    this.age[i]=0; this.energy[i]=this.energy[parent]*.45;
    this.energy[parent]-=this.energy[i]+.035;
    this.angle[i]=this.angle[parent]+(this.random()-.5)*2.5;
    const d=Math.floor(this.angle[i]*COLONY_ANGLE_SCALE)&4095;
    this.x[i]=(this.x[parent]+1.1*COLONY_COS[d]+this.W)%this.W;
    this.y[i]=(this.y[parent]+1.1*COLONY_SIN[d]+this.H)%this.H;
    this.resetTrail(i);
    this.turn[i]=this.turn[parent]; this.stride[i]=this.stride[parent]; this.secrete[i]=this.secrete[parent];
    this.split[i]=this.split[parent]; this.memory[i]=this.memory[parent];
    const start=parent*this.params, dest=i*this.params;
    this.weights.copyWithin(dest,start,start+this.params);
    // At least one mutation per birth, with further independent loci.
    const changes = 1 + ((this.random()*5)|0);
    for (let k=0;k<changes;k++) {
      const p=dest+((this.random()*this.params)|0);
      this.weights[p]=Math.max(-7,Math.min(7,this.weights[p]+(this.random()-.5)*.47));
    }
    this.births++;
  }

  remove(i) {
    const tail=--this.n;
    if (tail!==i) {
      for (const key of COLONY_STATE) this[key][i]=this[key][tail];
      this.weights.copyWithin(i*this.params,tail*this.params,(tail+1)*this.params);
      const start=tail*this.trailLength, end=start+this.trailLength;
      this.trailX.copyWithin(i*this.trailLength,start,end);
      this.trailY.copyWithin(i*this.trailLength,start,end);
    }
    this.deaths++;
  }

  step() {
    this.tick++; this.updateField();
    // Reverse iteration ensures a newborn or a swapped-in survivor is never updated twice.
    for (let i=this.n-1;i>=0;i--) {
      let d=Math.floor(this.angle[i]*COLONY_ANGLE_SCALE)&4095;
      const group=this.clade[i], current=this.index(this.x[i],this.y[i]);
      if (((this.tick+i)&1)===0) this.perceive(i,current,d,group);
      let a=this.angle[i]+this.turn[i]+(this.random()-.5)*.17;
      if (a>Math.PI) a-=2*Math.PI; else if (a<-Math.PI) a+=2*Math.PI;
      this.angle[i]=a; d=Math.floor(a*COLONY_ANGLE_SCALE)&4095;
      let x=this.x[i]+this.stride[i]*COLONY_COS[d], y=this.y[i]+this.stride[i]*COLONY_SIN[d];
      if(x<0)x+=this.W; else if(x>=this.W)x-=this.W;
      if(y<0)y+=this.H; else if(y>=this.H)y-=this.H;
      this.x[i]=x; this.y[i]=y;
      const k=this.index(x,y), chemical=this.signals[group&3], write=this.secrete[i], age=++this.age[i];
      const meal=.042*this.food[k];
      this.food[k]-=meal; chemical[k]+=write*(1-chemical[k]);
      this.energy[i]+=.84*meal - .0107 - .003*this.stride[i] - .017*write - Math.max(0,age-300)*.00014;
      if (this.energy[i]<=.025) this.remove(i);
      else if (this.energy[i]>this.split[i] && age>24 && this.n<this.capacity) this.offspring(i);
    }
    if ((this.tick & 1)===0) this.recordTrails();
  }

  distance2(x1,y1,x2,y2) {
    let dx=Math.abs(x1-x2),dy=Math.abs(y1-y2);
    dx=Math.min(dx,this.W-dx); dy=Math.min(dy,this.H-dy);
    return dx*dx+dy*dy;
  }

  countIn(x,y,r) {
    let count=0;
    for(let i=0;i<this.n;i++) if (this.distance2(this.x[i],this.y[i],x,y)<=r*r) count++;
    return count;
  }

  visitDisc(x,y,r,fn) {
    for(let j=0;j<this.gh;j++) for(let i=0;i<this.gw;i++) {
      const d=this.distance2(2*i+1,2*j+1,x,y);
      if(d<=r*r) fn(j*this.gw+i,Math.sqrt(d)/Math.max(r,.0001));
    }
  }

  cut(x,y,r,clearSignals=false) {
    const before=this.n;
    for(let i=this.n-1;i>=0;i--) if(this.distance2(this.x[i],this.y[i],x,y)<=r*r) this.remove(i);
    if(clearSignals) this.visitDisc(x,y,r,k=>{for(const trail of this.signals) trail[k]=0;});
    return before-this.n;
  }

  feed(x,y,r=15) {
    this.visitDisc(x,y,r,(k,f)=>{this.food[k]+= (1-this.food[k]) * (1-f*f);});
  }

  clone() {
    const copy=Object.create(World.prototype);
    for(const key of Object.keys(this)) {
      const v=this[key];
      if(ArrayBuffer.isView(v)) copy[key]=v.slice();
      else if(Array.isArray(v)) copy[key]=v.map(a=>a.slice());
      else copy[key]=v;
    }
    return copy;
  }
}
