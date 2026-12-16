'use strict';
// FL 20.9 container and 32-byte Playlist entries. Use the highest native
// PPQ for fractional MIDI positions, preserving absolute beat endpoints.
const {wrapper}=require('./vst3.cjs');
const {color,clamp}=require('../ui/timing.mjs');
const {fader,address}=require('./fl-controls.cjs');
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
  }else if(c.kind==='automation')b.writeFloatLE(c.end-c.start,28);
  else b.writeUInt32LE(duration,28);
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
function automationData(points){
  const b=Buffer.alloc(133+24*points.length);
  b[0]=1;b[4]=64;b[9]=4;b[13]=3;b.writeUInt32LE(points.length,17);
  let at=21,prev=0;
  for(const [time,v] of points){
    b.writeDoubleLE(time-prev,at);b.writeDoubleLE(v,at+8);at+=24;prev=time;
  }
  b[at]=1;b.fill(255,at+4,at+20);
  b[at+20]=128;b[at+24]=128;b[at+32]=128;
  b[at+36]=5;b[at+40]=3;b[at+44]=1;
  b.writeDoubleLE(1,at+56);b[at+72]=1;b.fill(255,at+80,at+92);
  return b;
}
// FL 20.9 stores the target duration in 192nds of a beat regardless of PPQ.
function stretchData(s){
  const b=Buffer.alloc(168);
  b.writeInt32LE(-1,0);b[8]=1;b.writeInt32LE(-1,12);b[16]=60;
  for(let i=20;i<=36;i+=4)b.writeFloatLE(1,i);
  b[44]=3;b[53]=4;b[56]=48;b[62]=1;b.writeInt32LE(1447,64);b[73]=1;b[83]=1;b[92]=1;
  const n=Math.max(1,Math.round(s.beats*192));
  b.writeUInt32LE(n,96);b.writeInt32LE(s.cents,100);
  b.writeInt32LE(Math.round(Math.log2(s.beats*192/n)*10000),104);
  b.writeInt32LE(s.mode,108);b[112]=2;b.writeInt32LE(-2,116);b.writeInt32LE(-1,120);
  b.writeDoubleLE(1,136);b.writeInt32LE(-1,152);b[156]=b[157]=1;b.writeDoubleLE(.5,160);
  return b;
}
function writeFLP(p){
  const events=[],channels=[],patterns=[],items=[],inserts=[{...p.masterMix,vst:p.master||[]}];
  const add=(id,v)=>events.push(event(id,v));
  for(const [i,t] of p.tracks.entries()){
    const insert=i<125&&t.type!=='automation'?i+1:0;
    if(insert)inserts.push({...t,vst:(t.vst||[]).filter(s=>!s.instrument)});
    const seen=new Map();
    function channel(c){
      const gain=c?.gain??1,key=JSON.stringify([c?.asset?.relative,gain,c?.name,c?.color,c?.stretch]);
      if(!seen.has(key)){
        const id=channels.length;
        seen.set(key,id);
        channels.push({name:c?.name||t.name,color:rgb(c?.color??t.color),sample:c?.asset?.relative,insert,
          state:t.vst?.find(s=>s.instrument),volume:(insert?1:t.volume??1)*gain,pan:insert?0:t.pan||0,
          enabled:!t.muted,stretch:c?.stretch,automation:c?.kind==='automation'?c:null});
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
  channels.forEach(({automation:c},i)=>{
    if(!c)return;
    const link=Buffer.alloc(20);
    link.writeUInt16LE(i,2);link.writeUInt32LE(c.address,8);link[12]=8;link.writeUInt32LE(469,16);
    add(227,link);
  });
  patterns.forEach((c,i)=>{
    add(65,i+1);add(193,c.name||'Pattern '+(i+1));add(150,rgb(c.color));
    add(157,0xffffffff);add(158,4);add(164,Math.max(1,ticks(c.end-c.start)));
  });
  channels.forEach((ch,i)=>{
    add(64,i);add(21,ch.automation?5:ch.sample?4:ch.state?2:0);
    plugin(add,ch.state,0,0,ch.name,ch.color);
    add(0,+ch.enabled);add(22,ch.insert);
    const levels=Buffer.alloc(24);
    levels.writeUInt32LE(ch.automation?0:Math.round(6400*(1+clamp(ch.pan,-1,1))));
    levels.writeUInt32LE(ch.automation?12800:Math.round(clamp(fader(ch.volume,10000),0,12800)),4);
    levels.writeUInt32LE(256,12);add(219,levels);
    if(ch.automation){add(234,automationData(ch.automation.points));add(143,3);add(20,0);}
    if(ch.stretch)add(215,stretchData(ch.stretch));
    if(ch.sample){add(143,ch.stretch?2:258);add(20,0);add(196,ch.sample.replaceAll('/','\\'));}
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
  const params=[];
  function param(i,id,v){
    const data=Buffer.alloc(12);data.writeUInt32LE(address(i,id),4);data.writeInt32LE(Math.round(v),8);params.push(data);
  }
  inserts.forEach((t,i)=>{
    if(i){add(149,rgb(t.color));add(204,t.name);}
    const effects=t.vst;
    const b=Buffer.alloc(12);b[4]=(i?76:12)-(t.muted?8:0);add(236,b);
    for(let slot=0;slot<10;slot++){
      if(effects[slot])plugin(add,effects[slot],i,slot,effects[slot].name,0x565656);
      add(98,slot);
    }
    const routing=Buffer.alloc(127);
    if(i)for(const [dest,level] of Object.entries(t.routes||{0:1})){
      routing[dest]=1;param(i,64+Number(dest),clamp(fader(level),0,16000));
    }
    param(i,192,clamp(fader(t.volume??1),0,16000));
    param(i,193,6400*clamp(t.pan||0,-1,1));
    add(235,routing);add(165,3);add(166,1);add(154,0xffffffff);add(147,i?0xffffffff:0);
  });
  add(225,Buffer.concat(params));
  const payload=Buffer.concat(events),header=Buffer.alloc(22);
  header.write('FLhd');header.writeUInt32LE(6,4);header.writeUInt16LE(channels.length,10);
  header.writeUInt16LE(ppq,12);header.write('FLdt',14);header.writeUInt32LE(payload.length,18);
  return Buffer.concat([header,payload]);
}
module.exports={writeFLP};
