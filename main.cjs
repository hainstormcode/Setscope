'use strict';
const {app,BrowserWindow,dialog,ipcMain,shell,Menu,session}=require('electron');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {Worker}=require('node:worker_threads');
const Catalog=require('./src/catalog.cjs');
const {readWindow}=require('./src/media.cjs');
const page=path.join(__dirname,'ui','index.html');
const worker=path.join(__dirname,'src','worker.cjs');
const smoke=!app.isPackaged && process.argv.includes('--smoke');
if(smoke) app.setPath('userData',fs.mkdtempSync(path.join(app.getPath('temp'),'setscope-test-')));
let win,db,scanner,reader,media=[],revision=0,progress=null;
const emit=(name,data)=>{if(win && !win.isDestroyed())win.webContents.send(name,data)};
function handle(name,fn){
  ipcMain.handle(name,(event,...args)=>{
    if(!win || event.sender!==win.webContents || event.senderFrame?.url!==pathToFileURL(page).href) throw Error('Unknown window');
    return fn(...args);
  });
}
function check(file){
  if(typeof file!=='string' || !/\.(als|flp|logicx)$/i.test(file) || !db.known.get(file)) throw Error('Project is not indexed');
}
function stopScan(){
  if(scanner)scanner.terminate();
  scanner=null;progress=null;emit('progress',{cancelled:true});
}
function scan(folders,drop=false,restore=false){
  if(scanner) return;
  const cache=db.rows().map(r=>[r.file,[r.modified,r.bytes,!!r.error,r.overview===undefined || r.slots!==undefined,r.stamp]]);
  const excluded=new Set(db.excluded());
  if(restore)for(const file of folders)excluded.delete(file);
  const job=scanner=new Worker(worker,{workerData:{op:'scan',folders,cache,drop,excluded}});
  job.excluded=excluded;
  function fail(err){if(job===scanner){stopScan();emit('fail',err.message);}}
  job.on('error',fail);
  job.on('exit',code=>{if(job===scanner && code)fail(Error('Scan stopped unexpectedly'));});
  job.on('message',msg=>{
    if(job!==scanner)return;
    if(msg.fatal)return fail(Error(msg.fatal));
    try{
      // A menu action can race with a batch that the worker has already sent.
      msg.rows=msg.rows.filter(row=>!excluded.has(row.file));
      if(msg.rows.length || msg.lost.length)db.batch(msg.rows,msg.lost,restore);
      progress={stats:msg.stats,dir:msg.dir};
      if(msg.done) {
        // A one-off import should not redirect Refresh away from a regular scan.
        const prev=db.option('lastScan');
        if(!drop || (msg.targets.length && (!prev || prev.drop))){
          msg.lastScan=db.option('lastScan',{time:Date.now(),disk:!folders,drop,...msg.stats,targets:msg.targets});
        }
        scanner=null;progress=null;
      }
      emit('progress',msg);
    }catch(e){fail(e);}
  });
}
function detail(file){
  check(file);
  const serial=++revision;
  media=[];reader?.terminate();
  return new Promise((resolve,reject)=>{
    const job=reader=new Worker(worker,{workerData:{op:'detail',file}});
    job.on('message',msg=>{
      if(serial!==revision) return resolve(null);
      if(msg.peaks)return emit('peaks',{...msg,revision:serial});
      if(msg.fatal)return reject(Error(msg.fatal));
      media=msg.media;
      db.touch.run(Date.now(),file);
      resolve({...msg.data,revision:serial});
    });
    job.once('error',reject);
    job.once('exit',code=>{
      if(job===reader)reader=null;
      if(serial!==revision) resolve(null);
      else if(code)reject(Error('Preview stopped unexpectedly'));
    });
  });
}
function conversionJob(options){
  return new Promise((resolve,reject)=>{
    const job=new Worker(worker,{workerData:options});
    job.once('message',msg=>msg.fatal?reject(Error(msg.fatal)):resolve(msg));
    job.once('error',reject);
    job.once('exit',()=>reject(Error('Conversion stopped unexpectedly.')));
  });
}
function setup(){
  db=new Catalog(path.join(app.getPath('userData'),'catalog-v1.sqlite'));
  session.defaultSession.setPermissionRequestHandler((_wc,_p,cb)=>cb(false));
  session.defaultSession.setPermissionCheckHandler(()=>false);
  handle('library',()=>({rows:db.rows(),lastScan:db.option('lastScan'),progress,platform:process.platform}));
  handle('addDropped',paths=>{
    if(scanner)throw Error('Finish or stop the current scan before adding projects.');
    if(!Array.isArray(paths) || !paths.length ||
      paths.some(p=>typeof p!=='string' || !path.isAbsolute(p) || p.includes('\0'))){
      throw Error('Drop local .als, .flp or .logicx projects or folders.');
    }
    scan(paths.map(p=>path.resolve(p)),true,true);
  });
  handle('scan',async mode=>{
    if(scanner)return;
    if(mode==='disk')scan(null);
    else if(mode==='folder') {
      const r=await dialog.showOpenDialog(win,{title:'Choose folders to scan',properties:['openDirectory','multiSelections']});
      if(!r.canceled && r.filePaths.length)scan(r.filePaths);
    }else if(mode==='refresh') {
      const prev=db.option('lastScan');
      if(prev?.targets?.length)scan(prev.disk?null:prev.targets,!!prev.drop);
    }
  });
  handle('stopScan',stopScan);
  handle('detail',detail);
  let pending,busy=false;
  handle('review',async (file,target)=>{
    if(busy)throw Error('A conversion is in progress.');
    if(file)check(file);
    else{
      const pick=await dialog.showOpenDialog(win,{title:'Choose a source project',properties:['openFile'],
        filters:[{name:'Projects',extensions:['als','flp',...(process.platform==='darwin'?['logicx']:[])]}]});
      if(pick.canceled)return null;
      file=pick.filePaths[0];
    }
    if(/\.logicx$/i.test(file) && !target){
      const choice=await dialog.showMessageBox(win,{message:'Convert this Logic project to…',detail:path.basename(file),
        buttons:['Ableton Live','FL Studio','Cancel'],cancelId:2});
      if(choice.response===2)return null;
      target=choice.response===0?'als':'flp';
    }
    const {review,digest}=await conversionJob({op:'review',file,target});
    const token=randomUUID();
    pending={file,digest,token,target};
    return {...review,token};
  });
  handle('convert',async token=>{
    if(busy || !pending || pending.token!==token)throw Error('Review the source project again.');
    busy=true;
    try{
      const pick=await dialog.showOpenDialog(win,{title:'Choose a folder for the project copy',properties:['openDirectory','createDirectory']});
      if(pick.canceled)return null;
      const {file,digest,target}=pending;
      pending=null;
      const row=await conversionJob({op:'convert',file,digest,target,parent:pick.filePaths[0]});
      db.batch([row],[]);
      return row;
    }finally{busy=false;}
  });
  handle('audio',(rev,id,start,count)=>{
    if(rev!==revision || !Number.isInteger(id))throw Error('Set changed');
    return readWindow(media[id],start,count);
  });
  handle('favorite',(file,state)=>{check(file);db.mark.run(+!!state,file)});
  handle('reveal',file=>{check(file);shell.showItemInFolder(file);});
  handle('projectMenu',file=>{
    check(file);
    Menu.buildFromTemplate([
      {label:process.platform==='darwin'?'Show in Finder':'Show in File Explorer',click:()=>shell.showItemInFolder(file)},
      {type:'separator'},
      {label:'Remove from Setscope',click:()=>{
        if(!db.known.get(file))return;
        db.hide.run(file);
        scanner?.excluded.add(file);
        emit('removed',file);
      }}
    ]).popup({window:win});
  });
  handle('clear',async ()=>{
    const answer=await dialog.showMessageBox(win,{type:'question',message:'Clear the local index and favorites?',detail:'All sets and recordings will stay on disk.',buttons:['Cancel','Clear index'],cancelId:0,defaultId:0});
    if(answer.response!==1)return false;
    stopScan();revision++;reader?.terminate();media=[];
    db.db.exec('DELETE FROM sets; DELETE FROM excluded; DELETE FROM options; VACUUM;');return true;
  });
  const menu=[
    ...(process.platform==='darwin'?[{role:'appMenu'}]:[]),
    {role:'fileMenu'},{role:'editMenu'},
    {label:'View',submenu:[{role:'resetZoom'},{role:'zoomIn'},{role:'zoomOut'},{role:'togglefullscreen'}]},
    {role:'windowMenu'}];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu));
}
function create(){
  win=new BrowserWindow({width:1480,height:950,minWidth:980,minHeight:660,show:false,backgroundColor:'#111317',
    title:'Setscope',autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'preload.cjs'),
      contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',event=>event.preventDefault());
  win.once('ready-to-show',()=>win.show());
  win.on('closed',()=>{win=null;revision++;media=[];reader?.terminate();stopScan()});
  if(smoke)require('./test/smoke.cjs')(win,app);
  win.loadFile(page);
}
if(!app.requestSingleInstanceLock())app.quit();
else{
  app.on('second-instance',()=>{if(win){win.restore();win.focus();}});
  app.whenReady().then(()=>{setup();create();app.on('activate',()=>{if(!win)create();});});
  app.on('window-all-closed',()=>app.quit());
  app.on('will-quit',()=>db?.db.close());
}
