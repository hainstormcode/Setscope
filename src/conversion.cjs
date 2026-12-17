'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {readSet,fileInfo}=require('./als.cjs');
const {readFLP}=require('./flp.cjs');
const {resolveMedia,readWindow}=require('./media.cjs');
const {noteParts,clamp,pitch,warpPoint}=require('../ui/timing.mjs');
const {flAutomation}=require('./fl-controls.cjs');
const {toMixer,toLive}=require('./routing.cjs');
const {writeALS}=require('./write-als.cjs');
const {writeFLP}=require('./write-flp.cjs');
const {decode,preset}=require('./vst3.cjs');
const {render}=require('./render-audio.cjs');

function safe(name){
  const base=name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,72).replace(/[. ]+$/,'');
  return /^(con|aux|nul|prn|com\d|lpt\d)(\.|$)/i.test(base)?'_'+base:base||'Untitled';
}
const names=a=>[...new Set(a)].join(', ');
const location=(f,t)=>f.insert!=null?'Insert '+f.insert:f.channel!=null?'Channel '+(f.channel+1):t?.name;
function plan(file,target){
  const from=path.extname(file).slice(1).toLowerCase(),fl=from==='flp';
  const logic=from==='logicx';
  if(!logic && !fl && from!=='als')throw Error('Choose an .als, .flp or .logicx project.');
  const to=logic?target:fl?'als':'flp',name=path.basename(file),live=to==='als';
  if(!['als','flp'].includes(to))throw Error('Choose Ableton Live or FL Studio as the destination.');
  const hash=createHash('sha256').update(to);
  let d;
  if(logic){
    const {bundle,readLogic}=require('./logic.cjs');
    const source=bundle(file);
    d=readLogic(file,true,source);
    if(!d.tracks.length)throw Error(d.warning||'No readable Logic arrangement.');
    hash.update(JSON.stringify(d));
    d.settings={alternative:source.variant};
  }else{
    d=(fl?readFLP:readSet)(file,true,true);
    hash.update(fs.readFileSync(file));
  }
  // Rack samplers can be triggered by MIDI without appearing as audio clips.
  // Include their recordings for manual reassignment in the destination.
  const rack=fl?d.channels.filter(ch=>ch.type===0 && ch.sample).map(ch=>({
    kind:'audio',channel:ch.id,relative:ch.sample,absolute:ch.sample,name:ch.name
  })):[];
  const {media,data}=resolveMedia(file,rack.length?{...d,tracks:[...d.tracks,{clips:rack}]}:d);
  const warnings=[],assets=[],plugins=[],tracks=[],settings=d.settings;
  if(logic){
    if(d.warning)warnings.push(d.warning);
    warnings.push('Logic import uses the active alternative and starting tempo. Check repeated regions and edits. Rebuild instruments, effects, mixer settings, automation and Flex timing manually.');
  }
  const bpm=clamp(d.bpm||120,live?20:10,live?999:522);
  let [num,den]=d.meter.split('/').map(Number);
  if(!Number.isInteger(Math.log2(den))||den>32||num>32){
    num=den=4;warnings.push('Unsupported meter '+d.meter+' will use 4/4.');
  }
  if(d.bpm!==bpm)warnings.push('Tempo is missing or out of range. Using '+bpm+' BPM.');
  const spb=60/bpm;
  const locators=d.locators.filter(l=>l.time>=0 && l.time<139810);
  if(locators.length!==d.locators.length)warnings.push('Out-of-range markers are omitted.');
  const p={from,to,name,tracks,locators,bpm,num,den,beats:d.beats,master:[],warnings};
  const prefix=live?'Samples/Imported/':'Audio/';
  const missing=[...data.missing];
  for(const [id,m] of media.entries()){
    const stat=fs.statSync(m.path),ext=path.extname(m.path);
    hash.update(JSON.stringify([m.path,stat.size,stat.mtimeMs]));
    if(logic && /^\.caf$/i.test(ext) && !m.meta.encoded){
      const {rate,frames,channels}=m.meta,size=frames*Math.min(channels,2)*4+44;
      if(size>0xffffff00)throw Error('Core Audio recording exceeds the WAV size limit.');
      assets.push({relative:prefix+(id+1)+'-'+safe(path.basename(m.path,ext))+'.wav',size,frames,rate,item:m,
        clip:{kind:'audio',start:0,end:frames/rate/spb,offset:0,loopStart:0,loopEnd:0,coarse:0,fine:0}});
      warnings.push('PCM Core Audio is converted to WAV (first two channels) for '+path.basename(m.path)+'.');
      continue;
    }
    if(!/^\.(wav|wave|aif|aiff|aifc|flac|mp3|ogg|m4a|aac|opus|wma)$/i.test(ext)){
      missing.push(path.basename(m.path));assets.push(null);continue;
    }
    assets.push({relative:prefix+(id+1)+'-'+safe(path.basename(m.path,ext))+(m.meta.oggOffset?'.ogg':m.meta.extension||ext),
      size:m.meta.size||stat.size,frames:m.meta.frames,rate:m.meta.rate,source:m.path,ogg:m.meta.oggOffset?m:null});
  }
  if(missing.length)warnings.push('Missing or unsupported recordings are omitted. Relink before converting to include '+names(missing)+'.');
  if(rack.length)warnings.push('Reassign rack samples manually for '+names(rack.map(c=>c.name))+'. Available recordings are copied into Samples/Imported.');
  if(media.some(m=>m.meta.oggOffset))warnings.push('Vorbis audio inside WAV containers is extracted as .ogg without re-encoding.');
  if(media.some(m=>!m.meta.oggOffset&&m.meta.extension&&m.meta.extension!==path.extname(m.path).toLowerCase()))
    warnings.push('Mislabeled compressed recordings use the correct .ogg or .flac extension in the copy.');
  if(media.some(m=>m.meta.encoded&&!m.meta.oggOffset))warnings.push('Compressed recordings are copied unchanged. Check codec support and clip lengths in the destination.');
  const registry=new Map();
  function register(f,t){
    if(registry.has(f))return;
    const state=decode(f);
    const raw=f.raw||(f.Buffer?Buffer.from(f.Buffer,'hex'):null);
    const plugin={name:f.name,format:state?'VST3':f.format,location:location(f,t),state,raw,
      embedded:[],nested:f.nested,bypassed:f.bypassed};
    if(state||raw)plugin.file='Presets/'+(plugins.length+1)+'-'+safe(f.name)+(state?'.vstpreset':'.bin');
    plugins.push(plugin);registry.set(f,plugin);
  }
  if(fl)for(const f of d.pluginData)register(f);
  else for(const t of d.tracks)for(const f of t.plugins)register(f,t);
  let stateSize=0;
  function embed(list,where,midi){
    const states=[];
    let instrument=false,effects=0;
    for(const f of list){
      const plugin=registry.get(f),s=plugin?.state;
      if(!s || plugin.bypassed || plugin.nested)continue;
      if(s.instrument){
        if(!midi||instrument)continue;
        instrument=true;
      }else if(!fl && ++effects>10)continue;
      stateSize+=s.component.length+(s.controller?.length||0);
      if(stateSize>64*1024**2)throw Error('Combined plug-in state exceeds the conversion limit of 64 MiB.');
      plugin.embedded.push(where);states.push(s);
    }
    return states;
  }
  const effects=new Map();
  if(fl){
    flAutomation(d,warnings);
    for(const f of d.pluginData)if(f.insert!=null){
      if(!effects.has(f.insert))effects.set(f.insert,[]);
      effects.get(f.insert).push(f);
    }
    p.master=embed(effects.get(0)||[],'Main',false);
    p.masterMix=settings.mixer[0]||{};
  }
  const sourceTracks=[],used=new Set(),renders=new Map();
  let noteCount=0,ignored=0,warps=0,unsupported=0,expanded=0,nativeStretch=0,levels=0;
  let bytes=assets.reduce((n,a)=>n+(a?.size||0),0);
  if(fl&&!d.clips && d.patterns.some(x=>x.notes.length)){
    let start=0;
    for(const pat of d.patterns.filter(x=>x.notes.length)){
      const end=start+pat.length;
      d.tracks.push({name:pat.name,channels:d.channels.filter(x=>pat.channels.includes(x.id)),clips:[
        {kind:'midi',name:pat.name,start,end,notes:pat.notes,offset:0,loopStart:0,loopEnd:pat.length,pattern:pat.id,tint:pat.tint}]});
      start=end;
    }
    p.beats=start;
    warnings.push('No Playlist placements. Note patterns are laid out in order, one after another.');
  }
  if(fl&&!d.tracks.length && d.channels.length){
    for(const ch of d.channels){
      d.tracks.push({name:ch.name,type:ch.type===4||ch.type===5?'audio':'midi',
        channels:[ch],clips:[],tint:ch.tint,volume:ch.volume,pan:ch.pan,muted:!ch.enabled});
    }
    warnings.push('This template has no Playlist or note placements. The copy contains empty tracks in channel rack order.');
  }
  for(const t of d.tracks){
    const source={id:t.id,name:t.name,type:t.type,group:t.group,grouped:t.grouped,volume:t.volume,pan:t.pan,muted:t.muted,routing:t.routing,
      automation:t.automation,otherEnvelopes:t.otherEnvelopes,sends:t.sends,devices:t.devices,clips:[]};
    sourceTracks.push(source);
    if(t.type==='main'){
      p.master=embed(t.plugins,'Main',false);
      p.masterMix={volume:t.volume,pan:t.pan,muted:t.muted};
      continue;
    }
    const lanes=[];
    // A Live track cannot hold different rack instruments or overlapping
    // arrangement clips. Keep split parts adjacent to the source lane.
    function lane(kind,channel,start){
      const existing=lanes.find(x=>x.type===kind && x.channel===channel && (!live || !x.clips.length || x.clips.at(-1).end<=start+1e-7));
      if(existing)return existing;
      if(tracks.length>=(live?1024:500))throw Error('Too many destination tracks. Split the arrangement into smaller projects.');
      const ch=fl?t.channels.find(x=>x.id===channel):null;
      const label=t.name+(lanes.length?' · '+(ch?.name||kind)+' '+(lanes.length+1):'');
      const list=fl?[ch?.plugin].filter(Boolean):
        tracks.length<125?t.plugins:t.plugins.filter(f=>registry.get(f)?.state?.instrument);
      const vst=embed(list,label,kind==='midi');
      const row={type:kind,name:label,channel,volume:ch?.type===5?1:ch?.volume??t.volume??1,
        pan:ch?.type===5?0:ch?.pan??t.pan??0,sourceId:t.id,insert:ch?.insert,automation:ch?.automation,
        muted:!!t.muted||ch?.enabled===false,group:t.group,color:t.color,tint:t.tint,laneHeight:t.laneHeight,vst,clips:[]};
      tracks.push(row);lanes.push(row);return row;
    }
    for(const c of t.clips){
      if(!(c.end>c.start) || c.start<0 || c.end>1000000)throw Error('Invalid or unsupported clip time in '+t.name+'.');
      const {name,kind,start,end,disabled,offset,loopStart,loopEnd,loop,warp,warped,warpMode,coarse,fine,gain,channel,pattern,points}=c;
      source.clips.push({name,kind,start,end,disabled,offset,loopStart,loopEnd,loop,warp,warped,warpMode,coarse,fine,gain,channel,pattern,points,
        recording:assets[c.media]?.relative,trimEnd:c.trimEnd});
      const clip={kind,name,start,end,disabled,color:c.color,tint:c.tint};
      if(fl&&c.channel!=null&&t.channels.find(ch=>ch.id===c.channel)?.automation?.speaker)clip.disabled=c.itemMuted;
      if(loop)expanded++;
      if(kind==='automation')continue;
      if(kind==='midi'){
        used.add(pattern);
        const parts=new Map();
        for(const n of noteParts(c,start,end,spb)){
          if(++noteCount>1500000)throw Error('Too many placed notes for one conversion.');
          if(n.key>127 || n.key<0){ignored++;continue;}
          if(!parts.has(n.channel))parts.set(n.channel,[]);
          parts.get(n.channel).push([n.at-start,n.end-n.at,n.key,n.velocity]);
        }
        if(!parts.size)parts.set(c.notes[0]?.[4],[]);
        for(const [ch,notes] of parts)lane(kind,ch,start).clips.push({...clip,notes});
      }else if(kind==='audio'){
        const asset=assets[c.media];
        if(!asset)continue;
        const h=media[c.media].meta;
        Object.assign(clip,{asset,gain,seconds:(end-start)*spb,offset:Math.max(0,loopStart+offset)});
        const row=lane(kind,channel,start);
        if(fl){
          const stretch=t.channels.find(ch=>ch.id===channel)?.stretch;
          if(stretch && (stretch.beats||stretch.cents||Math.abs(stretch.multiplier-1)>.0001||stretch.start||stretch.skip||stretch.length<1)){
            if(!h.frames&&c.trimEnd>offset){
              // Some compressed clips have no usable duration metadata.
              // A saved Playlist trim pair still anchors the played region.
              clip.warped=true;clip.warp=[[0,offset],[end-start,c.trimEnd]];
              clip.offset=0;clip.warpMode=stretch.mode===0&&!stretch.cents?3:4;
              clip.coarse=clamp(Math.trunc(stretch.cents/100),-48,48);
              clip.fine=stretch.cents%100;warps++;
            }else if(!h.frames)unsupported++;
            else{
              const full=h.frames/h.rate,duration=full*(stretch.length||1);
              const beats=(stretch.beats||duration/spb)*stretch.multiplier;
              const first=full*(stretch.start||0)+duration*(stretch.skip||0);
              clip.warped=true;clip.warp=[[0,first],[beats,first+duration]];
              clip.warpMode=stretch.mode===0&&!stretch.cents?3:4;
              clip.offset=offset*beats/duration;
              clip.coarse=clamp(Math.trunc(stretch.cents/100),-48,48);
              clip.fine=stretch.cents%100;warps++;
            }
          }
        }else if(!live){
          if(gain>1.815)levels++;
          const src=loopStart+offset;
          const [first,slope]=warpPoint(c,src,spb);
          const [last]=warpPoint(c,src+end-start,spb);
          const duration=h.frames?h.frames/h.rate:c.frames/c.hz;
          const beats=duration/slope,cents=coarse*100+fine;
          const linear=warped && !loop && first>=-1e-7 && slope>0 && beats>=1/192 && beats<87381 &&
            Math.abs(cents)<=1200 && Math.abs(first+slope*(end-start)-last)<1e-6 &&
            warp.every(([x,y])=>x<=src||x>=src+end-start||Math.abs(first+(x-src)*slope-y)<1e-6);
          if(linear){
            clip.offset=Math.max(0,first);clip.seconds=last-first;
            clip.stretch={beats,cents:warpMode===3?0:Math.round(cents),mode:warpMode===3?0:-2};
            nativeStretch++;
          }else if(warped||loop||pitch(c)!==1){
            if(h.encoded){unsupported++;clip.offset=warped?Math.max(0,first):clip.offset;}
            else{
              const key=JSON.stringify([c.media,end-start,offset,loopStart,loopEnd,loop,warp,warped,warpMode,coarse,fine]);
              if(!renders.has(key)){
                const size=Math.round((end-start)*spb*h.rate)*Math.min(2,h.channels)*4;
                if(size<1||size>0xffffff00)throw Error('Audio clip exceeds WAV size limits in '+t.name);
                bytes+=size;
                const a={relative:prefix+'Warp-'+(renders.size+1)+'-'+safe(name||t.name)+'.wav',item:media[c.media],clip:c};
                renders.set(key,a);assets.push(a);
              }
              clip.asset=renders.get(key);clip.offset=0;warps++;
              if(warped)clip.stretch={beats:end-start,cents:0,mode:warpMode===3?0:-2};
            }
          }
        }
        row.clips.push(clip);
      }
    }
    if(!lanes.length&&(!fl||t.type!=='automation')){
      const empty=lane(t.type==='midi'?'midi':'audio',t.channels?.[0]?.id,0);
      empty.placeholder=fl&&!t.clips.length&&!t.channels?.length;
    }
  }
  if(!tracks.length)throw Error('No convertible tracks were found.');
  if(fl)toLive(p,settings.mixer,effects,embed);
  else if(!live)toMixer(p,d);
  const clips=tracks.reduce((n,t)=>n+t.clips.length,0);
  if(!clips && (d.clips||settings.session))throw Error('No transferable arrangement clips. Check missing samples or move Session clips to Arrangement first.');
  if(bytes>32*1024**3)throw Error('The project copy would exceed 32 GiB. Export smaller sections.');
  if(!live && tracks.filter(t=>t.type==='midi').reduce((n,t)=>n+t.clips.length,0)>999)throw Error('Over 999 FL patterns required. Consolidate MIDI clips first.');
  const embedded=plugins.filter(f=>f.embedded.length),other=plugins.filter(f=>!f.embedded.length);
  if(embedded.length)warnings.push(embedded.length+' VST3 states embedded and saved as .vstpreset files for '+names(embedded.map(f=>f.name))+
    '. Matching plug-ins and libraries must be installed. The destination may require manual preset import. Only open trusted projects.');
  if(logic && other.length)warnings.push('Reassign Logic plug-ins manually. '+names(other.map(f=>f.name))+'.');
  else if(other.length)warnings.push(other.length+' plug-in instances cannot be restored automatically. '+names(other.map(f=>f.name))+
    '. Available state is saved in Presets. Raw .bin files are for recovery only.');
  if(!fl && d.devices.length)warnings.push('Live devices and racks need rebuilding. '+names(d.devices)+'.');
  const silent=tracks.filter(t=>t.type==='midi' && t.clips.length && !t.vst.some(s=>s.instrument));
  if(silent.length)warnings.push('Assign instruments to hear MIDI on '+names(silent.map(t=>t.name))+'. Setscope’s preview synths are not part of the export.');
  if(nativeStretch)warnings.push(nativeStretch+' linear warps use editable FL stretch time and source trims. Check transients and pitch mode.');
  if(warps)warnings.push(warps+(fl?' stretched clips use editable Live warp markers. Check offsets, pitch and stretch mode.':
    ' warped, looped or pitched clips use rendered WAVs at the saved tempo. Original audio is included and editable warp markers are recorded in Conversion.json. Stretch algorithms, transients and multichannel audio may differ.'));
  if(unsupported)warnings.push(unsupported+' encoded clips lose their stretch, loop or pitch settings. Check offsets manually.');
  if(fl){
    if(d.patterns.some(p=>p.events))settings.patternEvents=d.patterns.filter(p=>p.events).map(({id,events})=>({id,events}));
    if(settings.shuffle)warnings.push('Saved swing amount '+settings.shuffle+' is recorded in Conversion.json only.');
    const unused=d.patterns.filter(x=>x.notes.length&&!used.has(x.id));
    if(unused.length){
      settings.unplacedPatterns=unused;
      warnings.push('Unplaced patterns are stored in Conversion.json only. '+names(unused.map(x=>x.name))+'.');
    }
    if(settings.arrangements.length>1)warnings.push('Only the selected Playlist arrangement is exported. '+d.arrangement+'.');
    warnings.push('Patterns become independent clips. Channels and overlaps may split into adjacent Live tracks. Automation moves onto its destination tracks. Colors use the nearest Live swatch.');
  }else if(!live){
    if(settings.scenes)warnings.push('Session-only set. '+settings.session+' clips are laid out in scene order. Each scene lasts for its longest clip rounded up to a bar. Launch actions and scene tempo changes are omitted.');
    else if(settings.session)warnings.push(settings.session+' Session clips are outside the Arrangement and omitted.');
    if(settings.takes)warnings.push(settings.takes+' clips in take lanes are omitted.');
    if(settings.disabledNotes||settings.expression)warnings.push(settings.disabledNotes+' disabled notes are omitted. '+settings.expression+' expression or probability entries are simplified.');
    if(d.counts.group||d.counts.return)warnings.push(d.counts.group+' groups and '+d.counts.return+' returns become named mixer inserts. Check send levels and bus processing.');
    if(d.key)warnings.push('Scale '+d.key+' is recorded in Conversion.json only.');
    if(levels||tracks.some(t=>t.volume>1.9)||p.masterMix?.volume>1.9)warnings.push('Levels above the FL channel or mixer maximum are capped. Check the mix.');
    warnings.push('Each MIDI clip becomes a pattern. Times are rounded to 960 ticks per beat. Only the first 125 tracks get dedicated mixer inserts.');
  }
  if(expanded)warnings.push(expanded+' looping clips are expanded to their arranged lengths.');
  if(ignored)warnings.push(ignored+' notes outside the MIDI pitch range are omitted.');
  warnings.push('Only the starting meter transfers. Check song loop, swing, tuning, fades, groove, note expression, hardware and sidechain routing manually. Host-specific settings stay in the source.');
  const summary=tracks.length+' tracks · '+clips+' clips · '+(noteCount-ignored).toLocaleString('en-US')+' notes · '+locators.length+
    ' markers · '+bpm+' BPM · '+num+'/'+den+' · '+Math.ceil(bytes/1048576)+' MB audio';
  const review={from,to,name,summary,warnings};
  const report={...review,destination:tracks.map(({name,group,insert,routes,sends,automation,output,clips})=>({name,group,insert,routes,sends,output,
    envelopes:Object.keys(automation||{}),targets:clips.filter(c=>c.address).map(c=>c.address)})),
    source:{version:d.version,meter:d.meter,key:d.key,bpm:d.bpm,settings,tracks:sourceTracks,
    channels:d.channels?.map(({id,name,insert,stretch,pan,volume,automation})=>({id,name,insert,stretch,pan,volume,automation,
      sample:assets[rack.find(c=>c.channel===id)?.media]?.relative}))},
    plugins:plugins.map(({state,raw,...meta})=>({...meta,uid:state?.uid.toString('hex')}))};
  return {p,review,report,assets:assets.filter(Boolean),plugins,digest:hash.digest('hex')};
}

async function convert(file,parent,expected,target){
  const {p,report,assets,plugins,digest}=plan(file,target);
  if(digest!==expected)throw Error('The source or its audio changed. Review the project again.');
  const name=safe(path.parse(file).name);
  const base=name+(p.to==='als'?' Live Project':' FL Studio');
  let folder;
  for(let n=1;n<=1000;n++){
    const candidate=path.join(parent,base+(n===1?'':' '+n));
    try{fs.mkdirSync(candidate);folder=candidate;break;}
    catch(e){if(e.code!=='EEXIST')throw e;}
  }
  if(!folder)throw Error('Choose a different destination folder.');
  const output=path.join(folder,name+'.'+p.to);
  try{
    if(p.to==='als')fs.mkdirSync(path.join(folder,'Ableton Project Info'));
    if(plugins.some(f=>f.file))fs.mkdirSync(path.join(folder,'Presets'));
    for(const f of plugins)if(f.file)fs.writeFileSync(path.join(folder,f.file),f.state?preset(f.state):f.raw,{flag:'wx'});
    if(assets.length)fs.mkdirSync(path.join(folder,p.to==='als'?'Samples/Imported':'Audio'),{recursive:true});
    for(const a of assets){
      a.absolute=path.join(folder,a.relative);
      if(a.ogg)fs.writeFileSync(a.absolute,await readWindow(a.ogg,0,1),{flag:'wx'});
      else if(a.source)fs.copyFileSync(a.source,a.absolute,fs.constants.COPYFILE_EXCL);
      else await render(a.absolute,a.item,a.clip,60/p.bpm);
    }
    fs.writeFileSync(path.join(folder,'Conversion.json'),JSON.stringify(report,null,2),{flag:'wx'});
    const b=p.to==='als'?writeALS(p):writeFLP(p);
    const pending=output+'.partial';
    fs.writeFileSync(pending,b,{flag:'wx'});
    const check=(p.to==='als'?readSet:readFLP)(pending);
    if(check.clips!==p.tracks.reduce((n,t)=>n+t.clips.length,0))throw Error('Clip verification failed.');
    fs.renameSync(pending,output);
    return {...fileInfo(output,fs.statSync(output)),...check};
  }catch(e){
    throw Error(e.message+' Incomplete export in '+folder+'.');
  }
}
module.exports={plan,convert};
