'use strict';
// Optional integration check using a local, extracted copy of the WAProd project.
// Exercise the real scan, catalog, IPC, media reads, Web Audio and renderer.
// Only the native folder chooser is replaced, in the temporary smoke profile.
const {dialog}=require('electron');
const path=require('node:path');
const fs=require('node:fs');
const {createHash}=require('node:crypto');

module.exports=async(win,dir,target)=>{
  const folder=path.resolve(dir);
  const file=path.join(folder,'BABY DON_T HURT ME WITHOUT VOCALS.flp');
  const digest=()=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const before=digest();
  const original=dialog.showOpenDialog;
  dialog.showOpenDialog=async(_win,opts)=>({canceled:false,filePaths:[opts.properties.includes('multiSelections')?folder:target]});
  const run=fn=>win.webContents.executeJavaScript('('+fn.toString()+')()',true);
  const shot=async name=>{
    if(!process.env.SETSCOPE_SHOTS)return;
    const image=await win.webContents.capturePage();
    fs.writeFileSync(path.join(process.env.SETSCOPE_SHOTS,name+'.png'),image.toPNG());
  };
  try{
    await run(async()=>{
      const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
      const expect=(ok,reason)=>{if(!ok)throw Error(reason)};
      const key=(key,code=key,opts={})=>$('#timeline').dispatchEvent(new KeyboardEvent('keydown',{key,code,bubbles:true,cancelable:true,...opts}));
      const wait=ms=>new Promise(r=>setTimeout(r,ms));
      const until=async(fn,reason)=>{for(let i=0;i<150;i++){if(fn())return;await wait(50);}throw Error(reason+' '+$('#message').textContent);};
      const beat=()=>+$('#needle').getAttribute('aria-valuenow');
      const active=i=>all('.meters')[i].children[0].style.getPropertyValue('--cut');
      const signal=i=>parseFloat(active(i))<100;
      globalThis.qa={$,all,expect,key,wait,until,beat,signal};
      $('#reset').click();$('#folder').click();
      await until(()=>$('.fl .track') && $('#message').hidden,'Load FLP');
      expect(all('.track').length===27 && all('.marker').length===10,'Playlist topology');
      expect($('.tname').textContent==='BASS' && all('.tname')[12].textContent==='KICK CHORUS','Track order');
      expect(all('#flItems button').length===12 && !$('#missing'),'Pattern or audio resolution');
      expect($('#labels').getBoundingClientRect().right<=$('#scroll').getBoundingClientRect().left,'Lane header placement');
      expect(Math.abs($('#needle').getBoundingClientRect().left+6.5-$('#scroll').getBoundingClientRect().left)<1,'Playhead alignment');
      const d=await window.setscope.library(),r=d.rows.find(r=>r.format==='flp');
      expect(r.bpm===128 && r.clips===530 && r.notes===3277 && r.plugins.includes('Vital'),'Catalog metadata');
      expect(r.locators[0].time===4 && r.locators[1].time===20,'Native bar positions');
      $('.star').click();await until(()=>$('.star.active'),'Favorite');
      expect(all('#daws button:not([hidden])').length===1 && !$('[data-daw="flp"]').hidden,'Only FL detected');
      await until(()=>$('#message').hidden && $('.flBadge'),'Filter FL');
      key('Enter');await wait(200);
    });
    if(process.env.SETSCOPE_SHOTS){
      await run(async()=>{await qa.until(()=>qa.$('#toast').hidden,'Scan notification');});
      await shot('playlist');
    }
    await run(async()=>{
      const {$,all,expect,key,wait,until,beat,signal}=qa;
      key('PageUp');expect(!$('#minus').disabled,'PageUp zoom');
      key('$','Digit4',{shiftKey:true});expect($('#minus').disabled,'Shift+4 fit');
      key('p','KeyP',{altKey:true});expect($('#flPicker').hidden,'Alt+P');
      key('p','KeyP',{altKey:true});await wait(100);
      key('*','NumpadMultiply');expect(beat()===4,'Next bar');
      key('*','NumpadMultiply',{altKey:true});expect(beat()===20,'Next marker');
      key('/','NumpadDivide',{altKey:true});expect(beat()===4,'Previous marker');
      key(' ','Space');
      await until(()=>signal(0)&&signal(3)&&signal(11),'Synthesizers');
      await wait(260);
      key(' ','Space',{ctrlKey:true});const paused=beat();
      expect(paused>4 && $('#play').getAttribute('aria-pressed')==='false','Pause');
      key(' ','Space',{ctrlKey:true});await wait(410);expect(beat()>paused,'Resume');
      key(' ','Space');expect(beat()===4,'Stop and return');
      all('.marker')[5].click();expect(beat()===116,'Dance break');
      $('#scroll').scrollTop=all('.track').slice(0,12).reduce((h,t)=>h+t.offsetHeight,0);
      await wait(100);
      key(' ','Space');
      await until(()=>signal(12) && signal(16),'Drum synthesis');
      all('.track')[12].querySelector('.drum').click();
      expect(all('.track')[12].querySelector('.drum').getAttribute('aria-pressed')==='false','Sample override');
      await wait(900);
      await until(()=>signal(12),'PCM playback');
      $('#stop').click();
      expect(!$('#toast').textContent.includes('Audio unavailable'),'Media decode');
      key('Home');expect(beat()===0,'Home');
      key('l','KeyL');expect($('#flMode').textContent==='PAT' && all('.track').length===1,'Pattern mode');
      $('#flItems button').click();key(' ','Space');
      await until(()=>signal(0),'Pattern playback');$('#stop').click();
      key('F5');expect(all('.track').length===27,'Playlist mode');
      for(const [shortcut,control] of [['F6','.rackRow'],['F7','#flRoll'],['F9','.flStrips'],['F11','.chip']]){
        key(shortcut);expect($('#dialog').open && $(control),shortcut);$('#dialog').close();
      }
      $('.mute').click();expect($('.mute').getAttribute('aria-pressed')==='true','Mute');
      $('.mute').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}));
      expect($('.solo').getAttribute('aria-pressed')==='true','Right-click solo');
      key('Enter');await wait(180);
    });
    win.setContentSize(980,660);
    await run(async()=>{
      const {$,wait,expect}=qa;
      await wait(350);
      expect($('#controls').scrollWidth<=$('#controls').clientWidth && $('#scroll').clientWidth>400,'Small window');
    });
    await shot('compact');
    await run(async()=>{
      const {$,until,expect,all}=qa;
      expect($('#top').scrollWidth<=$('#top').clientWidth,'Toolbar overflow');
      $('#convert').click();
      await until(()=>$('#conversion .report'),'Review FL conversion');
      const text=$('#conversion').textContent;
      expect(text.includes('7 VST3') && text.includes('Sytrus') && text.includes('Unmapped FL automation') && text.includes('sidechains'),'Conversion losses');
      expect(all('#daws button:not([hidden])').length===1,'Premature destination tab');
      await qa.wait(130);
    });
    await shot('review');
    await run(async()=>{
      const {$,until,all,expect,wait}=qa;
      $('#conversion .primary').click();
      await until(()=>$('#conversion .reveal')||$('#conversionTitle').textContent.includes('Couldn'),'Export FL');
      expect($('#conversion .reveal'),$('#conversion').textContent);
      $('#conversion .primary').click();
      await until(()=>!$('.fl') && $('#message').hidden,'Converted Live preview');
      expect(all('#daws button:not([hidden])').length===2 && $('#daws [aria-selected=true]').dataset.daw==='als','New tab');
      expect(!$('#missing') && all('.marker').length===10 && all('.track').length===28,'Live project copy');
      expect($('#top').scrollWidth<=$('#top').clientWidth,'Two-tab compact toolbar');
      await wait(120);
    });
    await shot('converted');
    const {decode}=require('../src/vst3.cjs');
    const hashes=plugins=>plugins.map(decode).filter(Boolean).map(s=>createHash('sha256')
      .update(s.uid).update(s.component).update(s.controller||'').digest('hex')).sort();
    const expected=hashes(require('../src/flp.cjs').readFLP(file,true,true).pluginData);
    const converted=fs.readdirSync(target,{recursive:true}).find(f=>f.endsWith('.als'));
    const set=require('../src/als.cjs').readSet(path.join(target,converted),true,true);
    const actual=hashes(set.tracks.flatMap(t=>t.plugins));
    if(expected.length!==7 || JSON.stringify(expected)!==JSON.stringify(actual))throw Error('VST3 state mismatch');
    await run(async()=>{
      const {$,until,all,expect,wait}=qa;
      for(const target of ['flp','als']){
        const dataTransfer=new DataTransfer();
        const drag=(el,type)=>el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
        const tab=$('[data-daw="'+target+'"]');
        drag($('.row'),'dragstart');
        expect(!drag(tab,'dragover') && tab.classList.contains('over'),'Drop target');
        drag(tab,'drop');
        await until(()=>$('#conversion .report'),'Drag review');
        expect($('#conversionTitle').textContent.endsWith(tab.textContent),'Wrong drop destination');
        $('#conversion .cancel').click();await wait(80);
        expect((await window.setscope.library()).rows.length===2,'Cancellation wrote a file');
        tab.click();
        await until(()=>$('#message').hidden && !!$('.fl')===(target==='flp'),'Switch DAW');
      }
      expect(all('.row').length===1,'Scoped library');
    });
    await run(async()=>{
      const {$,until,all,expect}=qa;
      $('#settings').click();$('#examples').click();
      await until(()=>!$('.fl') && all('.track').length===10,'Return to Ableton');
      expect($('#labels').getBoundingClientRect().left>$('#scroll').getBoundingClientRect().left && $('#flPicker').hidden,'Restore Live layout');
    });
    if(digest()!==before)throw Error('Project changed');
    console.log('FL Studio desktop smoke test passed, source hash unchanged');
  }finally{dialog.showOpenDialog=original;}
};
