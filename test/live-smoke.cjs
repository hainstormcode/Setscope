'use strict';
// Optional real-set check using the local Live 12 Standard factory demo folder.
const {dialog}=require('electron');
const path=require('node:path');
module.exports=async(win,dir,target)=>{
  const original=dialog.showOpenDialog;
  dialog.showOpenDialog=async(_win,opts)=>({canceled:false,filePaths:[opts.properties.includes('multiSelections')?path.resolve(dir):target]});
  try{
    const result=await win.webContents.executeJavaScript('('+exercise.toString()+')()',true);
    console.log('Live 12 desktop playback passed',result);
    return result;
  }finally{dialog.showOpenDialog=original;}
};

async function exercise(){
  const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const until=async(fn,what)=>{
    for(let i=0;i<280;i++){if(fn())return;await wait(50);}
    throw Error(what+' '+JSON.stringify({message:$('#message').textContent,rows:all('.row .name').map(e=>e.textContent),
      status:$('#status b').textContent,toast:$('#toast').textContent,scan:(await window.setscope.library()).lastScan}));
  };
  const signal=i=>parseFloat(all('.meters')[i]?.children[0].style.getPropertyValue('--cut'))<100;
  $('#reset').click();$('#folder').click();
  await until(()=>!$('[data-daw="als"]').hidden,'Detect Live tab');
  $('[data-daw="als"]').click();
  await until(()=>$('#status').hidden && $('#exampleTag').hidden && all('.row .name').some(el=>el.textContent.includes('Standard Demo')),'Scan factory demos');
  $('#search').value='Patience';$('#search').dispatchEvent(new Event('input'));
  const standard=all('.row .name').find(el=>el.textContent.includes('Standard Demo'));
  if(!standard)throw Error('Standard Demo not found');
  standard.click();
  await until(()=>$('#message').hidden && $('#details h2')?.textContent.includes('Standard Demo'),'Preview Standard Demo');
  if(all('.track').length!==18 || all('.marker').length<3)throw Error('Unexpected Live demo layout');
  $('#expand').click();await wait(180);
  const missing=$('#missing')?.textContent||'none';
  $('#play').click();await until(()=>signal(0)||signal(1),'Live MIDI signal');
  $('#stop').click();
  all('.marker')[1].click();
  $('#play').click();await until(()=>signal(2),'Live drum signal');
  $('#stop').click();
  if(missing==='none'){
    all('.marker')[2].click();
    $('#scroll').scrollTop=all('.track').slice(0,10).reduce((h,t)=>h+t.offsetHeight,0);
    await wait(180);
    all('.solo')[10].click();
    $('#play').click();
    await until(()=>signal(10),'Live recording signal');
    $('#stop').click();
  }
  const result={missing,recordingTested:missing==='none',tracks:all('.track').length,markers:all('.marker').length};
  $('#expand').click();
  const flTab=$('[data-daw="flp"]');
  if(flTab.hidden)$('#convert').click();
  else{
    const dataTransfer=new DataTransfer();
    const drag=(el,type)=>el.dispatchEvent(new DragEvent(type,{dataTransfer,bubbles:true,cancelable:true}));
    drag($('.row.selected'),'dragstart');drag(flTab,'dragover');drag(flTab,'drop');
  }
  await until(()=>$('#conversion .report'),'Review Live to FL');
  const review=$('#conversion .report').textContent;
  if(!review.includes('rendered WAVs')||!review.includes('4 linear warps')||!review.includes('5 editable FL automation clips'))throw Error('Missing automation or warp report');
  $('#conversion .primary').click();
  await until(()=>$('#conversion .reveal'),'Write FL Studio copy');
  $('#conversion .primary').click();
  await until(()=>$('.fl .track') && $('#message').hidden,'FL Studio copy playback view');
  if($('#missing') || all('.marker').length!==result.markers || all('.track').length!==22)throw Error('Converted FL layout');
  return {...result,converted:true};
}
