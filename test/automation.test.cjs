const test=require('node:test'),assert=require('node:assert/strict');
const {parseXML}=require('../src/als.cjs');
const {mixValue,segments,gainLabel}=require('../ui/automation.mjs');
const {drumType,drumVoice}=require('../src/drums.mjs');
const {percussion}=require('../ui/percussion.mjs');
const {bindScrub}=require('../ui/scrub.mjs');
function envelope(id,points){
  return '<AutomationEnvelope><EnvelopeTarget><PointeeId Value="'+id+'"/></EnvelopeTarget><Automation><Events>'+
    points.map(([beat,v])=>'<FloatEvent Time="'+beat+'" Value="'+v+'"/>').join('')+
    '</Events></Automation></AutomationEnvelope>';
}
test('mixer IDs resolve only track-level envelopes in either XML order',()=>{
  const mixer='<DeviceChain><Mixer><Volume><Manual Value=".5"/><AutomationTarget Id="4"/></Volume>'+
    '<Pan><Manual Value="-.3"/><AutomationTarget Id="7"/></Pan></Mixer></DeviceChain>';
  const automation='<AutomationEnvelopes><Envelopes>'+envelope(3,[[0,100]])+envelope(4,[[-63072000,.4],[2,.4],[4,1]])+
    envelope(7,[[0,-1],[3,-1],[3,1],[8,0]])+'</Envelopes></AutomationEnvelopes>';
  for(const body of [mixer+automation,automation+mixer]){
    const xml='<Ableton><LiveSet><Tracks><AudioTrack>'+body+'</AudioTrack></Tracks><MainTrack>'+mixer+'</MainTrack></LiveSet></Ableton>';
    const [track,main]=parseXML(xml).tracks;
    assert.equal(track.volume,.5);assert.equal(track.pan,-.3);
    assert.equal(mixValue(track,'volume',3),.7);
    assert.equal(mixValue(track,'pan',2.999),-1);
    assert.equal(mixValue(track,'pan',3),1);
    assert.deepEqual([...segments(track,'pan',2,4)],[[2,-1,false],[3,-1,true],[3,1,false],[4,.8,true]]);
    assert.equal(mixValue(main,'volume',3),.5);
    assert.equal(gainLabel(.5),'-6.0');assert.equal(gainLabel(0),'−∞');
    assert.equal(parseXML(xml,false).tracks,undefined);
  }
});
test('curved fades and seeks use the same values for audio and drawings',()=>{
  const track={automation:{volume:[[0,0,.4,0,.6,1],[8,1]]}};
  for(const [time,value] of segments(track,'volume',2,6))assert.equal(value,mixValue(track,'volume',time));
  assert.ok(mixValue(track,'volume',2)<.25);
  assert.equal(mixValue(track,'volume',9),1);
});
test('mixed case drum names generate distinct, finite percussion sounds',()=>{
  const voices=new Set();
  const ctx={sampleRate:24000,createBuffer(_,n){const data=new Float32Array(n);return {getChannelData:()=>data};}};
  for(const [name,voice] of Object.entries({'01 KICK':'kick','SnArE 2':'snare','Open Hi-Hat':'open hat',
      'HH':'hat','CLAPS':'clap','crAsh':'crash','low TOM':'tom','RiDe':'ride','Rimshot':'rim','tambourine':'shaker'})){
    assert.equal(drumType(name),voice);
    const samples=percussion(ctx,voice).getChannelData(0);
    assert.ok(samples.every(Number.isFinite) && samples.some(v=>Math.abs(v)>.15));
    voices.add(samples[103]);
  }
  assert.equal(voices.size,10);
  assert.equal(drumVoice(drumType('Drum Rack'),36),'kick');
  assert.equal(drumVoice(drumType('DrUmS'),38),'snare');
  assert.equal(drumVoice('kit',42),'hat');
  assert.equal(drumType('Hatsune Synth'),null);
});
test('pointer clicks during playback only mark, a drag seeks and resumes',()=>{
  const log=[];
  global.window={addEventListener(){}};
  global.cancelAnimationFrame=()=>{};
  try{
    const sc={scrollLeft:10,scrollTop:0,clientWidth:120,clientHeight:60,getBoundingClientRect:()=>({left:0,top:0})};
    const player={playing:true,duration:100,beat:7,mark:b=>log.push(['mark',b]),pause:()=>log.push('paused'),seek:(beat,resume)=>log.push([beat,resume])};
    const root={setPointerCapture(){},hasPointerCapture(){return false;},focus(){},classList:{add(){},remove(){}}};
    bindScrub({sc,player,set:{},zoom:1,scale:2,grid:{division:8},lanes:[],tick(){},labels(){},redraw(){}},root);
    const e={button:0,isPrimary:true,pointerId:1,clientX:33,clientY:15,target:{closest:s=>s==='.marker'?null:sc},preventDefault(){}};
    root.onpointerdown(e);root.onpointerup({...e,clientX:34});
    assert.deepEqual(log,[['mark',24]]);
    root.onpointerdown(e);root.onpointermove({...e,clientX:70});root.onpointerup({...e,clientX:80});
    assert.deepEqual(log,[['mark',24],'paused',[48,true]]);
  }finally{delete global.window;delete global.cancelAnimationFrame;}
});

test('808 is melodic by default while an explicit instrument still selects percussion',()=>{
  for(const name of ['808',' 808 ','808 Bass','808s','Deep 808','1-808'])assert.equal(drumType(name),null);
  assert.equal(drumType('808 KICK'),'kick');
  assert.equal(drumType('808 Snare'),'snare');
});
