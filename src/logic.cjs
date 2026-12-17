'use strict';
const fs=require('node:fs');
const path=require('node:path');
const plist=require('./plist.cjs');
const {overview}=require('./overview.mjs');
const {drumType}=require('./drums.mjs');

const isLogic=file=>/\.logicx$/i.test(file);
const text=s=>typeof s==='string'?s.split('\0',1)[0].trim().slice(0,512):'';
const range=(v,lo,hi,fallback)=>typeof v==='number' && v>=lo && v<=hi?v:fallback;
const palette=['#48a9ee','#70c761'];
const ppq=960;

// Read just the active alternative. A package's directory timestamp often stays
// unchanged when Logic saves new ProjectData or switches alternatives.
function bundle(file){
  function child(dir,name,folder=false){
    if(!dir)return;
    const file=path.join(dir.file,name);
    const stat=fs.lstatSync(file,{throwIfNoEntry:false});
    if(folder?stat?.isDirectory():stat?.isFile())return {file,stat};
  }
  const root={file,stat:fs.lstatSync(file)};
  if(!root.stat.isDirectory())throw Error('Expected an unpacked Logic Pro project.');
  const info=child(child(root,'Resources',true),'ProjectInformation.plist');
  const project=properties(info);
  const alternatives=child(root,'Alternatives',true);
  if(!alternatives)throw Error('Missing Logic project alternatives.');
  const names=fs.readdirSync(alternatives.file).filter(s=>/^\d{3,9}$/.test(s)).sort();
  const selected=project.ActiveVariant;
  const active=typeof selected==='string'||typeof selected==='number'?Number(selected)||0:0;
  names.sort((a,b)=>Number(+b===active)-Number(+a===active));
  for(const name of names){
    const dir=child(alternatives,name,true);
    const data=child(dir,'ProjectData'),meta=child(dir,'MetaData.plist');
    if(!data && !meta)continue;
    const files=[info,data,meta].filter(Boolean);
    const stamp=[name,...files.map(f=>f.stat.mtimeMs)].join(':');
    return {project,data,meta,variant:name,stamp,stat:{birthtimeMs:root.stat.birthtimeMs,atimeMs:root.stat.atimeMs,
      size:files.reduce((n,f)=>n+f.stat.size,0),mtimeMs:Math.max(...files.map(f=>f.stat.mtimeMs))}};
  }
  throw Error('No saved Logic project data found.');
}
function properties(entry){
  if(!entry || entry.stat.size>8*1024**2)return {};
  const bytes=fs.readFileSync(entry.file);
  try{return plist(bytes)||{};}catch{return {};}
}
function* chunks(b){
  if(b.length<24 || b.readUInt32BE(0)!==0x2347c0ab)throw Error('Unsupported Logic project version.');
  let count=0;
  for(let i=24;i+36<=b.length;){
    const length=b.readUInt32LE(i+28),start=i+36;
    if(b.readUInt32LE(i+32) || length>b.length-start || ++count>500000)throw Error('Invalid Logic project chunk.');
    if(length)yield {tag:b.toString('latin1',i,i+4).split('').reverse().join(''),
      role:b.readUInt16LE(i+6),group:b.readUInt32LE(i+10),ordinal:b.readUInt32LE(i+14),b:b.subarray(start,start+length)};
    i=start+length;
  }
}
function nameAt(b,p){
  const n=b.readUInt16LE(p),end=p+2+n;
  if(end>b.length)return ['',b.length];
  return [text(b.toString('utf8',p+2,end)),end+(n%2)];
}
function audioFile(b,rate){
  const n=b.readUInt16LE(8);
  if(n>1024 || 10+2*n>b.length)return;
  const name=path.basename(text(b.toString('utf16le',10,10+2*n)).replaceAll('\\','/'));
  for(const tag of ['EVAW','FFIA','ffac']){
    const i=b.indexOf(tag,10+2*n);
    if(i>=0 && i+24<=b.length){rate=range(b.readUInt32LE(i+20),3000,384000,rate);break;}
  }
  return {name,rate};
}
function midiNotes(b){
  const notes=[];
  // Event records are multiples of 16 bytes. A note has a second record
  // containing its length. The last record is the sequence terminator.
  for(let i=0;b && i+32<=b.length-16;i+=16){
    if((b[i]&0xf0)!==0x90)continue;
    const key=b[i+12],velocity=b[i+11],duration=b.readUInt32LE(i+28)/ppq;
    if(key<128 && velocity>0 && velocity<128 && duration>0 && duration<100000)
      notes.push([(b.readUInt32LE(i+4)-38400)/ppq,duration,key,velocity]);
    i+=16;
    if(notes.length>500000)throw Error('Too many Logic MIDI notes.');
  }
  return notes.sort((a,b)=>a[0]-b[0]);
}
function arrangement(bytes,meta,samples){
  const lanes=[],channels=new Map(),plugins=new Map(),sequences=new Map(),events=new Map();
  const files=new Map(),regions=new Map(),labels=new Map(),markers=[];
  const rate=range(meta.SampleRate,3000,384000,44100);
  let tempo;
  for(const {tag,role,group,ordinal,b} of chunks(bytes)){
    if(tag==='Trak' && role===23 && group===4 && b.length>=12 && b[0]===1){
      lanes.push(b.readUInt32LE(8));
      if(lanes.length>4096)throw Error('Too many Logic tracks.');
    }else if(tag==='Envi' && b.length>=160){
      const [name,end]=nameAt(b,158);
      channels.set(group,{name,type:b[155]===16?'audio':'midi',strip:end+2<=b.length?b.readUInt16LE(end)-1:-1});
    }else if(tag==='AuCU' && b.length>=144 && (b[4]===1 || b[4]===2)){
      const name=text(b.toString('utf8',120,132));
      if(!plugins.has(ordinal))plugins.set(ordinal,[]);
      if(name)plugins.get(ordinal).push({name,format:'AU'});
    }else if(tag==='MSeq' && role===23 && b.length>=18){
      const [name,a]=nameAt(b,16);
      if(a+64<=b.length)sequences.set(group,{name,offset:b.readUInt32LE(a+4)/ppq,length:b.readUInt32LE(a+60)/ppq});
    }else if(tag==='EvSq' && role===23)events.set(group,b);
    else if(tag==='EvSq' && role===3 && b.length>=20 && b[0]===0x60)tempo=b.readUInt32LE(16)/10000;
    else if(tag==='EvSq' && role===22){
      for(let i=0;i+32<=b.length-16;i+=16)if(b[i]===0x12){
        if(markers.length>=10000)throw Error('Too many Logic markers.');
        markers.push({time:(b.readUInt32LE(i+4)-38400)/ppq,id:b.readUInt32LE(i+16)});i+=16;
      }
    }else if(tag==='TxSq')labels.set(group,b);
    else if(tag==='AuFl' && b.length>=10)files.set(group,audioFile(b,rate));
    else if(tag==='AuRg' && b.length>=76)regions.set(group+':'+ordinal,b);
  }
  if(!lanes.length)throw Error('No supported Logic tracks found.');
  const bpm=range(meta.BeatsPerMinute,1,1000,range(tempo,1,1000,120));
  const tracks=lanes.map((id,i)=>{
    const {name,type='midi',strip}=channels.get(id)||{};
    const title=name||'Track '+(i+1),color=type==='audio'?0:1;
    return {id:String(i+1),name:title,type,group:'-1',laneHeight:65,color,tint:palette[color],volume:1,pan:0,muted:false,
      plugins:plugins.get(strip)||[],devices:[],clips:[],drum:type==='midi' && !!drumType(title)};
  });
  const paths=new Map(samples.map(s=>[path.basename(s),s]));
  const b=events.get(4);
  let skipped=0,total=0,notes=0;
  // Only the arrangement sequence places regions. Other sequences include
  // automation, deleted material and unplaced patterns.
  for(let i=0;b && i+80<=b.length-16;i+=16){
    if(b[i]!==0x20 && b[i]!==0x24)continue;
    const audio=b[i]===0x24,track=tracks[b.readUInt16LE(i+20)-1];
    const start=(b.readUIntLE(i+2,6)/65536-34560)/ppq;
    const seq=b.readUInt32LE(i+32),group=b.readUInt32LE(i+44),ordinal=b.readUInt32LE(i+40);
    i+=64;
    if(!track || start<0 || start>1000000){skipped++;continue;}
    const color=audio?0:1;
    const clip={kind:audio?'audio':'midi',start,color,tint:palette[color],disabled:false,loop:false,loopStart:0,
      loopEnd:0,warped:false,warp:[],gain:1,coarse:0,fine:0,notes:[]};
    if(audio){
      const file=files.get(group),region=regions.get(group+':'+ordinal);
      if(!file?.name || !region){skipped++;continue;}
      clip.relative=file.name;clip.absolute=paths.get(file.name)||'';
      clip.name=nameAt(region,74)[0]||file.name;
      clip.offset=Number(region.readBigUInt64LE(6))/file.rate;
      clip.end=start+Number(region.readBigUInt64LE(22))/file.rate*bpm/60;
    }else{
      const s=sequences.get(seq);
      if(!s || seq<=8){skipped++;continue;}
      clip.name=s.name||track.name;clip.end=start+s.length;clip.offset=s.offset;
      clip.notes=s.notes??=midiNotes(events.get(seq));
      notes+=clip.notes.length;
    }
    if(!(clip.end>start && clip.end-start<=100000 && clip.offset<=1000000)){skipped++;continue;}
    if(++total>100000 || notes>1000000)throw Error('Logic arrangement exceeds preview limits.');
    track.clips.push(clip);
  }
  for(const track of tracks)track.clips.sort((a,b)=>a.start-b.start);
  const locators=markers.filter(m=>m.time>=0 && m.time<1000000).map(({time,id},i)=>{
    // TxSq has a binary prefix. Cocoa RTF adds font and color tables
    // before the paragraph, which must not appear in search results.
    const label=labels.get(id)?.toString('utf8',98,4096)||'';
    const paragraph=label.includes('{\\rtf')?label.slice(Math.max(0,label.indexOf('\\pard'))):label;
    const name=text(paragraph.replace(/\\u(-?\d+)\??/g,(_,n)=>String.fromCharCode(+n))
      .replace(/\\'([a-f\d]{2})/gi,(_,n)=>String.fromCharCode(parseInt(n,16)))
      .replace(/\\[a-z]+-?\d* ?|[{}]/gi,'').replace(/[\x00-\x1f]/g,' '));
    return {time,name:name||'Marker '+(i+1)};
  }).sort((a,b)=>a.time-b.time);
  return {tracks,bpm,locators,warning:skipped?skipped+' unsupported regions skipped.':''};
}
function readLogic(file,detail=false,source=bundle(file)){
  const {data,project,variant}=source,meta=properties(source.meta);
  const samples=Array.isArray(meta.AudioFiles)?meta.AudioFiles.slice(0,20000).map(text).filter(Boolean):[];
  const num=Math.round(range(meta.SongSignatureNumerator,1,128,4)),den=range(meta.SongSignatureDenominator,1,128,4);
  let result;
  try{
    if(!data || data.stat.size>200*1024**2)throw Error('ProjectData is missing or too large.');
    result=arrangement(fs.readFileSync(data.file),meta,samples);
  }catch(e){
    if(e.code || !Object.keys(meta).length)throw e;
    result={tracks:[],bpm:range(meta.BeatsPerMinute,1,1000,null),locators:[],warning:'Metadata only. '+e.message};
  }
  const {tracks,bpm,locators,warning}=result;
  const clips=tracks.flatMap(t=>t.clips),instances=tracks.flatMap(t=>t.plugins);
  const beats=clips.reduce((end,c)=>Math.max(end,c.end),0);
  const key=[text(meta.SongKey),text(meta.SongGenderKey)].filter(Boolean).join(' ');
  const counts={audio:0,midi:0,group:0,return:0};
  for(const track of tracks)counts[track.type]++;
  const version=text(project.LastSavedFrom).replace(/^Logic Pro\s*/i,'').replace(/\s*\(\d+\)$/,'');
  return {format:'logicx',version,variant,warning,bpm,key,keySource:key?'Logic project key':'No saved key',
    meter:num+'/'+den,barsize:num*4/den,beats,counts,notes:clips.reduce((n,c)=>n+c.notes.length,0),
    clips:clips.length,disabled:0,instances:instances.length,plugins:[...new Set(instances.map(p=>p.name))],devices:[],locators,
    trackCount:tracks.length||range(meta.NumberOfTracks,0,100000,0),trackNames:tracks.map(t=>t.name),
    samples:[...new Set([...samples,...clips.map(c=>c.relative).filter(Boolean)])],clipNames:[...new Set(clips.map(c=>c.name))],
    overview:overview(tracks,beats),colors:tracks.slice(0,20).map(t=>t.color),palette,...(detail?{tracks}:{})};
}
module.exports={isLogic,bundle,readLogic};
