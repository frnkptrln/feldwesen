(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const language = colonyLocale();
  const t = language.text;
  const firstCanvas = el('culture'), secondCanvas = el('copy');
  const viewA = new CultureView(firstCanvas), viewB = new CultureView(secondCanvas);
  const soundButton = el('sound');
  const audioSupported = Boolean(window.AudioContext || window.webkitAudioContext);
  const audio = new CultureSound(syncSoundButton, () => hint('Audio could not start. Try “Enable sound”.', 'Ton konnte nicht starten. Versuche es mit „Ton einschalten“.'));
  let muted = false;
  try { muted = localStorage.getItem('feldwesen.sound') === 'off'; } catch {}
  const seedInput = el('seed');
  const levels = [1, 1.5, 2.2, 3.3, 5, 7.5, 10, 12];
  const speeds = [1, 2, 4, 0.5];
  let w, copy = null, mode = 'fluor', tool = '', paused = false, speed = 1;
  let outcome = null, focus = null, zoomIndex = 0;
  let history = [], counts = [0, 0], selectedSeed = '';
  let specimen = null, following = false;
  const viewer = el('stage').closest('.viewer');
  const navigation = el('pieceNav');
  const masthead = document.querySelector('.masthead');
  let hintOverride = null;
  let changed = true, lastStamp = 0, credit = 0, lastUi = 0;
  const wrap = (v, limit) => ((v % limit) + limit) % limit;
  const setText = (id, value) => { const v = String(value); if (el(id).textContent !== v) el(id).textContent = v; };
  function seedFrom(label) {
    if (/^\d{1,10}$/.test(label)) return Number(label) >>> 0;
    let hash = 2166136261;
    for (const c of label) hash = Math.imul(hash ^ c.codePointAt(0), 16777619);
    return hash >>> 0;
  }
  function pickTool(next = '') {
    if(next)endFollow();
    tool = next;
    el('stage').dataset.tool = tool;
    for (const id of ['cut', 'feed']) el(id).setAttribute('aria-pressed', String(tool === id));
    hint();
    changed = true;
  }
  function hint(en, de) {
    hintOverride = en ? [en, de] : null;
    renderHint();
  }
  function renderHint() {
    let message;
    if (hintOverride) message = t(...hintOverride);
    else if (tool === 'cut') message = t('Click a densely populated area to start the comparison.', 'Klicke auf eine dicht besiedelte Stelle. Dort beginnt der Vergleich.');
    else if (tool === 'feed') message = t('Click the field to add food there.', 'Klicke ins Feld, um dort Nahrung zuzugeben.');
    else if (outcome) message = t('Both views show the same area. The graph counts the cells inside the marked circle.', 'Beide Ausschnitte zeigen dieselbe Stelle. Gezählt werden die Zellen im markierten Kreis.');
    else message = t('Click a cell to inspect its network. Use + or the mouse wheel to zoom in.', 'Klicke auf ein Wesen, um sein Netz zu sehen. Mit + oder dem Mausrad zoomst du ins Feld.');
    setText('hint', message);
  }
  function syncControls() {
    el('stage').classList.toggle('paired', Boolean(copy));
    el('results').hidden = !copy;
    el('feed').disabled = Boolean(copy);
    el('cut').disabled = Boolean(copy);
    el('pause').setAttribute('aria-pressed',String(paused));
    setText('pauseText',paused ? t('Resume', 'Weiter') : 'Pause');
    setText('speedText',language.number(speed)+'×');
    setText('status',paused ? t('Paused', 'Pausiert') : 'Live');
    el('status').classList.toggle('paused',paused);
    setText('zoomText',language.number(levels[zoomIndex])+'×');
    el('zoomOut').disabled = zoomIndex === 0;
    el('zoomIn').disabled = zoomIndex === levels.length - 1;
    for (const b of document.querySelectorAll('[data-mode]')) {
      b.setAttribute('aria-pressed',String(b.dataset.mode === mode));
    }
  }
  function endFollow() {
    following=false;
    el('follow').setAttribute('aria-pressed','false');
    renderFollow();
  }
  function renderFollow() {
    setText('follow', following ? t('Stop following', 'Verfolgung beenden') : t('Follow cell', 'Wesen folgen'));
  }
  function clearSpecimen() {
    endFollow();
    specimen=null;
    el('specimen').hidden=true;
    changed=true;
  }
  function showIndividual(world,view,point) {
    const limit=18*view.visibleW/Math.max(1,view.canvas.getBoundingClientRect().width);
    let best=limit*limit, slot=-1;
    for(let i=0;i<world.n;i++) {
      const d=world.distance2(world.x[i],world.y[i],point.x,point.y);
      if(d<best){best=d;slot=i;}
    }
    if(slot<0){clearSpecimen();hint('There is no cell here. Click a coloured dot.', 'Hier liegt gerade kein Wesen. Klicke auf einen farbigen Punkt.');return;}
    endFollow();
    el('follow').hidden=Boolean(copy);
    el('follow').disabled=false;
    specimen={uid:world.uid[slot],world,view,slot};
    const c=el('weightMap'),g=c.getContext('2d');
    g.fillStyle='#131811';g.fillRect(0,0,c.width,c.height);
    let k=slot*world.params;
    for(const [cols,rows,offset] of [[11,8,0],[9,5,63]]){
      for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
        const v=world.weights[k++],amount=Math.min(1,0.18+0.70*Math.sqrt(Math.abs(v)/2));
        g.fillStyle=v<0?'rgba(78,223,193,'+amount+')':'rgba(255,164,93,'+amount+')';
        g.fillRect(offset+i*5,j*4,4,3);
      }
    }
    el('specimen').hidden=false;
    specimenInfo();hint();changed=true;
  }
  function currentSlot() {
    const s=specimen;
    if(!s || s.slot<0)return -1;
    if(s.slot>=0 && s.slot<s.world.n && s.world.uid[s.slot]===s.uid)return s.slot;
    s.slot=s.world.uid.subarray(0,s.world.n).indexOf(s.uid);
    return s.slot;
  }
  function specimenInfo() {
    if(!specimen)return;
    const i=currentSlot(), world=specimen.world;
    setText('specimenName',t('Cell ', 'Feldwesen ')+language.number(specimen.uid)+(copy?(world===w?' · A':' · B'):''));
    if(i<0){endFollow();el('follow').disabled=true;setText('specimenState',t('This cell has died. Its network remains on display.', 'Dieses Wesen ist gestorben. Sein Netz bleibt hier sichtbar.'));return;}
    setText('specimenState',t('Lineage ', 'Linie ')+(world.clade[i]+1)+' · Generation '+world.generation[i]+t(' · Energy ', ' · Energie ')+language.energy(world.energy[i])+t(' · Age ', ' · Alter ')+language.number(world.age[i])+t(' steps', ' Schritte'));
  }
  function markIndividual() {
    const i=currentSlot();if(i<0)return;
    const {world,view} = specimen;
    const dx=wrap(world.x[i]-view.cameraX+world.W/2,world.W)-world.W/2;
    const dy=wrap(world.y[i]-view.cameraY+world.H/2,world.H)-world.H/2;
    const x=view.canvas.width*(.5+dx/view.visibleW), y=view.canvas.height*(.5+dy/view.visibleH);
    const g=view.ctx, px=view.pixelRatio || 1;
    g.save();g.lineWidth=px;g.strokeStyle='rgba(242,245,213,.95)';
    g.beginPath();g.arc(x,y,Math.max(7,view.zoom*2.1)*px,0,2*Math.PI);g.stroke();g.restore();
  }
  el('follow').onclick=()=>{
    if(following){endFollow();return;}
    const i=currentSlot();if(i<0||copy)return;
    following=true;zoomIndex=levels.indexOf(10);
    focus={x:w.x[i],y:w.y[i]};changed=true;
    el('follow').setAttribute('aria-pressed','true');renderFollow();syncControls();
  };
  el('unselect').onclick=clearSpecimen;
  function exitPair() {
    clearSpecimen();
    copy = null;
    outcome = null;
    history = [];
    zoomIndex = 0;
    focus = null;
    pickTool();
    syncControls();
    changed = true;
  }
  function reset(label) {
    selectedSeed = String(label || '2761').trim() || '2761';
    seedInput.value = selectedSeed;
    w = new World(seedFrom(selectedSeed));
    for (let i=0;i<96;i++) w.step();
    paused = false;
    audio.setPaused(document.hidden);
    audio.update(w);
    credit = 0;
    exitPair();
    updateStats();
  }
  function recordCounts() {
    if (!outcome) return;
    const {x,y,r,start} = outcome;
    counts = [w.countIn(x,y,r),copy.countIn(x,y,r)];
    const point = [w.tick-start, ...counts];
    if (!history.length || history[history.length-1][0] !== point[0]) history.push(point);
    if (history.length > 2200) history = history.filter((_,i) => i % 2 === 0 || i === history.length-1);
  }
  function startPair(x,y) {
    const r = 13, before = w.countIn(x,y,r);
    if (before < 3) {
      hint('There are too few cells here. Choose a denser area for the cut.', 'Hier liegen zu wenige Zellen. Wähle für den Schnitt ein dichteres Gebiet.');
      return;
    }
    clearSpecimen();
    copy = w.clone();
    w.cut(x,y,r,false);
    copy.cut(x,y,r,true);
    outcome = {x,y,r,start:w.tick,before};
    focus = {x,y};
    zoomIndex = 2;
    history = [];
    recordCounts();
    pickTool();
    syncControls();
    updateStats();
    if (paused) hint('Both cultures are ready. Choose “Resume” to watch the gap fill.', 'Beide Welten sind vorbereitet. Mit „Weiter“ beginnt die Erholung.');
  }
  function setPause(value) {
    paused = value;
    if(outcome)recordCounts();
    credit = 0;
    audio.setPaused(paused || document.hidden);
    syncControls();
    hint();
    changed = true;
  }
  function zoomTo(index, position = null) {
    index = Math.max(0,Math.min(levels.length-1,index));
    if (index === zoomIndex) return;
    const previous = levels[zoomIndex], next = levels[index];
    if (index === 0) {endFollow();focus=null;}
    else {
      let centre = focus || {x:w.W/2,y:w.H/2};
      if (position) {
        let dx = wrap(position.x-centre.x+w.W/2,w.W)-w.W/2;
        let dy = wrap(position.y-centre.y+w.H/2,w.H)-w.H/2;
        centre = {x:wrap(centre.x+dx*(1-previous/next),w.W),y:wrap(centre.y+dy*(1-previous/next),w.H)};
      } else if (!focus && outcome) centre = {x:outcome.x,y:outcome.y};
      focus = centre;
    }
    zoomIndex=index;
    syncControls();
    changed=true;
  }
  function plot() {
    const c = el('plot'), rc = c.getBoundingClientRect();
    if (rc.width < 1 || rc.height < 1) return;
    const dpr=Math.min(window.devicePixelRatio || 1,2);
    const pw=Math.round(rc.width*dpr), ph=Math.round(rc.height*dpr);
    if(c.width!==pw || c.height!==ph){ c.width=pw; c.height=ph; }
    const g=c.getContext('2d');
    g.setTransform(dpr,0,0,dpr,0,0);
    g.clearRect(0,0,rc.width,rc.height);
    const pad=3, width=rc.width-pad*2, height=rc.height-pad*2;
    const end=Math.max(16, history.length ? history[history.length-1][0] : 0);
    let peak=1; for (const p of history) peak=Math.max(peak,p[1],p[2]);
    g.lineWidth=1;
    g.strokeStyle='rgba(200,212,193,.13)';
    g.beginPath(); for(const f of [.25,.5,.75,1]) {g.moveTo(pad,pad+f*height);g.lineTo(pad+width,pad+f*height);}g.stroke();
    for(const i of [1,2]) {
      g.strokeStyle=i===1?'#c5ee80':'#c7a7fa';
      g.setLineDash(i===1?[]:[3,2]);
      g.lineWidth=1.6;g.beginPath();
      for(let j=0;j<history.length;j++){
        const p = history[j], x=pad+width*p[0]/end, y=pad+height*(1-p[i]/peak);
        if(j===0)g.moveTo(x,y);else g.lineTo(x,y);
      }
      g.stroke();
    }
    g.setLineDash([]);
  }
  function updateStats() {
    specimenInfo();
    setText('population',language.number(w.n));
    setText('generation',language.number(w.maxGeneration));
    setText('births',language.number(w.births));
    setText('deaths',language.number(w.deaths));
    setText('tick',language.number(w.tick));
    setText('params',language.number(w.params));
    if (!outcome) return;
    setText('countA',language.number(counts[0]));
    setText('countB',language.number(counts[1]));
    setText('elapsed',language.number(w.tick-outcome.start));
    if(el('removed'))setText('removed',language.number(outcome.before));
    plot();
  }
  function bindCanvas(canvas, view) {
    let drag=null;
    canvas.addEventListener('pointerdown',e=>{
      if(e.button!==0 || drag)return;
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,base:focus || {x:w.W/2,y:w.H/2},moved:false};
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove',e=>{
      if(!drag || drag.id!==e.pointerId)return;
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if(Math.abs(dx)+Math.abs(dy)>5)drag.moved=true;
      if(!drag.moved || tool || !zoomIndex)return;
      if(following)endFollow();
      const r=canvas.getBoundingClientRect(),zoom=levels[zoomIndex];
      focus={x:wrap(drag.base.x-dx/r.width*(view.visibleW || w.W/zoom),w.W),y:wrap(drag.base.y-dy/r.height*(view.visibleH || w.H/zoom),w.H)};
      changed=true;
    });
    canvas.addEventListener('pointercancel',()=>{drag=null;});
    canvas.addEventListener('pointerup',e=>{
      if(!drag || drag.id!==e.pointerId)return;
      const moved=drag.moved; drag=null;
      if(moved)return;
      if (!muted && !paused && !document.hidden && !audio.enabled) audio.start(true);
      const pt=view.toWorld(e.clientX,e.clientY);
      if(!pt)return;
      if(!tool)showIndividual(view===viewA?w:copy,view,pt);
      else if(tool==='cut')startPair(pt.x,pt.y);
      else if(tool==='feed'){
        w.feed(pt.x,pt.y,10);
        pickTool();
        hint('Food added. Choose “Food” to see where it spreads.', 'Nahrung zugegeben. Unter „Nahrung“ siehst du, wie sie sich verteilt.');
      }
    });
    canvas.addEventListener('dblclick',()=>{if(!tool)zoomTo(0);});
    let wheelAt=-Infinity;
    canvas.addEventListener('wheel',e=>{
      if(!e.deltaY)return;
      e.preventDefault();
      if(performance.now()-wheelAt<110)return;
      wheelAt=performance.now();
      zoomTo(zoomIndex+(e.deltaY<0?1:-1),view.toWorld(e.clientX,e.clientY));
    },{passive:false});
  }
  el('cut').onclick=()=>pickTool(tool==='cut'?'':'cut');
  el('feed').onclick=()=>pickTool(tool==='feed'?'':'feed');
  el('exit').onclick=()=>{exitPair();hint('The culture with its traces retained continues in a single view.', 'Die Kultur mit erhaltener Spur läuft als Einzelansicht weiter.');};
  el('pause').onclick=()=>setPause(!paused);
  el('speed').onclick=()=>{speed=speeds[(speeds.indexOf(speed)+1)%speeds.length];syncControls();};
  el('zoomIn').onclick=()=>zoomTo(zoomIndex+1);
  el('zoomOut').onclick=()=>zoomTo(zoomIndex-1);
  function syncSoundButton() {
    soundButton.disabled = !audioSupported;
    soundButton.dataset.action = audio.enabled ? 'mute' : 'enable';
    setText('soundText', audioSupported ? (audio.enabled ? t('Mute sound', 'Stummschalten') : t('Enable sound', 'Ton einschalten')) : t('Sound unavailable', 'Ton nicht verfügbar'));
  }

  function tryAutoplay() {
    if (!muted && !paused && !document.hidden && !audio.context) audio.start(false);
  }

  soundButton.onclick = () => {
    muted = audio.enabled;
    try {
      if (muted) localStorage.setItem('feldwesen.sound', 'off');
      else localStorage.removeItem('feldwesen.sound');
    } catch {}
    if (muted) audio.stop();
    else audio.start(true);
  };
  function renderProjectionLabel() {
    const on = viewer.classList.contains('projecting');
    setText('project', on ? t('Exit view', 'Zurück') : t('Expand view', 'Bild füllen'));
    el('project').title = on ? t('Leave expanded view', 'Bildfüllende Ansicht verlassen') : t('Expand microscope view', 'Mikroskop bildfüllend anzeigen');
  }
  function setProjection(on) {
    viewer.classList.toggle('projecting',on);
    el('project').setAttribute('aria-pressed',String(on));
    if (on) viewer.prepend(navigation);
    else masthead.before(navigation);
    renderProjectionLabel();
    changed=true;
  }
  el('project').onclick=async()=>{
    const on=!viewer.classList.contains('projecting');
    setProjection(on);
    try {
      if(on && viewer.requestFullscreen)await viewer.requestFullscreen();
      if(!on && document.fullscreenElement===viewer)await document.exitFullscreen();
    } catch {}
  };
  document.addEventListener('fullscreenchange',()=>{
    if(!document.fullscreenElement)setProjection(false);
  });
  for(const b of document.querySelectorAll('[data-mode]'))b.onclick=()=>{mode=b.dataset.mode;syncControls();changed=true;};
  el('seedForm').addEventListener('submit',e=>{e.preventDefault();reset(seedInput.value);});
  el('random').onclick=()=>{reset(String(crypto.getRandomValues(new Uint32Array(1))[0]));};
  document.addEventListener('keydown',e=>{
    if(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey || e.altKey)return;
    if(e.code==='Space' && (e.target===document.body || e.target.tagName==='CANVAS')){e.preventDefault();setPause(!paused);}
    if(e.key==='Escape'){if(viewer.classList.contains('projecting'))setProjection(false);else if(tool)pickTool(); else if(copy)exitPair();}
  });
  bindCanvas(firstCanvas,viewA);bindCanvas(secondCanvas,viewB);
  function render() {
    if(following) {
      const i=currentSlot();
      if(i>=0)focus={x:w.x[i],y:w.y[i]};else endFollow();
    }
    const options={mode,cut:outcome,focus:zoomIndex && focus ? {...focus,zoom:levels[zoomIndex]} : null};
    viewA.draw(w,options);
    if(copy)viewB.draw(copy,options);
    if(specimen)markIndividual();
    changed=false;
  }
  function frame(stamp) {
    const elapsed=lastStamp ? Math.min(stamp-lastStamp,150) : 0;
    lastStamp=stamp;
    if(!paused && !document.hidden){
      credit=Math.min(4,credit+elapsed*0.024*speed);
      const start=performance.now();
      while(credit>=1){
        w.step();
        if(copy){copy.step();if((w.tick-outcome.start)%4===0)recordCounts();}
        credit--;changed=true;
        if(performance.now()-start>17)break;
      }
    }
    if(changed)render();
    if(stamp-lastUi>180){updateStats();if(audio.enabled)audio.update(w);lastUi=stamp;}
    requestAnimationFrame(frame);
  }
  new ResizeObserver(()=>{changed=true;if(outcome)plot();}).observe(el('stage'));
  document.addEventListener('visibilitychange',()=>{credit=0;lastStamp=0;audio.setPaused(paused || document.hidden);tryAutoplay();});
  language.bind(() => {
    syncControls();
    syncSoundButton();
    renderProjectionLabel();
    renderFollow();
    renderHint();
    updateStats();
  });
  reset(seedInput.value || '2761');
  syncSoundButton();
  renderProjectionLabel();
  tryAutoplay();
  render();
  requestAnimationFrame(frame);
})();
