const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const zlib=require('node:zlib');
const {Worker}=require('node:worker_threads');
const {readSet,parseXML,drums}=require('../src/als.cjs');
const {header,readWindow,probe,peaks,resolveMedia}=require('../src/media.cjs');
const Catalog=require('../src/catalog.cjs');
const {noteParts,audioParts,pcm,audible}=require('../ui/timing.mjs');
const {Player}=require('../ui/player.mjs');
const {example}=require('../ui/examples.mjs');
const xml=`<Ableton Creator="Ableton Live 12.3"><LiveSet><Tracks>
<AudioTrack Id="1"><Name><EffectiveName Value="Vocal"/><UserName Value="Lead &amp; harmony"/></Name><Color Value="15"/>
<DeviceChain><Mixer><Volume><Manual Value="0.75"/></Volume></Mixer>
<MainSequencer><Sample><ArrangerAutomation><Events><AudioClip Time="8"><Name Value="Song"/><CurrentEnd Value="12"/>
<SampleRef><FileRef><RelativePath Value="Samples/Recorded/vox.wav"/><Path Value="/missing/vox.wav"/></FileRef></SampleRef>
<WarpMarkers><WarpMarker BeatTime="0" SecTime="0"/><WarpMarker BeatTime="1" SecTime=".5"/></WarpMarkers></AudioClip></Events></ArrangerAutomation></Sample></MainSequencer>
<DeviceChain><Devices><Eq8/><PluginDevice><PluginDesc><Vst3PluginInfo><Name Value="Echo FX"/></Vst3PluginInfo></PluginDesc></PluginDevice></Devices></DeviceChain></DeviceChain></AudioTrack>
<MidiTrack Id="2"><Name><EffectiveName Value="SNARE"/></Name><TrackGroupId Value="3"/>
<TakeLanes><MidiClip><CurrentEnd Value="99"/></MidiClip></TakeLanes>
<DeviceChain><MainSequencer><ClipSlotList><ClipSlot Id="2"><ClipSlot><Value><MidiClip><CurrentEnd Value="8"/></MidiClip></Value></ClipSlot></ClipSlot></ClipSlotList>
<ClipTimeable><ArrangerAutomation><Events><MidiClip Time="2"><CurrentEnd Value="10"/>
<Loop><LoopStart Value="0"/><LoopEnd Value="4"/><LoopOn Value="true"/><StartRelative Value="1"/></Loop>
<Notes><KeyTracks><KeyTrack><Notes><MidiNoteEvent Time="1" Duration="2" Velocity="80"/><MidiNoteEvent Time="3" Duration="1" IsEnabled="false"/></Notes><MidiKey Value="64"/></KeyTrack></KeyTracks></Notes>
</MidiClip></Events></ArrangerAutomation></ClipTimeable></MainSequencer><DeviceChain><Devices>
<PluginDevice><PluginDesc><VstPluginInfo><PlugName Value="Echo FX"/></VstPluginInfo></PluginDesc></PluginDevice>
<PluginDevice><PluginDesc><AuPluginInfo><Name Value="Piano"/></AuPluginInfo></PluginDesc></PluginDevice>
</Devices></DeviceChain></DeviceChain></MidiTrack>
<GroupTrack Id="3"/><ReturnTrack Id="4"/></Tracks>
<MainTrack><DeviceChain><Mixer><Tempo><Manual Value="125.25"/></Tempo><TimeSignature><Manual Value="201"/></TimeSignature></Mixer></DeviceChain></MainTrack>
<ScaleInformation><RootNote Value="9"/><Name Value="Minor"/></ScaleInformation>
<Locators><Locators><Locator><Time Value="8"/><Name Value="Chorus"/><Annotation Value="Stack harmony &amp; double the lead"/></Locator></Locators></Locators>
</LiveSet></Ableton>`;
function wave(){
  const b=Buffer.alloc(44+16000);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);
  b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);
  b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);
  b.writeUInt32LE(16000,40);for(let n=0;n<8000;n++)b.writeInt16LE(n%2?-16384:8192,44+n*2);return b;
}
test('extracts Live 12 metadata, nested devices and locator names, ignoring session clips and annotations',()=>{
  const d=parseXML(xml);
  assert.equal(d.bpm,125.25);assert.equal(d.key,'A Minor');assert.equal(d.meter,'4/4');
  assert.equal(d.beats,12);assert.equal(d.sessionBeats,undefined);
  assert.equal(d.clips,2);assert.equal(d.slots,undefined);assert.equal(d.notes,1);
  assert.deepEqual(d.counts,{audio:1,midi:1,group:1,return:1});
  assert.equal(d.trackCount,4);assert.equal(d.tracks[0].name,'Lead & harmony');
  assert.equal(d.tracks[0].volume,.75);assert.equal(d.tracks[1].drum,true);
  assert.deepEqual(d.plugins,['Echo FX','Piano']);assert.equal(d.instances,3);
  assert.deepEqual(d.locators,[{time:8,name:'Chorus'}]);
  assert.deepEqual(d.tracks[1].clips[0].notes,[[1,2,64,80]]);
  assert.equal(parseXML(xml,false).tracks,undefined);
});
test('legacy master, numeric scales, strict XML and invalid input',()=>{
  const d=parseXML(xml.replaceAll('MainTrack','MasterTrack').replace('RootNote','Root').replace('Minor','1'));
  assert.equal(d.key,'A Minor');assert.equal(d.bpm,125.25);
  for(const str of ['<foo/>','<Ableton><LiveSet>','<!DOCTYPE foo><Ableton><LiveSet/></Ableton>'])assert.throws(()=>parseXML(str));
});
test('drum tracks use whole name tokens and case-insensitive variants',()=>{
  for(const name of ['DRUMS','kick 2','SnArE','09 hi-hats','DrumRack','Mid Tom','808 KICK','claps','PERCUSSION'])assert.ok(drums(name),name);
  for(const name of ['Pad','Strings','Snared synth','Bass','Lead','Chorus'])assert.equal(drums(name),false,name);
});
test('looped notes, offsets, seeking and sustained notes across scheduler windows',()=>{
  const c=parseXML(xml).tracks[1].clips[0];
  assert.deepEqual([...noteParts(c,2,10,.5)].map(n=>n.at),[2,6]);
  assert.deepEqual([...noteParts(c,3,4,.5,3)].map(n=>[n.at,n.end]),[[3,4]]);
  assert.equal([...noteParts(c,2,3,.5,2)][0].end,4);
  assert.equal([...noteParts(c,3,4,.5,2)].length,0);
});
test('unwarped second offsets and piecewise warp markers',()=>{
  const c=parseXML(xml).tracks[0].clips[0];c.loopStart=1;
  const a=[...audioParts(c,9,10,.5)];
  assert.equal(a[0].offset,1.5);assert.equal(a[0].speed,1);
  c.warped=true;c.loopStart=0;c.warp.push([4,2.75]);
  assert.deepEqual([...audioParts(c,8,12,.5)].map(p=>p.speed),[1,1.5]);
});
test('mute and solo include group ancestors',()=>{
  const d=parseXML(xml),[a,b,g]=d.tracks;
  g.solo=true;assert.ok(!audible(d.tracks,a));assert.ok(audible(d.tracks,b));
  g.muted=true;assert.ok(!audible(d.tracks,b));
});
test('AIFF rate, big-endian PCM, WAV sample range and peak overview',async t=>{
  const b=Buffer.alloc(58);b.write('FORM');b.write('AIFFCOMM',8);b.writeUInt32BE(18,16);
  b.writeUInt16BE(1,20);b.writeUInt32BE(2,22);b.writeUInt16BE(16,26);b.writeUInt16BE(16383+15,28);
  b.writeUInt32BE(44100*65536,30);b.write('SSND',38);b.writeUInt32BE(12,42);b.writeInt16BE(-8192,54);
  const h=header(b,b.length);assert.equal(h.rate,44100);
  const ctx={createBuffer:(_,n)=>{const a=new Float32Array(n);return {getChannelData:()=>a};}};
  assert.equal(pcm(b.subarray(54),h,ctx).getChannelData(0)[0],-.25);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'setscope-wave-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'vox.wav');fs.writeFileSync(file,wave());
  const media=resolveMedia(path.join(dir,'example.als'),parseXML(xml)).media;
  assert.equal(media.length,1);assert.equal(probe(file).frames,8000);
  const bytes=await readWindow(media[0],1,2);
  assert.deepEqual([...pcm(bytes,media[0].meta,ctx).getChannelData(0)],[-.5,.25]);
  assert.ok(peaks(media[0])[0]>.4);await assert.rejects(readWindow(media[0],-1,2));
});
test('catalog refresh preserves favorites and preview dates',()=>{
  const c=new Catalog(':memory:');c.batch([{file:'one',name:'test'}],[]);
  c.mark.run(1,'one');c.touch.run(101,'one');c.batch([{file:'one',name:'again'}],[]);
  assert.deepEqual(c.rows(),[{file:'one',name:'again',favorite:true,opened:101}]);c.db.close();
});
test('scan and preview a virtual gzip set with read-only filesystem methods, then skip unchanged files',async()=>{
  const data=zlib.gzipSync(xml);
  const dir=path.resolve(os.tmpdir(),'virtual-setscope'),file=path.join(dir,'Track.ALS');
  // Fixtures live entirely in memory. No .als file is created on disk.
  async function run(op,cache=[]){
    const job=new Worker(`
      const {workerData:d}=require('node:worker_threads');
      const fs=require('node:fs'),original=fs.readFileSync,stat=fs.statSync;
      fs.readdirSync=()=>[{name:'Track.ALS',isSymbolicLink:()=>false,isDirectory:()=>false,isFile:()=>true}];
      fs.statSync=(f,...a)=>f===d.file?{mtimeMs:10,size:d.data.length,isFile:()=>true}:stat(f,...a);
      fs.readFileSync=(f,...a)=>f===d.file?Buffer.from(d.data):original(f,...a);
      for(const k of ['writeFileSync','unlinkSync','renameSync','truncateSync','chmodSync','rmSync'])fs[k]=()=>{throw Error('Unexpected write')};
      require(d.worker);
    `,{eval:true,workerData:{op,folders:[dir],file,cache,data,worker:require.resolve('../src/worker.cjs')}});
    const result=[];job.on('message',m=>result.push(m));await new Promise((ok,bad)=>{job.on('exit',ok);job.on('error',bad);});return result.at(-1);
  }
  const scan=await run('scan');assert.equal(scan.rows[0].bpm,125.25);
  assert.equal((await run('scan',[[file,[10,data.length,false]]])).stats.parsed,0);
  const preview=await run('detail');assert.equal(preview.data.missing.length,1);assert.equal(preview.data.locators[0].name,'Chorus');
});
test('demo produces nonzero PCM, plays MIDI by default and stops scheduled sources',async()=>{
  let samples=0,oscillators=0,stops=0;
  const param=()=>({setTargetAtTime(){},setValueAtTime(){},linearRampToValueAtTime(){}});
  const node=()=>({gain:param(),pan:param(),frequency:param(),playbackRate:param(),connect(x){return x;},disconnect(){},start(){},stop(){stops++;}});
  global.AudioContext=class{
    currentTime=0;resume(){}createGain=node;createStereoPanner=node;createChannelSplitter=node;createAnalyser=node;createBufferSource=node;
    createOscillator(){oscillators++;return node();}
    createDynamicsCompressor(){return {...node(),threshold:{},ratio:{},attack:{},release:{}};}
    createBuffer(ch,n,rate){const a=new Float32Array(n);return {duration:n/rate,length:n,numberOfChannels:ch,getChannelData(){samples++;return a;}};}
  };
  const player=new Player(()=>{},(_name,error)=>assert.fail(error)),d=example(0);
  player.load(d);await player.toggle();await new Promise(r=>setImmediate(r));
  try{
    assert.ok(samples>0);assert.ok(oscillators>0);
    assert.ok(player.buffers.get(0).getChannelData(0).some(x=>Math.abs(x)>.1));
    player.seek(16,false);
    await player.toggle();
    player.ctx.currentTime+=1;assert.ok(player.beat>16);
    const moving=player.beat,clock=player.startTime,sources=player.sources.size;
    player.mark(29);
    assert.equal(player.beat,moving);assert.equal(player.startTime,clock);assert.equal(player.sources.size,sources);
    assert.equal(player.anchor,29);assert.ok(player.playing);
    await player.toggle();assert.equal(player.beat,moving);
    await player.toggle();assert.equal(player.beat,29);
    const kick=d.tracks[6],before=oscillators;
    assert.equal(kick.voice,'kick');assert.ok(player.hits.has('kick'));
    player.toggleDrum(kick);assert.ok(!kick.drum);assert.ok(oscillators>before);
    player.toggleDrum(kick);assert.ok(kick.drum);assert.equal(player.beat,29);

    player.ctx.currentTime+=.3;
    player.pause();const position=player.beat;
    player.seek(position,true,false);await new Promise(r=>setImmediate(r));
    player.stop();assert.equal(player.beat,position);assert.equal(player.anchor,29);
    player.seek(32,false);await player.toggle();player.ctx.currentTime+=120;
    player.schedule();assert.equal(player.beat,player.duration);assert.equal(player.anchor,32);assert.equal(player.playing,false);
  }finally{player.pause();delete global.AudioContext;}
  assert.ok(stops>0);assert.equal(player.sources.size,0);
});
