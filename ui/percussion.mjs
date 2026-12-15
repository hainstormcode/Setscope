// Small locally synthesized one-shots. Cache a voice once per audio context.
const lengths={kick:.49,snare:.26,clap:.24,hat:.095,'open hat':.41,ride:.72,crash:.94,shaker:.16,tom:.37,rim:.09};
export function percussion(ctx,voice){
  const rate=ctx.sampleRate||44100;
  const buffer=ctx.createBuffer(1,Math.ceil(rate*lengths[voice]),rate),out=buffer.getChannelData(0);
  let seed=21539,previous=0;
  const tau=Math.PI*2;
  for(let i=0;i<out.length;i++){
    const t=i/rate,env=Math.exp(-6*i/out.length);
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const noise=seed/2147483648-1,high=(noise-previous)*.5;
    previous=noise;
    const tone=hz=>Math.sin(tau*hz*t);
    let x;
    switch(voice){
      case 'kick':x=Math.sin(tau*(49*t+2.6*(1-Math.exp(-61*t))))+.2*noise*Math.exp(-360*t);break;
      case 'tom':x=.85*Math.sin(tau*(114*t+1.5*(1-Math.exp(-38*t))))+.1*noise;break;
      case 'snare':x=.79*noise+.46*tone(192)*Math.exp(-24*t);break;
      case 'clap':x=(.75*noise+.25*high)*(t<.034?Math.exp(-180*(t%.011)):1);break;
      case 'rim':x=.35*(tone(550)+tone(1780))+.22*noise;break;
      case 'shaker':x=.74*high*Math.min(1,t*140);break;
      case 'ride':x=.36*high+.15*tone(3600)+.09*tone(5351);break;
      case 'crash':x=.6*high+.16*noise;break;
      default:x=high*.8+.07*tone(7250);
    }
    out[i]=x*env*Math.min(1,i/12);
  }
  return buffer;
}
