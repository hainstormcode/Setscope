// Overlap-add short grains. Grain centers follow the warp markers, while
// samples inside each grain advance at the requested semitone/cent ratio.
// Both channels use identical positions to preserve the stereo image.
export function stretch(ctx,input,offset,seconds,speed,ratio){
  const rate=input.sampleRate;
  const frames=Math.max(1,Math.round(seconds*rate));
  const out=ctx.createBuffer(input.numberOfChannels,frames,rate);
  const start=offset*rate;
  const first=Math.floor(start),last=Math.min(input.length,Math.ceil(start+frames*speed));
  if(last<=first)return out;
  const hop=Math.max(Math.round(rate*.004),Math.min(Math.round(rate*.024),Math.floor((last-first)/(2*ratio))));
  // Align successive overlaps with a nearby similar waveform. Re-anchor to
  // the warp map on every hop so pitch correction never accumulates drift.
  const centers=[start];
  const radius=Math.round(rate*.006),step=Math.max(1,Math.round(rate/16000));
  const ref=input.getChannelData(0);
  for(let base=hop;base<frames+hop;base+=hop){
    const target=start+base*speed,expected=centers.at(-1)+hop*ratio;
    const mid=Math.round(expected-hop*ratio/2),origin=Math.round(target-hop*ratio/2);
    const span=Math.floor(Math.min(hop*ratio*.36,rate*.005));
    let shift=0,best=Infinity;
    if(origin-radius<last && mid-span>=first && mid+span<last && span>0){
      const stride=Math.max(1,Math.floor(span/12));
      for(let d=-radius;d<=radius;d+=step){
        const candidate=origin+d;
        if(candidate-span<first || candidate+span>=last)continue;
        let error=0,power=.000001;
        for(let i=-span;i<=span;i+=stride){
          const x=ref[mid+i],y=ref[candidate+i];
          error+=(x-y)**2;power+=x*x+y*y;
        }
        const score=error/power+.02*(d/radius)**2;
        if(score<best){best=score;shift=d;}
      }
    }
    centers.push(target+shift);
  }
  const ramp=new Float32Array(Math.min(hop,frames));
  for(let n=0;n<ramp.length;n++)ramp[n]=.5-.5*Math.cos(Math.PI*n/hop);
  for(let ch=0;ch<input.numberOfChannels;ch++){
    const src=input.getChannelData(ch),dst=out.getChannelData(ch);
    for(let base=0;base<frames;base+=hop){
      const index=base/hop,anchor=centers[index];
      const count=Math.min(hop,frames-base);
      for(let n=0;n<count;n++){
        const a=anchor+n*ratio,b=centers[index+1]+(n-hop)*ratio;
        const ia=Math.floor(a),ib=Math.floor(b);
        const va=ia>=first && ia<last ? src[ia]+((src[ia+1]??src[ia])-src[ia])*(a-ia):null;
        const vb=ib>=first && ib<last ? src[ib]+((src[ib+1]??src[ib])-src[ib])*(b-ib):null;
        dst[base+n]=va===null?(vb??0):vb===null?va:va+(vb-va)*ramp[n];
      }
    }
  }
  return out;
}
