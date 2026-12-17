'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {Worker}=require('node:worker_threads');
const {bundle,readLogic}=require('../src/logic.cjs');
const {resolveMedia,readWindow}=require('../src/media.cjs');
const {noteParts,audioParts}=require('../ui/timing.mjs');
const {plan,convert}=require('../src/conversion.cjs');

// Construct a tiny package from scratch. No projects or samples are distributed.
function project(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'setscope-logic-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'Night.LOGICX'),alt=path.join(file,'Alternatives','004');
  function write(name,data){
    const out=path.join(file,name);
    fs.mkdirSync(path.dirname(out),{recursive:true});
    fs.writeFileSync(out,data);
  }
  write('Resources/ProjectInformation.plist','<plist><dict><key>ActiveVariant</key><integer>4</integer><key>LastSavedFrom</key><string>Logic Pro 12.4 (6707)</string></dict></plist>');
  write('Alternatives/000/ProjectData','inactive');
  write('Alternatives/004/MetaData.plist','<plist><dict><key>BeatsPerMinute</key><real>120</real><key>SongKey</key><string>D</string><key>SongGenderKey</key><string>minor</string><key>SampleRate</key><integer>8000</integer><key>NumberOfTracks</key><integer>2</integer></dict></plist>');
  const header=Buffer.alloc(24);header.writeUInt32BE(0x2347c0ab);
  const chunks=[header];
  function chunk(tag,group,n,role=23,ordinal=0){
    const h=Buffer.alloc(36),b=Buffer.alloc(n);
    h.write([...tag].reverse().join(''));h.writeUInt16LE(role,6);h.writeUInt32LE(group,10);
    h.writeUInt32LE(ordinal,14);h.writeUInt32LE(n,28);
    chunks.push(h,b);return b;
  }
  for(const [i,name] of ['Kick','Vocal'].entries()){
    const track=chunk('Trak',4,58);track[0]=1;track.writeUInt32LE(88+i,8);
    const ch=chunk('Envi',88+i,180,14);ch[155]=i?16:9;ch[158]=name.length;
    ch.write(name,160);ch.writeUInt16LE(i+1,160+name.length+(name.length%2));
  }
  const au=chunk('AuCU',36,144,14);au[4]=1;au.write('Channel EQ',120);
  const seq=chunk('MSeq',36,100);seq.writeUInt32LE(3840,78);
  const notes=chunk('EvSq',36,48);
  notes[0]=0x90;notes.writeUInt32LE(38880,4);notes[11]=90;notes[12]=63;notes.writeUInt32LE(240,28);
  const arr=chunk('EvSq',4,176);
  arr[0]=32;arr.writeUInt32LE(42240,4);arr[20]=1;arr[32]=36;
  arr[80]=36;arr.writeUInt32LE(34560,84);arr[100]=2;
  const ref=chunk('AuFl',0,60,14);ref[8]=8;ref.write('take.caf',10,'utf16le');
  const region=chunk('AuRg',0,96,14);region.writeUInt32LE(800,6);region.writeUInt32LE(4000,22);
  write('Alternatives/004/ProjectData',Buffer.concat(chunks));
  const caf=Buffer.alloc(68+16000);caf.write('caff');caf.write('desc',8);caf.writeUInt32BE(32,16);
  caf.writeDoubleBE(8000,20);caf.write('lpcm',28);caf.writeUInt32BE(2,32);caf.writeUInt32BE(2,36);
  caf.writeUInt32BE(1,40);caf.writeUInt32BE(1,44);caf.writeUInt32BE(16,48);
  caf.write('data',52);caf.writeUInt32BE(16004,60);caf.writeInt16LE(12345,68+1600);
  write('Media/Audio Files/take.caf',caf);
  write('Project File Backups/Old.als','ignore');
  return {dir,file,alt};
}
test('Logic alternatives, track names, plug-ins, MIDI timing and trimmed PCM audio',async t=>{
  const {file}=project(t),d=readLogic(file,true);
  assert.equal(d.variant,'004');assert.equal(d.version,'12.4');assert.equal(d.key,'D minor');
  assert.deepEqual(d.trackNames,['Kick','Vocal']);assert.equal(d.clips,2);assert.equal(d.notes,1);
  assert.equal(d.tracks[0].plugins[0].name,'Channel EQ');
  assert.equal(d.tracks[0].drum,true);assert.equal(d.beats,12);
  assert.deepEqual([...noteParts(d.tracks[0].clips[0],0,12,.5)],[{at:8.5,end:8.75,key:63,velocity:90}]);
  const {data,media}=resolveMedia(file,d);
  assert.deepEqual(data.missing,[]);assert.equal(media[0].meta.frames,8000);
  assert.deepEqual([...audioParts(d.tracks[1].clips[0],0,12,.5)],[{at:0,end:1,offset:.1,speed:1}]);
  assert.equal(Buffer.from(await readWindow(media[0],800,1)).readInt16LE(),12345);
  assert.ok(!('tracks' in readLogic(file)));
});
test('scans and mixed drops treat .logicx as one project and detect internal changes',async t=>{
  const {file,dir,alt}=project(t);
  async function scan(folders,drop,cache=[]){
    const job=new Worker(require.resolve('../src/worker.cjs'),{workerData:{op:'scan',folders,drop,cache}});
    const rows=[];let last;
    job.on('message',m=>{last=m;rows.push(...m.rows||[]);});
    await new Promise((resolve,reject)=>{job.once('error',reject);job.once('exit',resolve);});
    assert.ok(last.done,last.fatal);assert.equal(last.stats.found,1);
    return rows;
  }
  const [r]=await scan([dir,file],true);
  assert.equal(r.file,file);assert.equal(r.format,'logicx');
  const cache=[[file,[r.modified,r.bytes,false,false,r.stamp]]];
  assert.deepEqual(await scan([dir],false,cache),[]);
  fs.writeFileSync(path.join(alt,'ProjectData'),'unsupported');
  const [metadata]=await scan([dir],false,cache);
  assert.equal(metadata.trackCount,2);assert.match(metadata.warning,/Metadata only/);
  assert.equal(metadata.clips,0);assert.equal(metadata.bpm,120);
  assert.throws(()=>plan(file,'als'),/Metadata only/);
});
test('Logic conversion writes separate Live and FL copies and binds review to destination',async t=>{
  const {dir,file,alt}=project(t);
  const before=fs.readFileSync(path.join(alt,'ProjectData'));
  for(const target of ['als','flp']){
    const {digest}=plan(file,target);
    const row=await convert(file,dir,digest,target);
    assert.equal(row.clips,2);assert.equal(row.notes,1);
    const read=target==='als'?require('../src/als.cjs').readSet:require('../src/flp.cjs').readFLP;
    const {data,media}=resolveMedia(row.file,read(row.file,true));
    assert.deepEqual(data.missing,[]);assert.equal(media[0].meta.frames,8000);
    assert.equal(Buffer.from(await readWindow(media[0],800,1)).readFloatLE(),12345/32768);
  }
  await assert.rejects(convert(file,dir,plan(file,'als').digest,'flp'),/changed/);
  assert.deepEqual(fs.readFileSync(path.join(alt,'ProjectData')),before);
});
test('binary plist reads UTF-16 and rejects cycles',()=>{
  const plist=require('../src/plist.cjs');
  const trailer=Buffer.alloc(32);trailer[6]=trailer[7]=1;trailer[15]=1;trailer[31]=11;
  const bytes=Buffer.concat([Buffer.from('bplist00'),Buffer.from([0x61,0x26,0x6b,8]),trailer]);
  assert.equal(plist(bytes),'♫');
  bytes[8]=0xa1;bytes[9]=0;
  assert.throws(()=>plist(bytes),/Invalid/);
});
