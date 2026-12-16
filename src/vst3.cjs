'use strict';
// Only translate opaque state streams. No DLLs are loaded and no executable
// paths supplied by the project are carried into the new wrapper.
function fields(b){
  const map=new Map();
  for(let i=4;i+12<=b.length;){
    const id=b.readUInt32LE(i),size=Number(b.readBigUInt64LE(i+4));
    i+=12;
    if(size>b.length-i || map.size>256)return new Map();
    map.set(id,b.subarray(i,i+size));i+=size;
  }
  return map;
}
// FL stores a Windows GUID, Live and VST presets use canonical class IDs.
function swap(uid){
  const b=Buffer.from(uid);
  b.subarray(0,4).reverse();b.subarray(4,6).reverse();b.subarray(6,8).reverse();
  return b;
}
function decode(p){
  const name=p.name;
  if(p.format==='Wrapper' && p.raw){
    const f=fields(p.raw),state=fields(f.get(53)||Buffer.alloc(0));
    if(f.get(52)?.length!==16 || !state.get(3)?.length || !(f.get(50)?.length>=4))return;
    const type=f.get(50).readUInt32LE();
    if(type!==7 && type!==8)return;
    return {name,uid:swap(f.get(52)),instrument:type===8,component:state.get(3),controller:state.get(4),
      vendor:f.get(56)?.toString('utf8').split('\0')[0].slice(0,256)};
  }
  if(p.format!=='VST3'||!p.ProcessorState||![0,1,2,3].every(i=>Number.isInteger(p.uid?.[i])))return;
  const uid=Buffer.alloc(16);
  p.uid.forEach((x,i)=>uid.writeInt32BE(x|0,i*4));
  const hex=s=>s && !(s.length%2) && /^[0-9a-f]+$/i.test(s)?Buffer.from(s,'hex'):null;
  const component=hex(p.ProcessorState),controller=hex(p.ControllerState);
  if(!component || p.ControllerState&&!controller)return;
  return {uid,name,instrument:p.deviceType===1,component,controller,vendor:p.maker};
}
function number(n,length=4){
  const b=Buffer.alloc(length);b.writeUInt32LE(n);return b;
}
function chunk(id,data){return Buffer.concat([number(id),number(data.length,8),data]);}
function wrapper(s){
  const state=[number(1),chunk(1,number(1,64)),chunk(3,s.component)];
  if(s.controller?.length)state.push(chunk(4,s.controller));
  const title=Buffer.from(s.name,'utf8');
  return Buffer.concat([number(10),chunk(1,Buffer.concat([number(0xffffffff),number(0xffffffff),number(12,12)])),
    chunk(2,Buffer.from('00a0000000190000008c7d00a4000000000100000000000000','hex')),
    chunk(30,Buffer.concat([number(0),number(1,12)])),chunk(32,Buffer.concat([number(0),number(1,8)])),
    chunk(50,number(s.instrument?8:7,16)),chunk(52,swap(s.uid)),chunk(54,title),
    chunk(56,Buffer.from(s.vendor||'')),chunk(53,Buffer.concat(state))]);
}
function preset(s){
  const cont=s.controller||Buffer.alloc(0);
  const list=48+s.component.length+cont.length;
  const entries=[Buffer.from('List'),number(cont.length?2:1),Buffer.from('Comp'),number(48,8),number(s.component.length,8)];
  if(cont.length)entries.push(Buffer.from('Cont'),number(48+s.component.length,8),number(cont.length,8));
  return Buffer.concat([Buffer.from('VST3'),number(1),Buffer.from(s.uid.toString('hex').toUpperCase()),number(list,8),
    s.component,cont,...entries]);
}
module.exports={decode,wrapper,preset};
