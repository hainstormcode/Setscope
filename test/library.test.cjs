'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const os=require('node:os');
const {Worker}=require('node:worker_threads');
const {findLocators,libraryMatches}=require('../ui/locators.mjs');
const {example}=require('../ui/examples.mjs');
const {Player}=require('../ui/player.mjs');
const Catalog=require('../src/catalog.cjs');

test('mixed set and locator searches jump to the matching original index',()=>{
  const {locators}=example(0);
  const {hits,term}=libraryMatches(locators,'  Glass   CHORUS  ');
  assert.equal(term,'CHORUS');
  assert.deepEqual(hits.map(h=>[h.index,h.loc.time,h.label]),[[2,48,'Chorus']]);
  assert.equal(libraryMatches(locators,'Glass Horizon'),null);
  assert.equal(libraryMatches(locators,' '),null);
  assert.equal(libraryMatches(undefined,'anything'),null);
  assert.deepEqual(findLocators(locators,'four bars'),[]);
  assert.deepEqual(findLocators(locators,'bridge chorus'),[]);
  assert.equal(findLocators(locators,'').length,5);
});
test('duplicate names and untitled locators retain their individual jump targets',()=>{
  const list=[{name:'Verse',time:8},{name:'',time:24,note:'Echo (2)'},{name:'Verse',time:40,note:'echo repeat'}];
  assert.deepEqual(libraryMatches(list,'verse').hits.map(h=>h.index),[0,2]);
  assert.deepEqual(findLocators(list,'Echo'),[]);
  assert.equal(findLocators(list,'Locator 2')[0].label,'Locator 2');
  assert.equal(libraryMatches(list,'repeat'),null);
});
test('locators beyond the last clip can be reached even in an empty arrangement',()=>{
  const player=new Player(()=>{},assert.fail);
  const d=example(0);d.beats=0;d.tracks=[];d.locators=[{time:44,name:'Notes'}];
  player.load(d);
  player.seek(44);
  assert.equal(player.beat,44);
  assert.equal(player.duration,48);
});

// Use virtual paths and directory entries. No access to the user's music is needed.
async function refresh(t,mode){
  const dir=path.join(os.tmpdir(),'Setscope virtual volume');
  const file=path.join(dir,'Chorus.als');
  const catalog=new Catalog(':memory:');
  t.after(()=>catalog.db.close());
  catalog.batch([{file,modified:10,bytes:12,bpm:93}],[]);
  catalog.mark.run(1,file);
  const job=new Worker(`
    const fs=require('node:fs');
    const {workerData:d}=require('node:worker_threads');
    const fail=code=>{throw Object.assign(Error(code),{code});};
    const stat=fs.statSync,read=fs.readFileSync;
    fs.readdirSync=dir=>{
      if(dir!==d.folders[0])throw Error('Unexpected folder');
      if(d.mode==='offline')fail('ENOENT');
      if(d.mode==='denied')fail('EACCES');
      if(d.mode==='removed')return [];
      return [{name:'Chorus.als',isFile:()=>true,isDirectory:()=>false,isSymbolicLink:()=>false}];
    };
    fs.statSync=(f,...a)=>{
      if(f!==d.file)return stat(f,...a);
      if(d.mode==='unreadable')return {size:20,mtimeMs:12,isFile:()=>true};
      fail('ENOENT');
    };
    fs.readFileSync=(f,...a)=>f===d.file?fail('EACCES'):read(f,...a);
    require(d.worker);
  `,{eval:true,workerData:{op:'scan',worker:require.resolve('../src/worker.cjs'),mode,file,folders:[dir],cache:[[file,[10,12,false]]]}});
  const messages=[];
  job.on('message',msg=>messages.push(msg));
  await new Promise((resolve,reject)=>{job.once('error',reject);job.once('exit',resolve);});
  for(const msg of messages){
    assert.ok(!msg.fatal,msg.fatal);
    catalog.batch(msg.rows,msg.lost);
  }
  assert.ok(messages.at(-1).done);
  return {rows:catalog.rows(),stats:messages.at(-1).stats};
}
for(const mode of ['offline','denied','unreadable']){
  test('refresh retains metadata and favorites when '+mode,async t=>{
    const {rows,stats}=await refresh(t,mode);
    assert.equal(stats.skipped,1);
    assert.equal(rows.length,1);
    assert.equal(rows[0].favorite,true);
    assert.equal(rows[0].bpm,93);
  });
}
test('refresh prunes a missing entry when its containing folder could be listed',async t=>{
  const {rows,stats}=await refresh(t,'removed');
  assert.equal(stats.skipped,0);
  assert.deepEqual(rows,[]);
});
