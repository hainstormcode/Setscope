import {clamp} from './timing.mjs';
import {drumType} from '../src/drums.mjs';
import {icon} from './icons.mjs';
import {captionColor} from './arrangement.mjs';

const $=s=>document.querySelector(s);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);

// The Playlist groups notes by placement. PAT instead plays the original
// pattern once per rack channel, including notes outside the song's trims.
export function patternView(project,pattern){
  const byChannel=new Map();
  for(const note of pattern.notes){
    if(!byChannel.has(note[4]))byChannel.set(note[4],[]);
    byChannel.get(note[4]).push(note);
  }
  const tracks=[];
  for(const [id,notes] of byChannel){
    const ch=project.channels.find(c=>c.id===id);
    const name=ch?.name||'Channel '+(id+1),tint=ch?.tint||pattern.tint||'#485156';
    const voice=ch?.voice||drumType(pattern.name);
    tracks.push({id:String(id),type:'midi',name,tint,group:'-1',laneHeight:76,volume:ch?.volume??1,pan:ch?.pan??0,
      muted:ch?.enabled===false,voice,drum:!!voice,plugins:ch?.plugin?[ch.plugin]:[],devices:[name],channels:ch?[ch]:[],
      clips:[{kind:'midi',name,tint,voice,notes,start:0,end:pattern.length,loopStart:0,loopEnd:0,offset:0,pattern:pattern.id}]});
  }
  return {...project,patternMode:true,arrangement:pattern.name,locators:[],tracks,beats:pattern.length};
}

export function flPosition(beat,bar,ppq){
  const ticks=Math.round(beat*ppq),perBar=Math.round(bar*ppq),step=ppq/4;
  const within=ticks%perBar;
  return [Math.floor(ticks/perBar)+1,String(Math.floor(within/step)+1).padStart(2,'0'),String(Math.floor(within%step)).padStart(2,'0')].join(':');
}

export function flLanes(tracks,large){
  let top=0;
  return tracks.map((track,index)=>{
    const h=clamp(Math.round(track.laneHeight*(large?1:.76)),32,140);
    const row={track,index,h,top};top+=h;return row;
  });
}
export function flLabel(t,i,h,picked,enabled){
  const name=esc(t.name),hint=t.type==='audio'?'recording':'sawtooth';
  const drum=t.voice?'<button class="drum '+(t.drum?'on':'')+'" aria-pressed="'+t.drum+'" title="Switch to '+(t.drum?hint:t.voice)+'">'+icon('drum',13)+'</button>':'';
  return '<div class="track '+(picked?'picked ':'')+(enabled?'':'dim')+(t.grouped?' grouped':'')+'" data-i="'+i+'" style="height:'+h+'px;--track:'+t.tint+';--ink:'+captionColor(t.tint)+'" title="'+name+' · '+t.type+'">'+
    '<div class="trackName"><span class="index">'+(i+1)+'</span><span class="tname">'+name+'</span></div>'+
    '<div class="flSwitches">'+drum+
    '<button class="solo '+(t.solo?'on':'')+'" aria-pressed="'+!!t.solo+'" title="Solo '+name+'">S</button>'+
    '<button class="mute '+(t.muted?'on':'')+'" aria-pressed="'+t.muted+'" title="Mute '+name+' · Right-click to solo"></button></div>'+
    '<div class="meters"><i></i><i></i></div></div>';
}

// Opaque colors come from the file. The Playlist uses dark tinted clip
// bodies, light note strokes, and a separate colored caption strip.
export function flClip(ctx,c,x,y,w,h,left,scale){
  const hex=c.tint,header=h<38?11:14;
  ctx.fillStyle='#19252b';ctx.fillRect(x,y,w,h);
  ctx.fillStyle=hex+'80';ctx.fillRect(x,y,w,h);
  ctx.fillStyle=hex;ctx.fillRect(x,y,w,header);
  if(w>18){
    ctx.fillStyle=captionColor(hex);
    ctx.font='600 '+(header===11?9:10)+'px "Segoe UI", sans-serif';
    const title=(c.disabled?'× ':c.media===-1?'Missing · ':'')+c.name;
    ctx.fillText(title,Math.max(0,x)+4,y+header-3);
  }
  const top=y+header,height=h-header;
  ctx.beginPath();ctx.rect(x,top,w,height);ctx.clip();
  ctx.fillStyle='#ffffffad';ctx.strokeStyle='#ffffffbd';
  if(c.kind==='automation' && c.points?.length){
    ctx.beginPath();
    for(const [time,v] of c.points)ctx.lineTo((time+c.start)*scale-left,top+2+(1-v)*(height-4));
    ctx.lineTo(x+w,top+2+(1-c.points.at(-1)[1])*(height-4));ctx.stroke();
    ctx.lineTo(x+w,top+height);ctx.lineTo(x,top+height);ctx.fillStyle=hex+'7a';ctx.fill();
  }
  return [top,height];
}

export class FLPlaylist {
  constructor(timeline,loadPlayer){
    this.timeline=timeline;this.player=timeline.player;this.loadPlayer=loadPlayer;
    $('#scroll').addEventListener('pointerdown',e=>{
      if(!timeline.fl || !timeline.set || timeline.set.patternMode || e.button!==0)return;
      const sc=timeline.sc,rect=sc.getBoundingClientRect();
      const time=(e.clientX-rect.left+sc.scrollLeft)/timeline.scale;
      const lane=timeline.lanes.find(l=>l.top+l.h>e.clientY-rect.top+sc.scrollTop);
      const clip=lane?.track.clips.find(c=>c.start<=time && time<c.end);
      if(!clip)return;
      this.kind=clip.kind;
      if(clip.pattern)this.pattern=this.patterns.find(p=>p.id===clip.pattern)||this.pattern;
      this.selected=clip.channel;
      this.items();
    });
    $('#flMode').onclick=()=>this.toggle();
    $('#flPickerToggle').onclick=()=>this.picker(!$('#flPicker').hidden);
    $('#flTabs').onclick=e=>{
      const kind=e.target.closest('button')?.dataset.kind;
      if(kind){this.kind=kind;this.items();}
    };
    $('#flItems').onclick=e=>{
      const item=e.target.closest('button');
      if(item)this.pick(+item.dataset.id);
    };
    $('#flRack').onclick=()=>this.rack();
    $('#flPiano').onclick=()=>this.piano();
    $('#flMixer').onclick=()=>this.mixer();
    $('#flHelp').onclick=()=>timeline.dialog('FL navigation',
      '<p>Space plays or stops at the start point. Ctrl+Space pauses or resumes. L switches between Playlist and the selected pattern.</p>'+
      '<p>Home returns to the start. Numpad * and / step through bars. Hold Alt to jump between markers. Numpad + and − select patterns.</p>'+
      '<p>PgUp and PgDn zoom. Ctrl+wheel zooms at the pointer. Shift+1 through 3 set zoom levels. Shift+4 shows the whole song. Shift+5 zooms to the selected clip.</p>'+
      '<p>Enter expands or restores the Playlist. Ctrl+Enter focuses it. Alt+P toggles the picker. F5 returns to the Playlist, F6 opens the channel rack, F7 the piano roll, F9 the preview mixer and F11 project details.</p>'+
      '<p>Click a green light to mute a lane, or right-click to solo it. All changes affect only this preview.</p>');
  }
  load(project){
    this.project=project;
    const fl=project.format==='flp';
    $('#inspector').classList.toggle('fl',fl);
    $('#flTools').hidden=$('#flMode').hidden=$('#flTitle').hidden=!fl;
    this.picker(!fl);
    $('#musical').title=fl?'Bar · step · tick':'Bar · beat · sixteenth';
    $('#play').title=fl?'Play or stop (Space) · Pause or resume (Ctrl+Space)':'Play or pause (Space)';
    this.selected=this.pattern=this.patterns=null;
    if(!fl)return this.loadPlayer(project);
    this.patterns=project.patterns.filter(p=>p.notes.length);
    this.pattern=this.patterns.find(p=>p.id===project.currentPattern)||this.patterns[0];
    this.kind=this.pattern?'midi':'audio';
    $('#flMode').disabled=$('#flPiano').disabled=!this.pattern;
    this.songBeat=0;
    this.view(!project.clips && !!this.pattern);
  }
  picker(hidden){
    $('#flPicker').hidden=hidden;
    $('#timeline').classList.toggle('withPicker',!hidden);
    $('#flPickerToggle').setAttribute('aria-pressed',String(!hidden));
  }
  view(pat){
    const playing=this.player.playing;
    if(pat && this.timeline.set===this.project)this.songBeat=this.player.anchor;
    const data=pat?patternView(this.project,this.pattern):this.project;
    $('#flMode').textContent=pat?'PAT':'SONG';
    $('#flMode').setAttribute('aria-pressed',String(pat));
    $('#flTitle').textContent=pat?'Pattern · '+data.arrangement:'Playlist · '+data.arrangement;
    this.loadPlayer(data);
    if(!pat && this.songBeat)this.player.seek(this.songBeat,false);
    this.items();
    if(playing)this.player.toggle();
  }
  song(){if(this.timeline.set.patternMode)this.view(false);}
  toggle(){if(this.pattern)this.view(!this.timeline.set.patternMode);}
  items(){
    const kind=this.kind;
    for(const tab of document.querySelectorAll('#flTabs button'))tab.setAttribute('aria-pressed',String(tab.dataset.kind===kind));
    const midi=kind==='midi';
    const items=midi?this.patterns:this.project.channels.filter(c=>c.type===(kind==='audio'?4:5));
    $('#flItems').innerHTML=items.map(c=>{
      const tint=c.tint||'#485156';
      return '<button data-id="'+c.id+'" style="--track:'+tint+';--ink:'+captionColor(tint)+'" title="'+esc(c.name)+'" aria-pressed="'+(midi?c===this.pattern:c.id===this.selected)+'">'+
        icon(midi?'keys':kind==='audio'?'wave':'automation',12)+'<span class="textCut">'+esc(c.name)+'</span></button>';
    }).join('')||'<small>No '+(midi?'patterns':kind+' clips')+'</small>';
  }
  pick(id){
    const tl=this.timeline;
    if(this.kind==='midi'){
      this.pattern=this.patterns.find(p=>p.id===id);
      if(tl.set.patternMode)return this.view(true);
    }else{this.selected=id;this.song();}
    this.items();
    const match=c=>this.kind==='midi'?c.pattern===id:c.channel===id;
    const lane=tl.lanes.find(l=>l.track.clips.some(match));
    if(!lane){
      if(this.kind==='midi')this.view(true);
      return;
    }
    const c=lane.track.clips.find(match);
    tl.picked=lane.track;
    tl.sc.scrollTop=lane.top;
    this.player.seek(c.start);tl.revealBeat(c.start);tl.labels();tl.redraw();
  }
  key(e){
    if(e.target.matches('input:not([type=range]),textarea,select') || e.target.isContentEditable)return false;
    const tl=this.timeline,p=this.player,k=e.key.toLowerCase();
    if(e.ctrlKey || e.metaKey){
      if(k!=='enter')return false;
      this.song();$('#timeline').focus();return true;
    }
    const bar=tl.set.barsize;
    if(['NumpadMultiply','NumpadDivide'].includes(e.code)){
      const next=e.code==='NumpadMultiply';
      const markers=tl.set.locators;
      const mark=next?markers.find(l=>l.time>p.beat+.001):markers.findLast(l=>l.time<p.beat-.001);
      const n=next?Math.floor(p.beat/bar+.0001)+1:Math.ceil(p.beat/bar-.0001)-1;
      p.seek(e.altKey?(mark?.time??(next?p.duration:0)):n*bar);
      tl.revealBeat(p.beat);return true;
    }
    if(e.altKey){
      if(k!=='p')return false;
      $('#flPickerToggle').click();return true;
    }
    if(['NumpadAdd','NumpadSubtract'].includes(e.code) && this.pattern){
      const i=this.patterns.indexOf(this.pattern),delta=e.code==='NumpadAdd'?1:-1;
      this.kind='midi';this.pick(this.patterns[clamp(i+delta,0,this.patterns.length-1)].id);
      $('#flItems [aria-pressed=true]')?.scrollIntoView({block:'nearest'});return true;
    }
    if(e.shiftKey && /^Digit[1-5]$/.test(e.code)){
      const n=+e.code.at(-1),clip=tl.picked?.clips.find(c=>p.beat>=c.start && p.beat<c.end);
      tl.zoomTo(n===5 && clip?p.duration/(clip.end-clip.start)*.92:[1,2,4,8,1,1][n]);
      if(n===5 && clip)tl.sc.scrollLeft=clip.start*tl.scale-tl.w*.04;
      return true;
    }
    if(k==='enter' && e.target.closest('button,a,input'))return false;
    switch(k){
      case 'l':this.toggle();break;
      case 'home':p.seek(0);tl.sc.scrollLeft=0;break;
      case 'pageup':tl.zoomTo(tl.zoom*2);break;
      case 'pagedown':tl.zoomTo(tl.zoom/2);break;
      case 'enter':$('#expand').click();break;
      case 'f5':this.song();$('#timeline').focus();break;
      case 'f6':this.rack();break;
      case 'f7':if(this.pattern)this.piano();break;
      case 'f9':this.mixer();break;
      case 'f11':$('#about').click();break;
      default:return false;
    }
    return true;
  }
  rack(){
    const ids=new Set(this.pattern?.channels);
    this.timeline.dialog('Channel rack','<p>'+this.project.channels.length+' channels · '+esc(this.pattern?.name||'Arrangement')+'</p>'+
      this.project.channels.map(c=>'<div class="rackRow"><i style="background:'+(c.tint||'#869399')+'"></i><b>'+esc(c.name)+'</b><span>'+
        esc(c.plugin?.name||({4:'Audio clip',5:'Automation clip'})[c.type]||'Sampler')+'</span><small>'+
        (!c.enabled?'Muted':ids.has(c.id)?esc(c.voice||'Sawtooth'):'')+'</small></div>').join(''));
  }
  piano(){
    const p=this.pattern;
    this.timeline.dialog('Piano roll · '+p.name,'<p>'+p.notes.length+' notes · '+p.channels.length+' channels · '+p.length.toFixed(1)+' beats</p>'+
      '<canvas id="flRoll" width="900" height="480"></canvas><button id="showPattern" class="outline">Preview pattern</button>');
    const ctx=$('#flRoll').getContext('2d');
    const min=p.notes.reduce((n,a)=>Math.min(n,a[2]),127)-1,max=p.notes.reduce((n,a)=>Math.max(n,a[2]),0)+1;
    const h=480/(max-min+1),s=852/p.length;
    ctx.font='15px monospace';
    for(let k=min;k<=max;k++){
      const y=(max-k)*h;
      ctx.fillStyle=[1,3,6,8,10].includes(k%12)?'#263239':'#35454f';ctx.fillRect(0,y,900,h-1);
      if(k%12===0){ctx.fillStyle='#e2eff5';ctx.fillText('C'+k/12,6,y+Math.min(h,16));}
    }
    for(let b=0;b<p.length;b+=Math.max(1,Math.ceil(p.length/128))){
      ctx.fillStyle=b%this.project.barsize?'#202d35':'#111a20';ctx.fillRect(48+b*s,0,1,480);
    }
    ctx.fillStyle='#abdd9a';
    for(const [start,duration,key] of p.notes)ctx.fillRect(48+start*s,(max-key)*h,Math.max(1,duration*s-1),Math.max(1,h-1));
    $('#showPattern').onclick=()=>{$('#dialog').close();this.view(true);if(!this.player.playing && !this.player.starting)this.player.toggle();};
  }
  mixer(){
    const tl=this.timeline;
    tl.dialog('Preview mixer','<p>Playlist output · Click M or S to mute or solo a lane in this preview.</p><div class="flStrips">'+
      tl.set.tracks.map((t,i)=>'<div style="--track:'+t.tint+'"><small>'+(i+1)+'</small><b>'+esc(t.name)+'</b>'+
        '<button data-index="'+i+'" data-action="muted" aria-pressed="'+t.muted+'">M</button>'+
        '<button data-index="'+i+'" data-action="solo" aria-pressed="'+!!t.solo+'">S</button></div>').join('')+'</div>');
    $('.flStrips').onclick=e=>{
      const b=e.target.closest('button');if(!b)return;
      const t=tl.set.tracks[b.dataset.index],key=b.dataset.action;
      t[key]=!t[key];b.setAttribute('aria-pressed',String(t[key]));this.player.mix();tl.labels();tl.redraw();
    };
  }
}
