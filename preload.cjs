const {contextBridge,ipcRenderer,webUtils}=require('electron');
const api={};
for(const method of ['library','scan','stopScan','detail','audio','favorite','projectMenu','reveal','clear','review','convert']){
  api[method]=(...args)=>ipcRenderer.invoke(method,...args);
}
for(const channel of ['progress','fail','peaks','removed'])api[channel]=cb=>ipcRenderer.on(channel,(_event,message)=>cb(message));
// Only disk-backed File objects can supply paths. Never accept path strings from the page.
api.addDropped=files=>{
  const paths=files.map(file=>webUtils.getPathForFile(file)).filter(Boolean);
  return ipcRenderer.invoke('addDropped',paths);
};
contextBridge.exposeInMainWorld('setscope',api);
