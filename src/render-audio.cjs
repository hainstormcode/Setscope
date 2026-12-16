'use strict';
// Reuse the read-only player's source mapping and pitch-preserving stretcher.
// Write bounded windows so long stems do not require a full PCM buffer.
const fs=require('node:fs');
const {audioParts,pitch,pcm}=require('../ui/timing.mjs');
const {stretch}=require('../ui/stretch.mjs');
const {readWindow}=require('./media.cjs');
const ctx={
  createBuffer(numberOfChannels,length,sampleRate){
    const planes=Array.from({length:numberOfChannels},()=>new Float32Array(length));
    return {numberOfChannels,length,sampleRate,getChannelData:i=>planes[i]};
  }
};
function wavHeader(channels,rate,bytes){
  const b=Buffer.alloc(44);
  b.write('RIFF');b.writeUInt32LE(bytes+36,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);
  b.writeUInt16LE(3,20);b.writeUInt16LE(channels,22);b.writeUInt32LE(rate,24);
  b.writeUInt32LE(rate*channels*4,28);b.writeUInt16LE(channels*4,32);b.writeUInt16LE(32,34);
  b.write('data',36);b.writeUInt32LE(bytes,40);return b;
}
async function render(file,item,c,spb){
  const h=item.meta,channels=Math.min(h.channels,2),rate=h.rate;
  const at=t=>Math.round((t-c.start)*spb*rate);
  const bytes=at(c.end)*channels*4;
  if(bytes<=0||bytes>0xffffff00)throw Error('Clip length exceeds the WAV limit.');
  const fd=fs.openSync(file,'wx');
  try{
    fs.writeSync(fd,wavHeader(channels,rate,bytes));
    fs.ftruncateSync(fd,bytes+44);
    let segments=0,last=c.start;
    for(const part of audioParts(c,c.start,c.end,spb)){
      if(++segments>100000)throw Error('Too many warp segments.');
      last=part.end;
      const finish=at(part.end);
      const step=Math.min(rate*6,Math.floor((8*1024**2/h.stride-2)/part.speed));
      for(let i=at(part.at);i<finish;i+=step){
        const n=Math.min(step,finish-i);
        const start=part.offset*rate+(i-at(part.at))*part.speed;
        const first=Math.floor(start);
        if(first>=h.frames)break;
        const data=await readWindow(item,first,Math.ceil(n*part.speed)+2);
        const out=stretch(ctx,pcm(data,h,ctx),(start-first)/rate,n/rate,part.speed,c.warped&&c.warpMode===3?part.speed:pitch(c));
        const b=Buffer.alloc(n*channels*4);
        for(let ch=0;ch<channels;ch++){
          const plane=out.getChannelData(ch);
          for(let j=0;j<n;j++)b.writeFloatLE(plane[j],(j*channels+ch)*4);
        }
        for(let sent=0;sent<b.length;){
          const count=fs.writeSync(fd,b,sent,b.length-sent,44+i*channels*4+sent);
          if(!count)throw Error('Incomplete audio export');
          sent+=count;
        }
      }
    }
    if(last<c.end-1e-6)throw Error('Warp map could not be rendered in full for '+c.name);
  }finally{fs.closeSync(fd);}
}
module.exports={render};
