'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {Worker}=require('node:worker_threads');
const {gzipSync}=require('node:zlib');
const Catalog=require('../src/catalog.cjs');
const {writeFLP}=require('../src/write-flp.cjs');
const {bindFileDrop}=require('../ui/drop.mjs');

const live=gzipSync('<Ableton><LiveSet/></Ableton>');
const fl=writeFLP({name:'Loop',bpm:127,num:4,den:4,tracks:[],locators:[]});
function library(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'setscope-drop-'));
  const db=new Catalog(path.join(dir,'catalog.sqlite'));
  t.after(()=>{db.db.close();fs.rmSync(dir,{recursive:true,force:true});});
  function write(name,bytes=live){
    const file=path.join(dir,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,bytes);
    return file;
  }
  async function drop(...folders){
    const cache=db.rows().map(r=>[r.file,[r.modified,r.bytes,!!r.error]]);
    const worker=new Worker(require.resolve('../src/worker.cjs'),{workerData:{op:'scan',drop:true,folders,cache}});
    const messages=[];
    worker.on('message',m=>messages.push(m));
    await new Promise((resolve,reject)=>{worker.once('exit',resolve);worker.once('error',reject);});
    for(const msg of messages){
      assert.ok(!msg.fatal,msg.fatal);
      assert.deepEqual(msg.lost,[]);
      db.batch(msg.rows,msg.lost);
    }
    const last=messages.at(-1);
    assert.ok(last.done && last.drop);
    return last;
  }
  return {dir,db,write,drop};
}

test('a file drop indexes just that file and reselects cached projects without duplicates',async t=>{
  const {db,write,drop}=library(t);
  const file=write('Sessions/Chørus.ALS');
  write('Sessions/Other.als');
  const m=await drop(file,file);
  assert.equal(m.stats.folders,0);
  assert.deepEqual(m.targets,[file]);
  assert.equal(m.stats.added,1);
  assert.equal(m.focus,file);
  assert.deepEqual(db.rows().map(r=>r.file),[file]);
  db.mark.run(1,file);db.touch.run(321,file);
  const again=await drop(file);
  assert.equal(again.focus,file);
  assert.equal(again.stats.parsed,0);
  assert.equal(again.stats.added,0);
  assert.deepEqual(fs.readFileSync(file),live);
  write('Sessions/Chørus.ALS','<Ableton Creator="Ableton Live 12.2"><LiveSet/></Ableton>');
  assert.equal((await drop(file)).stats.parsed,1);
  const [row]=db.rows();
  assert.equal(row.version,'12.2');
  assert.equal(row.favorite,true);
  assert.equal(row.opened,321);
});

test('nested folder drops add both formats and preserve missing or unrelated entries',async t=>{
  const {dir,db,write,drop}=library(t);
  const root=path.join(dir,'New');
  const saved=write('Other/Existing.als'),missing=write('New/Old.als');
  await drop(saved,missing);
  db.mark.run(1,missing);
  fs.unlinkSync(missing);
  write('Other/Outside.als');
  const song=write('New/Mixes/Loop.FLP',fl),backup=write('New/Backup/Song.als');
  write('New/._Loop.flp');write('New/notes.txt');
  const m=await drop(root,path.dirname(song),root);
  assert.equal(m.stats.folders,3);
  assert.equal(m.stats.found,2);
  assert.equal(m.stats.added,2);
  assert.equal(m.focus,song);
  const rows=new Map(db.rows().map(r=>[r.file,r]));
  assert.deepEqual(new Set(rows.keys()),new Set([saved,missing,song,backup]));
  assert.equal(rows.get(missing).favorite,true);
  assert.equal(rows.get(song).bpm,127);
  assert.equal(rows.get(backup).backup,true);
  assert.equal((await drop(root)).stats.parsed,0);
});

test('explicit files and overlapping folders are parsed once, with explicit selection first',async t=>{
  const {dir,write,drop}=library(t);
  const file=write('Songs/Backup/Version.als');
  write('Songs/Loop.flp',fl);
  const m=await drop(path.join(dir,'Songs'),file,file);
  assert.equal(m.focus,file);
  assert.equal(m.stats.found,2);
  assert.equal(m.stats.parsed,2);
  assert.equal(m.stats.added,2);
});

test('unsupported, missing and sidecar drops cannot trigger a wider scan',async t=>{
  const {dir,db,write,drop}=library(t);
  write('Hidden.als');
  const m=await drop(write('Audio.wav'),write('._Track.als'),path.join(dir,'missing'));
  assert.equal(m.stats.skipped,3);
  assert.equal(m.stats.folders,0);
  assert.deepEqual(m.targets,[]);
  assert.deepEqual(db.rows(),[]);
});

test('drag feedback and import only intercept external file drops',()=>{
  const root=new EventTarget(),title={},hint={hidden:true,querySelector:()=>title};
  const files=[new File(['data'],'Test.als'),new File([],'Folder')];
  const imports=[],messages=[];
  let busy=false;
  bindFileDrop(root,hint,()=>busy?'Scan busy':null,list=>imports.push(list),s=>messages.push(s));
  function drag(type,types=['Files']){
    const event=new Event(type,{cancelable:true});
    event.dataTransfer={types,files};
    root.dispatchEvent(event);
    return event;
  }
  for(const type of ['dragover','drop']){
    assert.equal(drag(type,['application/x-setscope']).defaultPrevented,false);
    assert.equal(drag(type,['text/plain']).defaultPrevented,false);
  }
  assert.ok(hint.hidden && !imports.length);
  assert.equal(drag('dragover').dataTransfer.dropEffect,'copy');
  assert.equal(hint.hidden,false);
  drag('dragleave');
  assert.ok(hint.hidden);
  drag('dragenter');
  assert.ok(drag('drop').defaultPrevented);
  assert.ok(hint.hidden);
  assert.deepEqual(imports,[files]);
  busy=true;
  assert.equal(drag('dragover').dataTransfer.dropEffect,'none');
  drag('drop');
  assert.deepEqual(messages,['Scan busy']);
  assert.equal(imports.length,1);
});
