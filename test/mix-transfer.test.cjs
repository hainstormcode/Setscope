'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {gunzipSync}=require('node:zlib');
const {writeALS}=require('../src/write-als.cjs');
const {writeFLP}=require('../src/write-flp.cjs');
const {readSet}=require('../src/als.cjs');
const {readFLP}=require('../src/flp.cjs');
const {plan,convert}=require('../src/conversion.cjs');
const {gain,fader,address,tempo,decode,flAutomation}=require('../src/fl-controls.cjs');
const {probe}=require('../src/media.cjs');
const {warpPoint}=require('../ui/timing.mjs');
const approximate=(actual,expected,tolerance=.0002)=>assert.ok(Math.abs(actual-expected)<tolerance,actual+' ≈ '+expected);
function folder(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'setscope-routing-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
function audio(dir){
  const b=Buffer.alloc(44+32000);
  b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);
  b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);
  b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(32000,40);
  const relative='Test.wav',absolute=path.join(dir,relative);
  fs.writeFileSync(absolute,b);
  return {relative,absolute,rate:8000,frames:16000,size:b.length};
}
const base={name:'Mix',bpm:120,num:4,den:4,beats:8,locators:[]};
test('native fader calibration and legacy and wide FL mixer addresses',()=>{
  for(const [raw,amp] of [[2000,.0454],[6000,.2078],[10000,.551],[12800,1],[16000,1.9032]]){
    approximate(gain(raw),amp,.002);
    approximate(fader(gain(raw)),raw);
  }
  assert.equal(gain(10000,10000),1);
  assert.deepEqual(decode(0x20401fc0),{insert:1,key:'volume'});
  assert.deepEqual(decode(0x70c0204b),{insert:3,key:'route75'});
  assert.deepEqual(decode(0x82c01fc1),{insert:75,key:'pan'});
  assert.equal(decode(0x70418001),null);
});
test('shared bus, parallel send, pan, volume, tempo jump and trimmed stretch survive both writers',async t=>{
  const dir=folder(t),file=path.join(dir,'Mix.als');
  const asset=audio(dir),clip={kind:'audio',name:'Tone',asset,start:0,end:4,gain:1,offset:1,
    warped:true,warp:[[0,.25],[6,1.75]],warpMode:4,coarse:3,fine:25};
  const automation={pan:[[0,-1],[4,0],[8,1]],send0:[[0,.2],[4,.6],[8,.3]]};
  fs.writeFileSync(file,writeALS({...base,masterMix:{automation:{tempo:[[0,120],[4,120],[4,60],[8,60]]}},tracks:[
    {name:'Bus',type:'group',clips:[],automation:{volume:[[0,0],[2,1],[8,.25]]}},
    {name:'Tone',type:'audio',group:'1',sends:[.2],automation,clips:[clip]},
    {name:'Double',type:'audio',group:'1',clips:[{...clip,start:4,end:8}]},
    {name:'Echo',type:'return',volume:.7,clips:[]}]}));
  const first=plan(file);
  assert.equal(first.assets.length,1);
  const fl=await convert(file,dir,first.digest);
  const d=readFLP(fl.file,true,true);
  assert.deepEqual(d.settings.mixer[2].routes,[1,4]);
  assert.deepEqual(d.settings.mixer[3].routes,[1]);
  approximate(d.settings.mixer[2].levels[4],.2);
  assert.deepEqual(d.settings.links.map(l=>l.address).sort(),[tempo,address(1,192),address(2,193),address(2,68)].sort());
  const ch=d.channels.find(c=>c.type===4);
  assert.equal(ch.stretch.beats,8);assert.equal(ch.stretch.cents,325);assert.equal(ch.stretch.mode,-2);
  assert.equal(d.tracks[1].clips[0].offset,.5);assert.equal(d.tracks[1].clips[0].trimEnd,1.5);
  const live=await convert(fl.file,dir,plan(fl.file).digest);
  const xml=gunzipSync(fs.readFileSync(live.file)).toString();
  const group=xml.match(/<GroupTrack .*?<\/GroupTrack>/s)[0];
  assert.doesNotMatch(group,/<FreezeSequencer>.*?<ClipSlot Id=/s);
  const result=readSet(live.file,true,true);
  const [bus,tone,double,echo,master]=result.tracks;
  assert.equal(bus.type,'group');assert.equal(echo.type,'return');
  assert.equal(tone.group,bus.id);assert.equal(double.group,bus.id);
  assert.equal(tone.routing.AudioOutputRouting,'AudioOut/GroupTrack');
  assert.equal(bus.automation.volume.at(-1)[0],8);
  approximate(bus.automation.volume.at(-1)[1],.25);
  assert.deepEqual(tone.automation.pan.slice(1),automation.pan);
  approximate(tone.automation.send0.find(([x])=>x===4)[1],.6);
  assert.deepEqual(master.automation.tempo.slice(1),[[0,120],[4,120],[4,60],[8,60]]);
  const c=tone.clips[0];
  assert.equal(c.coarse,3);assert.equal(c.fine,25);
  approximate(warpPoint(c,c.loopStart,.5)[0],.5);
  approximate(warpPoint(c,c.loopStart+4,.5)[0],1.5);
});
test('FL clip offsets, normalized range, tension, hold and raw pattern controls',()=>{
  const ch={id:7,pan:-.8046875,volume:.33203125};
  const settings={mixer:{},initial:{},links:[{channel:7,address:tempo}]};
  const c={kind:'automation',name:'Tempo',channel:7,start:4,end:7,offset:1,points:[[0,0],[2,1,.5,0],[4,0,0,2]]};
  const d={settings,channels:[ch],patterns:[{id:1,events:[[.5,address(1,193),-3200]]}],
    tracks:[{clips:[c,{pattern:1,start:1,offset:0,end:3}]}],bpm:110};
  flAutomation(d,[]);
  const points=settings.mixer[0].automation.tempo;
  assert.deepEqual(points[0],[4,110]);
  approximate(points[1][1],60+120*(1-1/Math.sqrt(1000))/.999);
  assert.deepEqual(points.slice(-2),[[7,180],[7,60]]);
  assert.deepEqual(settings.mixer[1].automation.pan,[[1.5,-.5]]);
});
test('Live mute switches gate a changing fader without disabling its FL channel',t=>{
  const dir=folder(t),file=path.join(dir,'Mute.als');
  fs.writeFileSync(file,writeALS({...base,tracks:[{name:'Voice',type:'audio',muted:true,
    automation:{speaker:[[0,0],[2,1],[6,0]],volume:[[0,.2],[8,1]]},
    clips:[{kind:'audio',asset:audio(dir),start:0,end:4,offset:0,gain:1}]}]}));
  const result=plan(file);
  assert.equal(result.p.tracks[0].muted,false);
  const points=result.p.tracks[1].clips[0].points;
  assert.equal(points[0][1],0);
  approximate(gain(points.filter(([x])=>x===2).at(-1)[1]*16000),.4);
  assert.equal(points.at(-1)[1],0);
});
test('sidechain-only paths and feedback cannot create new audible sends or cycles',t=>{
  const dir=folder(t),file=path.join(dir,'Safe.flp');
  fs.writeFileSync(file,writeFLP({...base,tracks:[
    {type:'midi',name:'Keys',routes:{0:1,2:0,3:.25},clips:[{kind:'midi',start:0,end:4,notes:[[0,1,60,100]]}]},
    {type:'audio',name:'Side',clips:[]},
    {type:'audio',name:'Aux',routes:{0:1,1:.5},clips:[]}]}));
  const {p,review:{warnings}}=plan(file);
  assert.equal(p.tracks.filter(t=>t.type==='return').length,1);
  assert.match(warnings.join(' '),/sidechains/);assert.match(warnings.join(' '),/feedback/);
  approximate(p.tracks[0].sends[0],.25);
});
test('duration metadata for FLAC and Vorbis enables native stretch without decoding PCM',t=>{
  const dir=folder(t),flac=Buffer.alloc(42),ogg=Buffer.alloc(128);
  flac.write('fLaC');flac.writeUIntBE(44100*16,18,3);flac.writeUInt32BE(88200,22);
  ogg.write('OggS');ogg[26]=1;ogg[28]=1;ogg.write('vorbis',29);ogg.writeUInt32LE(44100,40);
  ogg.write('OggS',90);ogg[95]=4;ogg.writeBigUInt64LE(88200n,96);
  for(const [name,b] of [['a.flac',flac],['b.ogg',ogg]]){
    const f=path.join(dir,name);fs.writeFileSync(f,b);
    const h=probe(f);assert.equal(h.encoded,true);assert.equal(h.frames/h.rate,2);
    assert.equal(h.extension,path.extname(name));
  }
});
test('master route and insert automation combine without introducing a second path',t=>{
  const dir=folder(t),file=path.join(dir,'Gain.flp');
  const envelope=(id,y)=>({name:'Gain',type:'automation',clips:[
    {kind:'automation',name:'Gain',address:address(1,id),start:0,end:8,points:[[0,.8],[8,fader(y)/16000]]}
  ]});
  fs.writeFileSync(file,writeFLP({...base,tracks:[
    {type:'midi',name:'Keys',routes:{0:1},clips:[{kind:'midi',start:0,end:4,notes:[[0,1,60,100]]}]},
    envelope(192,.75),envelope(64,.5)]}));
  const {tracks}=plan(file).p;
  assert.equal(tracks.length,1);
  approximate(tracks[0].automation.volume.at(-1)[1],.375);
  assert.deepEqual(Object.keys(tracks[0].automation),['volume']);
});
