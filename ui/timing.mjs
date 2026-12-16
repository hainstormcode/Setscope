export const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
export const timeText=s=>Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0');
export const pitch=c=>2**(clamp((c.coarse||0)+(c.fine||0)/100,-60,60)/12);
export const color=i=>palette[i]||'#8793a6';
const palette=('ff94a6 ffa529 cc9927 f7f47c bffb00 1aff2f 25ffa8 5cffe8 8bc5ff 5480e4 92a7ff d86ce4 e553a0 ffffff '+
'ff3636 f66c03 99724b fff034 87ff67 3dc300 00bfaf 19e9ff 10a4ee 007dc0 886ce4 b677c6 ff39d4 d0d0d0 '+
'e2675a ffa374 d3ad71 edffae d2e498 bad074 9bc48d d4fde1 cdf1f8 b9c1e3 cdbbe4 ae98e5 e5dce1 a9a9a9 '+
'c6928b b78256 99836a bfba69 a6be00 7db04d 88c2ba 9bb3c4 85a5c2 8393cc a595b5 bf9fbe bc7196 7b7b7b '+
'af3333 a95131 724f41 dbc300 85961f 539f31 0a9c8e 236384 1a2f96 2f52a2 624bad a34bad cc2e6e 3c3c3c').split(' ').map(x=>'#'+x);
export function upper(a,t) {
  let l=0,r=a.length;
  while(l<r){const m=(l+r)>>1;if(a[m][0]<=t)l=m+1;else r=m;}
  return l;
}
// Return source seconds and the slope in seconds per beat at each warp segment.
export function warpPoint(c,t,spb) {
  const w=c.warp;
  if(!c.warped)return [t,1,Infinity];
  if(!w?.length)return [t*spb,spb,Infinity];
  if(w.length===1)return [w[0][1]+(t-w[0][0])*spb,spb,Infinity];
  const i=clamp(upper(w,t)-1,0,w.length-2),a=w[i],b=w[i+1];
  const slope=(b[1]-a[1])/(b[0]-a[0]) || spb;
  return [a[1]+(t-a[0])*slope,slope,i<w.length-2?b[0]:Infinity];
}
// Intersect a project beat range with a clip and wrap its loop in source units.
export function* pieces(c,from,to,spb) {
  let at=Math.max(c.start,from);
  const end=Math.min(to,c.end), rate=c.kind==='audio' && !c.warped?spb*pitch(c):1;
  const loop=c.loopEnd-c.loopStart;
  let src=c.loopStart+c.offset+(at-c.start)*rate;
  for(let k=0;at<end-1e-7 && k<20000;k++) {
    if(c.loop && loop>.0001 && src>=c.loopEnd-1e-8){
      const remainder=(src-c.loopStart)%loop;
      src=c.loopStart+(loop-remainder<1e-8?0:remainder);
    }
    const next=c.loop && loop>.0001?Math.min(end,at+(c.loopEnd-src)/rate):end;
    if(!(next>at))break;
    yield [at,next,src,rate];
    src+=(next-at)*rate;at=next;
  }
}
export function* audioParts(c,from,to,spb) {
  for(let [at,end,t,rate] of pieces(c,from,to,spb)) {
    for(let i=0;at<end-1e-7 && i<10000;i++){
      const [sec,slope,boundary]=warpPoint(c,t,spb);
      let next=Math.min(end,at+(boundary-t)/rate);
      if(next<=at)break;
      const speed=clamp(slope*rate/spb,.03125,32);
      const start=Math.max(at,at-sec/(speed*spb));
      if(next>start)yield {at:start,end:next,offset:Math.max(0,sec),speed};
      t+=(next-at)*rate;at=next;
    }
  }
}
export function* noteParts(c,from,to,spb,playFrom=null) {
  for(const [at,end,t] of pieces(c,from,to,spb)){
    const notes=c.notes;
    if(c.longest==null)c.longest=notes.reduce((n,a)=>Math.max(n,a[1]),0);
    for(let i=upper(notes,t-c.longest-1e-7);i<notes.length;i++){
      const [time,duration,key,velocity]=notes[i];
      const start=at+time-t;
      if(start>=end-1e-7)break;
      // A scheduling window may begin in the middle of a sustained note.
      // Only resume a held note on an explicit start/seek or at a loop edge.
      const scheduling=playFrom!==null;
      if(scheduling && start<at-1e-7 && at===from && at>playFrom+1e-7 &&
         !(c.loop && Math.abs(t-c.loopStart)<1e-6))continue;
      const limit=scheduling?Math.min(c.end,c.loop && c.loopEnd>c.loopStart?at+c.loopEnd-t:Infinity):end;
      const finish=Math.min(limit,start+duration);
      if(finish>at+1e-7){
        const note={at:Math.max(start,at),end:finish,key,velocity};
        if(notes[i].length>4)note.channel=notes[i][4];
        yield note;
      }
    }
  }
}
export function pcm(bytes,h,ctx) {
  const n=Math.floor(bytes.byteLength/h.stride),channels=Math.min(h.channels,2);
  if(!n) throw Error('Empty audio range');
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),little=!h.be;
  const buffer=ctx.createBuffer(channels,n,h.rate);
  for(let ch=0;ch<channels;ch++){
    const dst=buffer.getChannelData(ch);
    for(let i=0,o=ch*h.bits/8;i<n;i++,o+=h.stride) {
      let v;
      if(h.float) v=h.bits===32?data.getFloat32(o,little):data.getFloat64(o,little);
      else if(h.bits===8)v=(h.unsigned?data.getUint8(o)-128:data.getInt8(o))/128;
      else if(h.bits===16)v=data.getInt16(o,little)/32768;
      else if(h.bits===24)v=(little?data.getInt8(o+2)*65536+data.getUint16(o,true):data.getInt8(o)*65536+data.getUint16(o+1,false))/8388608;
      else v=data.getInt32(o,little)/2147483648;
      dst[i]=Number.isFinite(v)?clamp(v,-1,1):0;
    }
  }
  return buffer;
}
export function family(tracks,t){
  const chain=[t];
  while(t.group!=='-1') {
    t=tracks.find(x=>x.type==='group' && x.id===t.group);
    if(!t || chain.includes(t))break;
    chain.push(t);
  }
  const main=tracks.find(x=>x.type==='main');
  if(main && !chain.includes(main))chain.push(main);
  return chain;
}
export function audible(tracks,track){
  const chain=family(tracks,track);
  return !chain.some(t=>t.muted) && (!tracks.some(t=>t.solo) || chain.some(t=>t.solo) ||
    tracks.some(t=>t.solo && family(tracks,t).includes(track)));
}
