'use strict';
const {workerData:w,parentPort:port}=require('node:worker_threads');
const path=require('node:path');
const fs=require('node:fs');
const {readSet,fileInfo}=require('./als.cjs');
const {readFLP}=require('./flp.cjs');
const {resolveMedia}=require('./media.cjs');
const readProject=(file,detail=false)=>/\.flp$/i.test(file)?readFLP(file,detail):readSet(file,detail);

function roots(){
  if(process.platform==='win32') {
    return 'CDEFGHIJKLMNOPQRSTUVWXYZAB'.split('').map(x=>x+':\\').filter(p=>fs.existsSync(p));
  }
  return ['/'];
}

function scan(){
  const drop=!!w.drop;
  const targets=drop?[]:w.folders || roots(),pending=[...targets];
  const explicit=new Set();
  let focus,firstNew,firstBackup;
  // Visits are LIFO. Prioritize home folders before system libraries during a disk scan.
  if(!drop && !w.folders) pending.push(require('node:os').homedir());
  const seen=new Map(), cache=new Map(w.cache), lost=[];
  const stats={folders:0,found:0,errors:0,skipped:0,parsed:0,added:0};
  let last=0,rows=[];
  function send(dir,done=false){
    if(!done && Date.now()-last<240 && rows.length<100) return;
    port.postMessage({stats,dir,done,drop,rows,lost:done?lost:[],
      targets:done?targets:undefined,focus:done && drop?(focus||firstNew||firstBackup):undefined});
    rows=[];last=Date.now();
  }
  const project=name=>/\.(als|flp)$/i.test(name) && !name.startsWith('._');
  function index(file,direct=false){
    const old=cache.get(file);cache.delete(file);
    let stat;
    try{stat=fs.statSync(file);} catch{stats.skipped++;return;}
    stats.found++;
    if(direct)focus??=file;
    if(old && old[0]===stat.mtimeMs && old[1]===stat.size && !old[2] && !old[3]) {
      return;
    }
    const row=fileInfo(file,stat);
    try{Object.assign(row,readProject(file));stats.parsed++;}
    catch(e){
      // Keep the last good metadata if a drive or access permission changed mid-scan.
      if(old && !old[2] && ['EACCES','EPERM','EIO','ENOENT','ENODEV'].includes(e.code)){
        stats.skipped++;return;
      }
      stats.errors++;row.error=String(e.message).slice(0,240);
    }
    if(!old){
      stats.added++;
      if(row.backup)firstBackup??=file;
      else firstNew??=file;
    }
    rows.push(row);send(row.dir);
  }
  // Classify native drops on the worker. Only directories enter the traversal
  // queue, even for mixed selections containing files and their parent folders.
  if(drop)for(const target of new Set(w.folders)){
    let stat;
    try{stat=fs.lstatSync(target);}catch{stats.skipped++;continue;}
    if(stat.isDirectory())pending.push(target);
    else if(stat.isFile() && project(path.basename(target))){
      explicit.add(target);
      index(target,true);
    }else{stats.skipped++;continue;}
    targets.push(target);
  }
  const fromRoot=targets.includes('/') && process.platform!=='win32';
  while(pending.length) {
    const dir=pending.pop();
    if(seen.has(dir)) continue;
    seen.set(dir,false);
    if(fromRoot && ['/dev','/net','/proc','/sys','/System/Volumes/Data','/System/Volumes/Preboot','/System/Volumes/VM'].includes(dir))continue;
    let entries;
    try{entries=fs.readdirSync(dir,{withFileTypes:true});}catch{stats.skipped++;continue;}
    seen.set(dir,true);
    stats.folders++;send(dir);
    for(const entry of entries) {
      if(entry.isSymbolicLink())continue;
      const file=path.join(dir,entry.name);
      if(entry.isDirectory()) {pending.push(file); continue;}
      if(entry.isFile() && project(entry.name) && !explicit.has(file))index(file);
    }
  }
  // Dropping is additive, even when a previously indexed file has gone missing.
  if(!drop)for(const file of cache.keys()) {
    // A missing root is common for external drives. Never prune its cached sets or
    // favorites unless the parent folder could actually be listed in this scan.
    if(!seen.get(path.dirname(file)))continue;
    try{fs.statSync(file);}catch(err){
      if(err.code==='ENOENT')lost.push(file);
    }
  }
  send('',true);
}
try{
  if(w.op==='scan') scan();
  else if(w.op==='review'){
    const {review,digest}=require('./conversion.cjs').plan(w.file);
    port.postMessage({review,digest});
  }else if(w.op==='convert'){
    require('./conversion.cjs').convert(w.file,w.parent,w.digest)
      .then(row=>port.postMessage(row),err=>port.postMessage({fatal:err.message}));
  }
  else if(w.op==='detail') {
    const result=resolveMedia(w.file,readProject(w.file,true));
    port.postMessage(result);
    for(const [id,item] of result.media.entries()){
      try{const peaks=require('./media.cjs').peaks(item);if(peaks)port.postMessage({id,peaks});}catch{}
    }
  }
}catch(err){port.postMessage({fatal:String(err.message).slice(0,350)});}
