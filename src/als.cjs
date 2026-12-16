'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const sax = require('sax');
const {overview}=require('./overview.mjs');

const types = {AudioTrack:'audio', MidiTrack:'midi', GroupTrack:'group', ReturnTrack:'return', MasterTrack:'main', MainTrack:'main'};
const roots = ['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'];
const scales = ['Major','Minor','Dorian','Mixolydian','Lydian','Phrygian','Locrian','Diminished','Whole-half','Whole Tone','Minor Blues','Minor Pentatonic','Major Pentatonic','Harmonic Minor','Melodic Minor'];
const number = (x,d=0) => Number.isFinite(+x) ? +x : d;
const str = s => String(s ?? '').trim().slice(0,1024);
const isTrue = s => s==='true' || s==='1';
function keyOf(scale) {
  if (!scale || scale.root == null || !scale.name) return '';
  let name = scale.name;
  if (/^\d+$/.test(name)) name = scales[+name] || 'Scale '+name;
  return roots[scale.root] ? roots[scale.root]+' '+name : '';
}
function palette(n,old) {
  n=number(n,-1);
  if(old && n>=140 && n<=199) return n-140;
  if(old && n>=278 && n<=287) return n-218;
  return n;
}
const {drumType}=require('./drums.mjs');
function drums(name){return !!drumType(name);}

function readSet(file, detail=false,transfer=false) {
  const stat=fs.statSync(file);
  if(!stat.isFile() || stat.size>200*1024**2) throw Error('Set is too large or unavailable');
  let data=fs.readFileSync(file);
  if(data[0]===31 && data[1]===139) data=gunzipSync(data,{maxOutputLength:320*1024**2});
  const xml=data.toString('utf8');
  data=null;
  const parsed=parseXML(xml,detail,transfer);
  // Session performance has no fixed order. Only project it onto a timeline
  // when the user is converting a set with no Arrangement clips.
  if(transfer && !parsed.clips && parsed.settings.session)return sessionArrangement(parseXML(xml,true,'scenes'));
  return parsed;
}

function sessionArrangement(data){
  const scenes=new Map();
  for(const track of data.tracks)for(const clip of track.clips){
    if(!scenes.has(clip.scene))scenes.set(clip.scene,[]);
    scenes.get(clip.scene).push(clip);
  }
  let start=0;
  data.locators=[];
  for(const [index,clips] of [...scenes].sort(([a],[b])=>a-b)){
    let length=0;
    data.locators.push({time:start,name:data.settings.scenes[index]||'Scene '+(index+1)});
    for(const clip of clips){
      const duration=clip.end-clip.start;
      const beats=duration>0?duration:data.barsize;
      clip.start=start;clip.end=start+beats;
      length=Math.max(length,beats);
    }
    const end=start+Math.ceil(length/data.barsize-1e-7)*data.barsize;
    for(const clip of clips)if(clip.loop)clip.end=end;
    start=end;
  }
  data.beats=start;
  return data;
}

// Read only useful attributes. Opaque device state and automation curves are never executed.
function parseXML(xml, detail=true,transfer=false) {
  const parser=sax.parser(true,{strictEntities:true});
  const stack=[], tracks=[], locators=[], keys=new Map(), samples=new Set(), clipNames=new Set();
  const info={version:'',bpm:null,key:'',meter:'4/4',barsize:4,beats:0,
    counts:{audio:0,midi:0,group:0,return:0},notes:0,clips:0,disabled:0};
  let track,clip,plugin,lane,loc,scale,globalScale,root=false;
  const scenes=transfer==='scenes';
  let slot=-1,send;
  if(transfer){
    info.settings={session:0,takes:0,envelopes:0,expression:0,disabledNotes:0,transport:{}};
    if(scenes)info.settings.scenes=[];
    parser.ontext=s=>{
      const field=stack.at(-1);
      if(!ignore && plugin && ['ProcessorState','ControllerState','Buffer'].includes(field)){
        plugin[field]=(plugin[field]||'')+s.replace(/\s/g,'');
      }
    };
  }
  // Live may serialize track envelopes before the mixer that names their targets.
  let envelopes,targets,envelope,pointCount=0;
  let td=0,cd=0,pd=0,sd=0,ld=0,ignore=0;
  parser.onerror=err=>{throw err};
  parser.ondoctype=()=>{throw Error('XML with a document type is unsupported')};
  parser.onopentag=({name:n,attributes:a})=>{
    const depth=stack.length, parent=stack[depth-1], grand=stack[depth-2];
    if(depth>240) throw Error('Excessive XML nesting');
    stack.push(n);
    if(transfer){
      const x=info.settings;
      if(n==='AudioClip'||n==='MidiClip'){
        if(stack.includes('ClipSlotList')&&!stack.includes('FreezeSequencer'))x.session++;
        if(stack.includes('TakeLanes'))x.takes++;
      }
      if(n==='AutomationEnvelope'||n==='ClipEnvelope')x.envelopes++;
      if(n==='PerNoteEventList'||n==='MidiNoteEvent' && a.Probability!=null && a.Probability!=='1')x.expression++;
      if(n==='MidiNoteEvent' && ['false','0'].includes(a.IsEnabled))x.disabledNotes++;
      if(parent==='Transport' && a.Value!=null)x.transport[n]=str(a.Value);
      if(parent==='SendsPre' && n==='SendPreBool' && isTrue(a.Value))(x.preFader??=[]).push(number(a.Id));
    }
    if(ignore) return;
    const v=a.Value;
    if(depth===0 && n==='Ableton') info.version=str(a.Creator).replace(/^Ableton Live\s*/i,'');
    if(depth===1 && parent==='Ableton' && n==='LiveSet') root=true;
    if(!root) return;
    if(!scenes && (n==='ClipSlotList'||n==='ClipSlot')){ignore=depth+1;return;}
    if(scenes){
      if(n==='ClipSlotList')slot=-1;
      if(n==='ClipSlot'&&parent==='ClipSlotList')slot++;
      if(n==='Scene'&&parent==='Scenes')info.settings.scenes.push('');
      if(n==='Name'&&parent==='Scene'&&info.settings.scenes.length)info.settings.scenes[info.settings.scenes.length-1]=str(v);
    }
    if(['TakeLanes','FreezeSequencer','SourceContext','LastPresetRef','ParameterList','ModulationTargets','GroovePool','PostProcessFreezeClips'].includes(n)) {ignore=depth+1;return;}
    if(n==='AutomationEnvelopes' && (!detail || !track || depth!==td+1)){ignore=depth+1;return;}
    if(!track && Object.hasOwn(types,n) && (parent==='Tracks' || parent==='LiveSet')) {
      td=depth;
      envelopes=new Map();targets={};
      const type=types[n];
      if(type!=='main') info.counts[type]++;
      if(tracks.length>8192) throw Error('Too many tracks');
      track={id:a.Id ?? ('t'+tracks.length),type,name:'',color:-1,group:'-1',volume:1,pan:0,muted:false,
        plugins:[],devices:[],clips:[],annotation:''};
      if(type==='main') track.id='main';
      return;
    }
    if(track && detail && stack[td+1]==='AutomationEnvelopes'){
      if(n==='AutomationEnvelope')envelope={points:[]};
      if(n==='PointeeId' && parent==='EnvelopeTarget' && envelope)envelope.id=v;
      if((n==='FloatEvent'||(transfer && (n==='EnumEvent'||n==='BoolEvent'))) && parent==='Events' && envelope &&
        Number.isFinite(+a.Time) && (n==='BoolEvent'||Number.isFinite(+v))){
        if(++pointCount>1500000)throw Error('Too many automation points to preview');
        const point=[+a.Time,n==='BoolEvent'?+isTrue(v):+v];
        const curve=[+a.CurveControl1X,+a.CurveControl1Y,+a.CurveControl2X,+a.CurveControl2Y];
        if(curve.every(Number.isFinite))point.push(...curve);
        envelope.points.push(point);
      }
      return;
    }
    if(n==='ScaleInformation' && (parent==='LiveSet' || (clip && depth===cd+1))) {
      scale={}; sd=depth;
    } else if(scale && depth===sd+1) {
      if(n==='Root' || n==='RootNote') scale.root=number(v,-1);
      if(n==='Name' || n==='ScaleName') scale.name=str(v);
    }
    if(!track) {
      if(n==='Locator' && parent==='Locators') {loc={time:0,name:''};ld=depth;}
      if(loc && depth===ld+1 && n==='Time') loc.time=number(v);
      if(loc && depth===ld+1 && n==='Name') loc.name=str(v);
      if(n==='Tempo' && parent==='LiveSet' && v) info.bpm=number(v);
      return;
    }
    if(depth===td+1) {
      if(n==='Color'||n==='ColorIndex') track.color=palette(v,n==='ColorIndex');
      if(n==='TrackGroupId') track.group=str(v);
      if(n==='Freeze') track.frozen=isTrue(v);
      if(n==='TrackUnfolded') track.unfolded=isTrue(v);
    }
    if(n==='LaneHeight' && parent==='AutomationLane' && depth===td+5 && track.laneHeight==null)track.laneHeight=number(v,68);
    if(parent==='Name' && depth===td+2) {
      if(n==='EffectiveName') track.effective=str(v);
      if(n==='UserName') track.user=str(v);
      if(n==='Annotation') track.annotation=str(v);
    }
    if(transfer && n==='Target' && /^(Audio|Midi)(Input|Output)Routing$/.test(parent) && depth===td+3){
      track.routing??={};track.routing[parent]=str(v);
    }
    if(transfer && n==='TrackSendHolder' && grand==='Mixer' && depth===td+4){
      track.sends??=[];
      send={index:track.sends.length,level:0,enabled:true};
      track.sends.push(send);
    }
    if(send && n==='EnabledByUser' && parent==='TrackSendHolder')send.enabled=isTrue(v);
    if(send && parent==='Send'){
      if(n==='Manual')send.level=number(v);
      if(n==='AutomationTarget')targets['send'+send.index]=a.Id;
    }
    if(detail && n==='AutomationTarget' && grand==='Mixer' && depth===td+4 &&
      (parent==='Volume'||parent==='Pan'||(transfer && ['Tempo','TimeSignature','Speaker'].includes(parent)))){
      targets[parent.toLowerCase()]=a.Id;
    }
    if(n==='Manual' && grand==='Mixer' && depth===td+4) {
      if(parent==='Volume') track.volume=number(v,1);
      if(parent==='Pan') track.pan=number(v);
      if(parent==='Speaker') track.muted=!isTrue(v);
      if(track.type==='main') {
        if(parent==='Tempo') info.bpm=number(v);
        if(parent==='TimeSignature') {
          const value=number(v,201), num=1+value%99, den=2**Math.floor(value/99);
          if(num>0 && den>=1 && den<=64) {info.meter=num+'/'+den; info.barsize=4*num/den;}
        }
      }
    }
    if(parent==='Devices' && !['PluginDevice','AuPluginDevice','AuPlugin'].includes(n)) {
      track.devices.push(n.replace(/([a-z])([A-Z])/g,'$1 $2'));
    }
    if(!plugin && ['PluginDevice','AuPluginDevice','AuPlugin','AudioUnitDevice','VstPluginDevice'].includes(n)) {
      plugin={name:'',format:/^Au/.test(n)?'AU':'Plug-in'}; pd=depth;
    }
    if(plugin) {
      if(transfer){
        if(n==='DeviceType')plugin.deviceType=number(v);
        if(n==='UniqueId')plugin.uniqueId=str(v);
        if(parent==='Uid' && /^Fields\.[0-3]$/.test(n)){
          plugin.uid??=[];plugin.uid[+n.at(-1)]=Number(v);
        }
        if(stack.includes('Branches')||stack.filter(x=>x==='Devices').length>1)plugin.nested=true;
        if(n==='Manual'&&parent==='On'&&depth===pd+2)plugin.bypassed=!isTrue(v);
      }
      if(/Vst3PluginInfo/i.test(n)) plugin.format='VST3';
      else if(/VstPluginInfo/i.test(n)) plugin.format='VST';
      else if(/AuPluginInfo|AuPreset|AudioUnit/i.test(n)) plugin.format='AU';
      if((/^(?:Name|PlugName|PluginName|PlugInName|DisplayName|DeviceName|ComponentName)$/.test(n)) &&
          (/PluginInfo|AuPreset|AuPlugin|AudioUnit|PluginDesc|VstPreset/i.test(parent) || depth===pd+1) && v) {
        if(!plugin.name || /PluginInfo/i.test(parent) || /PlugName|PluginName/i.test(n)) plugin.name=str(v);
      }
      if(n==='UserName' && depth===pd+1) plugin.label=str(v);
      if(n==='Manufacturer' && v) plugin.maker=str(v);
      if(n==='FileName' && v) plugin.file=str(v).split(/[\\/]/).pop().replace(/\.(vst3?|dll|component)$/i,'');
    }
    if(!clip && (n==='MidiClip'||n==='AudioClip')) {
      if(scenes ? !stack.includes('ClipSlotList') : !stack.includes('ArrangerAutomation') && !stack.includes('ArrangementClips')){ignore=depth+1;return;}
      if(stack.includes('Devices')){ignore=depth+1;return;}
      cd=depth;
      clip={kind:n==='AudioClip'?'audio':'midi',name:'',start:number(a.Time),end:0,
        color:-1,loopStart:0,loopEnd:0,offset:0,loop:false,warped:false,disabled:false,
        gain:1,coarse:0,fine:0,warp:[],notes:[],relative:'',absolute:''};
      if(scenes)clip.scene=slot;
      return;
    }
    if(!clip) return;
    if(depth===cd+1) {
      switch(n){
        case 'CurrentStart': clip.start=number(v);break;
        case 'CurrentEnd': clip.end=number(v);break;
        case 'Name': clip.name=str(v);break;
        case 'Color':case 'ColorIndex': clip.color=palette(v,n==='ColorIndex');break;
        case 'Disabled': clip.disabled=isTrue(v);break;
        case 'IsWarped': clip.warped=isTrue(v);break;
        case 'WarpMode': if(transfer)clip.warpMode=number(v);break;
        case 'PitchCoarse': clip.coarse=number(v);break;
        case 'PitchFine': clip.fine=number(v);break;
        case 'SampleVolume': clip.gain=number(v,1);break;
      }
    }
    if(parent==='Loop' && depth===cd+2) {
      if(n==='LoopStart') clip.loopStart=number(v);
      if(n==='LoopEnd') clip.loopEnd=number(v);
      if(n==='StartRelative') clip.offset=number(v);
      if(n==='LoopOn') clip.loop=isTrue(v);
    }
    if(parent==='FileRef' && grand==='SampleRef') {
      if(n==='RelativePath') clip.relative=str(v);
      if(n==='Path') clip.absolute=str(v);
      if(n==='Name') clip.filename=str(v);
    }
    if(n==='RelativePathElement' && a.Dir) clip.relative+=str(a.Dir)+'/';
    if(parent==='SampleRef' && n==='DefaultDuration') clip.frames=number(v);
    if(parent==='SampleRef' && n==='DefaultSampleRate') clip.hz=number(v);
    if(n==='WarpMarker' && parent==='WarpMarkers' && detail) clip.warp.push([number(a.BeatTime),number(a.SecTime)]);
    if(n==='KeyTrack' && parent==='KeyTracks' && detail) lane={pitch:60,notes:[]};
    if(n==='MidiKey' && lane) lane.pitch=number(v,60);
    if(n==='MidiNoteEvent' && a.IsEnabled!=='false' && a.IsEnabled!=='0') {
      info.notes++;
      if(detail && info.notes>1500000) throw Error('Too many MIDI notes to preview');
      if(lane) lane.notes.push([number(a.Time),number(a.Duration,.25),0,number(a.Velocity,100)]);
    }
  };
  parser.onclosetag=n=>{
    stack.pop();
    const depth=stack.length;
    if(ignore) {if(depth+1===ignore) ignore=0;return;}
    if(n==='TrackSendHolder')send=null;
    if(n==='AutomationEnvelope' && envelope){
      if(envelope.id!=null && envelope.points.length)envelopes.set(envelope.id,envelope.points);
      envelope=null;
    }
    if(n==='KeyTrack' && lane && clip) {
      for(const note of lane.notes) {note[2]=lane.pitch;clip.notes.push(note);}
      lane=null;
    }
    if(n==='ScaleInformation' && scale && depth===sd) {
      const key=keyOf(scale);
      if(clip && key) keys.set(key,(keys.get(key)||0)+1);
      else if(!track) globalScale=key;
      scale=null;
    }
    if(n==='Locator' && loc && depth===ld) {locators.push(loc);loc=null;}
    if(plugin && depth===pd) {
      plugin.name ||= plugin.file || plugin.label || 'Unknown '+plugin.format;
      track.plugins.push(plugin); plugin=null;
    }
    if(clip && depth===cd) {
      if(clip.filename && !clip.relative.endsWith(clip.filename)) clip.relative+=clip.filename;
      if(clip.relative || clip.absolute) samples.add((clip.relative||clip.absolute).split(/[\\/]/).pop());
      if(clip.name) clipNames.add(clip.name);
      if(clip.disabled) info.disabled++;
      info.clips++;
      info.beats=Math.max(info.beats,clip.end);
      if(detail) {
        clip.notes.sort((a,b)=>a[0]-b[0]);
        clip.warp.sort((a,b)=>a[0]-b[0]);
        track.clips.push(clip);
      }else track.clips.push({start:clip.start,end:clip.end,color:clip.color});
      clip=null;
    }
    if(track && depth===td) {
      if(transfer){
        const mapped=new Set(Object.values(targets));
        const other=[...envelopes].filter(([id])=>!mapped.has(id));
        if(other.length)track.otherEnvelopes=Object.fromEntries(other);
      }
      for(const [key,id] of Object.entries(targets)){
        const points=envelopes.get(id);
        if(points){
          track.automation??={};
          track.automation[key]=points.sort((a,b)=>a[0]-b[0]);
        }
      }
      envelopes=targets=null;
      track.name=track.user || track.effective || (track.type==='main'?'Main':track.type.toUpperCase()+' '+(tracks.length+1));
      track.drum=track.type==='midi' && drums(track.name);
      track.devices=[...new Set(track.devices)];
      track.clips.sort((a,b)=>a.start-b.start);
      tracks.push(track); track=null;
    }
  };
  // Prevent large binary preset buffers from accumulating inside the XML parser.
  for(let i=0;i<xml.length;i+=65536) parser.write(xml.slice(i,i+65536));
  parser.close();
  if(stack.length) throw Error('Incomplete Live Set');
  if(!root) throw Error('No Ableton Live Set in this file');
  if(!(info.bpm>=1 && info.bpm<=1000)) info.bpm=null;
  info.key=globalScale || [...keys].sort((a,b)=>b[1]-a[1])[0]?.[0] || '';
  info.keySource=globalScale?'Set scale':info.key?'Most common clip scale':'No saved scale';
  info.trackCount=tracks.filter(t=>t.type!=='main').length;
  info.instances=tracks.reduce((n,t)=>n+t.plugins.length,0);
  info.plugins=[...new Set(tracks.flatMap(t=>t.plugins.map(p=>p.name)))];
  info.devices=[...new Set(tracks.flatMap(t=>t.devices))];
  info.trackNames=tracks.map(t=>t.name);
  info.overview=overview(tracks,info.beats);
  info.colors=tracks.slice(0,20).map(t=>t.color);
  info.samples=[...samples]; info.clipNames=[...clipNames];
  info.locators=locators.sort((a,b)=>a.time-b.time);
  return detail ? {...info,tracks} : info;
}
// Live also keeps recovery snapshots outside the project's Backup directory.
function isBackup(file){
  const path=file.replaceAll('\\','/');
  return /(?:^|\/)backup\//i.test(path) ||
    /(?:^|\/)(?:Crash|Preferences)\/\d{4}_\d{2}_\d{2}__\d{2}_\d{2}_\d{2}_BaseFiles\//i.test(path);
}
function fileInfo(file,stat) {
  const dir=path.dirname(file);
  return {file,name:path.basename(file,path.extname(file)),dir,folder:path.basename(dir)||dir,
    modified:stat.mtimeMs,created:stat.birthtimeMs,accessed:stat.atimeMs,bytes:stat.size,
    backup:isBackup(file)};
}
module.exports={readSet,parseXML,fileInfo,isBackup,drums};
