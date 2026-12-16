'use strict';
// FL 20.9 container and 32-byte Playlist entries. Use the highest native
// PPQ for fractional MIDI positions, preserving absolute beat endpoints.
const {wrapper}=require('./vst3.cjs');
const {color,clamp}=require('../ui/timing.mjs');
const ppq=960;
const ticks=beat=>Math.round(beat*ppq);
const rgb=i=>Buffer.from(color(i).slice(1),'hex').readUIntLE(0,3);
function event(id,value){
  if(id<192){
    const size=id<64?1:id<128?2:4,b=Buffer.alloc(1+size);
    b[0]=id;b.writeUIntLE(value,1,size);return b;
  }
  const bytes=Buffer.isBuffer(value)?value:Buffer.from(value+'\0',id===199?'ascii':'utf16le');
  const header=[id];
  let n=bytes.length;
  while(n>=128){header.push((n&127)|128);n>>>=7;}
  header.push(n);return Buffer.concat([Buffer.from(header),bytes]);
}
function noteData(p){
  const b=Buffer.alloc(24*p.notes.length);
  p.notes.forEach(([time,duration,key,velocity],i)=>{
    const j=i*24;
    b.writeUInt32LE(ticks(time),j);b.writeUInt16LE(0x4000,j+4);b.writeUInt16LE(p.channel,j+6);
    b.writeUInt32LE(Math.max(1,ticks(time+duration)-ticks(time)),j+8);b.writeUInt16LE(key,j+12);
    b.set([120,0,64,0,64,clamp(Math.round(velocity),1,127),128,128],j+16);
  });
  return b;
}
function playlist(c,lane,id){
  const b=Buffer.alloc(32),duration=Math.max(1,ticks(c.end)-ticks(c.start));
  b.writeUInt32LE(ticks(c.start));b.writeUInt16LE(20480,4);b.writeUInt16LE(id,6);
  b.writeUInt32LE(duration,8);b.writeUInt16LE(499-lane,12);
  b.set([120,0,64,c.disabled?32:0,64,100,128,128],16);
  if(c.kind==='audio'){
    b.writeFloatLE(c.offset*1000,24);b.writeFloatLE((c.offset+c.seconds)*1000,28);
  }else b.writeUInt32LE(duration,28);
  return b;
}
function plugin(add,state,insert,slot,name,color){
  add(201,state?'Fruity Wrapper':'');
  const b=Buffer.alloc(52);
  b.writeUInt32LE(insert);b.writeUInt32LE(slot,4);b.writeInt32LE(state?2:-1,8);
  b.writeUInt32LE(insert?321:state?336:80,16);
  if(!state)b.writeUInt32LE(3,20);
  add(212,b);if(name)add(203,name);
  add(155,0);add(128,color);
  if(state)add(213,wrapper(state));
}
function writeFLP(p){
  const events=[],channels=[],patterns=[],items=[],inserts=[p.master||[]];
  const add=(id,v)=>events.push(event(id,v));
  for(const [i,t] of p.tracks.entries()){
    const insert=i<125?i+1:0;
    if(insert)inserts.push((t.vst||[]).filter(s=>!s.instrument));
    const seen=new Map();
    function channel(c){
      const gain=c?.gain??1,key=JSON.stringify([c?.asset?.relative,gain,c?.name,c?.color]);
      if(!seen.has(key)){
        const id=channels.length;
        seen.set(key,id);
        channels.push({name:c?.name||t.name,color:rgb(c?.color??t.color),sample:c?.asset?.relative,insert,
          state:t.vst?.find(s=>s.instrument),volume:(t.volume??1)*gain,pan:t.pan||0,enabled:!t.muted});
      }
      return seen.get(key);
    }
    const midi=t.type==='midi'?channel():null;
    for(const c of t.clips){
      let id;
      if(c.kind==='midi'){
        patterns.push({...c,channel:midi});id=20480+patterns.length;
      }else id=channel(c);
      items.push(playlist(c,i,id));
    }
  }
  if(!channels.length)channels.push({name:'Empty',volume:1,pan:0,color:rgb(-1),insert:0,enabled:true});
  if(channels.length>4096||patterns.length>999||p.tracks.length>500)throw Error('Too many channels, patterns or Playlist lanes for FL Studio.');
  add(199,'20.9.2.2963');add(159,2963);add(28,1);add(37,1);add(156,Math.round(p.bpm*1000));
  add(67,1);add(9,1);add(11,0);add(80,0);add(17,p.num);add(18,p.den);add(35,1);
  add(23,0);add(30,1);add(10,0);add(194,p.name.replace(/\.als$/i,''));add(231,'Unsorted');add(231,'Audio');
  patterns.forEach((c,i)=>{add(65,i+1);add(224,noteData(c));});
  patterns.forEach((c,i)=>{
    add(65,i+1);add(193,c.name||'Pattern '+(i+1));add(150,rgb(c.color));
    add(157,0xffffffff);add(158,4);add(164,Math.max(1,ticks(c.end-c.start)));
  });
  channels.forEach((ch,i)=>{
    add(64,i);add(21,ch.sample?4:ch.state?2:0);
    plugin(add,ch.state,0,0,ch.name,ch.color);
    add(0,+ch.enabled);add(22,ch.insert);
    const levels=Buffer.alloc(24);
    levels.writeUInt32LE(Math.round(6400*(1+clamp(ch.pan,-1,1))));
    levels.writeUInt32LE(Math.round(12800*clamp(ch.volume,0,1)),4);
    levels.writeUInt32LE(256,12);add(219,levels);
    if(ch.sample){add(143,258);add(20,0);add(196,ch.sample.replaceAll('/','\\'));}
  });
  add(99,0);add(241,'Arrangement');add(36,0);
  add(233,Buffer.concat(items.sort((a,b)=>a.readUInt32LE()-b.readUInt32LE())));
  for(const l of p.locators){add(148,ticks(l.time));add(33,p.num);add(34,p.den);add(205,l.name);}
  p.tracks.forEach((t,i)=>{
    const b=Buffer.alloc(66);
    b.writeUInt32LE(i+1);b.writeUInt32LE(rgb(t.color),4);b[12]=+!t.muted;
    b.writeFloatLE(clamp((t.laneHeight||68)/68,.25,5),13);b.writeInt32LE(-16,17);
    b[30]=5;b[38]=1;b[46]=+(t.group!=null && t.group!=='-1');b[49]=3;
    b.writeInt32LE(-1,53);b[57]=4;b[61]=1;add(238,b);add(239,t.name);
  });
  add(100,0);add(29,1);
  inserts.forEach((effects,i)=>{
    const b=Buffer.alloc(12);b[4]=i?76:12;add(236,b);
    for(let slot=0;slot<10;slot++){
      if(effects[slot])plugin(add,effects[slot],i,slot,effects[slot].name,0x565656);
      add(98,slot);
    }
    const routing=Buffer.alloc(127);if(i)routing[0]=1;
    add(235,routing);add(165,3);add(166,1);add(154,0xffffffff);add(147,i?0xffffffff:0);
  });
  if(p.masterMix){
    const params=Buffer.alloc(24);
    params.set([192,31,0,32],4);
    params.writeInt32LE(Math.round(12800*clamp(p.masterMix.volume,0,1.25)),8);
    params.set([193,31,0,32],16);
    params.writeInt32LE(Math.round(6400*clamp(p.masterMix.pan,-1,1)),20);
    add(225,params);
  }
  const payload=Buffer.concat(events),header=Buffer.alloc(22);
  header.write('FLhd');header.writeUInt32LE(6,4);header.writeUInt16LE(channels.length,10);
  header.writeUInt16LE(ppq,12);header.write('FLdt',14);header.writeUInt32LE(payload.length,18);
  return Buffer.concat([header,payload]);
}
module.exports={writeFLP};
