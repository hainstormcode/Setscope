'use strict';
const {clamp,upper}=require('../ui/timing.mjs');
const {mixValue}=require('../ui/automation.mjs');

// FL faders are exponential. Unity is 10000 on the rack and 12800 on
// inserts. These curves were checked against a native FL test-tone export.
const law=3/16000;
const gain=(raw,unity=12800)=>Math.expm1(clamp(raw,0,16000)*law)/Math.expm1(unity*law);
const fader=(level,unity=12800)=>Math.log1p(Math.max(0,level)*Math.expm1(unity*law))/law;
const tempo=0x40000005;
const address=(insert,id)=>0x20001f00+insert*0x400000+id;
function decode(address){
  const group=address>>>16,control=address&65535;
  if(address===tempo)return {insert:0,key:'tempo'};
  if(group<4096 && [0,1,7].includes(control))return {channel:group,key:control===0?'volume':control===1?'pan':'speaker'};
  // FL 25 widened the mixer address and moved send controls out of 1Fxx.
  const modern=group>=0x7000;
  if(!modern && (group<0x2000||group>=0x4000))return null;
  const insert=(group-(modern?0x7000:0x2000))>>6;
  if(control===0x1fc0||control===0x1fc1)return {insert,key:control===0x1fc0?'volume':'pan'};
  const route=control-(modern?0x2000:0x1f40);
  if(route>=0&&route<(modern?512:128))return {insert,key:'route'+route};
  return null;
}
function value(target,n,raw=false){
  const channel=target.channel!=null;
  switch(target.key){
    case 'tempo':return clamp(raw?n/1000:10+512*n,20,999);
    case 'pan':return clamp(raw?n/6400-(channel?1:0):2*n-1,-1,1);
    case 'speaker':return +(n>=.5);
    default:return gain(raw?n:n*(channel?12800:16000),channel?10000:12800);
  }
}
function encode(key,v){
  if(key==='tempo')return clamp((v-10)/512,0,1);
  if(key==='pan')return clamp((v+1)/2,0,1);
  return clamp(fader(key.startsWith('send') && v<=.000317?0:v)/16000,0,1);
}

// Sample curved Live segments and the nonlinear change of fader scale.
// Keep instantaneous changes as two points at the same beat.
function toFL(t,key,points,end){
  const result=[];
  const add=(time,v)=>{
    if(result.length>=100000)throw Error('Too many automation points on '+t.name);
    result.push([time,encode(key,v)]);
  };
  let a;
  for(const b of points){
    if(b[0]<0){a=b;continue;}
    if(!result.length && b[0]>0)add(0,mixValue(t,key,0));
    if(a && a[1]!==b[1] && b[0]>0 && b[0]>a[0]){
      if(a[0]<=-63072000)add(b[0],a[1]);
      else if(a.length===6 || key==='volume'||key.startsWith('send')){
        const start=Math.max(0,a[0]);
        const n=a.length===6?48:Math.max(1,Math.ceil(Math.abs(encode(key,a[1])-encode(key,b[1]))*32));
        for(let i=1;i<n;i++){
          const time=start+(b[0]-start)*i/n;
          add(time,mixValue(t,key,time));
        }
      }
    }
    add(b[0],b[1]);a=b;
  }
  if(!result.length)add(0,a[1]);
  if(result.at(-1)[0]<end)add(end,result.at(-1)[1]);
  if(key!=='volume'||!t.automation?.speaker)return result;
  // FL has no equivalent insert speaker envelope. Gate the gain while
  // retaining the changing level on both sides of every toggle.
  const gated=[];
  let on=!t.muted,i=0;
  for(const [time,state] of t.automation.speaker){
    if(time<=0){on=!!state;continue;}
    while(i<result.length && result[i][0]<time){
      const [x,y]=result[i++];gated.push([x,on?y:0]);
    }
    const y=encode('volume',mixValue(t,'volume',time));
    gated.push([time,on?y:0],[time,state?y:0]);on=!!state;
  }
  for(;i<result.length;i++)gated.push([result[i][0],on?result[i][1]:0]);
  return gated;
}

function flAutomation(d,warnings){
  const links=new Map(),channels=new Map(d.channels.map(ch=>[ch.id,ch]));
  const patterns=new Map(d.patterns.map(p=>[p.id,p]));
  const unknown=new Set(),curves=new Map();
  let count=0,work=0,approximated=false;
  for(const link of d.settings.links){
    if(!links.has(link.channel))links.set(link.channel,[]);
    links.get(link.channel).push(link);
  }
  function store(address,name,time,v,raw=false){
    const target=decode(address);
    if(!target){unknown.add(name);return;}
    if(++count>1500000)throw Error('Too many placed automation points.');
    if(!curves.has(address))curves.set(address,{...target,points:[]});
    curves.get(address).points.push([time,value(target,v,raw)]);
  }
  for(const t of d.tracks)for(const c of t.clips){
    if(c.disabled||t.muted)continue;
    const events=patterns.get(c.pattern)?.events;
    if(events?.length){
      const period=c.loop?c.loopEnd:Infinity;
      for(let start=c.start-c.offset;start<c.end;start+=period){
        if((work+=events.length)>8000000)throw Error('Too many repeated pattern events.');
        for(const [time,address,v] of events)if(time+start>=c.start&&time+start<c.end){
          store(address,c.name+' (pattern events)',time+start,v,true);
        }
        if(!(period>0)||start>c.start+10000*period)break;
      }
    }
    if(c.kind!=='automation')continue;
    const ch=channels.get(c.channel),points=c.points,ids=links.get(c.channel);
    if(!ids?.length||!points.length){unknown.add(c.name);continue;}
    const min=(ch.pan+1)/2,max=ch.volume;
    if((work+=ids.length)>8000000)throw Error('Too many automation links.');
    for(const {address:id,formula} of ids){
      const target=decode(id);
      if(!target){unknown.add(c.name);continue;}
      // Never evaluate project text. Recognize only the built-in inversion.
      const mapping=formula?.replace(/\s/g,'').toLowerCase();
      if(mapping && !['input','1-input'].includes(mapping)){unknown.add(c.name+' (custom formula)');continue;}
      const add=(time,v)=>{
        const input=clamp(min+v*(max-min),0,1);
        store(id,c.name,c.start+time-c.offset,mapping==='1-input'?1-input:input);
      };
      const stop=c.offset+c.end-c.start;
      const i=upper(points,c.offset);
      let a=points[Math.max(0,i-1)];
      if(!i)add(c.offset,a[1]);
      if(!i && a[0]>stop)continue;
      if(!i||a[0]===c.offset)add(a[0],a[1]);
      for(let j=i;j<points.length && a[0]<stop;j++){
        const b=points[j],from=Math.max(a[0],c.offset),to=Math.min(stop,b[0]);
        const tension=b[2]||0,kind=b[3]||0;
        if(tension || kind)approximated=true;
        const steps=a[1]===b[1]||kind===2?1:tension||kind?48:
          target.key==='volume'||target.key.startsWith('route')?Math.max(1,Math.ceil(Math.abs(a[1]-b[1])*16)):1;
        if(to>from)for(let k=0;k<steps;k++){
          if(!k && from===a[0])continue;
          const x=from+(to-from)*k/steps;
          add(x,interpolate(a,b,x));
        }
        if(kind===2 && to===b[0])add(to,a[1]);
        add(to,to===b[0]?b[1]:interpolate(a,b,to));
        a=b;
      }
      if(a[0]<c.offset)add(c.offset,a[1]);
      if(a[0]<stop)add(stop,a[1]);
    }
  }
  for(const [id,curve] of curves){
    const dest=curve.channel!=null?channels.get(curve.channel):d.settings.mixer[curve.insert]??={};
    if(!dest){unknown.add('unavailable channel '+curve.channel);continue;}
    const pts=curve.points.sort((a,b)=>a[0]-b[0]);
    const initial=d.settings.initial[id];
    if(pts[0][0]>0){
      const v=initial!=null?value(curve,initial,true):curve.key==='tempo'?d.bpm:curve.key==='speaker'?+dest.enabled:
        curve.key.startsWith('route')?dest.levels?.[+curve.key.slice(5)]:dest[curve.key];
      if(v!=null)pts.unshift([pts[0][0],v]);
    }
    (dest.automation??={})[curve.key]=pts;
  }
  if(unknown.size)warnings.push('Unmapped FL automation (including plug-in or unlinked controls) stays in the report. '+[...unknown].join(', ')+'.');
  if(approximated)warnings.push('FL tension and special curve shapes are sampled approximately. Check LFOs, overlapping clips and custom link formulas.');
}
function interpolate(a,b,x){
  let u=(x-a[0])/(b[0]-a[0]);
  const tension=b[2]||0;
  if(b[3]===2)return a[1];
  // FL single-curve tension follows an exponential with six decades at
  // full tension. Positive tension rises quickly, negative rises late.
  if(tension){
    const k=-Math.log(1e6)*tension;
    u=Math.expm1(k*u)/Math.expm1(k);
  }
  return a[1]+u*(b[1]-a[1]);
}
module.exports={flAutomation,toFL,address,tempo,gain,fader,decode};
