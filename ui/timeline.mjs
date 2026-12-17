import {color,clamp,audible,pieces,noteParts,warpPoint,timeText,family} from './timing.mjs';
import {mixValue,gainLabel,segments} from './automation.mjs';
import {panLabel} from './mixer.mjs';
import {wheelZoom} from './controls.mjs';
import {icon} from './icons.mjs';
import {findLocators} from './locators.mjs';
import {barPosition,captionColor,clipColor,laneLayout,noteY,pitchAxis,timelineGrid} from './arrangement.mjs';
import {bindScrub} from './scrub.mjs';
import {flLabel,flLanes,flClip,flPosition} from './fl.mjs';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
function surface(canvas,w,h){
  const d=window.devicePixelRatio||1;
  if(canvas.width!==Math.round(w*d) || canvas.height!==Math.round(h*d)){
    canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
    canvas.style.width=w+'px';canvas.style.height=h+'px';
  }
  const ctx=canvas.getContext('2d');ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);
  return ctx;
}
export class Timeline {
  constructor(player,showDialog){
    this.player=player;this.dialog=showDialog;this.zoom=1;this.picked=null;
    const sc=this.sc=$('#scroll');
    new ResizeObserver(()=>this.layout()).observe(sc);
    sc.onscroll=()=>this.redraw();
    $('#preview').addEventListener('wheel',e=>{
      if(!(e.metaKey||e.ctrlKey) || !this.set || !e.deltaY)return;
      e.preventDefault();e.stopPropagation();
      const x=e.clientX-sc.getBoundingClientRect().left;
      this.zoomTo(wheelZoom(this.zoom,e.deltaY,e.deltaMode),x>=0 && x<sc.clientWidth?x:null);
    },{capture:true,passive:false});
    $('#labels').onwheel=e=>{e.preventDefault();sc.scrollTop+=e.deltaY;};
    $('#labels').oncontextmenu=e=>{
      if(!this.fl || !e.target.closest('.mute'))return;
      e.preventDefault();e.target.closest('.track').querySelector('.solo').click();
    };
    $('#labels').onclick=e=>{
      const row=e.target.closest('.track');if(!row)return;
      const t=this.set.tracks[+row.dataset.i];
      const button=e.target.closest('button');
      if(button?.classList.contains('drum')){
        this.player.toggleDrum(t);this.labels();
      }else if(button){
        const key=button.classList.contains('solo')?'solo':'muted';
        t[key]=!t[key];this.player.mix();this.labels();this.redraw();
      }else this.trackInfo(t);
    };
    this.scrub=bindScrub(this,$('#timeline'));
    $('#markers').onclick=e=>{
      const mark=e.target.closest('.marker');
      if(mark)this.go(+mark.dataset.index);
    };
    $('#needle').onkeydown=e=>{
      if(!this.set || this.scrub.active)return;
      const step=e.shiftKey?this.set.barsize:4/(Number(this.set.meter.split('/')[1])||4);
      const beat={ArrowLeft:this.player.beat-step,ArrowRight:this.player.beat+step,Home:0,End:this.player.duration}[e.key];
      if(typeof beat!=='number')return;
      e.preventDefault();this.player.seek(beat);this.revealBeat(this.player.beat);
    };
    $('#readout').onclick=e=>{
      if(e.target.closest('.clearSelection')){this.picked=null;this.tick();this.labels();this.redraw();}
      else if(this.picked)this.trackInfo(this.picked);
      else if(!this.set?.patternMode)this.locations();
    };
    this.showCurves=true;
    $('#curves').onclick=()=>{
      this.showCurves=!this.showCurves;
      $('#curves').setAttribute('aria-pressed',String(this.showCurves));this.redraw();
    };
    $('#locators').onclick=()=>this.locations();
    $('#plus').onclick=()=>this.zoomTo(this.zoom*2);
    $('#minus').onclick=()=>this.zoomTo(this.zoom/2);
    $('#expand').onclick=()=>{
      const big=document.body.classList.toggle('big');
      $('#expand').innerHTML=icon(big?'collapse':'expand');
      $('#expand').title=big?'Restore preview (Esc)':'Expand preview (F)';
      this.layout();
    };
  }
  load(set){
    this.fl=set.format==='flp';
    this.logic=set.format==='logicx';
    this.set=set;this.picked=null;this.zoom=1;this.lastText=null;this.lastBeat=null;
    $('#curves').hidden=!set.tracks.some(t=>t.automation);
    this.axes=new Map();this.children=new Map();this.depths=new Map();
    for(const t of set.tracks){
      this.axes.set(t,pitchAxis(t));
      const groups=family(set.tracks,t).slice(1).filter(parent=>parent.type==='group');
      this.depths.set(t,groups.length);
      if(t.type==='group')continue;
      for(const parent of groups){
        if(!this.children.has(parent))this.children.set(parent,[]);
        this.children.get(parent).push(t);
      }
    }
    $('#needle').setAttribute('aria-valuemax',String(this.player.duration));
    $('#timeline').classList.toggle('hasMarkers',!!set.locators.length);
    this.freeZoom=false;
    this.sc.scrollTo(0,0);this.layout();this.tick();
  }
  get beat(){return this.scrub.active?this.scrub.beat:this.player.beat;}
  revealBeat(beat){
    const x=beat*this.scale-this.sc.scrollLeft;
    if(x>this.w || x<0)this.sc.scrollLeft=beat*this.scale-this.w*.15;
  }
  zoomTo(factor,x=null){
    if(!this.set || this.scrub.active || !this.scale)return;
    const zoom=clamp(factor,1,128);
    if(zoom===this.zoom)return;
    const beat=x===null?this.beat:(this.sc.scrollLeft+x)/this.scale;
    this.freeZoom=x!==null && this.player.playing;
    this.zoom=zoom;
    const beforeW=this.w,beforeH=this.h;
    this.layout(false);
    if(beforeW!==this.w || beforeH!==this.h){this.labels();this.drawOverview();}
    this.sc.scrollLeft=beat*this.scale-(x??this.w*.3);this.redraw();
  }
  layout(redraw=true){
    if(!this.set || !this.sc.clientWidth)return;
    const area=$('#area');
    // Scrollbars can change both dimensions when a zoom or resize causes overflow.
    for(let pass=0;pass<2;pass++){
      const large=document.body.classList.contains('big');
      this.lanes=this.fl?flLanes(this.set.tracks,large):laneLayout(this.set.tracks,this.sc.clientHeight,large);
      const last=this.lanes.at(-1);
      area.style.height=(last?last.top+last.h:0)+'px';
      this.w=this.sc.clientWidth;
      area.style.width=Math.floor(this.w*this.zoom)+'px';
    }
    this.h=this.sc.clientHeight;
    this.overviewScale=(this.w-1)/Math.max(4,this.player.duration);
    this.scale=(this.w*this.zoom-1)/Math.max(4,this.player.duration);
    this.grid=timelineGrid(this.scale,this.set.barsize,this.set.meter);
    $('#minus').disabled=this.zoom===1;$('#plus').disabled=this.zoom===128;
    $('#noClips').hidden=!!this.player.duration;
    $('#noClips').textContent=this.set.warning||'No arrangement clips';
    $('#lanehead small').textContent=this.set.tracks.length+' lanes';
    $('#needle').style.marginLeft=$('#startPoint').style.marginLeft=this.fl?this.sc.offsetLeft+'px':'';
    $('#needle').style.height=($('#ruler').offsetHeight+this.h)+'px';
    $('#overview').style.width=this.w+'px';
    if(redraw){this.labels();this.drawOverview();this.draw();}
  }
  labels(){
    if(!this.set)return;
    const tracks=this.set.tracks;
    $('#labels>div').innerHTML=this.lanes.map(({track:t,h,index:i})=>{
      if(this.fl)return flLabel(t,i,h,this.picked===t,audible(tracks,t));
      const c=t.tint||color(t.color),type=({audio:'wave',midi:'keys',group:'group',return:'return',main:'volume'})[t.type];
      const name=t.name,depth=Math.min(4,this.depths.get(t));
      const pan=mixValue(t,'pan',this.beat),value=panLabel(pan);
      const drum=t.voice?'<button class="drum '+(t.drum?'on':'')+'" aria-pressed="'+t.drum+'" title="'+esc(name)+' · '+t.voice+' preview. Click for '+(t.drum?'sawtooth':t.voice)+'">'+icon('drum',14)+'</button>':icon(type,13);
      const hint=name+' · '+t.type+' · '+(t.plugins.map(p=>p.name).join(', ')||'No plug-ins');
      return '<div class="track '+(this.picked===t?'picked ':'')+(audible(tracks,t)?'':'dim')+'" style="height:'+h+'px;--track:'+c+';--onTrack:'+captionColor(c)+';--indent:'+depth*6+'px" data-i="'+i+'" title="'+esc(hint)+'">'+
        '<div class="trackName"><span class="index">'+(t.type==='main'?'':i+1)+'</span><span class="tname">'+esc(name)+'</span>'+drum+'</div>'+
        '<div class="fader '+(t.automation?.volume?'automated':'')+'" title="Track volume (dB)">'+gainLabel(mixValue(t,'volume',this.beat))+'</div>'+
        '<div class="pan '+(t.automation?.pan?'automated':'')+'" title="Pan · '+value+'" aria-label="Pan '+value+'"><span>'+value+'</span><i style="--start:'+50*(1+Math.min(pan,0))+'%;--amount:'+50*Math.abs(pan)+'%"></i></div>'+
        '<button class="mute '+(t.muted?'on':'')+'" title="Mute '+esc(name)+'" aria-pressed="'+t.muted+'">M</button>'+
        '<button class="solo '+(t.solo?'on':'')+'" title="Solo '+esc(name)+'" aria-pressed="'+!!t.solo+'">S</button>'+
        '<div class="meters" title="Left / right level · after pan"><i></i><i></i></div></div>';
    }).join('');
    $('#labels>div').style.transform='translateY('+-this.sc.scrollTop+'px)';
    this.meters=[...document.querySelectorAll('#labels .meters')];
    this.automated=[];
    for(const [i,meter] of this.meters.entries()){
      const t=this.lanes[i].track,row=meter.parentElement;
      if(t.automation)this.automated.push({t,gain:row.querySelector('.fader'),pan:row.querySelector('.pan')});
    }
    this.lastMeter=0;
    this.paintMeters();
  }
  paintMeters(){
    const mixer=this.player.mixer;
    const now=performance.now();
    if(mixer && now-this.lastMeter<30 && this.lastMeter)return;
    const beat=this.beat;
    for(const {t,gain,pan} of this.automated){
      if(t.automation.volume){
        const label=gainLabel(mixValue(t,'volume',beat));
        if(gain.textContent!==label)gain.textContent=label;
      }
      if(t.automation.pan){
        const v=mixValue(t,'pan',beat),label=panLabel(v);
        if(pan.firstElementChild.textContent===label)continue;
        pan.firstElementChild.textContent=label;
        pan.title='Pan · '+label;pan.setAttribute('aria-label','Pan '+label);
        pan.lastElementChild.style.setProperty('--start',50*(1+Math.min(v,0))+'%');
        pan.lastElementChild.style.setProperty('--amount',50*Math.abs(v)+'%');
      }
    }
    if(!mixer && !this.lastMeter)return;
    const decay=(now-this.lastMeter)/700;
    this.lastMeter=mixer?now:0;
    const top=this.sc.scrollTop;
    for(const [i,meter] of this.meters.entries()){
      const lane=this.lanes[i];
      if(mixer && (lane.top+lane.h<top || lane.top>top+this.h))continue;
      const levels=mixer?.read(lane.track,decay);
      for(let ch=0;ch<2;ch++){
        meter.children[ch].style.setProperty('--cut',100-100*(levels?.[ch]||0)+'%');
      }
    }
  }
  trackInfo(t){
    this.picked=t;this.tick();this.labels();this.redraw();
    const clips=this.player.clips(t);
    const rows=t.plugins.map(p=>'<span class="chip">'+esc(p.name)+' · '+esc(p.format)+'</span>').join('');
    const extra=clips.filter(c=>c.kind==='audio');
    this.dialog(t.name,'<p>'+esc(t.type.toUpperCase())+' &nbsp; · &nbsp; '+clips.length+' clips'+(t.frozen?' · Frozen':'')+
      '</p>'+(t.annotation?'<p>'+esc(t.annotation)+'</p>':'')+
      '<strong>Plug-ins ('+t.plugins.length+')</strong><div class="group">'+(rows||'None')+'</div>'+
      (t.devices.length?'<strong>'+(this.fl?'Channels':'Live devices')+'</strong><div class="group">'+t.devices.map(d=>'<span class="chip">'+esc(d)+'</span>').join('')+'</div>':'')+
      (extra.length?'<strong>Recordings</strong><p>'+[...new Set(extra.map(c=>esc((c.media<0?'Missing · ':'')+(c.relative||c.absolute||c.name))))].join('<br>')+'</p>':'')+
      (['group','return','main'].includes(t.type)?'<p>Group and main controls affect their child tracks. Return sends and effects are not rendered.</p>':''));
  }
  locations(query=''){
    const set=this.set;
    if(!set)return;
    const list=set.locators;
    const title=this.fl||this.logic?'Markers':'Locators';
    if(!list.length)return this.dialog(title,'<p>This project has no saved '+title.toLowerCase()+'.</p>');
    const prompt=this.fl||this.logic?'Find a marker':'Find a locator';
    this.dialog(title+' · '+list.length,'<label class="search locatorSearch">'+icon('search')+
      '<input id="locatorQuery" type="search" aria-label="'+prompt+'" placeholder="'+prompt+'" autocomplete="off">'+
      '<small id="matchCount" aria-live="polite"></small></label><div id="locatorList"></div>');
    const input=$('#locatorQuery'),results=$('#locatorList');
    input.value=query;
    const render=()=>{
      const hits=findLocators(list,input.value),current=this.currentIndex();
      $('#matchCount').textContent=hits.length+' of '+list.length;
      results.innerHTML=hits.map(({index,label,loc})=>
        '<button class="jump" data-i="'+index+'" aria-current="'+(index===current)+'"><b>'+timeText(loc.time*this.player.spb)+'</b><span>'+esc(label)+
        '</span>'+icon('right',14)+'</button>').join('')||'<p>No matching '+title.toLowerCase()+'. Try a different name.</p>';
      results.scrollTop=0;
    };
    input.oninput=render;
    input.onkeydown=e=>{
      if(e.key==='Enter'){e.preventDefault();results.querySelector('button')?.click();}
      else if(e.key==='ArrowDown'){e.preventDefault();results.querySelector('button')?.focus();}
    };
    results.onclick=e=>{
      const item=e.target.closest('.jump');
      if(!item)return;
      $('#dialog').close();
      if(this.set===set)this.go(+item.dataset.i);
    };
    render();input.focus();input.select();
  }
  go(i){
    if(!this.set?.locators[i])return;
    const playing=this.player.playing;
    const l=this.set.locators[i];this.picked=null;
    if(this.fl)this.player.seek(l.time);else this.player.mark(l.time);
    if(!playing){this.freeZoom=false;this.sc.scrollLeft=l.time*this.scale-this.w*.12;}
    this.tick();this.redraw();this.labels();$('#preview').focus({preventScroll:true});
  }
  currentIndex(){
    const beat=this.beat;
    return this.set.locators.findLastIndex(l=>l.time<=beat+.0001);
  }
  tick(){
    if(!this.set || !this.scale)return;
    const beat=this.beat;
    this.paintMeters();
    const screenX=beat*this.scale-this.sc.scrollLeft;
    if(!this.player.playing || (screenX>=0 && screenX<=this.w))this.freeZoom=false;
    if(!this.scrub.active && this.player.playing && !this.wasPlaying)this.freeZoom=false;
    if(!this.freeZoom && !this.scrub.active && (this.player.playing || (!this.wasPlaying && this.lastBeat!==beat)))this.revealBeat(beat);
    this.wasPlaying=this.player.playing;
    this.lastBeat=beat;
    const x=beat*this.scale-this.sc.scrollLeft;
    const start=$('#startPoint'),origin=this.player.anchor*this.scale-this.sc.scrollLeft;
    start.hidden=!this.player.duration || origin<0 || origin>this.w;
    start.style.height=$('#needle').style.height;
    $('#miniStart').hidden=!this.player.duration;
    $('#miniStart').style.left=this.player.anchor*this.overviewScale+'px';
    start.style.left=Math.round(origin)+'px';
    const needle=$('#needle');
    needle.hidden=!this.player.duration || x<0 || x>this.w;
    needle.style.left=x+'px';
    const position=this.fl?flPosition(beat,this.set.barsize,this.set.ppq):barPosition(beat,this.set.barsize,this.set.meter);
    const clock=timeText(beat*this.player.spb);
    if($('#musical').textContent!==position)$('#musical').textContent=position;
    if($('#clock b').textContent!==clock)$('#clock b').textContent=clock;
    needle.setAttribute('aria-valuenow',String(Math.round(beat*100)/100));
    needle.setAttribute('aria-valuetext',position+' · '+clock);
    $('#miniNeedle').style.left=beat*this.overviewScale+'px';
    const i=this.currentIndex(),t=this.picked,l=this.set.locators[i];
    for(const m of document.querySelectorAll('.marker'))m.classList.toggle('current',+m.dataset.index===i);
    const key=(t?'t'+t.id:'l'+i);
    if(key===this.lastText)return;
    this.lastText=key;
    const readout=$('#readout');
    if(t) {
      readout.innerHTML=icon('plug',14)+'<b>'+esc(t.name)+'</b><span class="note">'+esc(t.plugins.map(p=>p.name).join(' · ')||'No plug-ins')+
        '</span><button class="clearSelection">Back to '+(this.fl?'Playlist':this.logic?'markers':'locators')+'</button>';
    }else if(this.fl){
      readout.innerHTML=icon('flag',13)+'<b>'+esc(l?.name||this.set.arrangement)+'</b><span class="note">'+
        (this.set.patternMode?'Pattern loop · L to return to song':'Read-only Playlist · L for pattern · Alt+P for picker')+
        '</span><span>Space  Play / stop &nbsp; Ctrl+Space  Pause</span>';
    }else{
      readout.innerHTML=icon('flag',13)+'<b>'+esc(l?(l.name||'Locator '+(i+1)):'Arrangement')+
        '</b><span class="note">'+(l?'':this.set.locators.length?'Select a flag to jump to a section':this.logic?'No saved markers':'No saved locators')+
        '</span><span>Space  Play / pause</span>';
    }
    readout.title=t?t.name:(l?.name||(this.fl||this.logic?'Find markers':'Find locators (L)'));
  }
  redraw(){if(this.frame)return;this.frame=requestAnimationFrame(()=>{this.frame=null;this.draw();});}
  drawOverview(){
    const h=$('#overview').clientHeight,ctx=surface($('#overview canvas'),this.w,h);
    const rows=this.set.tracks.filter(t=>this.player.clips(t).length);
    const step=(h-4)/Math.max(1,rows.length);
    for(const [i,track] of rows.entries()){
      for(const clip of this.player.clips(track)){
        const x=clip.start*this.overviewScale;
        ctx.fillStyle=clipColor(clip,track);
        ctx.globalAlpha=clip.disabled?.24:.92;
        ctx.fillRect(x,i*step+2,Math.max(.65,(clip.end-clip.start)*this.overviewScale-.5),Math.max(.6,step-.55));
      }
    }
  }
  draw(){
    if(!this.set || !this.w || !this.h)return;
    const {sc,w,h,scale:s,player:p}=this;
    const left=sc.scrollLeft,top=sc.scrollTop;
    $('#labels>div').style.transform='translateY('+-top+'px)';
    $('#viewport').style.left=left/this.zoom+'px';
    $('#viewport').style.width=w/this.zoom+'px';
    const ctx=surface($('#drawing'),w,h),ruler=surface($('#ruler canvas'),w,$('#ruler').clientHeight);
    const from=left/s,to=(left+w)/s;
    const {division,beat,bar,labelBars}=this.grid;
    const labelInterval=bar*labelBars;
    ruler.font='11px Arial, sans-serif';
    for(let j=Math.floor(from/division);j*division<=to;j++){
      const time=j*division,x=Math.round(time*s-left);
      const label=time%labelInterval===0,isBar=time%bar===0,isBeat=time%beat===0;
      if(Math.floor(time/labelInterval)%2===0){
        ctx.fillStyle='#ffffff08';ctx.fillRect(x,0,Math.round((time+division)*s-left)-x,h);
      }
      ctx.fillStyle=this.fl?(isBar?'#101c23':'#1b2b34'):(isBar?'#14151490':isBeat?'#15161665':'#15161638');
      ctx.fillRect(x,0,1,h);
      const height=label?18:isBar?12:isBeat?8:4;
      ruler.fillStyle=isBar?'#161715':'#ffffff52';
      ruler.fillRect(x,18-height,1,height);
      if(label){
        ruler.fillStyle='#ecece7';ruler.fillText(String(1+time/bar),x+4,13);
      }
    }
    const active=this.currentIndex();
    $('#markers').innerHTML=this.set.locators.map((l,i,list)=>{
      const x=l.time*s-left,width=Math.min(400,((list[i+1]?.time??Infinity)-l.time)*s);
      if(x>w || x+width<0)return '';
      const caption=l.name||(this.fl?'Marker ':'Locator ')+(i+1);
      return '<button class="marker '+(i===active?'current':'')+'" data-index="'+i+'" title="'+esc(caption)+
        '" style="left:'+x+'px;max-width:'+Math.max(3,width)+'px"><span class="textCut">'+esc(caption)+'</span></button>';
    }).join('');
    for(const {track:t,top:offset,h:th} of this.lanes){
      const y=offset-top;
      if(y>=h)break;
      if(y+th<=0)continue;
      if(t===this.picked){ctx.fillStyle='#ffffff18';ctx.fillRect(0,y,w,th);}
      ctx.fillStyle=this.fl?'#16242b':'#262625';ctx.fillRect(0,y+th-1,w,1);
      const gain=audible(this.set.tracks,t)?1:.46;
      if(t.type==='group'){
        const rows=this.children.get(t)||[],dh=(th-4)/rows.length;
        for(const [i,row] of rows.entries())for(const c of p.clips(row)){
          if(c.start>=to || c.end<=from)continue;
          ctx.fillStyle=clipColor(c,row)+'b0';
          ctx.fillRect(c.start*s-left,y+2+i*dh,Math.max(1,(c.end-c.start)*s-1),Math.max(.5,dh-.8));
        }
      }
      for(const c of p.clips(t)){
        if(c.start>=to || c.end<=from || c.end<=c.start)continue;
        const x=Math.round(c.start*s-left),bw=Math.max(1,Math.round(c.end*s-left)-x-1);
        const col=clipColor(c,t),header=th<30?4:th<44?11:14;
        let cy=y+header+1,ch=th-header-3;
        ctx.save();ctx.beginPath();ctx.rect(x,y+1,bw,th-2);ctx.clip();
        ctx.globalAlpha=c.disabled?.24:gain;
        const media=this.set.media[c.media];
        if(this.fl){
          [cy,ch]=flClip(ctx,c,x,y+1,bw,th-2,left,s);
          if(c.kind==='automation'){ctx.restore();continue;}
        }else{
          ctx.fillStyle=col;ctx.fillRect(x,y+1,bw,th-2);
          ctx.fillStyle='#e7e8e441';ctx.fillRect(x,cy,bw,ch);
          ctx.fillStyle='#14141435';ctx.fillRect(x,cy-1,bw,1);
          if(bw>22 && header>=10){
            const title=c.name || (c.relative||c.absolute||'').split(/[\\/]/).pop();
            const missing=c.kind==='audio' && !media;
            ctx.font=(header===11?'10':'11')+'px Arial, sans-serif';
            ctx.fillStyle=captionColor(col);
            ctx.fillText((missing?'Missing · ':'')+title,Math.max(x,0)+3,cy-2);
          }
          ctx.beginPath();ctx.rect(x,cy,bw,ch);ctx.clip();
          ctx.fillStyle='#141514';
        }
        if(c.kind==='midi'){
          const axis=this.axes.get(t),noteHeight=clamp((ch-2)/(axis.span+1),1.15,3);
          for(const n of noteParts(c,from,to,p.spb)){
            const py=cy+noteY(n.key,axis,ch);
            ctx.fillRect(n.at*s-left,py-noteHeight/2,Math.max(1,(n.end-n.at)*s-.65),noteHeight);
          }
        }else if(media?.peaks){
          const peaks=media.peaks,seconds=media.demo?media.spb*8:media.frames/media.rate;
          for(const [a,b,src,rate] of pieces(c,from,to,p.spb)){
            const end=Math.min(w,Math.ceil(b*s-left));
            for(let px=Math.max(0,Math.floor(a*s-left));px<end;px++){
              const sec=warpPoint(c,src+((px+left)/s-a)*rate,p.spb)[0];
              const peak=peaks[Math.floor(sec/seconds*peaks.length)]||0;
              const amp=Math.max(.4,Math.min(1,Math.sqrt(peak*1.8))*(ch-2)/2);
              ctx.fillRect(px,cy+ch/2-amp,1,amp*2);
            }
          }
        }else if(!media){
          ctx.fillStyle='#26262655';
          for(let j=Math.max(0,x)-ch;j<Math.min(x+bw,w);j+=7){
            ctx.beginPath();ctx.moveTo(j,cy+ch);ctx.lineTo(j+ch,cy);ctx.lineTo(j+ch+2,cy);ctx.lineTo(j+2,cy+ch);ctx.fill();
          }
        }
        ctx.restore();
      }
      if(this.showCurves && t.automation){
        for(const key of ['volume','pan']){
          if(!t.automation[key])continue;
          ctx.save();ctx.beginPath();
          const yAt=v=>y+th-4-(th-8)*(key==='volume'?Math.sqrt(v/2):(v+1)/2);
          for(const [beat,v] of segments(t,key,from,to))ctx.lineTo(beat*s-left,yAt(v));
          ctx.lineTo(w,yAt(mixValue(t,key,to)));
          ctx.lineWidth=3;ctx.strokeStyle='#191a1bc9';ctx.stroke();
          ctx.lineWidth=1.6;ctx.strokeStyle=key==='volume'?'#ff526b':'#6ce1ff';ctx.stroke();
          ctx.fillStyle=ctx.strokeStyle;
          for(const [beat,v] of t.automation[key]){
            if(beat>to)break;
            if(beat>=from)ctx.fillRect(beat*s-left-1.75,yAt(clamp(v,key==='volume'?0:-1,key==='volume'?2:1))-1.75,3.5,3.5);
          }
          ctx.restore();
        }
      }
    }
    this.tick();
  }
}
