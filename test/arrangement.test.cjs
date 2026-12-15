'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {barPosition,laneLayout,pitchAxis,noteY,miniature,pointerBeat,timelineGrid}=require('../ui/arrangement.mjs');
const {Scrub}=require('../ui/scrub.mjs');
const {parseXML}=require('../src/als.cjs');
const {overview}=require('../src/overview.mjs');
const {example}=require('../ui/examples.mjs');
const midi=(...keys)=>({kind:'midi',notes:keys.map((k,i)=>[i,1,k,100])});

test('transposed copies move vertically and common pitches align across clips',()=>{
  const t={clips:[midi(48,52,55),midi(60,64,67),midi(55,60),midi(72)],slots:[midi(98)]};
  const axis=pitchAxis(t);
  assert.deepEqual(axis,{center:60,span:24});
  const ys=t.clips.map(c=>c.notes.map(n=>noteY(n[2],axis,28)));
  assert.deepEqual(ys,[[26,22,19],[14,10,7],[19,14],[2]]);
  assert.equal(noteY(72,axis,28),2);
});
test('a single pitch stays centered and an empty track has a usable axis',()=>{
  assert.equal(noteY(44,pitchAxis({clips:[midi(44)]}),30),15);
  assert.ok(Number.isFinite(pitchAxis({clips:[],slots:[]}).center));
});
test('clip colors and gaps survive indexing without storing full clip details',()=>{
  const xml='<Ableton><LiveSet><Tracks><MidiTrack Id="1"><Color Value="4"/>'+
    '<DeviceChain><AutomationLanes><AutomationLanes><AutomationLane><LaneHeight Value="112"/></AutomationLane></AutomationLanes></AutomationLanes>'+
    '<MainSequencer><ClipTimeable><ArrangerAutomation><Events>'+
    '<MidiClip Time="0"><CurrentEnd Value="2"/></MidiClip>'+
    '<MidiClip Time="4"><CurrentEnd Value="8"/><Color Value="8"/></MidiClip>'+
    '</Events></ArrangerAutomation></ClipTimeable></MainSequencer></DeviceChain></MidiTrack></Tracks></LiveSet></Ableton>';
  const indexed=parseXML(xml,false),full=parseXML(xml,true);
  assert.equal(indexed.tracks,undefined);
  assert.equal(full.tracks[0].laneHeight,112);
  assert.deepEqual(indexed.overview,full.overview);
  assert.deepEqual(indexed.overview,['5'.repeat(16)+'0'.repeat(16)+'9'.repeat(32)]);
  assert.equal(miniature(indexed.overview).match(/<rect/g).length,2);
});
test('empty sets show a palette and session clips stay out of thumbnails',()=>{
  const t={clips:[],slots:[{color:0,start:4,end:8}],color:1};
  assert.deepEqual(overview([t],0,0),[]);
  assert.match(miniature([],[2,3]),/swatches/);
  assert.deepEqual(overview([t],0,8),[]);
  t.clips=t.slots;
  const rows=overview(Array(100).fill(t),8);
  assert.equal(rows.length,10);assert.equal(rows[0],'0'.repeat(32)+'1'.repeat(32));
  assert.notDeepEqual(example(0).overview,example(1).overview);
});
test('lane heights follow saved proportions and collapsed tracks stay compact',()=>{
  const lanes=laneLayout([{laneHeight:66},{laneHeight:130},{unfolded:false,laneHeight:130}],200,false);
  assert.ok(lanes[0].h<lanes[1].h);
  assert.equal(lanes[2].h,23);
  assert.equal(lanes[2].top,lanes[0].h+lanes[1].h);
});
test('ruler and bar readouts account for scrolling, bounds and meter',()=>{
  assert.equal(pointerBeat(16,64,4,128),20);
  assert.equal(pointerBeat(-90,64,4,128),0);
  assert.equal(pointerBeat(500,64,4,128),128);
  assert.equal(barPosition(48,4,'4/4'),'13.1.1');
  assert.equal(barPosition(10.25,3,'3/4'),'4.2.2');
});
function gesture(playing){
  const events=[];
  const player={playing,beat:14,duration:80,pause(){this.playing=false;events.push('pause');},
    seek(beat,resume){events.push([beat,resume]);}};
  const scrub=new Scrub(player,()=>events.push(scrub.beat));
  return {scrub,events,player};
}
test('drag updates continuously without audio restarts until release',()=>{
  const {scrub,events}=gesture(true);
  assert.ok(scrub.start(7,3));assert.equal(scrub.start(8),false);
  for(const x of [11,19,27])scrub.move(x,8,4);
  scrub.end();scrub.end();
  assert.deepEqual(events,['pause',4,6,8,[8,true]]);
});
test('dragging a paused set stays paused and cancellation restores the previous position',()=>{
  const {scrub,events,player}=gesture(false);
  scrub.start(1);scrub.move(625,0,2);scrub.end();
  assert.deepEqual(events,['pause',80,[80,false]]);
  player.playing=true;player.beat=23;
  scrub.start(2);scrub.move(22,0,1);scrub.end(true);
  assert.deepEqual(events.at(-1),[23,true]);
  player.duration=0;
  assert.equal(scrub.start(3),false);
});
test('the last mixer lane fits when the window has room for all tracks',()=>{
  const lanes=laneLayout(example(0).tracks,332,false);
  assert.ok(lanes.at(-1).top+lanes.at(-1).h<=332);
  assert.ok(lanes[0].h>=32);
  assert.equal(barPosition(3.75,3,'6/8'),'2.2.2');
});

test('the ruler and start positions share the zoom-dependent division',()=>{
  for(const [scale,division] of [[1,16],[2,8],[4,4],[8,2],[16,1],[32,.5],[64,.25],[128,.125],[1024,1/32]]){
    const grid=timelineGrid(scale,4,'4/4');
    assert.equal(grid.division,division);
    const scroll=3.15*division*scale;
    assert.equal(pointerBeat(.3*division*scale,scroll,scale,160,grid.division),3*division);
    assert.equal(pointerBeat(.4*division*scale,scroll,scale,160,grid.division),4*division);
    assert.equal((grid.labelBars*4)%division,0);
  }
});
test('snapping follows musical bar boundaries and stays within the song',()=>{
  assert.equal(timelineGrid(4,3,'3/4').division,3);
  assert.equal(timelineGrid(10,3,'6/8').division,1);
  assert.equal(timelineGrid(20,3,'6/8').division,.5);
  assert.equal(timelineGrid(24,3.5,'7/8').division,.5);
  assert.equal(pointerBeat(9999,0,18,64,1),63);
  assert.equal(pointerBeat(9999,0,18,64.5,1),64);
  assert.equal(pointerBeat(-50,0,18,64,1),0);
  assert.equal(pointerBeat(5,0,18,.125,1),0);
});
test('dragging a paused playhead snaps while moving and on release',()=>{
  const {scrub,events}=gesture(false);
  scrub.start(2,2);
  scrub.move(24,8,20,.5);
  scrub.move(27,8,20,.5);
  scrub.move(30,8,20,.5);
  scrub.end();
  assert.deepEqual(events,['pause',1.5,1.5,2,[2,false]]);
});
