'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Worker}=require('node:worker_threads');
const {parseFLP}=require('../src/flp.cjs');
const {noteParts,audioParts}=require('../ui/timing.mjs');
const {Player}=require('../ui/player.mjs');
const {patternView,flLanes,flPosition}=require('../ui/fl.mjs');
const {miniature}=require('../ui/arrangement.mjs');

// Small independent binary fixtures. No samples or third-party projects shipped.
function number(n,size=4){
  const b=Buffer.alloc(size);b.writeUIntLE(n,0,size);return b;
}
function event(id,payload){
  if(id<192)return Buffer.concat([number(id,1),number(payload,id<64?1:id<128?2:4)]);
  const b=Buffer.isBuffer(payload)?payload:Buffer.from(payload+'\0',id===199?'ascii':'utf16le');
  let n=b.length;
  const bytes=[id];
  while(n>=128){bytes.push((n&127)|128);n>>>=7;}
  return Buffer.concat([Buffer.from([...bytes,n]),b]);
}
function file(events){
  const body=Buffer.concat(events);
  return Buffer.concat([Buffer.from('FLhd'),number(6),number(0,2),number(5,2),number(96,2),Buffer.from('FLdt'),number(body.length),body]);
}
function note(channel,time,key,length=48){
  const b=Buffer.alloc(24);
  b.writeUInt32LE(time);b.writeUInt16LE(channel,6);b.writeInt32LE(length,8);
  b.writeUInt16LE(key,12);b[21]=90;
  return b;
}
function track(n,enabled=true){
  const b=Buffer.alloc(66);
  b.writeUInt32LE(n);b.writeUInt32LE(0x102030,4);b[12]=+enabled;b.writeFloatLE(.75,13);
  return event(238,b);
}
function clip(size,lane,id,start,len,offset=0,flags=0){
  const b=Buffer.alloc(size);
  b.writeUInt32LE(start);b.writeUInt16LE(20480,4);b.writeUInt16LE(id,6);
  b.writeUInt32LE(len,8);b.writeUInt16LE(500-lane,12);b.writeUInt16LE(flags|64,18);
  if(id>20480)b.writeInt32LE(offset,24);else b.writeFloatLE(offset,24);
  if(size>32)b.writeFloatLE(.75,52);
  return b;
}
function fixture(size=32){
  const rows=[
    clip(size,1,20481,0,192,96),clip(size,1,20481,288,192,0,0x2000),
    clip(size,3,3,96,96,250),clip(size,4,4,0,768,-1),clip(size,5,20482,0,96,-1)
  ];
  const points=Buffer.alloc(69);points.writeUInt32LE(2,17);points.writeDoubleLE(4,45);points.writeDoubleLE(.5,53);
  const events=[event(199,({32:'20.9.2',60:'21.0',80:'25.2',88:'26.1'})[size]),
    event(169,({32:0,60:1,80:7,88:15})[size]),
    ...(size>=80?[Buffer.from([172,1,1,0,192,3,1,2,3])]:[]),
    event(156,127500),event(17,4),event(18,4),event(65,1),event(224,Buffer.concat([
      note(0,0,40),note(1,96,60,-1),note(0,144,67,192),note(2,168,50)])),
    event(65,2),event(224,note(0,0,64)),event(64,0),event(21,2),event(201,'Sytrus'),event(203,'Keys'),
    event(65,1),event(193,'Both'),event(150,0x5599cc),event(65,2),event(193,'Chords'),
    event(64,1),event(21,0),event(203,'Kick_2'),event(64,2),event(0,0),event(203,'Muted'),
    event(64,3),event(21,4),event(203,'Clap'),event(196,'C:\\moved\\audio.wav'),
    event(64,4),event(21,5),event(203,'Cutoff'),event(234,points),
    event(99,0),event(241,'Alternate'),event(233,Buffer.alloc(0)),event(99,1),event(241,'Main'),
    event(233,Buffer.concat(rows)),event(148,384),event(205,'Chørus'),track(1),event(239,'Intro'),
    track(3),event(239,'Hits'),track(5,false),event(100,1)];
  return file(events);
}

for(const size of [32,60,80,88])test('FL Playlist '+size+'-byte records, selected arrangement and retained empty rows',()=>{
  const b=fixture(size),d=parseFLP(b),index=parseFLP(b,false);
  assert.equal(d.bpm,127.5);assert.equal(d.arrangement,'Main');
  assert.equal(d.trackCount,5);assert.equal(d.clips,5);assert.equal(d.patternCount,2);
  assert.deepEqual(d.trackNames,['Intro','Track 2','Hits','Track 4','Track 5']);
  assert.deepEqual(d.locators,[{time:4,name:'Chørus'}]);
  assert.equal(d.tracks[0].laneHeight,42);assert.equal(d.tracks[0].tint,'#302010');
  assert.equal(d.tracks[0].clips[0].tint,'#cc9955');assert.equal(d.tracks[0].clips[1].disabled,true);
  assert.equal(d.tracks[4].muted,true);assert.equal(d.tracks[0].plugins[0].name,'Sytrus');
  assert.deepEqual(d.tracks[3].clips[0].points,[[0,0],[4,.5]]);
  assert.equal(d.tracks[2].clips[0].gain,size===32?1:.75);
  assert.equal(index.tracks,undefined);assert.equal(index.patterns,undefined);
  assert.deepEqual(d.overview,index.overview);
  assert.match(miniature(index.overview,index.colors,index.palette),/#cc9955/);
});
test('Playlist trim, step hit, sample offset, duration and channel assignment',()=>{
  const d=parseFLP(fixture()),[m,,a]=d.tracks;
  const notes=[...noteParts(m.clips[0],0,3,.5)];
  assert.deepEqual(notes.map(n=>[n.at,n.end,n.channel]),[[0,.25,1],[.5,2,0],[.75,1.25,2]]);
  assert.equal([...audioParts(a.clips[0],1,2,.5)][0].offset,.25);
  assert.equal(flPosition(4,4,96),'2:01:00');assert.equal(flPosition(5.25,4,96),'2:06:00');
  assert.equal(flLanes(d.tracks,true)[1].top,42);
  const pat=patternView(d,d.patterns[0]);
  assert.deepEqual(pat.tracks.map(t=>t.name),['Keys','Kick_2','Muted']);
  assert.equal(pat.tracks[0].clips[0].notes[0][0],0);
  assert.equal(pat.tracks[1].voice,'kick');assert.equal(pat.tracks[2].muted,true);
});
test('mixed rack uses individual voices, skips muted channels, automation and disabled clips, and triggers a missing drum sample once',()=>{
  const d=parseFLP(fixture()),p=new Player(()=>{}),calls=[];
  p.load(d);p.note=(t,n,voice)=>calls.push([voice,n.key]);
  p.audio=()=>assert.fail('unavailable drum should be synthesized');
  for(const t of d.tracks.slice(0,4)){
    p.scheduleTrack(t,0,1.3,0);p.scheduleTrack(t,1.3,6,0);
  }
  assert.deepEqual(calls,[['kick',60],[null,67],['clap',36]]);
});
test('rejects corrupt headers, invalid PPQ, record sizes, truncation and length overflow',()=>{
  const b=fixture();
  assert.throws(()=>parseFLP(b.subarray(0,17)),/Not an FL/);
  assert.throws(()=>parseFLP(b.subarray(0,-1)),/Incomplete/);
  assert.throws(()=>parseFLP(Buffer.from(b).fill(0,12,14)),/timing/);
  assert.throws(()=>parseFLP(file([event(199,'26.0'),event(233,Buffer.alloc(55))])),/record size/);
  assert.throws(()=>parseFLP(file([event(65,1),event(224,Buffer.alloc(23))])),/note data/);
  assert.throws(()=>parseFLP(file([Buffer.from([213,255,255,255,255,255,0])])),/event length/);
  assert.throws(()=>parseFLP(file([Buffer.from([172])])),/Truncated/);
  assert.throws(()=>parseFLP(file([Buffer.from([233,127])])),/Truncated/);
});
test('Windows-style mixed library scans, reuses cache, and resolves a portable FL sample without writing the project',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'setscope-fl-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.mkdirSync(path.join(dir,'Song'));
  const flp=path.join(dir,'Song.FLP'),b=fixture(88);
  fs.writeFileSync(flp,b);
  fs.writeFileSync(path.join(dir,'Song','audio.wav'),Buffer.from('OggS0123456789'));
  fs.writeFileSync(path.join(dir,'Live.als'),'<Ableton><LiveSet/></Ableton>');
  fs.writeFileSync(path.join(dir,'bad.flp'),'bad');
  const job=async(op,cache=[])=>{
    const out=[],w=new Worker(require.resolve('../src/worker.cjs'),{workerData:{op,file:flp,folders:[dir],cache}});
    w.on('message',m=>out.push(m));
    await new Promise((resolve,reject)=>{w.on('error',reject);w.on('exit',resolve);});
    return out;
  };
  const scan=await job('scan'),rows=scan.flatMap(m=>m.rows);
  assert.equal(scan.at(-1).stats.parsed,2);assert.equal(scan.at(-1).stats.errors,1);
  assert.equal(rows.find(r=>r.file===flp).format,'flp');
  assert.equal((await job('scan',rows.map(r=>[r.file,[r.modified,r.bytes,!!r.error]]))).at(-1).stats.parsed,0);
  const [{data,media}]=await job('detail');
  assert.deepEqual(data.missing,[]);assert.equal(media[0].path,path.join(dir,'Song','audio.wav'));
  assert.deepEqual(fs.readFileSync(flp),b);
});
