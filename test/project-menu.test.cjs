'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {gzipSync}=require('node:zlib');
const {EventEmitter,once}=require('node:events');
const {pathToFileURL}=require('node:url');
const {createRequire}=require('node:module');
const {compileFunction}=require('node:vm');

test('the native menu targets the clicked project and removal survives refresh until direct reimport',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'setscope-menu-'));
  const file=path.join(dir,'Song.als'),original=gzipSync('<Ableton><LiveSet/></Ableton>');
  fs.writeFileSync(file,original);
  const app=Object.assign(new EventEmitter(),{getPath:()=>dir,requestSingleInstanceLock:()=>true,whenReady:()=>Promise.resolve()});
  t.after(()=>{app.emit('will-quit');fs.rmSync(dir,{recursive:true,force:true});});
  const handlers={},messages=new EventEmitter();
  let event,items,revealed;
  class BrowserWindow extends EventEmitter{
    webContents={on(){},setWindowOpenHandler(){},send:(...args)=>messages.emit(...args)};
    loadFile(page){event={sender:this.webContents,senderFrame:{url:pathToFileURL(page).href}};}
    isDestroyed(){return false;}
  }
  const electron={app,BrowserWindow,session:{defaultSession:{setPermissionRequestHandler(){},setPermissionCheckHandler(){}}},
    Menu:{setApplicationMenu(){},buildFromTemplate:template=>({popup(){items=template;}})},
    shell:{showItemInFolder:f=>revealed=f},ipcMain:{handle:(name,fn)=>handlers[name]=fn}};
  // Run the real main handlers, catalog and worker with just the OS UI stubbed.
  const entry=require.resolve('../main.cjs'),load=createRequire(entry);
  compileFunction(fs.readFileSync(entry,'utf8'),['require','__dirname'],{filename:entry})(
    id=>id==='electron'?electron:load(id),path.dirname(entry));
  await app.whenReady();
  const invoke=(name,...args)=>handlers[name](event,...args);
  async function scan(...args){
    const finished=new Promise((resolve,reject)=>{
      function onMessage(m){if(m.done){messages.off('progress',onMessage);resolve(m);}}
      messages.on('progress',onMessage);messages.once('fail',reject);
    });
    await invoke(...args);
    return finished;
  }
  await scan('addDropped',[file]);
  invoke('favorite',file,true);
  invoke('projectMenu',file);
  assert.equal(items[0].label,process.platform==='darwin'?'Show in Finder':'Show in File Explorer');
  items[0].click();assert.equal(revealed,file);
  const removed=once(messages,'removed');
  items.find(i=>i.label==='Remove from Setscope').click();
  assert.deepEqual(await removed,[file]);assert.deepEqual(invoke('library').rows,[]);
  assert.throws(()=>invoke('projectMenu',file),/not indexed/);
  await scan('scan','refresh');
  await scan('addDropped',[dir]);
  assert.deepEqual(invoke('library').rows,[]);
  await scan('addDropped',[file]);
  const [row]=invoke('library').rows;
  assert.equal(row.file,file);assert.equal(row.favorite,true);
  assert.deepEqual(fs.readFileSync(file),original);
});
