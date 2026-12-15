import {clamp,family,audible} from './timing.mjs';

import {mixValue,segments} from './automation.mjs';

export function panLabel(value){
  const n=Math.round(clamp(value,-1,1)*50);
  return n ? Math.abs(n)+(n<0?'L':'R') : 'C';
}

// One stereo tap per bus, downstream of mute, gain and pan. Analyser outputs
// need no connection. Their data never goes back into the signal path.
export class Mixer {
  constructor(ctx,tracks,output,beat=0){
    this.ctx=ctx;
    this.tracks=tracks;
    this.buses=new Map();
    this.samples=new Float32Array(2048);
    for(const t of tracks){
      const input=ctx.createGain(),gate=ctx.createGain(),pan=ctx.createStereoPanner();
      input.gain.value=mixValue(t,'volume',beat);
      pan.pan.value=mixValue(t,'pan',beat);
      input.connect(gate).connect(pan);
      const split=ctx.createChannelSplitter(2);
      pan.connect(split);
      const meters=[0,1].map(ch=>{
        const analyser=ctx.createAnalyser();
        analyser.fftSize=this.samples.length;
        split.connect(analyser,ch);
        return analyser;
      });
      this.buses.set(t,{input,gate,pan,split,meters,levels:[0,0]});
    }
    for(const [t,bus] of this.buses){
      const parent=family(tracks,t)[1];
      // A corrupt circular group assignment must never create a feedback loop.
      const safe=parent && !family(tracks,parent).includes(t);
      bus.pan.connect(safe?this.buses.get(parent).input:output);
    }
    this.update(true);
  }
  input(t){return this.buses.get(t).input;}
  schedule(from,to,time){
    for(const [t,b] of this.buses){
      if(!t.automation)continue;
      for(const key of ['volume','pan']){
        const param=key==='volume'?b.input.gain:b.pan.pan;
        for(const [beat,value,ramp] of segments(t,key,from,to)){
          if(ramp)param.linearRampToValueAtTime(value,time(beat));
          else param.setValueAtTime(value,time(beat));
        }
      }
    }
  }
  update(initial=false){
    for(const [t,b] of this.buses){
      const amp=audible(this.tracks,t)?1:0;
      if(initial)b.gate.gain.value=amp;
      else b.gate.gain.setTargetAtTime(amp,this.ctx.currentTime,.007);
    }
  }
  read(t,decay){
    const {meters,levels}=this.buses.get(t);
    for(let ch=0;ch<2;ch++){
      meters[ch].getFloatTimeDomainData(this.samples);
      let peak=0;
      for(let i=0;i<this.samples.length;i++)peak=Math.max(peak,Math.abs(this.samples[i]));
      // -60 to +6 dB, instantaneous attack, gradual fall.
      levels[ch]=Math.max(levels[ch]-decay,clamp((60+20*Math.log10(peak))/66,0,1));
    }
    return levels;
  }
  close(){
    for(const b of this.buses.values()){
      b.input.disconnect();b.gate.disconnect();b.pan.disconnect();b.split.disconnect();
    }
    this.buses.clear();
  }
}
