import {clamp,upper} from './timing.mjs';

export function gainLabel(gain){
  if(gain<=0)return '−∞';
  const db=Math.round(200*Math.log10(gain))/10;
  return (db>0?'+':'')+db.toFixed(1);
}
const limit=(key,value)=>key==='tempo'?clamp(value,1,1000):key==='pan'?clamp(value,-1,1):clamp(value,0,2);
function bezier(t,a,b){
  return 3*t*(1-t)*((1-t)*a+t*b)+t*t*t;
}
export function mixValue(track,key,beat){
  const points=track.automation?.[key];
  if(!points?.length)return limit(key,track[key]??(key==='volume'?1:0));
  const i=upper(points,beat),a=points[i-1],b=points[i];
  if(!a || !b)return limit(key,(a||b)[1]);
  if(a[0]<=-63072000 || a[1]===b[1] || beat===a[0])return limit(key,a[1]);
  let u=(beat-a[0])/(b[0]-a[0]);
  if(a.length===6){
    let lo=0,hi=1;
    for(let j=0;j<14;j++){
      const t=(lo+hi)/2;
      if(bezier(t,a[2],a[4])<u)lo=t;else hi=t;
    }
    u=bezier((lo+hi)/2,a[3],a[5]);
  }
  return limit(key,a[1]+(b[1]-a[1])*u);
}

// Keep both sides of same-beat jumps. Cut curves at window edges so playback
// starts at the right value even when seeking into the middle of a fade.
export function* segments(track,key,from,to){
  const points=track.automation?.[key];
  if(!points?.length)return;
  yield [from,mixValue(track,key,from),false];
  let beat=from;
  for(let i=upper(points,from);i<points.length;i++){
    const a=points[i-1],b=points[i],end=Math.min(b[0],to);
    if(a?.length===6 && a[0]>-63072000 && end>beat){
      const steps=clamp(Math.ceil((end-beat)*12),2,48);
      for(let j=1;j<steps;j++){
        const x=beat+(end-beat)*j/steps;
        yield [x,mixValue(track,key,x),true];
      }
    }
    const ramp=!!a && a[0]>-63072000 && b[0]>beat;
    yield [end,end===b[0]?limit(key,b[1]):mixValue(track,key,end),ramp];
    if(b[0]>to)break;
    beat=end;
  }
}
