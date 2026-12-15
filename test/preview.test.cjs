const test=require('node:test'),assert=require('node:assert/strict');
const {parseXML,fileInfo}=require('../src/als.cjs');
const {inMode,wheelZoom}=require('../ui/controls.mjs');
const {panLabel,Mixer}=require('../ui/mixer.mjs');
const {pitch,audioParts}=require('../ui/timing.mjs');
const {stretch}=require('../ui/stretch.mjs');
const {Player}=require('../ui/player.mjs');
const context={
  createBuffer(numberOfChannels,length,sampleRate){
    const data=Array.from({length:numberOfChannels},()=>new Float32Array(length));
    return {numberOfChannels,length,sampleRate,duration:length/sampleRate,getChannelData:i=>data[i]};
  }
};
function tone(){
  const audio=context.createBuffer(2,48000,24000);
  for(let i=0;i<audio.length;i++){
    const x=Math.sin(2*Math.PI*440*i/audio.sampleRate);
    audio.getChannelData(0)[i]=x;audio.getChannelData(1)[i]=-x;
  }
  return audio;
}
function frequency(buf){
  const x=buf.getChannelData(0);
  let crossings=0;
  for(let i=1;i<x.length;i++)if(x[i-1]<0 && x[i]>=0)crossings++;
  return crossings/buf.duration;
}
test('warped stereo changes pitch while keeping length, polarity and warp tempo',()=>{
  const src=tone();
  for(const ratio of [2,.5,1,2**(.5/12)]){
    const result=stretch(context,src,.2,1,1.25,ratio);
    assert.equal(result.duration,1);
    assert.ok(Math.abs(frequency(result)-440*ratio)<3);
    assert.ok(result.getChannelData(0).every((n,i)=>n===-result.getChannelData(1)[i]));
  }
});
test('pitched warp scheduling keeps loop boundaries, seeks and adjacent windows aligned',async()=>{
  const c={kind:'audio',start:0,end:8,warped:true,warp:[[0,0],[2,1],[4,1.5]],loopStart:0,loopEnd:4,offset:0,loop:true,coarse:12,fine:0,gain:1,media:0};
  const parts=[...audioParts(c,1,3,.5),...audioParts(c,3,6,.5)];
  assert.deepEqual(parts.map(p=>[p.at,p.end,p.offset]),[[1,2,.5],[2,3,1],[3,4,1.25],[4,6,0]]);
  const starts=[],ends=[],buffers=[];
  const player=new Player(()=>{},(_,msg)=>assert.fail(msg));
  const src=tone();
  Object.assign(player,{set:{media:[{}]},spb:.5,startTime:1,position:0,mixer:{input(){}},
    sample:async(_,off)=>[src,off],ctx:{...context,currentTime:0,
      createGain:()=>({gain:{},connect(){}}),
      createBufferSource:()=>({playbackRate:{},connect:g=>g,start(time){starts.push(time);buffers.push(this.buffer);},stop(time){ends.push(time);}})}});
  for(const p of parts)await player.audio({},c,p,0);
  assert.deepEqual(starts,[1.5,2,2.5,3]);assert.deepEqual(ends,[2,2.5,3,4]);
  buffers.forEach((b,i)=>{assert.equal(b.duration,ends[i]-starts[i]);assert.ok(Math.abs(frequency(b)-880)<4);});
  c.warped=false;c.coarse=-12;c.fine=50;
  const raw=[...audioParts(c,1,2,.5)][0];
  assert.equal(raw.offset,.5*pitch(c));assert.equal(raw.speed,2**(-11.5/12));
});
test('backup paths are isolated even if opened or favorited',()=>{
  for(const path of ['/Music/Song Project/Backup/test.als','C:\\Sets\\BACKUP\\track.als','/sets/backup/folder/test.als']){
    const entry={...fileInfo(path,{}),favorite:true,opened:123};
    assert.deepEqual(['all','fav','recent','backup'].filter(m=>inMode(entry,m)),['backup']);
  }
  const normal=fileInfo('/MyBackup/Backup Song.als',{});
  assert.ok(inMode(normal,'all'));assert.ok(!inMode(normal,'backup'));
});
test('existing catalogs isolate crash snapshots without a rescan',()=>{
  const Catalog=require('../src/catalog.cjs'),db=new Catalog(':memory:');
  try{
    const snap='/Preferences/Crash/2026_12_14__16_48_36_BaseFiles/track.als';
    const entries=[snap,'/Music/Random_BaseFiles/song.als','/Music/Templates/test.als'];
    db.batch(entries.map(file=>({file,backup:false})),[]);
    db.mark.run(1,snap);db.touch.run(42,snap);
    const rows=db.rows(),backup=rows.filter(r=>inMode(r,'backup'));
    assert.equal(backup.length,1);assert.equal(backup[0].file,snap);
    assert.ok(backup[0].favorite);assert.equal(backup[0].opened,42);
    assert.equal(rows.filter(r=>inMode(r,'all')).length,2);
  }finally{db.db.close();}
});
test('pan comes from the track mixer, not the device rack',()=>{
  const set=parseXML('<Ableton><LiveSet><Tracks><AudioTrack><DeviceChain><Mixer><Pan><Manual Value="-0.36"/></Pan></Mixer><DeviceChain><Devices><Rack><Mixer><Pan><Manual Value="0.5"/></Pan></Mixer></Rack></Devices></DeviceChain></DeviceChain></AudioTrack></Tracks></LiveSet></Ableton>');
  assert.equal(panLabel(set.tracks[0].pan),'18L');
  assert.equal(panLabel(0),'C');assert.equal(panLabel(1),'50R');
});
test('meter channels register signal independently and fall to silence',()=>{
  const m=Object.create(Mixer.prototype),levels=[0,0];
  m.samples=new Float32Array(2048);
  m.buses=new Map([[1,{levels,meters:[1,0].map(n=>({getFloatTimeDomainData:b=>b.fill(n)}))}]]);
  const [left,right]=m.read(1,.1);
  assert.ok(left>.9 && left<1);assert.equal(right,0);
  m.buses.get(1).meters[0]=m.buses.get(1).meters[1];
  assert.equal(m.read(1,.1)[0],left-.1);
  assert.deepEqual(m.read(1,1),[0,0]);
});
test('wheel zoom is reversible and respects the fit and maximum limits',()=>{
  const z=wheelZoom(1,-30,0);
  assert.ok(z>1);assert.ok(Math.abs(wheelZoom(z,30,0)-1)<1e-6);
  assert.equal(wheelZoom(128,-3,1),128);assert.equal(wheelZoom(1,3,1),1);
});
