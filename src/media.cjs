'use strict';
const fs=require('node:fs');
const path=require('node:path');

function candidates(setFile,c) {
  const dir=path.dirname(setFile);
  const base=/^backup$/i.test(path.basename(dir)) ? path.dirname(dir) : dir;
  const norm=s=>s.replaceAll('\\','/');
  const rel=norm(c.relative||''), abs=norm(c.absolute||'');
  const files=[];
  if(/\.logicx$/i.test(setFile) && rel){
    const name=path.basename(rel);
    files.push(path.join(setFile,'Media','Audio Files',name),path.join(base,'Audio Files',name),
      path.join(setFile,'Media','Apple Loops',name),path.join(base,'Apple Loops',name));
  }
  if(/\.flp$/i.test(setFile) && rel){
    // FL project exports often put the audio next to the project or in a
    // same-named directory, while the saved path still points to a factory pack.
    const name=path.basename(rel);
    files.push(path.join(base,path.parse(setFile).name,name),path.join(base,name),path.join(base,'Audio',name));
    const factory=rel.match(/^%FLStudioFactoryData%\/(Data\/.+)$/i);
    if(factory && !factory[1].split('/').includes('..')){
      const installed=norm(setFile).match(/^(.*\/FL Studio[^/]*)\/Data\//i);
      if(installed)files.push(path.join(installed[1],factory[1]));
      if(process.platform==='win32' && process.env.ProgramFiles){
        files.push(path.join(process.env.ProgramFiles,'Image-Line','FL Studio 2026',factory[1]));
      }
    }
  }
  if(rel && !path.isAbsolute(rel) && !/^[a-z]:/i.test(rel)) {
    files.push(path.resolve(base,rel),path.resolve(dir,rel));
  }
  if(path.isAbsolute(abs)) files.push(abs);
  for(const p of [rel,abs]) {
    const m=p.match(/(?:^|\/)(Samples\/.+)$/i);
    if(m) files.push(path.join(base,m[1]),path.join(path.dirname(base),m[1]));
    if(m && /^Core Library$/i.test(path.basename(path.resolve(base,'../..')))){
      files.push(path.resolve(base,'../..',m[1]));
    }
    if(p) for(const folder of ['Samples/Imported','Samples/Recorded','Samples/Processed/Consolidate','']) {
      files.push(path.join(base,folder,path.basename(p)));
    }
  }
  return [...new Set(files)].filter(file=>/\.(?:wav|wave|aif|aiff|aifc|caf|mp3|flac|ogg|opus|m4a|aac|webm)$/i.test(file) &&
    !/^[\\/]{2}|^\/(?:dev|proc)\//i.test(file) && !file.slice(2).includes(':'));
}
function aiffRate(b,i){
  return Math.round((b.readUInt32BE(i+2)+b.readUInt32BE(i+6)/2**32) * 2**((b.readUInt16BE(i)&32767)-16383-31));
}
// Describe the sample data so the player can request short windows of long recordings.
function header(b,size) {
  let be=false,float=false,rate=0,channels=0,bits=0,offset=0,length=0,vorbis=false;
  const type=b.toString('ascii',0,4), format=b.toString('ascii',8,12);
  const wav=(type==='RIFF'||type==='RF64') && format==='WAVE';
  const aif=type==='FORM' && (format==='AIFF'||format==='AIFC');
  // Core Audio files use 64-bit chunk lengths. The data chunk begins
  // with an edit count, and -1 means that audio continues to EOF.
  if(type==='caff'){
    for(let i=8;i+12<=b.length;){
      const name=b.toString('ascii',i,i+4),len=Number(b.readBigInt64BE(i+4)),start=i+12;
      if(name==='data'){
        offset=start+4;length=len===-1?size-offset:len-4;break;
      }
      if(len<0 || !Number.isSafeInteger(len))throw Error('Invalid CAF chunk');
      if(name==='desc' && len>=32){
        if(b.toString('ascii',start+8,start+12)!=='lpcm')throw Error('Compressed CAF is unsupported');
        rate=b.readDoubleBE(start);
        const flags=b.readUInt32BE(start+12);
        float=!!(flags&1);be=!(flags&2);
        channels=b.readUInt32BE(start+24);bits=b.readUInt32BE(start+28);
        if(b.readUInt32BE(start+20)!==1 || b.readUInt32BE(start+16)!==channels*bits/8)
          throw Error('Unsupported CAF sample layout');
      }
      i=start+len;
    }
  }else if(!wav && !aif) {
    if(!/^(?:ID3|OggS|fLaC)/.test(type) && !(b[0]===255 && (b[1]&224)===224) &&
      b.toString('ascii',4,8)!=='ftyp' && b.readUInt32BE(0)!==0x1a45dfa3) throw Error('Unrecognized audio header');
    return {encoded:true,size};
  }
  if(wav || aif)for(let i=12;i+8<=b.length;){
    const name=b.toString('ascii',i,i+4), len=wav?b.readUInt32LE(i+4):b.readUInt32BE(i+4);
    const start=i+8;
    if(name==='fmt ' && wav) {
      let tag=b.readUInt16LE(start);
      if(tag===65534) tag=b.readUInt16LE(start+24);
      vorbis=tag===0x674f;
      if(!vorbis && tag!==1 && tag!==3) return {encoded:true,size};
      float=tag===3;channels=b.readUInt16LE(start+2);rate=b.readUInt32LE(start+4);bits=b.readUInt16LE(start+14);
    } else if(name==='COMM' && aif){
      channels=b.readUInt16BE(start);bits=b.readUInt16BE(start+6); rate=aiffRate(b,start+8);
      const codec=format==='AIFC'?b.toString('ascii',start+18,start+22):'NONE';
      be=codec!=='sowt';float=/^fl(32|64)$/i.test(codec);
      if(!float && !['sowt','NONE','twos'].includes(codec)) throw Error('Unsupported AIFF compression');
    } else if(name==='data' && wav){offset=start;length=len===0xffffffff?size-start:len;break;}
    else if(name==='SSND' && aif){offset=start+8+b.readUInt32BE(start);length=len-(offset-start);break;}
    i=start+len+(len%2);
  }
  // Legacy FL packs can wrap an Ogg bitstream inside a RIFF "data" chunk.
  // Both Web Audio and Live expect the original Ogg stream instead.
  if(vorbis && offset && b.toString('ascii',offset,offset+4)==='OggS'){
    return {encoded:true,size:Math.min(length,size-offset),oggOffset:offset};
  }
  if(!offset || !(rate>=3000 && rate<=384000) || !channels || channels>64 ||
    !(float?[32,64]:[8,16,24,32]).includes(bits)) return {encoded:true,size};
  const stride=channels*bits/8;
  const frames=Math.floor(Math.min(size-offset,length)/stride);
  if(frames<=0) throw Error('Empty sample');
  return {offset,rate,be,float,bits,channels,stride,frames,unsigned:wav && bits===8};
}
// Native stretch settings need the full recording duration, even when
// the preview delegates decoding to Web Audio. Read only metadata pages.
function encodedDuration(fd,buf,h){
  const start=h.oggOffset||0;
  let rate,frames;
  if(buf.toString('ascii',0,4)==='fLaC' && buf.length>=42 && !(buf[4]&127)){
    rate=buf.readUIntBE(18,3)>>>4;
    frames=(buf[21]&15)*2**32+buf.readUInt32BE(22);
  }else if(buf.toString('ascii',start,start+4)==='OggS' && buf.length>=start+28){
    const id=start+27+buf[start+26];
    if(id+16>buf.length || buf[id]!==1 || buf.toString('ascii',id+1,id+7)!=='vorbis')return;
    rate=buf.readUInt32LE(id+12);
    const tail=Buffer.alloc(Math.min(h.size,65536));
    fs.readSync(fd,tail,0,tail.length,start+h.size-tail.length);
    const page=tail.lastIndexOf('OggS');
    if(page<0 || page+27>tail.length || !(tail[page+5]&4) ||
       tail.readUInt32LE(page+14)!==buf.readUInt32LE(start+14))return;
    frames=Number(tail.readBigUInt64LE(page+6));
  }
  if(rate>=3000&&rate<=384000&&frames>0&&frames<rate*86400)Object.assign(h,{rate,frames});
  if(rate)h.extension=buf.toString('ascii',0,4)==='fLaC'?'.flac':'.ogg';
}
function probe(file) {
  const stat=fs.statSync(file);
  if(!stat.isFile() || stat.size<12) throw Error('Missing audio');
  const fd=fs.openSync(file,'r');
  try{
    const buf=Buffer.alloc(Math.min(65536,stat.size));
    fs.readSync(fd,buf,0,buf.length,0);
    const h=header(buf,stat.size);
    if(h.encoded && h.size>96*1024**2) throw Error('Compressed sample exceeds 96 MiB');
    if(h.encoded)encodedDuration(fd,buf,h);
    return h;
  }finally{fs.closeSync(fd);}
}
function resolveMedia(file,data) {
  const refs=new Map(), paths=new Map(), media=[], missing=new Set();
  for(const track of data.tracks) for(const c of track.clips) {
    if(c.kind!=='audio') continue;
    const key=JSON.stringify([c.relative,c.absolute]);
    if(!refs.has(key)) {
      let id=-1,issue='';
      for(const p of candidates(file,c)) {
        if(paths.has(p)) {id=paths.get(p);break;}
        try {
          const meta=probe(p);
          id=media.length;
          media.push({path:p,meta});paths.set(p,id);break;
        }catch(err) {if(err.code!=='ENOENT' && err.code!=='ENOTDIR') issue=err.message;}
      }
      refs.set(key,id);
      if(id<0) missing.add(((c.relative||c.absolute||c.name).split(/[\\/]/).pop()||'Unnamed audio')+(issue?' — '+issue:''));
    }
    c.media=refs.get(key);
  }
  return {data:{...data,missing:[...missing],media:media.map(m=>m.meta)},media};
}
async function readWindow(item,start,count) {
  if(!item || !Number.isSafeInteger(start) || !Number.isSafeInteger(count) || start<0 || count<1) throw Error('Invalid audio request');
  const h=item.meta;
  let length,offset;
  if(h.encoded) {length=h.size;offset=h.oggOffset||0;}
  else {
    if(start>=h.frames) throw Error('Outside sample');
    length=Math.min(count,h.frames-start)*h.stride;
    if(length>16*1024**2) throw Error('Audio window too large');
    offset=h.offset+start*h.stride;
  }
  const fd=await fs.promises.open(item.path,'r');
  try{
    const bytes=Buffer.alloc(length);
    let n=0;
    while(n<length) {
      const result=await fd.read(bytes,n,length-n,offset+n);
      if(!result.bytesRead) break;
      n+=result.bytesRead;
    }
    return bytes.subarray(0,n);
  }finally{await fd.close();}
}
module.exports={candidates,header,probe,resolveMedia,readWindow};

// Sample short windows for a quick overview without decoding an entire multitrack set.
function peaks(item) {
  const {meta:h}=item;
  if(h.encoded)return null;
  const fd=fs.openSync(item.path,'r'),n=Math.min(384,h.frames);
  const out=new Float32Array(n),step=Math.max(1,Math.floor(h.frames/n));
  const block=Buffer.alloc(Math.min(step,256)*h.stride);
  try{
    for(let k=0;k<n;k++){
      const bytes=fs.readSync(fd,block,0,block.length,h.offset+Math.floor(k*h.frames/n)*h.stride);
      let max=0;
      for(let i=0;i+h.stride<=bytes;i+=h.stride){
        const o=i+(h.be?0:h.bits/8-1);
        const v=h.float?block['read'+(h.bits===32?'Float':'Double')+(h.be?'BE':'LE')](i):
          (h.unsigned?block[o]-128:block.readInt8(o))/128;
        if(isFinite(v))max=Math.max(max,Math.abs(v));
      }
      out[k]=Math.min(1,max);
    }
    return out;
  } finally{fs.closeSync(fd);}
}
module.exports.peaks=peaks;
