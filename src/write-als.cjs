'use strict';
// Live 12 arrangement writer. Ids on collections are local, while automation
// targets, modulation targets and device pointees share the set's id space.
const {gzipSync}=require('node:zlib');
const {color,clamp}=require('../ui/timing.mjs');
const escape=v=>String(v).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,'')
  .replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const tag=(name,body='',attrs={})=>'<'+name+Object.entries(attrs).map(([k,v])=>' '+k+'="'+escape(v)+'"').join('')+
  (body?'>'+body+'</'+name+'>':'/>');
const values=obj=>Object.entries(obj).map(([n,Value])=>tag(n,'',{Value})).join('');
const group=(name,fields)=>tag(name,values(fields));
const item=(name,Id,body)=>tag(name,body,{Id});
const repeat=(n,fn)=>Array.from({length:n},(_,i)=>fn(i)).join('');
const lom=values({LomId:0,LomIdView:0});
const grid=group('Grid',{FixedNumerator:1,FixedDenominator:16,GridIntervalPixel:20,Ntoles:2,SnapToGrid:true,Fixed:false});
const transform=tag('AutomationTransformViewState',values({IsTransformPending:false})+'<TimeAndValueTransforms/>');
const rgb=s=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16));
const palette=Array.from({length:70},(_,i)=>rgb(color(i)));
function nearest(s='#8793a6'){
  const v=rgb(s);
  const d=palette.map(p=>p.reduce((n,x,i)=>n+(x-v[i])**2,0));
  return d.indexOf(Math.min(...d));
}

function midiNotes(notes){
  const keys=new Map();
  let next=1;
  for(const [Time,Duration,key,velocity] of notes){
    if(!keys.has(key))keys.set(key,[]);
    keys.get(key).push(tag('MidiNoteEvent','',{Time,Duration,Velocity:clamp(velocity,1,127),OffVelocity:64,NoteId:next++}));
  }
  return tag('Notes',tag('KeyTracks',[...keys].sort(([a],[b])=>a-b).map(([MidiKey,events],i)=>
    item('KeyTrack',i,tag('Notes',events.join(''))+values({MidiKey}))).join(''))+
    '<PerNoteEventStore><EventLists/></PerNoteEventStore><NoteProbabilityGroups/>'+
    group('ProbabilityGroupIdGenerator',{NextId:1})+group('NoteIdGenerator',{NextId:next}));
}
function audio(c,spb){
  const a=c.asset;
  const markers=c.warped?c.warp:[[0,0],[1,spb]];
  return tag('SampleRef',group('FileRef',{RelativePathType:3,RelativePath:a.relative,Path:a.absolute,Type:1,
    LivePackName:'',LivePackId:'',OriginalFileSize:a.size,OriginalCrc:0,SourceHint:''})+
    values({LastModDate:0})+'<SourceContext/>'+values({SampleUsageHint:0,DefaultDuration:a.frames||0,
      DefaultSampleRate:a.rate||44100,SamplesToAutoWarp:0}))+
    '<Onsets><UserOnsets/><HasUserOnsets Value="false"/></Onsets>'+
    values({WarpMode:c.warpMode??0,GranularityTones:30,GranularityTexture:65,FluctuationTexture:25,TransientResolution:6,
      TransientLoopMode:2,TransientEnvelope:100,ComplexProFormants:100,ComplexProEnvelope:128,Sync:true,HiQ:true,Fade:false})+
    group('Fades',{FadeInLength:0,FadeOutLength:0,ClipFadesAreInitialized:true})+
    values({PitchCoarse:c.coarse||0,PitchFine:c.fine||0,SampleVolume:clamp(c.gain,0,4)})+
    tag('WarpMarkers',markers.map(([BeatTime,SecTime],Id)=>tag('WarpMarker','',{Id,SecTime,BeatTime})).join(''))+
    '<SavedWarpMarkersForStretched/>'+values({MarkersGenerated:true,IsSongTempoLeader:false});
}
function clip(c,Id,p){
  const midi=c.kind==='midi',spb=60/p.bpm;
  const start=midi?0:c.offset,end=start+(c.end-c.start)*(midi||c.warped?1:spb);
  return tag(midi?'MidiClip':'AudioClip',lom+values({CurrentStart:c.start,CurrentEnd:c.end})+
    group('Loop',{LoopStart:start,LoopEnd:end,StartRelative:0,LoopOn:false,OutMarker:end,HiddenLoopStart:start,HiddenLoopEnd:end})+
    values({Name:c.name,Annotation:'',Color:nearest(c.tint),LaunchMode:0,LaunchQuantisation:0})+
    tag('TimeSignature',tag('TimeSignatures',item('RemoteableTimeSignature',0,values({Numerator:p.num,Denominator:p.den,Time:0}))))+
    '<Envelopes><Envelopes/></Envelopes>'+group('ScrollerTimePreserver',{LeftTime:start,RightTime:end})+
    group('TimeSelection',{AnchorTime:0,OtherTime:0})+values({Legato:false,Ram:false})+group('GrooveSettings',{GrooveId:-1})+
    values({Disabled:!!c.disabled,VelocityAmount:0})+grid+values({FreezeStart:0,FreezeEnd:0,IsWarped:midi||!!c.warped,TakeId:0,IsInKey:false})+
    group('ScaleInformation',{Root:0,Name:0})+'<AutomationEnvelopesListWrapper LomId="0"/>'+
    (midi?midiNotes(c.notes):audio(c,spb)),{Id,Time:c.start});
}
function writeALS(p){
  let next=1;
  const target=(name,id=next++)=>item(name,id,values({LockEnvelope:0}));
  function param(name,Manual,range,id){
    return tag(name,values({LomId:0,Manual})+(range?group('MidiControllerRange',{Min:range[0],Max:range[1]}):'')+
      target('AutomationTarget',id)+(range?target('ModulationTarget'):
        typeof Manual==='boolean'?group('MidiCCOnOffThresholds',{Min:64,Max:127}):''));
  }
  function device(){
    return lom+values({IsExpanded:true,BreakoutIsExpanded:false})+param('On',true)+
      values({ModulationSourceCount:0})+'<ParametersListWrapper LomId="0"/>'+item('Pointee',next++,'')+
      values({LastSelectedTimeableIndex:0,LastSelectedClipEnvelopeIndex:0})+
      '<LastPresetRef><Value/></LastPresetRef><LockedScripts/>'+values({IsFolded:false,ShouldShowPresetName:false,UserName:'',Annotation:''})+
      '<SourceContext><Value/></SourceContext>';
  }
  const signature=Math.log2(p.den)*99+p.num-1;
  const tempoId=next++,meterId=next++;
  const returns=p.tracks.filter(t=>t.type==='return');
  function envelope(i,PointeeId,type,points){
    const events=points[0][0]>-63072000?[[-63072000,points[0][1]],...points]:points;
    return item('AutomationEnvelope',i,group('EnvelopeTarget',{PointeeId})+
      tag('Automation',tag('Events',events.map(([Time,v],Id)=>tag(type,'',{Id,Time,Value:type==='BoolEvent'?!!v:v})).join(''))+transform));
  }
  function mixer(t,main,ids){
    const sends=main||t.type==='cue'?'':repeat(returns.length,i=>{
      const value=t.sends?.[i];
      return item('TrackSendHolder',i,param('Send',clamp(value||0,.0003162277571,1),[.0003162277571,1],ids['send'+i])+
        values({EnabledByUser:t.type!=='return'||value!=null}));
    });
    return tag('Mixer',device()+tag('Sends',sends)+
      param('Speaker',!t.muted,null,ids.speaker)+values({SoloSink:false,PanMode:0})+param('Pan',clamp(t.pan||0,-1,1),[-1,1],ids.pan)+
      param('SplitStereoPanL',-1,[-1,1])+param('SplitStereoPanR',1,[-1,1])+
      param('Volume',clamp(t.volume??1,0,1.995),[.0003162277571,1.99526238],ids.volume)+values({ViewStateSessionTrackWidth:93})+
      param('CrossFadeState',1)+'<SendsListWrapper LomId="0"/>'+
      (main?param('Tempo',p.bpm,[60,200],tempoId)+param('TimeSignature',signature,null,meterId)+
        param('GlobalGrooveAmount',0,[0,131.25])+param('CrossFade',0,[-1,1])+values({TempoAutomationViewBottom:60,TempoAutomationViewTop:200}):''));
  }
  const slots=repeat(8,i=>item('ClipSlot',i,values({LomId:0})+'<ClipSlot><Value/></ClipSlot>'+values({HasStop:true,NeedRefreeze:true})));
  function sequencer(t,kind='MainSequencer'){
    const midi=t.type==='midi';
    const events=tag('ArrangerAutomation',tag('Events',t.clips.map((c,i)=>clip(c,i,p)).join(''))+transform);
    return tag(kind,device()+tag('ClipSlotList',slots)+values({MonitoringEnum:midi?1:2,KeepRecordMonitoringLatency:true})+
      tag(midi?'ClipTimeable':'Sample',events)+(midi?'':['Volume','Transposition','TransientEnvelope','GrainSize','Flux',
        'SampleOffset','ComplexProFormants','ComplexProEnvelope'].map(n=>target(n+'ModulationTarget')).join(''))+
      group('Recorder',{IsArmed:false,TakeCounter:0})+(midi?tag('MidiControllers',repeat(131,i=>target('ControllerTargets.'+i))):''));
  }
  const route=(name,Target)=>tag(name,values({Target,UpperDisplayString:'',LowerDisplayString:''})+
    group('MpeSettings',{ZoneType:0,FirstNoteChannel:1,LastNoteChannel:15}));
  function track(t,i){
    const main=t.type==='main',cue=t.type==='cue',normal=!main&&!cue,midi=t.type==='midi';
    const ids={},bus=t.type==='group'||t.type==='return',grouped=t.group!=null&&t.group!=='-1';
    const envs=[];
    if(main){
      envs.push(envelope(0,meterId,'EnumEvent',[[-63072000,signature]]));
      envs.push(envelope(1,tempoId,'FloatEvent',t.automation?.tempo||[[-63072000,p.bpm]]));
    }
    for(const [key,points] of Object.entries(t.automation||{})){
      if(!points.length||!(/^(volume|pan|speaker|send\d+)$/.test(key)))continue;
      ids[key]=next++;
      const bounds=key==='volume'?[0,1.995]:key==='pan'?[-1,1]:key==='speaker'?[0,1]:[.0003162277571,1];
      envs.push(envelope(envs.length,ids[key],key==='speaker'?'BoolEvent':'FloatEvent',points.map(([x,y])=>[x,clamp(y,...bounds)])));
    }
    const devs=(t.vst||[]).map((s,id)=>item('PluginDevice',id,device()+vst3(s))).join('');
    return tag(main?'MainTrack':cue?'PreHearTrack':midi?'MidiTrack':t.type==='group'?'GroupTrack':t.type==='return'?'ReturnTrack':'AudioTrack',
      lom+values({IsContentSelectedInDocument:false,PreferredContentViewMode:0})+
      group('TrackDelay',{Value:0,IsValueSampleBased:false})+
      group('Name',{EffectiveName:t.name,UserName:t.name,Annotation:'',MemorizedFirstClipName:''})+
      values({Color:nearest(t.tint)})+tag('AutomationEnvelopes',tag('Envelopes',envs.join('')))+
      values({TrackGroupId:t.group??-1,TrackUnfolded:normal})+'<DevicesListWrapper LomId="0"/><ClipSlotsListWrapper LomId="0"/>'+
      values({ViewData:'{}'})+'<TakeLanes><TakeLanes/><AreTakeLanesFolded Value="true"/></TakeLanes>'+values({LinkedTrackGroupId:-1})+
      (t.type==='group'?tag('Slots',repeat(8,i=>item('GroupTrackSlot',i,values({LomId:0})))):'')+
      (normal?values({SavedPlayingSlot:-1,SavedPlayingOffset:0,Freeze:false,NeedArrangerRefreeze:true,PostProcessFreezeClips:0}):'')+
      tag('DeviceChain',tag('AutomationLanes',tag('AutomationLanes',item('AutomationLane',0,
        values({SelectedDevice:1,SelectedEnvelope:0,IsContentSelectedInDocument:true,LaneHeight:Math.round(t.laneHeight||68)})))+
        values({AreAdditionalAutomationLanesFolded:false}))+group('ClipEnvelopeChooserViewState',{SelectedDevice:1,SelectedEnvelope:0,PreferModulationVisible:false})+
        route('AudioInputRouting','AudioIn/External/S0')+route('MidiInputRouting','MidiIn/External.All/-1')+
        route('AudioOutputRouting',t.output||(grouped?'AudioOut/GroupTrack':normal?'AudioOut/Main':'AudioOut/External/S0'))+route('MidiOutputRouting','MidiOut/None')+
        mixer(t,main,ids)+(normal&&!bus?sequencer(t)+sequencer({clips:[]},'FreezeSequencer'):'')+
        tag('DeviceChain',tag('Devices',devs)+'<SignalModulations/>'))+
      (midi?values({ReWireDeviceMidiTargetId:0,PitchbendRange:96,IsTuned:true,ControllerLayoutRemoteable:0}):''),
      {...(normal?{Id:i+1}:{}),SelectedToolPanel:7,SelectedTransformationName:'',SelectedGeneratorName:''});
  }
  const tracks=tag('Tracks',p.tracks.map(track).join(''))+track({type:'main',name:'Main',vst:p.master,...p.masterMix})+track({type:'cue',name:'Cue'});
  const set=values({NextPointeeId:next,OverwriteProtectionNumber:3072})+lom+tracks+
    tag('SendsPre',repeat(returns.length,Id=>tag('SendPreBool','',{Id,Value:false})))+
    tag('Scenes',repeat(8,i=>item('Scene',i,values({Name:'',Annotation:'',Color:-1,Tempo:p.bpm,IsTempoEnabled:false,
      TimeSignatureId:signature,IsTimeSignatureEnabled:false,LomId:0})+'<ClipSlotsListWrapper LomId="0"/>')))+
    group('Transport',{PhaseNudgeTempo:10,LoopOn:false,LoopStart:0,LoopLength:16,LoopIsSongStart:false,CurrentTime:0,
      PunchIn:false,PunchOut:false,MetronomeTickDuration:0,DrawMode:false})+'<SessionScrollPos X="0" Y="0"/><SignalModulations/>'+
    values({GlobalQuantisation:4,AutoQuantisation:0})+grid+group('ScaleInformation',{Root:0,Name:0})+
    group('TimeSelection',{AnchorTime:0,OtherTime:0})+
    tag('SequencerNavigator','<ScrollerPos X="0" Y="0"/><ClientSize X="1024" Y="600"/>'+
      group('BeatTimeHelper',{CurrentZoom:Math.max(.001,p.beats/1000)}))+
    values({SelectedDocumentViewInMainWindow:0})+
    tag('Locators',tag('Locators',p.locators.map((l,i)=>item('Locator',i,values({LomId:0,Time:l.time,Name:l.name,Annotation:'',IsSongStart:false}))).join('')));
  const xml=tag('Ableton',tag('LiveSet',set),{MajorVersion:5,MinorVersion:'12.0_12117',SchemaChangeCount:10,Creator:'Ableton Live 12.1',Revision:''});
  return gzipSync('<?xml version="1.0" encoding="UTF-8"?>\n'+xml);
}
function vst3(s){
  const uid=group('Uid',Object.fromEntries([0,1,2,3].map(i=>['Fields.'+i,s.uid.readInt32BE(i*4)])));
  const type=values({DeviceType:s.instrument?1:2});
  const info=values({WinPosX:-1,WinPosY:-1,NumAudioInputs:s.instrument?0:2,NumAudioOutputs:2,IsPlaceholderDevice:false});
  const bytes=b=>b?.toString('hex').toUpperCase().replace(/.{80}/g,'$&\n');
  const preset=values({OverwriteProtectionNumber:3072,MpeEnabled:0})+'<ParameterSettings/>'+
    values({IsOn:true,PowerMacroControlIndex:-1,IsFolded:false,StoredAllParameters:false})+
    uid+type+tag('ProcessorState',bytes(s.component))+tag('ControllerState',bytes(s.controller))+
    values({Name:s.name})+'<PresetRef/>';
  return tag('PluginDesc',item('Vst3PluginInfo',0,info+tag('Preset',item('Vst3Preset',0,preset))+values({Name:s.name})+uid+type))+
    '<MpeEnabled Value="0"/><ParameterList/>';
}
module.exports={writeALS};
