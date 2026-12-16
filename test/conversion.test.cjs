'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {plan,convert}=require('../src/conversion.cjs');
const {writeALS}=require('../src/write-als.cjs');
const {readSet}=require('../src/als.cjs');
const {readFLP}=require('../src/flp.cjs');
const {decode,preset}=require('../src/vst3.cjs');
const {resolveMedia,readWindow,probe}=require('../src/media.cjs');

function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'setscope-copy-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'Café.als');
  const state={name:'Synth & <Lead>',uid:Buffer.from('ff10e0409011712321eafc7a356729c3','hex'),
    component:Buffer.from('00112233445566778899aabbccddeeff','hex'),controller:Buffer.from([0,255,123]),instrument:true};
  const project={num:7,den:8,bpm:132.125,beats:12,masterMix:{volume:.75,pan:.3},locators:[{name:'A & B',time:3.5}],tracks:[
    {type:'midi',name:'Keys <A>',muted:true,volume:.5,pan:-.25,tint:'#ff94a6',vst:[state],
      clips:[{kind:'midi',name:'Lead & bass',disabled:true,start:3.5,end:7,tint:'#ffa529',notes:[[0,.5,60,110],[2,1,63,73]]}]},
    {type:'audio',name:'Space',clips:[],vst:[{...state,name:'Echo',instrument:false}]}]};
  fs.writeFileSync(file,writeALS(project));
  return {dir,file,project,state};
}
test('Live → FL → Live preserves placement, meter, markers, mute, levels, VST3 instruments and preset bytes',async t=>{
  const {file,dir,state}=fixture(t),source=fs.readFileSync(file);
  const first=plan(file);
  assert.equal(first.review.to,'flp');
  assert.equal(first.plugins[0].embedded.length,1);
  const fl=await convert(file,dir,first.digest),data=readFLP(fl.file,true,true);
  assert.equal(data.tracks[0].clips[0].start,3.5);
  assert.equal(data.tracks[0].clips[0].disabled,true);
  assert.equal(data.tracks[0].volume,1);
  assert.ok(Math.abs(data.settings.mixer[1].volume-.5)<.0001);
  assert.equal(data.settings.mixer[1].pan,-.25);
  assert.equal(data.tracks[0].muted,true);
  assert.equal(data.meter,'7/8');assert.equal(data.bpm,132.125);
  assert.deepEqual(data.locators,[{time:3.5,name:'A & B'}]);
  assert.equal(data.pluginData.length,2);
  assert.equal(decode(data.pluginData[1]).instrument,false);
  const vst=decode(data.pluginData[0]);
  for(const k of ['component','controller','uid'])assert.deepEqual(vst[k],state[k]);
  const bytes=fs.readFileSync(path.join(fl.dir,first.plugins[0].file));
  assert.deepEqual(bytes,preset(state));
  assert.equal(bytes.toString('ascii',8,40),state.uid.toString('hex').toUpperCase());
  const list=Number(bytes.readBigUInt64LE(40));
  assert.equal(bytes.toString('ascii',list,list+4),'List');
  assert.equal(bytes.readUInt32LE(list+4),2);
  assert.equal(bytes.toString('ascii',list+8,list+12),'Comp');
  assert.equal(bytes.toString('ascii',list+28,list+32),'Cont');
  assert.deepEqual(bytes.subarray(48,48+state.component.length),state.component);
  const back=await convert(fl.file,dir,plan(fl.file).digest),live=readSet(back.file,true,true);
  assert.equal(live.tracks[0].name,'Keys <A>');
  assert.ok(Math.abs(live.tracks.at(-1).volume-.75)<.0001);
  assert.equal(live.tracks.at(-1).pan,.3);
  assert.equal(live.tracks[0].muted,true);
  assert.equal(live.tracks[0].clips[0].name,'Lead & bass');
  assert.deepEqual(live.tracks[0].clips[0].notes,[[0,.5,60,110],[2,1,63,73]]);
  assert.deepEqual(decode(live.tracks[0].plugins[0]).component,state.component);
  assert.equal(readSet(back.file,true).tracks[0].plugins[0].ProcessorState,undefined);
  assert.equal(readFLP(fl.file,true).channels[0].plugin.raw,undefined);
  assert.deepEqual(fs.readFileSync(file),source);
});
test('Review is invalidated by changes and never overwrites an existing export',async t=>{
  const {file,dir}=fixture(t);
  const {digest}=plan(file);
  const a=await convert(file,dir,digest),b=await convert(file,dir,digest);
  assert.notEqual(a.dir,b.dir);
  assert.deepEqual(fs.readFileSync(a.file),fs.readFileSync(b.file));
  fs.appendFileSync(file,Buffer.alloc(2));
  await assert.rejects(convert(file,dir,digest),/changed/);
  assert.equal(fs.readdirSync(dir).length,3);
});
test('Session-only sets become aligned, named scenes only during conversion',t=>{
  const {file}=fixture(t);
  const slot=end=>'<ClipSlot><ClipSlot><Value><MidiClip><CurrentStart Value="0"/><CurrentEnd Value="'+end+'"/></MidiClip></Value></ClipSlot></ClipSlot>';
  const track=slots=>'<MidiTrack><DeviceChain><MainSequencer><ClipSlotList>'+slots+'</ClipSlotList></MainSequencer></DeviceChain></MidiTrack>';
  fs.writeFileSync(file,'<Ableton><LiveSet><Tracks>'+track(slot(2)+slot(4))+track(slot(6)+'<ClipSlot/>')+
    '</Tracks><Scenes><Scene><Name Value="Intro"/></Scene><Scene><Name Value="Drop"/></Scene></Scenes></LiveSet></Ableton>');
  assert.equal(readSet(file,true).clips,0);
  const {p,review}=plan(file);
  assert.match(review.warnings.join(' '),/Session-only/);
  assert.deepEqual(p.locators,[{time:0,name:'Intro'},{time:8,name:'Drop'}]);
  assert.deepEqual(p.tracks[0].clips.map(c=>c.start),[0,8]);
  assert.equal(p.tracks[1].clips[0].end,6);
});
test('Session, devices, empty MIDI, disabled notes, missing recordings and unsupported state are reported',async t=>{
  const {file}=fixture(t);
  fs.writeFileSync(file,'<Ableton><LiveSet><Tracks><MidiTrack><ClipSlotList><MidiClip/></ClipSlotList>'+
    '<DeviceChain><Devices><Eq8/><PluginDevice><PluginDesc><AuPluginInfo><Name Value="AU Synth"/></AuPluginInfo></PluginDesc></PluginDevice></Devices></DeviceChain>'+
    '<ArrangerAutomation><MidiClip><CurrentEnd Value="2"/><MidiNoteEvent IsEnabled="false"/></MidiClip></ArrangerAutomation></MidiTrack>'+
    '<AudioTrack><ArrangerAutomation><AudioClip><CurrentEnd Value="4"/><SampleRef><FileRef><RelativePath Value="missing.aif"/></FileRef></SampleRef></AudioClip></ArrangerAutomation></AudioTrack></Tracks></LiveSet></Ableton>');
  const {review}=plan(file);
  for(const s of ['1 Session','AU Synth','Eq8','1 disabled','missing.aif','Assign instruments','120 BPM'])assert.ok(review.warnings.join(' ').includes(s),s);
});
test('Nonlinear warps render to a separate, timed WAV and keep the source map and recording',async t=>{
  const {dir,file,project}=fixture(t);
  const original=path.join(dir,'vox.wav'),b=Buffer.alloc(44+32000);
  b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);
  b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);
  b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(32000,40);
  for(let i=0;i<16000;i++)b.writeInt16LE(i<2000?8000:-8000,44+i*2);
  fs.writeFileSync(original,b);
  const warp=[[0,0],[1,.25],[2,1.5]];
  project.bpm=120;
  project.tracks[1].clips.push({kind:'audio',name:'Vox',start:4,end:6,gain:.5,offset:0,warped:true,warp,
    asset:{relative:'vox.wav',absolute:original,size:b.length,rate:8000,frames:16000}});
  fs.writeFileSync(file,writeALS(project));
  const a=plan(file),out=await convert(file,dir,a.digest);
  const report=JSON.parse(fs.readFileSync(path.join(out.dir,'Conversion.json')));
  assert.deepEqual(report.source.tracks[1].clips[0].warp,warp);
  assert.deepEqual(fs.readFileSync(path.join(out.dir,report.source.tracks[1].clips[0].recording)),b);
  const {data,media}=resolveMedia(out.file,readFLP(out.file,true,true));
  assert.deepEqual(data.missing,[]);
  assert.equal(data.tracks[1].clips[0].start,4);
  assert.equal(media[0].meta.frames,8000);
  const buf=await readWindow(media[0],0,8000);
  assert.ok(buf.readFloatLE(500*4)>0 && buf.readFloatLE(6500*4)<0);
  assert.ok(Math.abs(data.tracks[1].volume-.5)<.0001);
  assert.deepEqual(fs.readFileSync(original),b);
  assert.equal(data.pluginData[1].insert,2);
});
test('RIFF wrapped Vorbis is extracted without trailing RIFF data',async t=>{
  const {dir}=fixture(t),filename=path.join(dir,'kick.wav');
  const b=Buffer.alloc(90);b.write('RIFF');b.writeUInt32LE(82,4);b.write('WAVEfmt ',8);
  b.writeUInt32LE(16,16);b.writeUInt16LE(0x674f,20);b.write('data',36);b.writeUInt32LE(12,40);b.write('OggS12345678',44);
  fs.writeFileSync(filename,b);
  const meta=probe(filename);
  assert.equal(meta.oggOffset,44);
  assert.equal((await readWindow({path:filename,meta},0,1)).toString(),'OggS12345678');
});
