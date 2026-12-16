const {contextBridge,ipcRenderer}=require('electron');
const api={};
for(const method of ['library','scan','stopScan','detail','audio','favorite','reveal','clear','review','convert']){
  api[method]=(...args)=>ipcRenderer.invoke(method,...args);
}
for(const channel of ['progress','fail','peaks'])api[channel]=cb=>ipcRenderer.on(channel,(_event,message)=>cb(message));
contextBridge.exposeInMainWorld('setscope',api);
