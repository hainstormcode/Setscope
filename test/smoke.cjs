'use strict';
// Optional desktop smoke test. The app sets a temporary userData profile.
module.exports=(win,app)=>{
  const fs=require('node:fs'),path=require('node:path');
  const target=fs.mkdtempSync(path.join(app.getPath('userData'),'conversion-'));
  function finish(code){
    clearTimeout(timer);
    // Keep the converted projects available for both catalog checks.
    fs.rmSync(target,{recursive:true,force:true,maxRetries:3});
    app.exit(code);
  }
  const timer=setTimeout(()=>{console.error('Timed out');finish(1);},90000);
  win.webContents.on('console-message',event=>{if(event.level==='error')console.error(event.message);});
  win.webContents.once('did-finish-load',async()=>{
    try{
      const {dialog}=require('electron'),previous=dialog.showOpenDialog;
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[app.getPath('userData')]});
      if(process.env.SETSCOPE_SHOTS){
        await new Promise(r=>setTimeout(r,300));
        fs.writeFileSync(path.join(process.env.SETSCOPE_SHOTS,'welcome.png'),(await win.webContents.capturePage()).toPNG());
      }
      const report=await win.webContents.executeJavaScript(`(async()=>{
        const $=s=>document.querySelector(s), all=s=>Array.from(document.querySelectorAll(s));
        const expect=(ok,reason)=>{if(!ok)throw Error(reason);};
        for(let i=0;i<120&&!$('#refresh').disabled;i++)await new Promise(r=>setTimeout(r,40));
        expect($('#welcome').offsetHeight && !$('#shell').offsetHeight,'Scan-first library');
        expect($('#startTitle').scrollWidth<=$('#startTitle').clientWidth,'Start title clipped');
        $('#startFolder').click();
        for(let i=0;i<120&&$('#startTitle').textContent!=='No projects found';i++)await new Promise(r=>setTimeout(r,40));
        expect($('#startTitle').textContent==='No projects found' && !$('#top').offsetHeight,'Empty scan prompt');
        $('#toast').hidden=true;
        $('#tryDemo').click();
        for(let i=0;i<120&&!$('.marker');i++)await new Promise(r=>setTimeout(r,40));
        expect(all('.row').length===8 && all('.track').length===10,'Demo loading');
        expect(!$('#midi') && !$('#view') && !$('#showAll'),'Arrangement-only controls');
        expect(all('.meters').length===10 && all('.pan')[3].textContent==='16L','Mixer');
        const search=(id,value)=>{$(id).value=value;$(id).dispatchEvent(new Event('input'));};
        expect(all('#library button').length===4,'Library sections');
        search('#search','glass chorus');
        expect(all('.row').length===1 && $('.locatorHit'),'Locator search');
        $('.locatorHit').click();
        expect($('#clock b').textContent==='0:25','Jump from library');
        $('#locators').click();search('#locatorQuery','bridge');
        expect(all('.jump').length===1,'Locator filter');
        $('#locatorQuery').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
        expect($('#clock b').textContent==='0:42' && $('#readout').textContent.includes('Bridge'),'Filtered jump');
        search('#search','');$('[data-mode="all"]').click();
        $('#locators').click();all('.jump')[2].click();
        expect($('#readout').textContent.includes('Chorus'),'Locators');
        $('.tname').click();expect($('#dialog').textContent.includes('Serum'),'Plug-ins');$('#dialog').close();
        $('#expand').click();expect(document.body.classList.contains('big'),'Expand');$('#expand').click();
        for(const p of ['Serum','Comeback Kid'])all('#plugins input').find(e=>e.value===p).click();
        expect(all('.row').length===1,'Match all');
        $('#any').click();expect(all('.row').length===4,'Match any');
        $('#level').value=0;$('#level').dispatchEvent(new Event('input'));
        const wheel=dy=>$('#scroll').dispatchEvent(new WheelEvent('wheel',{metaKey:true,deltaY:dy,bubbles:true,cancelable:true}));
        wheel(-180);expect(!$('#minus').disabled,'Zoom in');wheel(180);expect($('#minus').disabled,'Zoom out');
        const space=el=>el.dispatchEvent(new KeyboardEvent('keydown',{code:'Space',key:' ',bubbles:true,cancelable:true}));
        expect(space($('#search')),'Space in text');
        $('#folder').focus();expect(!space($('#folder')),'Transport priority');
        const time=$('#clock b').textContent;
        await new Promise(r=>setTimeout(r,1450));
        expect($('#clock b').textContent!==time,'Transport');
        expect(all('.meters i').some(el=>parseFloat(el.style.getPropertyValue('--cut'))<100),'Signal meters');
        expect($('.drum').getAttribute('aria-pressed')==='true','Default drum mode');
        $('.drum').click();expect($('.drum').getAttribute('aria-pressed')==='false','Sawtooth override');
        const moving=+$('#needle').getAttribute('aria-valuenow');
        $('.marker').click();
        expect(+$('#needle').getAttribute('aria-valuenow')>=moving && $('#play').getAttribute('aria-pressed')==='true','Mark while playing');
        expect(!$('#startPoint').hidden && $('#startPoint').style.left==='0px','White start line');
        $('#stop').click();expect(+$('#needle').getAttribute('aria-valuenow')>=moving,'Pause in place');
        $('#play').click();await new Promise(r=>setTimeout(r,90));
        expect($('#clock b').textContent==='0:00','Play from start line');
        $('#stop').click();
        expect($('.fader.automated') && $('.pan.automated'),'Automation display');
        const {Mixer}=await import('./mixer.mjs');
        for(const pan of [-1,1]){
          const ctx=new OfflineAudioContext(2,4096,44100);
          const track={id:'1',type:'audio',group:'2',pan:0,volume:1};
          const group={id:'2',type:'group',group:'-1',pan,volume:1};
          const mix=new Mixer(ctx,[track,group],ctx.destination);
          const source=ctx.createOscillator();source.connect(mix.input(track));source.start();
          const buf=await ctx.startRendering();
          const peak=ch=>Math.max(...buf.getChannelData(ch));
          expect(peak(pan===1?1:0)>.9 && peak(pan===1?0:1)<.001,'Stereo routing');
          mix.close();
        }
        const ctx=new OfflineAudioContext(2,44100,44100);
        const track={id:'7',type:'audio',pan:0,volume:1,group:'-1',
          automation:{volume:[[0,.75],[1,.25]],pan:[[0,-1],[.5,-1],[.5,1],[1,1]]}};
        const mix=new Mixer(ctx,[track],ctx.destination);
        mix.schedule(0,.5,t=>t);mix.schedule(.5,1,t=>t);
        const constant=ctx.createConstantSource();constant.connect(mix.input(track));constant.start();
        const out=await ctx.startRendering(),left=out.getChannelData(0),right=out.getChannelData(1);
        expect(Math.abs(left[11025]-.625)<.002 && Math.abs(right[11025])<.001,'Left fade');
        expect(Math.abs(right[33075]-.375)<.002 && Math.abs(left[33075])<.001,'Right fade');
        mix.close();
        return 'Desktop smoke test passed';
      })()`,true);
      dialog.showOpenDialog=previous;
      console.log(report);
      if(process.env.SETSCOPE_WAPROD)await require('./fl-smoke.cjs')(win,process.env.SETSCOPE_WAPROD,target);
      if(process.env.SETSCOPE_LIVE_DEMOS){
        const result=await require('./live-smoke.cjs')(win,process.env.SETSCOPE_LIVE_DEMOS,target);
        if(!result.recordingTested)throw Error('Could not test Live demo vocal');
      }
      finish(0);
    }catch(e){console.error(e);finish(1);}
  });
};
