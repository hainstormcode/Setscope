'use strict';
const {clamp,upper}=require('../ui/timing.mjs');
const {mixValue}=require('../ui/automation.mjs');
const {toFL,tempo,address}=require('./fl-controls.cjs');

function connect(edges,source,target){
  if(!target)return true;
  const seen=new Set(),pending=[target];
  while(pending.length){
    const id=pending.pop();
    if(id===source)return false;
    if(seen.has(id))continue;
    seen.add(id);
    for(const next of edges.get(id)||[])pending.push(next);
  }
  if(!edges.has(source))edges.set(source,[]);
  edges.get(source).push(target);
  return true;
}

// The send to Master has no separate Live knob. When it is the only
// output, combine it with the insert gain, preserving same-beat switches.
function masterGain(row,m,parallel,skipped){
  const a=row.automation,route=a.route0,level=m.levels?.[0]??1;
  if(parallel&&(route||level!==1))skipped.add(row.name);
  if(route){
    if(!a.volume)a.volume=route.map(([x,v])=>[x,v*row.volume]);
    else{
      const times=[...new Set([...a.volume,...route].map(([x])=>x))].sort((x,y)=>x-y);
      const points=[];
      for(const time of times){
        const before=key=>{
          const list=a[key],i=upper(list,time)-1;
          return i>0&&list[i-1][0]===time?list[i-1][1]:mixValue(row,key,time);
        };
        const left=before('volume')*before('route0');
        const right=mixValue(row,'volume',time)*mixValue(row,'route0',time);
        if(left!==right)points.push([time,left]);
        points.push([time,right]);
      }
      a.volume=points;
    }
    delete a.route0;
  }else if(a.volume)a.volume=a.volume.map(([x,v])=>[x,v*level]);
  row.volume*=level;
}

// Allocate inserts before automation lanes. Playlist indexes and mixer
// indexes are independent, including when the Set has empty groups.
function toMixer(p,d){
  const sources=new Map(d.tracks.map(t=>[t.id,t]));
  const byId=new Map(p.tracks.slice(0,125).map((t,i)=>[t.sourceId,i+1]));
  const returns=d.tracks.filter(t=>t.type==='return').map(t=>byId.get(t.id));
  const edges=new Map(),skipped=new Set(),unmapped=new Set();
  const rows=p.tracks.slice();
  let count=0,gated=0;
  for(const [i,row] of [p.masterMix,...rows].entries()){
    if(!row)continue;
    const t=sources.get(i?row.sourceId:'main');
    if(!t)continue;
    if(i>125){skipped.add(t.name);continue;}
    row.insert=i;
    row.routes={};
    if(i){
      const out=t.routing?.AudioOutputRouting||(t.group!=='-1'?'AudioOut/GroupTrack':'AudioOut/Main');
      const match=out.match(/^AudioOut\/Track\.(\d+)\/TrackIn$/);
      let target=0;
      if(out==='AudioOut/GroupTrack')target=byId.get(t.group);
      else if(match)target=byId.get(match[1]);
      else if(!['AudioOut/Main','AudioOut/Master','AudioOut/None','AudioOut/SendsOnly'].includes(out))skipped.add(t.name);
      if(!['AudioOut/None','AudioOut/SendsOnly'].includes(out)){
        if(target==null || !connect(edges,i,target)){skipped.add(t.name);target=0;}
        row.routes[target]=1;
      }
      for(const s of t.sends||[]){
        if(!s.enabled || s.level<=.000317 && !t.automation?.['send'+s.index])continue;
        const dest=returns[s.index];
        if(!dest||!connect(edges,i,dest)){skipped.add(t.name);continue;}
        row.routes[dest]=s.level<=.000317?0:s.level;
      }
    }
    if(t.otherEnvelopes)unmapped.add(t.name);
    const automation={...t.automation};
    const toggles=automation.speaker?.some(([time])=>time>=0);
    if(toggles){
      delete automation.speaker;
      automation.volume??=[[0,t.volume]];
    }
    for(const [key,points] of Object.entries(automation)){
      const automated=points.some(([time])=>time>=0);
      if(!automated&&!(key==='volume'&&toggles))continue;
      let id;
      if(key==='volume')id=address(i,192);
      else if(key==='pan')id=address(i,193);
      else if(key==='tempo' && !i)id=tempo;
      else if(key.startsWith('send') && row.routes[returns[+key.slice(4)]]!=null)id=address(i,64+returns[+key.slice(4)]);
      else {unmapped.add(t.name);continue;}
      if(p.tracks.length>=500 || points.at(-1)[0]>1000000){unmapped.add(t.name);continue;}
      const name=t.name+' · '+(key.startsWith('send')?'Send to '+rows[returns[+key.slice(4)]-1].name:key);
      const end=Math.max(p.beats,points.at(-1)[0],toggles?t.automation.speaker.at(-1)[0]:0,1/960);
      if(end>1000000){unmapped.add(t.name);continue;}
      const data=toFL(t,key,points,end);
      if(toggles&&key==='volume'){row.muted=false;gated++;}
      count+=data.length;
      if(count>1500000)throw Error('Too many automation points for FL Studio.');
      p.tracks.push({type:'automation',name,color:t.color,clips:[{name,kind:'automation',start:0,end,
        address:id,points:data,color:t.color}]});
    }
  }
  if(d.settings.preFader?.length)p.warnings.push('FL sends are post-fader. Check pre-fader returns '+d.settings.preFader.map(i=>i+1).join(', ')+'.');
  if(skipped.size)p.warnings.push('Check external, feedback or unavailable mixer routes on '+[...skipped].join(', ')+'. Unsupported direct outputs use Master.');
  if(unmapped.size||d.settings.envelopes> d.tracks.reduce((sum,t)=>sum+Object.keys(t.automation||{}).length,0)){
    p.warnings.push('Device, clip, meter or unavailable mixer envelopes cannot be linked automatically. Check '+([...unmapped].join(', ')||'the source Set')+'. Available arrangement points are in Conversion.json.');
  }
  const lanes=p.tracks.length-rows.length;
  if(gated)p.warnings.push('Track on/off switches are folded into volume automation on '+gated+' inserts. Check effect tails.');
  if(lanes)p.warnings.push(lanes+' editable FL automation clips. Curved segments are sampled. Check tempo limits (10–522 BPM) and fader interpolation.');
}

// Follow only reachable inserts. A shared bus must process the sum once.
// Parallel paths use Live returns. A serial path becomes a Live group when
// it takes multiple sources, or a single inline mixer when it takes one.
function toLive(p,mixer,effects,embed){
  const edges=new Map(),nodes=new Map(),returns=new Set(),skipped=new Set(),sidechains=new Set();
  const children=new Map(),order=new Map();
  const addChild=(id,t)=>{
    if(!children.has(id))children.set(id,[]);
    children.get(id).push(t);
  };
  function visit(id){
    if(!id||nodes.has(id))return;
    const m=mixer[id]||{};
    const row={type:'group',name:m.name||'Insert '+id,tint:m.tint,volume:m.volume??1,pan:m.pan||0,muted:!!m.muted,
      automation:{...m.automation},clips:[],sends:[],insert:id};
    nodes.set(id,row);
    const routes=[];
    for(const dest of m.routes||[0]){
      const level=m.levels?.[dest]??1;
      if(!level&&!m.automation?.['route'+dest]){sidechains.add(row.name+' → '+(mixer[dest]?.name||dest));continue;}
      if(!connect(edges,id,dest)){skipped.add(row.name);continue;}
      routes.push(dest);
    }
    const primary=routes.includes(0)?0:routes.find(j=>(m.levels?.[j]??1)===1&&!m.automation?.['route'+j]);
    row.parent=primary;
    for(const dest of routes){
      if(dest!==primary)returns.add(dest);
      visit(dest);
    }
  }
  for(const [i,t] of p.tracks.entries()){
    order.set(t,i);
    if(t.placeholder)continue;
    addChild(t.insert||0,t);
    visit(t.insert);
  }
  for(const t of p.tracks.filter(t=>t.placeholder)){
    if(![...nodes.values()].some(row=>row.name===t.name))addChild(0,t);
  }
  // Live returns cannot be children of groups. Continue their output chain
  // through additional returns until it reaches Main.
  for(const id of returns){
    const parent=nodes.get(id).parent;
    if(parent)returns.add(parent);
  }
  for(const row of nodes.values()){
    if(row.parent && !returns.has(row.parent))addChild(row.parent,row);
  }
  const returnIds=[...returns].slice(0,12);
  const result=[];
  function send(t,id,level,points){
    const index=returnIds.indexOf(id);
    if(index<0){skipped.add(t.name);return;}
    (t.sends??=[])[index]=clamp(level,0,1);
    if(level>1)skipped.add(t.name);
    if(points)(t.automation??={})['send'+index]=points.map(([x,y])=>[x,clamp(y,0,1)]);
  }
  function position(t){
    if(!order.has(t))order.set(t,Math.min(...(children.get(t.insert)||[]).map(position)));
    return order.get(t);
  }
  function place(t,parent){
    const members=t.type==='group'?children.get(t.insert):null;
    if(members?.length===1 && members[0].type!=='group' && !members[0].automation&&
      (!t.vst.length || members[0].volume===1&&members[0].pan===0)){
      const child=members[0];
      if(t.automation.volume)t.automation.volume=t.automation.volume.map(([x,v])=>[x,v*child.volume]);
      if(t.automation.pan)t.automation.pan=t.automation.pan.map(([x,v])=>[x,clamp(v+child.pan,-1,1)]);
      child.volume*=t.volume;child.pan=clamp(child.pan+t.pan,-1,1);child.muted||=t.muted;
      child.vst.push(...t.vst);
      Object.assign(child,{sends:t.sends,output:t.output,automation:t.automation});
      t=child;
    }
    t.group=parent==null?'-1':String(parent);
    result.push(t);
    if(t.type==='group'){
      const index=result.length;
      for(const child of (members||[]).sort((a,b)=>position(a)-position(b)))place(child,index);
    }
  }
  for(const [id,row] of nodes){
    const m=mixer[id]||{};
    row.vst=embed(effects.get(id)||[],row.name,false);
    if(returns.has(id)){
      row.type='return';
      for(const child of children.get(id)||[]){
        child.output='AudioOut/None';send(child,id,1);addChild(0,child);
      }
    }
    if(row.parent===0)masterGain(row,m,edges.has(id),skipped);
    else if(row.parent==null||returns.has(row.parent))row.output='AudioOut/None';
    for(const j of edges.get(id)||[]){
      if(row.parent===j&&!returns.has(j))continue;
      send(row,j,m.levels?.[j]??1,m.automation?.['route'+j]);
      delete row.automation['route'+j];
    }
    for(const key of Object.keys(row.automation))if(key.startsWith('route')){
      skipped.add(row.name);delete row.automation[key];
    }
    if(!returns.has(id)&&(!row.parent||returns.has(row.parent)))addChild(0,row);
  }
  for(const t of (children.get(0)||[]).sort((a,b)=>position(a)-position(b)))place(t);
  for(const id of returnIds)result.push(nodes.get(id));
  p.tracks.splice(0,p.tracks.length,...result);
  if(result.length>1024)throw Error('Too many Live tracks including mixer buses.');
  if(sidechains.size)p.warnings.push('Reconnect zero-level sidechains manually. '+[...sidechains].join(', ')+'.');
  if(skipped.size||returns.size>12)p.warnings.push('Some feedback paths, boosted sends, master route automation or returns beyond Live’s 12-return limit cannot transfer. Check '+[...skipped].join(', ')+'.');
  if(nodes.size)p.warnings.push('Shared inserts become Live buses. Check pan laws, send levels, mixer EQ, external I/O and effects. Single direct inserts may combine with their channel.');
  const unused=Object.entries(mixer).filter(([id,m])=>+id&&!nodes.has(+id)&&m.automation);
  if(unused.length)p.warnings.push('Automation on disconnected mixer inserts remains in the report. '+unused.map(([id,m])=>m.name||id).join(', ')+'.');
  const n=result.concat(p.masterMix||[]).reduce((n,t)=>n+Object.keys(t.automation||{}).length,0);
  if(n)p.warnings.push(n+' mixer or tempo envelopes mapped to Live. Check interpolation and control ranges.');
}
module.exports={toMixer,toLive};
