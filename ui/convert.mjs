import {icon} from './icons.mjs';
export const formats={als:'Ableton Live',flp:'FL Studio',logicx:'Logic Pro'};

export function conversion(api,esc,onExport){
  const modal=document.querySelector('#conversion');
  const el=s=>modal.querySelector(s);
  let serial=0,saving=false;
  modal.oncancel=e=>{if(saving)e.preventDefault();};
  modal.onclose=()=>{serial++;};
  function show(title,body){
    modal.innerHTML='<div class="modalHead"><h2 id="conversionTitle">'+esc(title)+'</h2>'+
      (saving?'':'<button class="icon" aria-label="Close">'+icon('close')+'</button>')+'</div>'+body;
    if(!saving)el('.icon').onclick=()=>modal.close();
    if(!modal.open)modal.showModal();
    modal.scrollTop=0;
  }
  function error(e){
    saving=false;
    show('Couldn’t convert project','<p>'+esc(e.message)+'</p><button class="browse outline">Choose another file</button>');
    el('.browse').onclick=()=>review(null);
  }
  function report(p,row){
    const success=!!row;
    show(success?'Project copy created':formats[p.from]+' → '+formats[p.to],
      '<p class="file">'+esc(row?.file||p.name)+'</p><p>'+esc(p.summary)+'</p>'+
      '<h3>What changes in '+formats[p.to]+'</h3><div class="report" tabindex="0"><ul>'+
      p.warnings.map(w=>'<li>'+esc(w)+'</li>').join('')+'</ul></div>'+
      '<p>'+(success?'Conversion.json contains the report and source settings. Check the mix and plug-ins in the destination DAW before sharing.':
      'The new folder will include referenced recordings, presets and a report. Review these files for private paths and samples before sharing. The source stays untouched.')+'</p>'+
      '<div class="actions">'+(success?'<button class="reveal outline">Reveal file</button><button class="primary">View project</button>':
      '<button class="browse">Choose another file</button><div class="fill"></div><button class="cancel outline">Cancel</button><button class="primary">Convert to '+formats[p.to]+'…</button>')+'</div>');
    if(success){
      el('.reveal').onclick=()=>api.reveal(row.file);
      el('.primary').onclick=()=>modal.close();
    }else{
      el('.cancel').onclick=()=>modal.close();
      el('.browse').onclick=()=>review(null,p);
      el('.primary').onclick=async()=>{
        saving=true;
        show('Creating project copy…','<p>Choose a destination folder. Keep Setscope open until conversion finishes.</p>');
        try{
          const row=await api.convert(p.token);
          saving=false;
          if(row)onExport(row);
          report(p,row);
        }catch(e){error(e);}
      };
    }
  }
  async function review(file,fallback,target){
    const id=++serial;
    show('Review conversion','<p>Reading arrangement, devices and audio references…</p>');
    try{
      const plan=await api.review(file,target);
      if(id!==serial||!modal.open)return;
      if(plan||fallback)report(plan||fallback);
      else modal.close();
    }catch(e){if(id===serial&&modal.open)error(e);}
  }
  return review;
}
