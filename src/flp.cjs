'use strict';
// FLhd / FLdt projects. All offsets below are relative to an event payload.
// Never load plug-ins, restore wrapper state, or evaluate paths as expressions.
const fs=require('node:fs');
const {overview}=require('./overview.mjs');
const {drumType}=require('./drums.mjs');
const {gain,decode}=require('./fl-controls.cjs');

function readFLP(file,detail=false,transfer=false){
  const stat=fs.statSync(file);
  if(!stat.isFile() || stat.size>200*1024**2)throw Error('FL project is too large or unavailable');
  return parseFLP(fs.readFileSync(file),detail,transfer);
}

function* events(data){
  let i=22,count=0;
  while(i<data.length){
    if(++count>3000000)throw Error('Too many FL events');
    let id=data[i++],type=id;
    // Newer versions escape extended IDs with a DWORD. Only its storage
    // class matters for skipping the unknown event and staying in sync.
    if(id===172){
      if(i+4>data.length)throw Error('Truncated extended FL event');
      type=data[i+3];i+=4;id=-1;
    }
    let length=type<64?1:type<128?2:type<192?4:0;
    if(!length){
      let shift=0,byte;
      do{
        if(i>=data.length || shift>28)throw Error('Invalid FL event length');
        byte=data[i++];length+=(byte&127)*2**shift;shift+=7;
      }while(byte&128);
    }
    if(i+length>data.length)throw Error('Truncated FL event');
    if(id>=0)yield [id,id<192?data.readUIntLE(i,length):data.subarray(i,i+length)];
    i+=length;
  }
}
const clean=s=>s.split('\0',1)[0].trim().slice(0,1024);
const leaf=s=>s.split(/[\\/]/).pop();
const tint=n=>'#'+[0,8,16].map(shift=>((n>>>shift)&255).toString(16).padStart(2,'0')).join('');
const bounded=(x,min,max,fallback)=>x>=min && x<=max?x:fallback;

// Fruity Wrapper stores the display name in subevent 54. Read only the
// length-prefixed metadata, never the serialized plug-in preset.
function wrapperName(b){
  for(let i=4;i+12<=Math.min(65536,b.length);){
    const type=b.readUInt32LE(i),size=b.readUInt32LE(i+4);
    i+=12;
    if(i+size>b.length)break;
    if(type===54)return clean(b.toString('utf8',i,i+Math.min(size,1024)));
    i+=size;
  }
}
function automation(b,transfer){
  const points=[];
  if(b.length<21)return points;
  const n=b.readUInt32LE(17);
  if(n>100000 || n*24+21>b.length)return points;
  let time=0;
  for(let i=21;i<21+n*24;i+=24){
    time+=b.readDoubleLE(i);
    const value=b.readDoubleLE(i+8);
    if(!Number.isFinite(time) || !Number.isFinite(value))break;
    const point=[time,Math.max(0,Math.min(1,value))];
    if(transfer)point.push(bounded(b.readFloatLE(i+16),-1,1,0),b.readUInt16LE(i+20));
    points.push(point);
  }
  return points;
}

function parseFLP(data,detail=true,transfer=false){
  if(data.length<22 || data.toString('ascii',0,4)!=='FLhd' || data.readUInt32LE(4)!==6 ||
     data.readUInt16LE(8)!==0 || data.toString('ascii',14,18)!=='FLdt')throw Error('Not an FL Studio project');
  if(data.readUInt32LE(18)!==data.length-22)throw Error('Incomplete FL Studio project');
  const ppq=data.readUInt16LE(12);
  if(!ppq || ppq>9600)throw Error('Invalid FL project timing');
  const channels=new Map(),patterns=new Map(),plugins=[],arrangements=new Map();
  let version='',major=0,minor=0,patch=0,flags,bpm=null,num=4,den=4,selected=0,currentPattern=1;
  let pattern,channel,plugin,arr,track,marker,notes=0,mixer=false;
  let insert=-1,automationPoints=0;
  const settings={mixer:{},links:[],initial:{}};
  const mixAt=i=>settings.mixer[i]??={};
  const string=b=>clean(b.toString(major>=12?'utf16le':'latin1',0,2048));
  function arrangement(id){
    if(arrangements.size>=256)throw Error('Too many FL arrangements');
    const a={name:'Arrangement',tracks:new Map(),locators:[]};
    arrangements.set(id,a);return a;
  }
  for(const [id,v] of events(data)){
    switch(id){
      case 199:
        version=clean(v.toString('ascii',0,64));
        [major,minor=0,patch=0]=version.split('.').map(Number);
        break;
      case 169:flags=v;break;
      case 156:bpm=v/1000;break;
      case 66:bpm??=v;break;
      case 17:num=bounded(v,1,64,4);break;
      case 18:den=bounded(v,1,64,4);break;
      case 67:currentPattern=v;break;
      case 9:settings.songMode=!!v;break;
      case 11:settings.shuffle=v;break;
      case 194:settings.title=string(v);break;
      case 216:
        if(transfer)for(let i=0;i+12<=v.length;i+=12){
          settings.initial[v.readUInt32LE(i+4)]=v.readInt32LE(i+8);
        }
        break;
      case 227:
        if(transfer && v.length>=16){
          settings.links.push({channel:v.readUInt16LE(2),address:v.readUInt32LE(8),flags:v.readUInt32LE(12)});
        }
        break;
      case 230:
        if(transfer&&settings.links.length)settings.links.at(-1).formula=string(v);
        break;
      case 223:
        if(transfer && pattern && v.length%12===0){
          if((automationPoints+=v.length/12)>1500000)throw Error('Too many pattern automation events.');
          pattern.events??=[];
          for(let i=0;i<v.length;i+=12){
            pattern.events.push([v.readUInt32LE(i)/ppq,v.readUInt32LE(i+4),v.readInt32LE(i+8)]);
          }
        }
        break;
      case 65:
        // Notes and names can be in separate runs of pattern events.
        if(!patterns.has(v)){
          if(patterns.size>=8192)throw Error('Too many FL patterns');
          patterns.set(v,{id:v,name:'Pattern '+v,notes:[],length:0});
        }
        pattern=patterns.get(v);break;
      case 193:if(pattern)pattern.name=string(v)||pattern.name;break;
      case 150:if(pattern)pattern.tint=tint(v);break;
      case 164:if(pattern && v>0 && v<0x7fffffff)pattern.length=v/ppq;break;
      case 224:
        if(!pattern || v.length%24)throw Error('Unsupported FL note data');
        notes+=v.length/24;
        if(notes>1500000)throw Error('Too many FL notes to preview');
        for(let i=0;i<v.length;i+=24){
          const start=v.readUInt32LE(i)/ppq,channelId=v.readUInt16LE(i+6);
          const ticks=v.readInt32LE(i+8),key=v.readUInt16LE(i+12);
          // Step-sequencer hits can have a non-positive length.
          pattern.notes.push([start,ticks>0?ticks/ppq:.25,key,v[i+21],channelId]);
        }
        break;
      case 64:
        if(channels.size>=8192)throw Error('Too many FL channels');
        channel={id:v,type:0,name:'',sample:'',enabled:true,volume:1,pan:0};
        channels.set(v,channel);plugin=null;break;
      case 21:if(channel)channel.type=v;break;
      case 22:case 104:if(transfer && channel)channel.insert=v;break;
      case 215:
        if(transfer && channel && v.length>=112){
          // Recent FL versions switched this field from integer ticks to float.
          const raw=v.readUInt32LE(96);
          channel.stretch={beats:bounded(raw>0xffffff?v.readFloatLE(96):raw,0,0xffffff,0)/192,cents:v.readInt32LE(100),
            multiplier:2**(bounded(v.readInt32LE(104),-100000,100000,0)/10000),mode:v.readInt32LE(108)};
          if(v.length>=152)Object.assign(channel.stretch,{start:bounded(v.readDoubleLE(128),0,1,0),
            length:bounded(v.readDoubleLE(136),1e-9,1,1),skip:bounded(v.readDoubleLE(144),0,1,0)});
        }
        break;
      case 0:if(channel)channel.enabled=!!v;break;
      case 192:case 203:if(channel)channel.name=string(v);break;
      case 128:if(channel)channel.tint=tint(v);break;
      case 196:if(channel)channel.sample=string(v);break;
      case 219:
        if(channel && v.length>=8){
          channel.pan=bounded(v.readInt32LE(0)/6400-1,-1,1,0);
          channel.volume=bounded(v.readUInt32LE(4)/12800,0,2,1);
          if(transfer && channel.type!==5)channel.volume=gain(v.readUInt32LE(4),10000);
        }
        break;
      case 234:
        if(channel && detail){
          channel.points=automation(v,transfer);
          if((automationPoints+=channel.points.length)>1500000)throw Error('Too many FL automation points.');
        }
        break;
      case 204:if(transfer)mixAt(insert+1).name=string(v);break;
      case 149:if(transfer)mixAt(insert+1).tint=tint(v);break;
      case 236:
        mixer=true;channel=plugin=null;insert++;
        if(transfer && v.length>=8)mixAt(insert).muted=!(v[4]&8);
        break;
      case 235:
        if(transfer && mixer){
          const mix=settings.mixer[insert]??={};
          mix.routes=[];
          for(let i=0;i<Math.min(512,v.length);i++)if(v[i])mix.routes.push(i);
        }
        break;
      case 225:
        if(transfer){
          // Mixer parameters share their addresses with automation links.
          for(let i=0;i+12<=v.length;i+=12){
            const target=decode(v.readUInt32LE(i+4));
            if(target?.insert==null||target.key==='tempo')continue;
            const mix=mixAt(target.insert);
            const value=v.readInt32LE(i+8);
            if(target.key==='volume')mix.volume=gain(value);
            else if(target.key==='pan')mix.pan=bounded(value/6400,-1,1,0);
            else (mix.levels??={})[target.key.slice(5)]=gain(value);
          }
        }
        break;
      case 201:{
        const name=string(v);
        plugin=null;
        if(!name)break;
        if(plugins.length>=32768)throw Error('Too many FL plug-ins');
        plugin={name,format:mixer?'FL effect':'FL instrument'};
        if(transfer)Object.assign(plugin,mixer?{insert}:{channel:channel?.id});
        plugins.push(plugin);
        if(channel)channel.plugin=plugin;
        break;
      }
      case 213:
        if(transfer && plugin)plugin.raw=v;
        if(plugin?.name==='Fruity Wrapper'){
          plugin.name=wrapperName(v)||plugin.name;
          plugin.format='Wrapper';
        }
        break;
      case 99:arr=arrangement(v);channel=null;track=marker=null;break;
      case 100:selected=v;break;
      case 241:if(arr)arr.name=string(v)||arr.name;break;
      case 233:
        arr??=arrangement(0);
        arr.items=v;break;
      case 238:
        if(!arr || v.length<17)break;
        track={tint:tint(v.readUInt32LE(4)),muted:!v[12],laneHeight:56*bounded(v.readFloatLE(13),.1,8,1),grouped:!!v[46]};
        arr.tracks.set(v.readUInt32LE(0),track);break;
      case 239:if(track)track.name=string(v);break;
      case 148:
        if(arr && !mixer){
          if(arr.locators.length>=10000)throw Error('Too many FL markers');
          marker={time:(v&0x07ffffff)/ppq,name:''};arr.locators.push(marker);
        }
        break;
      case 205:if(marker)marker.name=string(v);break;
    }
  }
  if(!(major>=9))throw Error('Unsupported or missing FL Studio version');
  const bar=4*num/den;
  bpm=bounded(bpm,1,1000,null);
  for(const c of channels.values()){
    c.name||=leaf(c.sample).replace(/\.[^.]+$/,'') || c.plugin?.name || 'Channel '+(c.id+1);
    c.voice=drumType(c.name);
  }
  for(const p of patterns.values()){
    p.notes.sort((a,b)=>a[0]-b[0]);
    const extent=p.notes.reduce((n,a)=>Math.max(n,a[0]+a[1]),0);
    p.length||=Math.max(bar,Math.ceil(extent/bar)*bar);
    p.channels=[...new Set(p.notes.map(n=>n[4]))];
  }
  const a=arrangements.get(selected)||arrangements.values().next().value||arrangement(0);
  // Prefer the feature flags. The same byte count can fit several record sizes.
  const legacy=major<13 && !(major===12 && (minor>9 || minor===9 && patch>=1));
  const modern=major>=21 || major===20 && minor>=99;
  const stride=!modern?32:flags!=null?(flags&8?88:flags&2?80:60):major>=26?88:major>=25||major===24&&minor>=2?80:60;
  const info={format:'flp',version,bpm,key:'',keySource:'No saved scale',meter:num+'/'+den,barsize:bar,beats:0,
    arrangement:a.name,counts:{audio:0,midi:0,automation:0,mixed:0,empty:0},notes:0,clips:0,disabled:0,
    instances:plugins.length,plugins:[...new Set(plugins.map(p=>p.name))],devices:[],locators:a.locators.sort((x,y)=>x.time-y.time)};
  const tracks=[],colors=new Map(),samples=new Set(),clipNames=new Set();
  function color(hex){
    if(!colors.has(hex) && colors.size<70)colors.set(hex,colors.size);
    return colors.get(hex)??-1;
  }
  function lane(number){
    if(number<1 || number>500)throw Error('Invalid FL Playlist track');
    while(tracks.length<number){
      const n=tracks.length+1,meta=a.tracks.get(n),hex=meta?.tint||'#485156';
      tracks.push({id:String(n),type:'empty',name:meta?.name||'Track '+n,tint:hex,color:color(hex),group:'-1',
        laneHeight:meta?.laneHeight||56,grouped:!!meta?.grouped,volume:1,pan:0,muted:!!meta?.muted,
        plugins:[],devices:[],clips:[],channels:new Set()});
    }
    return tracks[number-1];
  }
  const items=a.items||Buffer.alloc(0);
  if(items.length%stride)throw Error('Unsupported FL Playlist record size');
  if(items.length/stride>200000)throw Error('Too many FL clips to preview');
  let expanded=0;
  for(let i=0;i<items.length;i+=stride){
    const start=items.readUInt32LE(i)/ppq,length=items.readUInt32LE(i+8)/ppq;
    const base=items.readUInt16LE(i+4),id=items.readUInt16LE(i+6);
    const t=lane((legacy?200:500)-items.readUInt16LE(i+12));
    if(!length)continue;
    const p=id>base?patterns.get(id-base):null,ch=id<=base?channels.get(id):null;
    const kind=id>base?'midi':ch?.type===5?'automation':'audio';
    const name=p?.name||ch?.name||(id>base?'Pattern '+(id-base):'Channel '+(id+1));
    const hex=p?.tint||ch?.tint||t.tint;
    const c={kind,name,start,end:start+length,tint:hex,color:color(hex),loop:false,loopStart:0,loopEnd:0,offset:0,
      disabled:!!(items.readUInt16LE(i+18)&0x2000) || ch?.enabled===false,gain:1};
    if(transfer)c.itemMuted=!!(items.readUInt16LE(i+18)&0x2000);
    if(p){
      c.pattern=p.id;c.notes=p.notes;
      c.offset=Math.max(0,items.readInt32LE(i+24))/ppq;
      c.loopEnd=p.length;c.loop=length+c.offset>p.length+1e-6 && c.offset<p.length;
      expanded+=p.notes.length;
      if(expanded>8000000)throw Error('Too many placed FL notes');
      for(const n of p.notes)if(n[0]+n[1]>c.offset && n[0]<c.offset+length)info.notes++;
      for(const id of p.channels)t.channels.add(id);
      c.voice=drumType(name);
    }else if(kind==='midi'){
      c.notes=[];
    }else{
      c.channel=id;t.channels.add(id);
      if(kind==='automation'){
        c.points=ch.points||[];
        c.offset=bounded(items.readFloatLE(i+24),0,1000000,0);
      }else{
        const sample=ch?.sample||'';
        if(sample)samples.add(leaf(sample));
        c.relative=sample;c.absolute=sample;c.warped=false;
        const offset=items.readFloatLE(i+24);
        c.offset=bounded(offset,0,86400000,0)/1000;
        if(transfer)c.trimEnd=bounded(items.readFloatLE(i+28),0,86400000,0)/1000;
        const gain=stride>=60?items.readFloatLE(i+52):1;
        c.gain=bounded(gain,0,3,1);
        c.voice=ch?.voice||drumType(t.name);
      }
    }
    if(c.disabled)info.disabled++;
    t.type=t.type==='empty'?kind:t.type===kind?kind:'mixed';
    clipNames.add(name);t.clips.push(c);info.clips++;info.beats=Math.max(info.beats,c.end);
  }
  // Preserve named and intervening empty rows, without 500 blank defaults.
  for(const [n,meta] of a.tracks)if(meta.name && n>tracks.length)lane(n);
  for(const t of tracks){
    info.counts[t.type]++;
    t.clips.sort((x,y)=>x.start-y.start);
    t.channels=[...t.channels].map(id=>channels.get(id)).filter(Boolean);
    t.plugins=t.channels.map(c=>c.plugin).filter(Boolean);
    t.devices=t.channels.map(c=>c.name);
    if(t.channels.length===1){
      const ch=t.channels[0];t.volume=ch.volume;t.pan=ch.pan;
    }
    t.voice=t.channels.find(c=>c.voice)?.voice || t.clips.find(c=>c.voice)?.voice || (t.clips.length?drumType(t.name):null);
    t.drum=!!t.voice;
  }
  info.trackCount=tracks.length;info.trackNames=tracks.map(t=>t.name);
  info.devices=[...channels.values()].map(c=>c.name);
  info.samples=[...samples];info.clipNames=[...clipNames];info.patternCount=patterns.size;
  info.palette=[...colors.keys()];info.colors=tracks.slice(0,20).map(t=>t.color);
  info.overview=overview(tracks,info.beats);
  if(!detail)return info;
  if(transfer){
    info.pluginData=plugins;
    info.settings={...settings,ppq,arrangements:[...arrangements.values()].map(a=>a.name),currentPattern};
  }
  return {...info,tracks,channels:[...channels.values()],patterns:[...patterns.values()].sort((x,y)=>x.id-y.id),currentPattern,ppq};
}
module.exports={parseFLP,readFLP};
