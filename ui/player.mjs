import {pcm,audioParts,noteParts,clamp,pitch} from './timing.mjs';
import {synthesize} from './examples.mjs';
import {Mixer} from './mixer.mjs';
import {stretch} from './stretch.mjs';
import {drumType,drumVoice} from '../src/drums.mjs';
import {percussion} from './percussion.mjs';
export class Player {
  constructor(onChange,onIssue) {
    this.onChange=onChange;this.onIssue=onIssue;this.token=0;this.playing=false;
    this.hits=new Map();this.volume=.64;this.position=0;this.sources=new Set();this.buffers=new Map();this.loads=new Map();
  }
  load(set){
    this.pause();this.set=set;
    this.channels=new Map(set.channels?.map(c=>[c.id,c]));
    for(const t of set.tracks){
      if(set.format==='flp')continue;
      t.voice=t.type==='midi'?drumType(t.name):null;
      t.drum=!!t.voice;
    }
    this.spb=60/(set.bpm || 120);
    this.duration=set.beats;
    if(set.locators?.length) this.duration=Math.max(this.duration,set.locators.at(-1).time+set.barsize);
    this.position=this.anchor=this.beginning();
    this.buffers.clear();this.loads.clear();this.used=0;
    this.onChange();
  }
  clips(t){return t.clips;}
  beginning(){
    if(this.set.format==='flp')return 0;
    let beat=Infinity;
    for(const t of this.set.tracks)for(const c of this.clips(t))if(!c.disabled)beat=Math.min(beat,c.start);
    return isFinite(beat)?Math.max(0,beat):0;
  }
  get beat(){
    return this.playing?clamp(this.position+(this.ctx.currentTime-this.startTime)/this.spb,this.position,this.duration):this.position;
  }
  async toggle(){
    if(this.playing || this.starting){this.stop();return;}
    this.position=this.anchor;
    return this.play();
  }
  async play(){
    if(!this.duration)return;
    if(!this.ctx){
      const ctx=this.ctx=new AudioContext({latencyHint:'playback'});
      this.master=ctx.createGain();this.master.gain.value=this.volume;
      const limit=ctx.createDynamicsCompressor();
      limit.threshold.value=-6;limit.ratio.value=12;limit.attack.value=.003;limit.release.value=.12;
      this.master.connect(limit).connect(ctx.destination);
    }
    const token=++this.token;
    this.starting=true;
    try{await this.ctx.resume();}
    finally{if(token===this.token)this.starting=false;}
    if(token!==this.token || this.playing)return;
    if(this.position>=this.duration-.001)this.position=this.anchor=this.beginning();
    this.mixer=new Mixer(this.ctx,this.set.tracks,this.master,this.position);
    this.startTime=this.ctx.currentTime+.12;this.playing=true;
    this.cursor=this.position;
    this.schedule();this.timer=setInterval(()=>this.schedule(),120);
    this.onChange();
  }
  mix(){this.mixer?.update();}
  stop(){
    this.pause();
    if(this.set?.format==='flp'){this.position=this.anchor;this.onChange();}
  }
  mark(beat){
    if(this.playing || this.starting){
      this.anchor=clamp(beat,0,this.duration);
      this.onChange();
    }else this.seek(beat,false);
  }
  setVolume(val){this.volume=val;if(this.master)this.master.gain.setTargetAtTime(val,this.ctx.currentTime,.01);}
  pause(){
    this.starting=false;this.token++;clearInterval(this.timer);
    if(this.playing)this.position=this.beat;
    this.playing=false;
    for(const s of this.sources){try{s.stop();}catch{}}
    this.sources.clear();
    this.mixer?.close();this.mixer=null;
    this.onChange();
  }
  seek(beat,resume=this.playing,remember=true){
    this.pause();this.position=clamp(beat,0,this.duration);
    if(remember)this.anchor=this.position<this.duration?this.position:this.beginning();
    if(resume && this.position<this.duration)this.play();
    this.onChange();
  }
  time(beat){return this.startTime+(beat-this.position)*this.spb;}
  register(s){
    this.sources.add(s);s.onended=()=>{this.sources.delete(s);s.disconnect();};
  }
  async sample(id,offset,duration){
    const h=this.set.media[id],rev=this.set.revision;
    if(h.demo || h.encoded){
      const existing=this.buffers.get(id);
      if(existing){this.buffers.delete(id);this.buffers.set(id,existing);return [existing,offset];}
      if(!this.loads.has(id)){
        const set=this.set;
        const promise=(async()=>{
          const buffer=h.demo?synthesize(this.ctx,h):await window.setscope.audio(rev,id,0,1).then(b=>this.ctx.decodeAudioData(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)));
          if(this.set===set){
            while(this.used>160*1024**2 && this.buffers.size){
              const [key,v]=this.buffers.entries().next().value;
              this.used-=v.length*v.numberOfChannels*4;this.buffers.delete(key);
            }
            this.used+=buffer.length*buffer.numberOfChannels*4;this.buffers.set(id,buffer);
          }
          return buffer;
        })();
        this.loads.set(id,promise);
        promise.finally(()=>{if(this.loads.get(id)===promise)this.loads.delete(id);}).catch(()=>{});
      }
      return [await this.loads.get(id),offset];
    }
    const first=Math.floor(offset*h.rate);
    if(first>=h.frames)return [null,0];
    const raw=await window.setscope.audio(rev,id,first,Math.ceil(duration*h.rate)+2);
    return [pcm(raw,h,this.ctx),offset-first/h.rate];
  }
  async audio(t,c,p,token){
    if(c.media<0 || !this.set.media[c.media])return;
    const when=this.time(p.at),finish=this.time(p.end),voiceRevision=t.voiceRevision;
    try {
      let [buf,off]=await this.sample(c.media,p.offset,(finish-when)*p.speed);
      if(token!==this.token || t.voiceRevision!==voiceRevision || !buf || this.ctx.currentTime>=finish)return;
      let speed=p.speed;
      // Live's unwarped clips already advance in seconds at the pitch rate.
      // For warped clips the pitch is independent of the beat-to-source map.
      if(c.warped && Math.abs(speed-pitch(c))>.00001){
        buf=stretch(this.ctx,buf,off,finish-when,speed,pitch(c));
        speed=1;off=0;
      }
      const begin=Math.max(this.ctx.currentTime,when),offset=off+(begin-when)*speed;
      if(begin>=finish || offset>=buf.duration)return;
      const s=this.ctx.createBufferSource(),g=this.ctx.createGain();
      s.track=t;s.buffer=buf;s.playbackRate.value=speed;g.gain.value=clamp(c.gain,0,3);
      s.connect(g).connect(this.mixer.input(t));this.register(s);
      s.start(begin,offset);s.stop(finish);
    }catch(e){if(token===this.token)this.onIssue(c.name||c.relative||'Audio',e.message);}
  }
  toggleDrum(t){
    if(!t.voice)return;
    t.drum=!t.drum;
    t.voiceRevision=(t.voiceRevision||0)+1;
    if(!this.playing)return;
    // Replace just this lane's queued notes, preserving the transport and other voices.
    for(const s of this.sources)if(s.track===t){s.stop();this.sources.delete(s);}
    const from=this.beat;
    this.scheduleTrack(t,from,this.cursor,from);
  }
  note(t,n,kind=t.voice) {
    if(n.key<0 || n.key>127 || this.sources.size>2500)return;
    const when=Math.max(this.ctx.currentTime,this.time(n.at)),end=this.time(n.end);
    if(end<=when)return;
    if(t.drum && kind){
      const voice=drumVoice(kind,n.key);
      if(!this.hits.has(voice))this.hits.set(voice,percussion(this.ctx,voice));
      const hit=this.ctx.createBufferSource(),env=this.ctx.createGain();
      hit.track=t;hit.buffer=this.hits.get(voice);
      env.gain.value=(voice==='kick'?.35:.22)*clamp(n.velocity/127,0,1);
      hit.connect(env).connect(this.mixer.input(t));this.register(hit);hit.start(when);
      return;
    }
    const osc=this.ctx.createOscillator(),env=this.ctx.createGain();
    osc.track=t;osc.type='sawtooth';osc.frequency.value=440*2**((n.key-69)/12);
    const peak=.055*clamp(n.velocity/127,0,1);
    env.gain.setValueAtTime(0,when);
    env.gain.linearRampToValueAtTime(peak,Math.min(when+.009,end));
    env.gain.setValueAtTime(peak,end);env.gain.linearRampToValueAtTime(0,end+.025);
    osc.connect(env).connect(this.mixer.input(t));this.register(osc);
    osc.start(when);osc.stop(end+.03);
  }
  schedule(){
    if(!this.playing)return;
    if(this.beat>=this.duration){
      if(this.set.patternMode)this.seek(0,true);
      else this.stop();
      return;
    }
    // Schedule bounded windows. Start MIDI notes once, preserving sustained notes across windows.
    const from=this.cursor;
    if(from>this.beat+1.1/this.spb)return;
    const to=Math.min(this.duration,from+1.5/this.spb);
    if(to<=from)return;
    this.cursor=to;
    this.mixer.schedule(from,to,beat=>this.time(beat));
    for(const t of this.set.tracks)this.scheduleTrack(t,from,to,this.position);
  }
  scheduleTrack(t,from,to,playFrom){
    for(const c of this.clips(t)){
      if(c.disabled || c.end<=from || c.start>=to)continue;
      if(c.kind==='audio'){
        // A sliced drum recording is one hit per placement, even if its
        // source is missing. Never retrigger the tail at a scheduler boundary.
        if(t.drum && c.voice){
          if(c.start>=from)this.note(t,{at:c.start,end:c.end,key:36,velocity:105},c.voice);
          continue;
        }
        for(const p of audioParts(c,from,to,this.spb))this.audio(t,c,p,this.token);
      }else if(c.kind==='midi'){
        for(const n of noteParts(c,from,to,this.spb,playFrom)){
          const channel=this.channels.get(n.channel);
          if(channel?.enabled===false)continue;
          // A single FL pattern may contain a full kit and melodic voices.
          const voice=channel?.voice || c.voice || (t.channels?.length>1?drumType(t.name):t.voice);
          this.note(t,n,voice);
        }
      }
    }
  }
}
