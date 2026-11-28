// Four field channels correspond to pairs of clades.
const CULTURE_COLORS = [
  [28, 224, 160], [255, 123, 49], [160, 137, 251], [251, 88, 118],
  [174, 229, 66], [248, 197, 72], [97, 199, 239], [238, 159, 205]
];

const FLUOR_DYES = [
  [49, 222, 188], [249, 132, 69], [118, 195, 226], [238, 112, 149],
  [143, 226, 159], [249, 200, 115], [170, 148, 229], [219, 157, 187]
];

class CultureView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', {alpha: false});
    this.fieldCanvas = document.createElement('canvas');
    this.fieldCtx = this.fieldCanvas.getContext('2d', {alpha: false});
    this.W = 420;
    this.H = 250;
    this.stampScale = 0;
    this.cameraX = this.W / 2;
    this.cameraY = this.H / 2;
    this.zoom = 1;
    this.visibleW = this.W;
    this.visibleH = this.H;
    this.hues = this.makeColorTable();
  }

  static get colors() { return CULTURE_COLORS; }

  // Coordinates are continuous world units. This applies the same independent
  // x/y scales as draw(), including in a narrow comparison pane.
  toWorld(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = this.cameraX + ((clientX - rect.left) / (rect.width || 1) - 0.5) * this.visibleW;
    const y = this.cameraY + ((clientY - rect.top) / (rect.height || 1) - 0.5) * this.visibleH;
    return {x: (x % this.W + this.W) % this.W, y: (y % this.H + this.H) % this.H};
  }

  makeColorTable() {
    const table = new Uint32Array(CULTURE_COLORS.length * 256);
    for (let c = 0; c < CULTURE_COLORS.length; c++) {
      const [r, g, b] = CULTURE_COLORS[c];
      for (let level = 0; level < 256; level++) {
        const a = level / 255;
        const pearl = 0.48 * Math.pow(a, 5);
        const red = Math.round((r + (255 - r) * pearl) * a);
        const green = Math.round((g + (255 - g) * pearl) * a);
        const blue = Math.round((b + (255 - b) * pearl) * a);
        table[c * 256 + level] = red | (green << 8) | (blue << 16);
      }
    }
    return table;
  }

  resize(world, mode) {
    const rect = this.canvas.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return false;
    const ratio = Math.min(window.devicePixelRatio || 1, 1.75, Math.sqrt(1500000 / (rect.width * rect.height)));
    const width = Math.max(1, Math.round(rect.width * ratio));
    const height = Math.max(1, Math.round(rect.height * ratio));
    this.W = world.W;
    this.H = world.H;
    if (!this.pixelRatio || this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.pixelRatio = ratio;
      this.stampScale = 0;
    }
    if (!this.fieldImage || this.fieldCanvas.width !== world.gw || this.fieldCanvas.height !== world.gh) {
      this.fieldCanvas.width = world.gw;
      this.fieldCanvas.height = world.gh;
      this.fieldImage = this.fieldCtx.createImageData(world.gw, world.gh);
      this.fieldPixels = new Uint32Array(this.fieldImage.data.buffer);
    }
    // Zoomed observation panes crop the world at a single physical scale.
    const closeScale = Math.max(width / world.W, height / world.H) * this.zoom;
    this.visibleW = this.zoom === 1 ? world.W : width / closeScale;
    this.visibleH = this.zoom === 1 ? world.H : height / closeScale;
    const scale = Math.sqrt(width / this.visibleW * height / this.visibleH);
    if (mode !== 'fluor' && (!this.stampScale || Math.abs(scale - this.stampScale) > 0.05)) this.makeAtlas(scale);
    return true;
  }

  // Field illumination is reconstructed from the four diffusing channels.
  // The directional term makes steep concentration fronts catch oblique light.
  fluorescenceField(world) {
    const [s0,s1,s2,s3]=world.signals, output=this.fieldPixels;
    if (!this.fieldMass || this.fieldMass.length !== output.length)
      this.fieldMass=new Float32Array(output.length);
    const mass=this.fieldMass;
    for (let k=0;k<output.length;k++) mass[k]=s0[k]+s1[k]+s2[k]+s3[k];
    const west=world.west, north=world.north, east=world.east, south=world.south;
    for(let k=0;k<output.length;k++){
      const a=s0[k]*s0[k], b=s1[k]*s1[k], c=s2[k]*s2[k], d=s3[k]*s3[k];
      const dye=a+b+c+d, density=mass[k];
      const slope=(mass[west[k]]-mass[east[k]])*.83+(mass[north[k]]-mass[south[k]])*.47;
      const crest=Math.max(0,slope), strongest=Math.max(s0[k],s1[k],s2[k],s3[k]);
      const exposure=(.19+.42*strongest+.64*crest)/(dye+.16);
      const neutral=Math.min(14,Math.max(0,(crest-.065)*49))*density;
      const r=2.5 + (22*a+190*b+54*c+142*d)*exposure + neutral;
      const g=6.0 + (141*a+72*b+101*c+40*d)*exposure + neutral*1.1;
      const blue=12.0 + (133*a+33*b+150*c+87*d)*exposure + neutral*1.06;
      output[k]=0xff000000 | (Math.min(240,blue)<<16) | (Math.min(240,g)<<8) | Math.min(240,r);
    }
    this.fieldCtx.putImageData(this.fieldImage,0,0);
  }

  smoothField(world) {
    // A separable reconstruction rounds the original grid transitions at
    // high magnification. Both filters wrap with the culture.
    const w=world.gw,h=world.gh,ow=2*w,oh=2*h;
    if(!this.smoothCanvas||this.smoothCanvas.width!==ow||this.smoothCanvas.height!==oh){
      this.smoothCanvas=document.createElement('canvas');
      this.smoothCanvas.width=ow;this.smoothCanvas.height=oh;
      this.smoothCtx=this.smoothCanvas.getContext('2d',{alpha:false});
      this.smoothImage=this.smoothCtx.createImageData(ow,oh);
      this.smoothRow=new Uint8ClampedArray(ow*h*4);
    }
    const src=this.fieldImage.data, row=this.smoothRow, out=this.smoothImage.data;
    const west=world.west,east=world.east;
    for(let i=0;i<w*h;i++){
      const a=4*west[i],b=4*i,c=4*east[i],p=8*i;
      for(let k=0;k<3;k++){
        const middle=src[b+k]*.613;
        row[p+k]=src[a+k]*.317+middle+src[c+k]*.070;
        row[p+4+k]=src[a+k]*.070+middle+src[c+k]*.317;
      }
    }
    const stride=4*ow;
    for(let y=0;y<h;y++){
      const a=(y>0?y-1:h-1)*stride, b=y*stride, c=(y+1<h?y+1:0)*stride;
      for(let x=0;x<stride;x+=4){
        const p=b*2+x;
        for(let k=0;k<3;k++){
          const up=row[a+x+k],middle=row[b+x+k]*.613,down=row[c+x+k];
          out[p+k]=up*.317+middle+down*.070;
          out[p+stride+k]=up*.070+middle+down*.317;
        }
        out[p+3]=out[p+stride+3]=255;
      }
    }
    this.smoothCtx.putImageData(this.smoothImage,0,0);
    return this.smoothCanvas;
  }

  // Unit portraits contain a membrane, a dark translucent interior and dyed
  // granules. The geometry is a visual encoding of clade, heading and energy.
  makeFluorAtlas() {
    const side=80, variants=4, columns=12, tileCount=8*variants*3;
    const master=document.createElement('canvas');
    master.width=side*columns;master.height=side*Math.ceil(tileCount/columns);
    const mc=master.getContext('2d'), image=mc.createImageData(master.width,master.height);
    const out=image.data, ivory=[255,250,222];
    // Longitudinal curvature, width, pointedness and waist differ among lineages.
    const profiles=[
      [.78,.30,-.16,2.08,.10,.16],[.79,.25,.04,1.68,.21,.02],
      [.68,.40,.12,2.65,-.22,.01],[.67,.37,-.16,2.15,.13,.31],
      [.58,.43,.016,2.75,.03,.19],[.82,.25,.15,1.92,-.11,.07],
      [.65,.37,-.06,1.78,-.35,.06],[.63,.43,.10,2.46,.18,.25]
    ];
    for(let c=0;c<8;c++)for(let form=0;form<variants;form++){
      const [length,width,bend,p,taper,waist]=profiles[c],dye=FLUOR_DYES[c];
      const ph=c*.88+form*1.52, le=length*(.96+form*.026);
      for(let py=0;py<side;py++)for(let px=0;px<side;px++){
        const x=(px+.5-side/2)/(side/2), y=(py+.5-side/2)/(side/2),u=x/le;
        const line=bend*(u*u-.49)+.022*Math.sin(4*u+ph);
        const thickness=width*(1+taper*u)*(1-waist*Math.exp(-((u-.09)**2)*12));
        const v=(y-line)/Math.max(.09,thickness);
        const d=(Math.abs(u)**p+Math.abs(v)**p)**(1/p);
        if(d>1.75)continue;
        const inside=Math.min(1,Math.max(0,(1.035-d)*18));
        const contour=d+.016*Math.sin(6*u-3*v+ph);
        const wall=Math.exp(-((contour-.915)**2)*227);
        const innerWall=Math.exp(-((contour-.739-.02*Math.cos(7*u))**2)*243);
        const halo=Math.exp(-d*d*1.8);
        const near=Math.max(0,Math.min(1,.5-.16*u-.46*v));
        const central=v-.22*Math.sin(5.9*u+ph)-.085*Math.sin(11.5*u+ph*.45);
        const envelope=Math.exp(-((u+.07)**2*4.1+central*central*5.1));
        const a=Math.exp(-((u+.03)**2*4.1+(central-.10*Math.sin(8*u+ph)-.06)**2*92));
        const b=Math.exp(-((u-.045)**2*5.5+(central+.13+.13*Math.sin(6.3*u+ph))**2*86));
        const lobes=.37+.63*(.5+.5*Math.cos(12*u+4*v+ph));
        const chromatin=envelope*.28+lobes*(.74*a+.50*b);
        const rib=Math.pow(Math.max(0,Math.cos(24*u+4.3*v+ph)),5)*
                   Math.exp(-((Math.abs(v)-.47)**2*17+u*u*2.5));
        const pole=Math.exp(-((u-.57)**2*92+(v+.17)**2*20));
        const glint=wall*Math.exp(-((u+.27)**2*13+(v+.76)**2*9));
        const shadow=Math.min(1,Math.max(0,1-d*.68+.18*near));
        for(let e=0;e<3;e++){
          const tile=(c*variants+form)*3+e;
          const k=4*((Math.floor(tile/columns)*side+py)*master.width+(tile%columns)*side+px);
          const level=.79+.125*e;
          const cytoplasm=.22+.27*shadow+.14*envelope;
          const emission=(cytoplasm+wall*(.43+near*.5)+innerWall*.18+
                           chromatin*.32+rib*(.10+.081*e)+pole*.24)*level;
          const pale=Math.min(.88,(.45*chromatin+.28*pole+.47*glint+.13*wall*near)*level);
          const alpha=Math.min(.98,inside*(.62+.15*shadow+.13*wall+.13*chromatin)+.31*halo);
          for(let ch=0;ch<3;ch++){
            const lum=inside*Math.min(1.22,emission)+(1-inside)*.70;
            out[k+ch]=dye[ch]*lum*(1-pale)+ivory[ch]*pale;
          }
          out[k+3]=Math.round(255*alpha);
        }
      }
    }
    mc.putImageData(image,0,0);
    this.cellMaster=master;this.masterSide=side;this.masterCols=columns;
    // Small sprites can use an orientation atlas. Larger cells use the master
    // directly, rotated by the organism's continuous heading.
    const lowSide=24, lowCols=64, dirCount=16;
    const atlas=document.createElement('canvas');
    atlas.width=lowSide*lowCols;atlas.height=lowSide*Math.ceil(tileCount*dirCount/lowCols);
    const ctx=atlas.getContext('2d');
    for(let tile=0;tile<tileCount;tile++)for(let d=0;d<dirCount;d++){
      const index=tile*dirCount+d;
      const x=index%lowCols*lowSide, y=Math.floor(index/lowCols)*lowSide;
      ctx.save();ctx.beginPath();ctx.rect(x,y,lowSide,lowSide);ctx.clip();
      ctx.translate(x+lowSide/2,y+lowSide/2);ctx.rotate(d*2*Math.PI/dirCount);
      ctx.drawImage(master,tile%columns*side,Math.floor(tile/columns)*side,side,side,-lowSide/2,-lowSide/2,lowSide,lowSide);
      ctx.restore();
    }
    this.fluorAtlas=atlas;this.fluorTileSide=lowSide;
    this.birthGlow=document.createElement('canvas');
    this.birthGlow.width=this.birthGlow.height=48;
    const light=this.birthGlow.getContext('2d');
    const grad=light.createRadialGradient(24,24,0,24,24,24);
    grad.addColorStop(0,'rgba(255,250,209,.64)');
    grad.addColorStop(.19,'rgba(229,246,205,.28)');
    grad.addColorStop(.54,'rgba(136,221,218,.08)');
    grad.addColorStop(1,'rgba(83,198,210,0)');
    light.fillStyle=grad;light.fillRect(0,0,48,48);
  }

  fluorescenceTrails(world,sx,sy,ox,oy) {
    const hx=world.trailX,hy=world.trailY,len=world.trailLength;
    if(!hx || !hy || !len)return;
    const ctx=this.ctx, width=this.canvas.width,height=this.canvas.height;
    const tw=world.W*sx,th=world.H*sy;
    const scale=Math.sqrt(sx*sy), wide=this.visibleW>world.W*.84;
    const paths=Array.from({length:4},()=>Array.from({length:8},()=>new Path2D()));
    const xs=new Float32Array(len+1),ys=new Float32Array(len+1);
    // At low magnification adjacent paths almost coincide. A deterministic
    // subsample preserves continuous motion while letting separate streams read.
    const overview=this.zoom<1.7;
    const newest=world.trailHead, margin=sx*17,marginY=sy*17;
    for(let i=0;i<world.n;i++){
      if(overview && (world.uid[i]&1))continue;
      let x=ox+world.x[i]*sx,y=oy+world.y[i]*sy;
      if(x<(width-tw)/2)x+=tw;else if(x>=(width+tw)/2)x-=tw;
      if(y<(height-th)/2)y+=th;else if(y>=(height+th)/2)y-=th;
      if(x< -margin||x>width+margin||y< -marginY||y>height+marginY)continue;
      xs[0]=x;ys[0]=y;
      let wx=world.x[i],wy=world.y[i],sample=newest,points=0;
      const base=i*len;
      for(let k=0;k<len;k++){
        const nextX=hx[base+sample],nextY=hy[base+sample];
        let dx=nextX-wx,dy=nextY-wy;
        if(dx>world.W/2)dx-=world.W;else if(dx< -world.W/2)dx+=world.W;
        if(dy>world.H/2)dy-=world.H;else if(dy< -world.H/2)dy+=world.H;
        x+=dx*sx;y+=dy*sy;
        if(Math.abs(x-xs[points])+Math.abs(y-ys[points])>.025){
          points++;xs[points]=x;ys[points]=y;
        }
        wx=nextX;wy=nextY;if(--sample<0)sample=len-1;
      }
      if(!points)continue;
      const dye=world.clade[i]&7;
      const dx=wide?(xs[0]<margin?tw:xs[0]>width-margin?-tw:0):0;
      const dy=wide?(ys[0]<marginY?th:ys[0]>height-marginY?-th:0):0;
      for(let cy=0;cy<=(dy?1:0);cy++)for(let cx=0;cx<=(dx?1:0);cx++){
        const offX=cx*dx,offY=cy*dy;
        let prevBand=-1;
        for(let j=0;j<points;j++){
          const band=Math.min(3,Math.floor(j*4/points)),path=paths[band][dye];
          if(band!==prevBand)path.moveTo(xs[j]+offX,ys[j]+offY);
          const i0=Math.max(0,j-1),i3=Math.min(points,j+2);
          // Catmull–Rom interpolation goes through each measured position.
          if(overview)path.lineTo(xs[j+1]+offX,ys[j+1]+offY);
          else path.bezierCurveTo(xs[j]+(xs[j+1]-xs[i0])/6+offX,ys[j]+(ys[j+1]-ys[i0])/6+offY,
                    xs[j+1]-(xs[i3]-xs[j])/6+offX,ys[j+1]-(ys[i3]-ys[j])/6+offY,
                    xs[j+1]+offX,ys[j+1]+offY);
          prevBand=band;
        }
      }
    }
    ctx.save();
    ctx.lineJoin='round';ctx.lineCap='round';ctx.globalCompositeOperation='lighter';
    const alpha=[.83,.53,.28,.095], line=[.135,.105,.077,.052];
    for(let c=0;c<8;c++){
      ctx.strokeStyle='rgb('+FLUOR_DYES[c].join(',')+')';
      for(let band=3;band>=0;band--){
        ctx.globalAlpha=alpha[band]*.16;ctx.lineWidth=Math.max(.66,scale*line[band]*3.7);ctx.stroke(paths[band][c]);
        ctx.globalAlpha=alpha[band];ctx.lineWidth=Math.max(.34,scale*line[band]);ctx.stroke(paths[band][c]);
      }
    }
    ctx.restore();
  }

  fluorescenceCells(world,sx,sy,ox,oy) {
    if(!this.fluorAtlas)this.makeFluorAtlas();
    const ctx=this.ctx, side=this.fluorTileSide, width=this.canvas.width,height=this.canvas.height;
    const tw=world.W*sx,th=world.H*sy,scale=Math.sqrt(sx*sy), atlas=this.fluorAtlas;
    ctx.globalCompositeOperation='source-over';ctx.imageSmoothingEnabled=true;
    for(let i=0;i<world.n;i++){
      let x=ox+world.x[i]*sx,y=oy+world.y[i]*sy;
      if(x<(width-tw)/2)x+=tw;else if(x>=(width+tw)/2)x-=tw;
      if(y<(height-th)/2)y+=th;else if(y>=(height+th)/2)y-=th;
      const e=world.energy[i], size=Math.max(2,scale*(2.95+.95*Math.min(e,1.65)));
      if(x< -size || x>width+size||y< -size||y>height+size)continue;
      const light=e<.54?0:(e>1.01?2:1);
      // An inherited weight gives individuals within each clade stable visual variation.
      const gene=world.weights[i*world.params+84];
      const form=Math.min(3,Math.max(0,Math.floor(2+5.8*gene)));
      const portrait=((world.clade[i]*4+form)*3+light);
      if(this.zoom>=3){
        const theta=world.angle[i],cs=Math.cos(theta),sn=Math.sin(theta),ms=this.masterSide;
        ctx.setTransform(cs,sn,-sn,cs,x,y);
        ctx.drawImage(this.cellMaster,portrait%this.masterCols*ms,Math.floor(portrait/this.masterCols)*ms,
                      ms,ms,-size/2,-size/2,size,size);
        ctx.setTransform(1,0,0,1,0,0);
      }else{
        const tile=portrait*16+(Math.floor(world.angle[i]*(8/Math.PI)+.5)&15);
        const srcX=(tile%64)*side,srcY=Math.floor(tile/64)*side;
        const left=x-size*.5, top=y-size*.5;
        ctx.drawImage(atlas,srcX,srcY,side,side,left,top,size,size);
        if(this.zoom===1){
          const dx=left<0?tw:(left+size>width?-tw:0);
          const dy=top<0?th:(top+size>height?-th:0);
          if(dx)ctx.drawImage(atlas,srcX,srcY,side,side,left+dx,top,size,size);
          if(dy)ctx.drawImage(atlas,srcX,srcY,side,side,left,top+dy,size,size);
          if(dx&&dy)ctx.drawImage(atlas,srcX,srcY,side,side,left+dx,top+dy,size,size);
        }
      }
      if(world.age[i]<9 && world.generation[i]>0){
        const glow=size*(2.2+world.age[i]*.12);
        ctx.globalAlpha=(9-world.age[i])*.093;
        ctx.drawImage(this.birthGlow,x-glow/2,y-glow/2,glow,glow);
        ctx.globalAlpha=1;
      }
    }
    // The objective falloff has a fixed position on the image plane.
    if(!this.vignette || this.vignetteWidth!==width || this.vignetteHeight!==height){
      const reach=Math.hypot(width,height)*.5;
      this.vignette=ctx.createRadialGradient(width*.5,height*.5,reach*.40,width*.5,height*.5,reach);
      this.vignette.addColorStop(0,'rgba(0,4,12,0)');
      this.vignette.addColorStop(.76,'rgba(0,4,12,.055)');
      this.vignette.addColorStop(1,'rgba(0,3,10,.22)');
      this.vignetteWidth=width;this.vignetteHeight=height;
    }
    ctx.fillStyle=this.vignette;ctx.fillRect(0,0,width,height);
  }

  // Rasterize oriented, subpixel-sampled organisms into one atlas. A frame
  // then needs one native additive sprite draw per visible organism.
  makeAtlas(scale) {
    this.stampScale = scale;
    // At high magnification let Canvas enlarge the existing cell portrait.
    // This preserves its physical size without a large atlas allocation.
    const atlasScale = Math.min(scale, 7);
    this.stampMagnification = scale / atlasScale;
    const spreadFor = size => Math.max(0.54, atlasScale * (0.245 + 0.063 * size));
    const extent = Math.ceil(2.62 * spreadFor(2) * 1.44 + 1);
    const side = 2 * extent + 1;
    const columns = 64, tiles = 3 * 8 * 4 * 8 * 4;
    const atlas = document.createElement('canvas');
    atlas.width = columns * side;
    atlas.height = Math.ceil(tiles / columns) * side;
    const ctx = atlas.getContext('2d');
    const image = ctx.createImageData(atlas.width, atlas.height);
    const pixels = new Uint32Array(image.data.buffer);
    const brightness = [0.38, 0.8, 0.98, 1.12];
    for (let size = 0; size < 3; size++) {
      const spread = spreadFor(size), long = spread * 1.44, short = spread * 0.9;
      for (let dir = 0; dir < 8; dir++) {
        const heading = dir * Math.PI / 4, cos = Math.cos(heading), sin = Math.sin(heading);
        for (let phase = 0; phase < 4; phase++) {
          const cx = (phase & 1) * 0.5 + 0.25, cy = (phase >> 1) * 0.5 + 0.25;
          const shape = (size * 8 + dir) * 4 + phase;
          for (let dy = -extent; dy <= extent; dy++) {
            for (let dx = -extent; dx <= extent; dx++) {
              const x = dx + 0.5 - cx, y = dy + 0.5 - cy;
              const u = (x * cos + y * sin) / long, v = (-x * sin + y * cos) / short;
              const d = u * u + v * v;
              const shine = Math.exp(-((u - 0.29) ** 2 + (v + 0.15) ** 2) * 2);
              const power = Math.min(255, Math.round(194 * Math.exp(-d * 0.87) + 24 * Math.exp(-d * 0.22) + 42 * shine));
              if (power < 3) continue;
              for (let color = 0; color < 8; color++) {
                for (let light = 0; light < 4; light++) {
                  const tile = (shape * 8 + color) * 4 + light;
                  const px = (tile % columns) * side + extent + dx;
                  const py = (tile / columns | 0) * side + extent + dy;
                  const value = Math.min(255, Math.round(power * brightness[light]));
                  pixels[py * atlas.width + px] = 0xff000000 | this.hues[color * 256 + value];
                }
              }
            }
          }
        }
      }
    }
    ctx.putImageData(image, 0, 0);
    this.atlas = atlas;
    this.tileSize = side;
  }

  field(world, mode) {
    const output = this.fieldPixels, food = world.food;
    const [s0, s1, s2, s3] = world.signals;
    const energyMode = mode === 'energy', fieldMode = mode === 'signals';
    for (let i = 0; i < output.length; i++) {
      const f = Math.max(0, Math.min(1, food[i]));
      let r, g, b;
      if (energyMode) {
        // A continuous sequential ramp from blue-black through jade to pale gold.
        const low = Math.min(1, f * 1.8);
        const mid = Math.max(0, Math.min(1, (f - 0.32) / 0.53));
        const high = Math.max(0, (f - 0.70) / 0.30);
        r = 3 + 4 * low + 60 * mid * mid + 147 * high;
        g = 7 + 48 * low + 85 * mid + 64 * high;
        b = 12 + 50 * low + 12 * mid - 22 * high;
      } else {
        // Square the concentrations so weak, widespread traces stay dark.
        const a = s0[i] * s0[i], v = s1[i] * s1[i], e = s2[i] * s2[i], d = s3[i] * s3[i];
        const sum = a + v + e + d;
        const mix = fieldMode ? 0.92 / (0.18 + sum) : 0.185 / (0.27 + sum);
        r = (19 * a + 244 * v + 118 * e + 228 * d) * mix + f * (fieldMode ? 1 : 1.1);
        g = (214 * a + 145 * v + 133 * e + 73 * d) * mix + f * (fieldMode ? 2 : 3.7);
        b = (150 * a + 44 * v + 243 * e + 122 * d) * mix + f * (fieldMode ? 3 : 4.1);
      }
      output[i] = 0xff000000 | (((b | 0) + 8) << 16) | (((g | 0) + 6) << 8) | ((r | 0) + 4);
    }
    this.fieldCtx.putImageData(this.fieldImage, 0, 0);
  }

  draw(world, options = {}) {
    const focus = options.focus;
    this.zoom = focus ? Math.max(1, Math.min(12, focus.zoom || 1)) : 1;
    this.cameraX = focus ? (focus.x % world.W + world.W) % world.W : world.W / 2;
    this.cameraY = focus ? (focus.y % world.H + world.H) % world.H : world.H / 2;
    const mode = options.mode || 'culture';
    if (!this.resize(world,mode)) return;
    const w = this.canvas.width, h = this.canvas.height;
    const sx = w / this.visibleW, sy = h / this.visibleH;
    const ox = w / 2 - this.cameraX * sx, oy = h / 2 - this.cameraY * sy;
    const tw = world.W * sx, th = world.H * sy;
    const ctx = this.ctx, atlas = this.atlas, side = this.tileSize;
    const sizePx = side * this.stampMagnification, radius = (side >> 1) * this.stampMagnification;
    const wrapViewport = this.zoom === 1, culture = mode === 'culture';
    if(mode==='fluor')this.fluorescenceField(world);
    else this.field(world, mode);
    const backdrop=mode==='fluor' && this.zoom>=3 ? this.smoothField(world) : this.fieldCanvas;
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    for (const left of [ox - tw, ox, ox + tw]) {
      if (left >= w || left + tw <= 0) continue;
      for (const top of [oy - th, oy, oy + th]) {
        if (top < h && top + th > 0) ctx.drawImage(backdrop, left, top, tw, th);
      }
    }
    if(mode==='fluor'){
      this.fluorescenceTrails(world,sx,sy,ox,oy);
      this.fluorescenceCells(world,sx,sy,ox,oy);
      if(options.cut)this.markCut(options.cut,sx,sy,ox,oy);
      return;
    }
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < world.n; i++) {
      let x = ox + world.x[i] * sx, y = oy + world.y[i] * sy;
      if (x < (w - tw) / 2) x += tw;
      else if (x >= (w + tw) / 2) x -= tw;
      if (y < (h - th) / 2) y += th;
      else if (y >= (h + th) / 2) y -= th;
      if (x < -radius || x >= w + radius || y < -radius || y >= h + radius) continue;
      const ix = Math.floor(x), iy = Math.floor(y);
      const sub = (x - ix >= 0.5 ? 1 : 0) + (y - iy >= 0.5 ? 2 : 0);
      const size = culture ? (world.energy[i] < 0.5 ? 0 : (world.energy[i] > 1.02 ? 2 : 1)) : 0;
      const dir = Math.floor(world.angle[i] * (4 / Math.PI) + 0.5) & 7;
      const tile = ((((size * 8 + dir) * 4 + sub) * 8 + (world.clade[i] & 7)) * 4) + (culture ? size + 1 : 0);
      const srcX = (tile % 64) * side, srcY = (tile / 64 | 0) * side;
      const left = ix - radius, top = iy - radius;
      ctx.drawImage(atlas, srcX, srcY, side, side, left, top, sizePx, sizePx);
      if (!wrapViewport) continue;
      // Disks on the torus may straddle one or both boundaries.
      const wrapX = left < 0 ? w : (left + sizePx > w ? -w : 0);
      const wrapY = top < 0 ? h : (top + sizePx > h ? -h : 0);
      if (wrapX) ctx.drawImage(atlas, srcX, srcY, side, side, left + wrapX, top, sizePx, sizePx);
      if (wrapY) ctx.drawImage(atlas, srcX, srcY, side, side, left, top + wrapY, sizePx, sizePx);
      if (wrapX && wrapY) ctx.drawImage(atlas, srcX, srcY, side, side, left + wrapX, top + wrapY, sizePx, sizePx);
    }
    ctx.globalCompositeOperation = 'source-over';
    if (options.cut) this.markCut(options.cut, sx, sy, ox, oy);
  }

  markCut(cut, sx, sy, ox, oy) {
    const ctx = this.ctx, ratio = this.pixelRatio;
    ctx.save();
    ctx.strokeStyle = 'rgba(247,239,200,.78)';
    ctx.lineWidth = 1 * ratio;
    ctx.setLineDash([3.2 * ratio, 4.8 * ratio]);
    const xs = [cut.x - this.W, cut.x, cut.x + this.W];
    const ys = [cut.y - this.H, cut.y, cut.y + this.H];
    for (const x of xs) for (const y of ys) {
      const px = ox + x * sx, py = oy + y * sy;
      if (px < -cut.r * sx || py < -cut.r * sy || px > this.canvas.width + cut.r * sx
          || py > this.canvas.height + cut.r * sy) continue;
      ctx.beginPath();
      ctx.ellipse(px, py, cut.r * sx, cut.r * sy, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}
