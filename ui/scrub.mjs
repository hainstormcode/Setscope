import {clamp} from './timing.mjs';
import {pointerBeat} from './arrangement.mjs';

// Suspend voices once per gesture. Update the display at pointer speed without
// spawning new oscillators or rereading audio for every intermediate position.
export class Scrub {
  constructor(player,paint){
    this.player=player;
    this.paint=paint;
  }
  start(id,offset=0){
    if(this.active || !this.player.duration)return false;
    this.resume=this.player.playing;
    this.player.pause();
    this.beat=this.origin=this.player.beat;
    this.id=id;this.offset=offset;this.active=true;
    return true;
  }
  move(x,scroll,scale,division){
    if(!this.active)return;
    this.beat=pointerBeat(x-this.offset,scroll,scale,this.player.duration,division);
    this.paint();
  }
  end(cancel=false){
    if(!this.active)return;
    this.active=false;
    this.player.seek(cancel?this.origin:this.beat,this.resume,!cancel);
  }
}

// Support dragging both the visible line and the underlying timeline. Pointer
// capture keeps the gesture alive beyond the viewport and above other tracks.
export function bindScrub(timeline,root){
  const {player,sc}=timeline;
  const scrub=new Scrub(player,()=>timeline.tick());
  let overview=false,frame=0,clientX=0,scrolled=false,grabbed=false;
  let pending=null;
  function drag(e){
    const p=pending;
    if(!p || p.id!==e.pointerId || Math.abs(e.clientX-p.x)<3)return;
    pending=null;
    if(scrub.start(p.id,p.offset))root.classList.add('scrubbing');
  }
  function move(){
    const bounds=sc.getBoundingClientRect();
    const x=clientX-bounds.left;
    if(overview){
      scrub.move(x,0,timeline.overviewScale,timeline.grid.division);
      const at=scrub.beat*timeline.scale;
      if(at<sc.scrollLeft || at>sc.scrollLeft+sc.clientWidth)sc.scrollLeft=at-sc.clientWidth/2;
      return;
    }
    scrub.move(x,sc.scrollLeft,timeline.scale,timeline.grid.division);
    if(!frame && timeline.zoom>1 && (x<0 || x>sc.clientWidth)){
      frame=requestAnimationFrame(()=>{
        frame=0;
        if(!scrub.active)return;
        const before=sc.scrollLeft;
        sc.scrollLeft+=clamp(x<0?x:x-sc.clientWidth,-36,36);
        if(before!==sc.scrollLeft){scrolled=true;move();}
      });
    }
  }
  function finish(cancel){
    if(pending){
      const {id,beat}=pending;pending=null;
      if(root.hasPointerCapture(id))root.releasePointerCapture(id);
      if(!cancel)player.mark(beat);
      return;
    }
    if(!scrub.active)return;
    cancelAnimationFrame(frame);frame=0;
    const id=scrub.id;
    if(root.hasPointerCapture(id))root.releasePointerCapture(id);
    root.classList.remove('scrubbing');
    scrub.end(cancel);
    if(scrolled || cancel)timeline.revealBeat(player.beat);
    timeline.tick();
  }
  root.onpointerdown=e=>{
    if(!timeline.set || !timeline.scale || e.button!==0 || !e.isPrimary || pending || scrub.active)return;
    const hit=e.target.closest('#needle,#ruler,#scroll,#overview');
    if(!hit || e.target.closest('.marker'))return;
    const rect=hit.getBoundingClientRect();
    if(hit===sc && (e.clientY-rect.top>=sc.clientHeight || e.clientX-rect.left>=sc.clientWidth))return;
    overview=hit.id==='overview';grabbed=hit.id==='needle';scrolled=false;
    const offset=grabbed?e.clientX-rect.left-rect.width/2:0;
    // Keep the audio clock running until a deliberate horizontal drag.
    if(player.playing || player.starting){
      const x=e.clientX-sc.getBoundingClientRect().left-offset;
      pending={id:e.pointerId,x:e.clientX,offset,beat:pointerBeat(x,overview?0:sc.scrollLeft,
        overview?timeline.overviewScale:timeline.scale,player.duration,timeline.grid.division)};
    }else if(!scrub.start(e.pointerId,offset))return;
    e.preventDefault();
    root.setPointerCapture(e.pointerId);
    if(!pending)root.classList.add('scrubbing');
    root.focus({preventScroll:true});
    if(!grabbed){
      const y=e.clientY-rect.top+sc.scrollTop;
      timeline.picked=hit===sc?timeline.lanes.find(l=>l.top+l.h>y)?.track||null:null;
      timeline.labels();timeline.redraw();
    }
    if(!pending){clientX=e.clientX;move();}
  };
  root.onpointermove=e=>{
    drag(e);
    if(!scrub.active || e.pointerId!==scrub.id)return;
    clientX=e.clientX;move();
  };
  root.onpointerup=e=>{
    drag(e);
    if(pending?.id===e.pointerId)return finish(false);
    if(!scrub.active || e.pointerId!==scrub.id)return;
    clientX=e.clientX;move();finish(false);
  };
  root.onpointercancel=root.onlostpointercapture=e=>{if(e.pointerId===(pending?.id??scrub.id))finish(true);};
  window.addEventListener('blur',()=>finish(true));
  scrub.cancel=()=>finish(true);
  return scrub;
}
