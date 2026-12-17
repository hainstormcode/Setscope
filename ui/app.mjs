import {inMode,transportKey} from './controls.mjs';
import {icon} from './icons.mjs';
import {Player} from './player.mjs';
import {Timeline} from './timeline.mjs';
import {FLPlaylist} from './fl.mjs';
import {libraryMatches} from './locators.mjs';
import {examples} from './examples.mjs';
import {clamp,timeText} from './timing.mjs';
import {miniature} from './arrangement.mjs';
import {conversion,formats} from './convert.mjs';
import {bindFileDrop} from './drop.mjs';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const api=window.setscope;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const shortDate=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric'});
const date=n=>n ? shortDate.format(n):'—', fullDate=n=>n?new Date(n).toLocaleString():'—';
const size=n=>n>1048576?(n/1048576).toFixed(1)+' MB':Math.round(n/1024)+' KB';
const displayBpm=r=>r.bpm?String(Math.round(r.bpm*100)/100):'—';
const seconds=r=>(r.beats||0)*60/(r.bpm||120);
const opened=r=>r.opened || r.accessed;
const cols=[
  ['name','Project',260],['bpm','BPM',62],['trackCount','Tracks',61],['instances','Plug-ins',70],
  ['key','Key',102],['modified','Modified',119],['created','Created',119],['opened','Opened',119],
  ['folder','Folder',147],['length','Length',73],['version','Version',82],['meter','Meter',64],['clips','Clips',58],
  ['notes','Notes',69],['locatorCount','Locators',78],['bytes','Size',78],['dir','Full folder path',340]
];
let visible=JSON.parse(localStorage.getItem('columns')||'null')||cols.slice(0,9).map(c=>c[0]);
let allRows=[],real=new Map(),filtered=[],mode='all',sort='modified',direction=-1,chosen=new Set(),matchAll=true,active=null,details=null,
    demo=false,lastScan,serial=0,examplesData=null,toastId,loading=false,raf,platform,pluginCounts=new Map(),scanTimer;
const player=new Player(()=>updatePlayer(),(name,reason)=>notify('Audio unavailable · '+name+' · '+reason));
const timeline=new Timeline(player,dialog);
const fl=new FLPlaylist(timeline,loadPlayer);
const format=r=>r.format||r.file.split('.').pop().toLowerCase();
let daw=localStorage.getItem('daw');
const review=conversion(api,esc,row=>{
  real.set(row.file,row);
  switchTab(format(row),row);
});
$('#convert').onclick=()=>review(active?.example?null:active?.file);
let dragged;
$('#rows').ondragstart=e=>{
  const row=e.target.closest('.row');
  if(!row || demo)return e.preventDefault();
  dragged=filtered[+row.dataset.i];
  e.dataTransfer.setData('application/x-setscope','project');
  e.dataTransfer.effectAllowed='copy';
  $('#daws').classList.add('dragging');
};
function endDrag(){
  dragged=null;
  $('#daws').classList.remove('dragging');
  for(const b of $$('#daws button'))b.classList.remove('over');
}
window.addEventListener('dragend',endDrag);
bindFileDrop(window,$('#fileDrop'),()=>{
  if(loading)return 'Finish or stop the current scan first';
  if($('dialog[open]'))return 'Close the dialog before adding projects';
},api.addDropped,notify);
function switchTab(key,row){
  daw=key;
  localStorage.setItem('daw',daw);
  setData(false,row);
}
for(const [key,label] of Object.entries(formats)){
  const tab=document.createElement('button');
  tab.dataset.daw=key;tab.setAttribute('role','tab');
  tab.setAttribute('aria-controls','shell');tab.textContent=label;
  tab.title=key==='logicx'?'Browse Logic Pro projects':'Drop a project here to convert to '+label;
  tab.onclick=()=>{if(key!==daw)switchTab(key);};
  tab.onkeydown=e=>{
    if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
      const list=$$('#daws button:not([hidden])');
      const next=list[(list.indexOf(tab)+(e.key==='ArrowRight'?1:-1)+list.length)%list.length];
      e.preventDefault();next.click();next.focus();
    }
  };
  tab.ondragover=e=>{
    if(!dragged || key==='logicx' || key===format(dragged))return;
    e.preventDefault();e.dataTransfer.dropEffect='copy';tab.classList.add('over');
  };
  tab.ondragleave=()=>tab.classList.remove('over');
  tab.ondrop=e=>{
    e.preventDefault();
    if(dragged && key!=='logicx' && key!==format(dragged))review(dragged.file,null,key);
    endDrag();
  };
  $('#daws').append(tab);
}
function scope(){
  const rows=[...real.values()],found=new Set(rows.map(format));
  document.body.classList.toggle('starting',!demo&&!rows.length);
  if(!demo && !found.has(daw))daw=Object.keys(formats).find(k=>found.has(k));
  for(const b of $$('#daws button')){
    const key=b.dataset.daw;
    b.hidden=demo||!found.has(key);
    b.setAttribute('aria-selected',String(key===daw));b.tabIndex=key===daw?0:-1;
  }
  allRows=demo?examplesData:rows.filter(r=>format(r)===daw);
  $('#source span').textContent=demo?'Example library':real.size.toLocaleString()+(real.size===1?' set indexed':' sets indexed');
}
for(const e of $$('[data-icon]'))e.innerHTML=icon(e.dataset.icon);
function notify(message) {
  clearTimeout(toastId);const el=$('#toast');el.textContent=message;el.hidden=false;
  toastId=setTimeout(()=>el.hidden=true,4500);
}
function dialog(title,content){
  const d=$('#dialog');d.innerHTML='<div class="modalHead"><h2 title="'+esc(title)+'">'+esc(title)+'</h2><button class="icon" title="Close">'+icon('close')+'</button></div>'+content;
  d.querySelector('button').onclick=()=>d.close();
  if(!d.open)d.showModal();
}
$('#dialog').onclick=e=>{
  if(e.target===$('#dialog')){const b=e.target.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)e.target.close();}
};
window.addEventListener('unhandledrejection',e=>notify(e.reason?.message||String(e.reason)));
function pop(anchor,html) {
  const el=$('#popover');el.innerHTML=html;el.hidden=false;
  const r=anchor.getBoundingClientRect();el.style.right=Math.max(12,innerWidth-r.right)+'px';el.style.top=Math.max(10,Math.min(innerHeight-el.offsetHeight-12,r.bottom+6))+'px';
}
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#popover'))$('#popover').hidden=true;});
function fields(){
  const show=cols.filter(c=>visible.includes(c[0]));
  const grid=$('#grid');
  const min=38+show.reduce((a,c)=>a+c[2],0);
  grid.style.setProperty('--min',min+'px');
  grid.style.setProperty('--cols','38px '+show.map(([key,,w])=>key==='name'?'minmax('+w+'px,1.6fr)':key==='folder'?'minmax('+w+'px,1fr)':w+'px').join(' '));
  $('#head').innerHTML='<span></span>'+show.map(([key,name])=>'<button role="columnheader" class="'+(sort===key?'sorted':'')+'" data-key="'+key+'" title="'+
    (key==='opened'?'Last preview in Setscope, otherwise file access time':key==='instances'?'Plug-in instances including repeats':key==='trackCount'?'Tracks excluding Main':name)+'">'+name+
    (sort===key?icon(direction<0?'down':'up',13):'')+'</button>').join('');
}
$('#columns').onclick=()=>{
  pop($('#columns'),'<h4>Visible columns</h4>'+cols.slice(1).map(([key,name])=>'<label class="check"><input type="checkbox" value="'+key+'" '+(visible.includes(key)?'checked':'')+'>'+name+'</label>').join(''));
  $('#popover').onchange=e=>{
    visible=visible.filter(x=>x!==e.target.value);if(e.target.checked)visible.push(e.target.value);
    localStorage.setItem('columns',JSON.stringify(visible));fields();drawRows();
  };
};
$('#head').onclick=e=>{
  const key=e.target.closest('button')?.dataset.key;
  if(!key)return;
  direction=sort===key?-direction:['modified','opened','created'].includes(key)?-1:1;
  sort=key;fields();filter();
};
function filters(){
  const oldKey=$('#key').value,oldFolder=$('#folderFilter').value;
  const fill=(id,items,label,selected)=>{const el=$(id);
    el.innerHTML='<option value="">'+label+'</option>'+[...items].sort().map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join('');
    if(items.has(selected))el.value=selected;
  };
  const scope=allRows.filter(r=>inMode(r,mode==='backup'?'backup':'all'));
  fill('#key',new Set(scope.map(r=>r.key).filter(Boolean)),'All keys',oldKey);
  fill('#folderFilter',new Set(scope.map(r=>r.dir)),'All folders',oldFolder);
  pluginCounts=new Map();
  for(const r of scope)for(const p of r.plugins||[])pluginCounts.set(p,(pluginCounts.get(p)||0)+1);
  for(const p of chosen)if(!pluginCounts.has(p))chosen.delete(p);
  renderPlugins();
  for(const b of $$('#library button')) b.querySelector('span').textContent=allRows.filter(r=>inMode(r,b.dataset.mode)).length.toLocaleString();
}
function renderPlugins(){
  const q=$('#pluginSearch').value.trim().toLowerCase();
  $('#plugins').innerHTML=[...pluginCounts.keys()].filter(p=>p.toLowerCase().includes(q)).sort((a,b)=>a.localeCompare(b)).map(p=>
    '<label title="'+esc(p)+'"><input type="checkbox" value="'+esc(p)+'" '+(chosen.has(p)?'checked':'')+'><span>'+esc(p)+'</span><small>'+pluginCounts.get(p)+'</small></label>').join('')||'<small>No plug-ins found</small>';
}
function searchString(r){
  return [r.name,r.dir,formats[format(r)],format(r),r.version,r.key,r.bpm,...(r.trackNames||[]),...(r.plugins||[]),...(r.devices||[]),...(r.samples||[]),...(r.clipNames||[]),
    ...(r.locators||[]).map(l=>l.name)].join(' ').toLowerCase();
}
function range(v,min,max){
  if(min==='' && max==='')return true;
  return v!=null && (!min||v>=Number(min)) && (!max||v<=Number(max));
}
function filter(keepScroll=false){
  const [min,max,tmin,tmax,key,folder]=['bpmMin','bpmMax','tracksMin','tracksMax','key','folderFilter'].map(id=>$('#'+id).value);
  const words=$('#search').value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const plugs=[...chosen];
  filtered=allRows.filter(r=>{
    if(!inMode(r,mode) || (key && r.key!==key) || (folder && r.dir!==folder) ||
      !range(r.bpm,min,max) || !range(r.trackCount,tmin,tmax))return false;
    if(plugs.length && !plugs[matchAll?'every':'some'](p=>r.plugins?.includes(p)))return false;
    if(words.length){r.searchText??=searchString(r);return words.every(w=>r.searchText.includes(w));}
    return true;
  });
  const value=r=>sort==='length'?seconds(r):sort==='opened'?opened(r):sort==='locatorCount'?r.locators?.length:r[sort];
  filtered.sort((a,b)=>{
    const x=value(a),y=value(b);
    if(x==null || y==null)return Number(x==null)-Number(y==null);
    return direction*(typeof x==='string'?x.localeCompare(y,undefined,{numeric:true}):x-y);
  });
  $('h1').textContent=({all:'All sets',fav:'Favorites',recent:'Recently opened',backup:'Backups'})[mode];
  $('#count').textContent=filtered.length.toLocaleString();
  for(const b of $$('#library button'))b.classList.toggle('on',b.dataset.mode===mode);
  $('#empty').hidden=!!filtered.length;
  const noBackups=mode==='backup' && !allRows.some(r=>r.backup);
  $('#empty b').textContent=noBackups?'No backup sets':'No matching sets';
  $('#empty span').textContent=noBackups?'Projects in Backup folders appear here.':!real.size&&!demo?'Scan disks or add a folder to get started.':'Try a broader search or fewer filters.';
  $('#empty button').textContent=noBackups && (real.size || demo)?'Show all sets':!real.size&&!demo?'Scan disks':'Clear filters';
  if(!keepScroll)$('#grid').scrollTop=0;
  drawRows();
  if(!filtered.some(r=>r.file===active?.file))select(filtered[0]);
  else if(!demo && active!==real.get(active.file))select(real.get(active.file));
}
function changeMode(m){
  const switched=(m==='backup')!==(mode==='backup');
  mode=m;
  if(switched)filters();
  if(m==='recent'){sort='opened';direction=-1;fields();}
  filter();
}
function reset(){
  for(const el of $$('#filters input:not([type=checkbox]),#filters select,#search'))el.value='';
  chosen.clear();matchAll=true;$('#all').classList.add('on');$('#any').classList.remove('on');renderPlugins();filter();
}
for(const b of $$('#library button'))b.onclick=()=>changeMode(b.dataset.mode);
$('#reset').onclick=reset;
$('#empty button').onclick=()=>{if(!real.size&&!demo)api.scan('disk');else {if(mode!=='backup' || !allRows.some(r=>r.backup))changeMode('all');reset();}};
$('#search').oninput=()=>filter();
$('#filters').oninput=e=>{
  const el=e.target;
  if(el.id==='pluginSearch')return renderPlugins();
  if(el.type==='checkbox'){if(el.checked)chosen.add(el.value);else chosen.delete(el.value);}
  filter();
};
for(const id of ['all','any'])$('#'+id).onclick=()=>{
  matchAll=id==='all';$('#all').classList.toggle('on',matchAll);$('#any').classList.toggle('on',!matchAll);filter();
};
const thumbnails=new WeakMap();
function thumb(r){
  if(!thumbnails.has(r))thumbnails.set(r,miniature(r.overview,r.colors,r.palette));
  return thumbnails.get(r);
}
function rowHeight(){return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--row'));}
function drawRows(){
  const el=$('#rows'),grid=$('#grid'),rh=rowHeight(),start=Math.max(0,Math.floor(grid.scrollTop/rh)-4);
  const query=$('#search').value;
  el.style.height=filtered.length*rh+'px';
  let html='';
  const show=cols.filter(c=>visible.includes(c[0]));
  for(let i=start;i<Math.min(filtered.length,start+Math.ceil(grid.clientHeight/rh)+10);i++){
    const r=filtered[i],picked=active?.file===r.file;
    html+='<div draggable="'+!demo+'" class="row '+(picked?'selected':'')+'" style="top:'+i*rh+'px" data-i="'+i+'" role="row" aria-selected="'+picked+'"><button title="Favorite" class="star '+(r.favorite?'active':'')+'">'+icon('star',15)+'</button>';
    for(const [key] of show){
      let text=r[key]??'—',title=text;
      if(key==='name'){
        const match=libraryMatches(r.locators,query);
        let jump='';
        if(match){
          const {hits}=match,first=hits[0];
          const label=hits.length>1?hits.length+' matches':timeText(first.loc.time*60/(r.bpm||120));
          const hint=hits.length>1?'Show matching locators':'Jump to '+first.label+' · '+label;
          jump='<button class="locatorHit" title="'+esc(hint)+'" aria-label="'+esc(hint)+'">'+icon('flag',12)+label+'</button>';
        }
        const badge=format(r)==='flp'?'<small class="flBadge">FL</small>':'';
        html+='<span class="name" title="'+esc(r.file)+'">'+(r.error?icon('alert'):thumb(r))+badge+'<b>'+esc(r.name)+'</b>'+jump+'</span>';continue;
      }
      if(key==='folder'){html+='<span class="dir" title="'+esc(r.dir)+'">'+icon('folder',14)+esc(r.folder)+'</span>';continue;}
      if(['modified','created','opened'].includes(key)){
        const n=key==='opened'?opened(r):r[key];
        text=date(n);title=(key==='opened'?(r.opened?'Last preview · ':'File access estimate · '):'')+fullDate(n);
      }
      if(key==='bpm')text=displayBpm(r);
      if(key==='length')text=timeText(seconds(r));
      if(key==='locatorCount'){text=r.locators?.length??'—';title=r.locators?.map(l=>l.name).filter(Boolean).join(', ')||text;}
      if(key==='bytes'){text=size(r.bytes);title=format(r)==='logicx'?'Active project data and metadata, excluding audio':text;}
      if(key==='instances')title=(r.plugins||[]).join(', ');
      if(key==='key')title=r.keySource;
      html+='<span class="'+key+'" title="'+esc(title)+'">'+esc(text|| (text===0?'0':'—'))+'</span>';
    }
    html+='</div>';
  }
  el.innerHTML=html;
}
$('#grid').onscroll=()=>{if(!raf)raf=requestAnimationFrame(()=>{raf=0;drawRows();});};
new ResizeObserver(drawRows).observe($('#grid'));
$('#rows').oncontextmenu=e=>{
  const row=e.target.closest('.row');
  if(!row || demo)return;
  e.preventDefault();
  const project=filtered[+row.dataset.i];
  if(project)api.projectMenu(project.file);
};
api.removed(file=>{
  real.delete(file);
  flush();
  scanUI(loading);
  notify('Removed from Setscope. Drop the project here to add it back.');
});
$('#rows').onclick=async e=>{
  const row=e.target.closest('.row');if(!row)return;
  const r=filtered[+row.dataset.i];if(!r)return;
  if(e.target.closest('.star')){
    if(!r.example)await api.favorite(r.file,!r.favorite);
    r.favorite=!r.favorite;filters();filter(true);return;
  }
  const jump=e.target.closest('.locatorHit');
  if(!jump)return select(r);
  const query=$('#search').value;
  if(active!==r || !details)await select(r);
  if(active!==r || !details || $('#search').value!==query)return;
  if(timeline.set.patternMode)fl.song();
  const match=libraryMatches(details.locators,query);
  if(!match)return notify('The saved locators changed. Refresh the index to update these results.');
  if(match.hits.length===1)timeline.go(match.hits[0].index);
  else timeline.locations(match.term);
};
function showError(title,subtitle=''){
  $('#details').inert=true;$('#preview').inert=true;
  $('#message').hidden=false;
  $('#message').innerHTML='<b>'+esc(title)+'</b><span>'+esc(subtitle)+'</span>';
}
function unavailable(r,title,subtitle){
  document.body.classList.remove('big');
  showError(title,subtitle);
  const retry=document.createElement('button');
  retry.className='outline';
  retry.textContent='Retry preview';
  retry.onclick=()=>select(r,true);
  $('#message').append(retry);
}
async function select(r,retry=false){
  const n=++serial;
  timeline.scrub.cancel();player.pause();active=r;details=null;timeline.set=null;drawRows();
  if(!r){document.body.classList.remove('big');return showError('Select a set to preview it');}
  if(r.error && !retry)return unavailable(r,'Couldn’t read this set',r.error);
  showError('Reading '+r.name+'…');
  try{
    const d=r.example?structuredClone(r):await api.detail(r.file);
    if(n!==serial || !d)return;
    if(!r.example){r.opened=Date.now();r.overview=d.overview;thumbnails.delete(r);}
    for(const t of d.tracks){t.solo=false;}
    details=d;
    $('#message').hidden=true;
    $('#details').inert=false;$('#preview').inert=false;
    describe();fl.load(d);drawRows();
    $('[data-mode="recent"] span').textContent=allRows.filter(e=>inMode(e,'recent')).length;
  }catch(e){
    if(n!==serial)return;
    const message=/ENOENT|ENODEV/.test(e.message)?'Reconnect the drive or check the file location, then retry.':
      /EACCES|EPERM/.test(e.message)?'Setscope can’t read this file with the current permissions.':e.message;
    unavailable(r,'Preview unavailable',message);
  }
}
function describe(){
  const d=details,r=active;
  const isFL=d.format==='flp',logic=d.format==='logicx';
  const counts=isFL?[d.patternCount+' patterns',d.counts.audio+' audio lanes',d.counts.automation+' automation']:
    (logic?['audio','midi']:['audio','midi','group','return']).map(k=>d.counts[k]+' '+(k==='midi'?'MIDI':k));
  const chips=d.plugins.slice(0,6).map(esc).join('  /  ');
  $('#details').innerHTML='<div class="title"><h2 title="'+esc(r.name)+'">'+esc(r.name)+'</h2>'+
    '<span class="metric">'+displayBpm(d)+' BPM</span><span class="metric" title="'+esc(isFL?d.version:d.keySource)+'">'+(isFL?'FL Studio':esc(d.key||'No key'))+'</span><span class="metric optional">'+d.meter+'</span><span class="metric">'+timeText(seconds(d))+'</span><div class="fill"></div>'+
    '<button id="about">'+icon('info')+' Details</button>'+(!r.example?'<button class="outline" id="reveal">'+icon('folder')+' Reveal</button>':'')+'</div>'+
    '<div class="infoLine"><strong>'+d.trackCount+' tracks</strong>'+(d.warning?'<span class="warn">'+esc(d.warning)+'</span>':'')+counts.map(s=>'<span class="kind">'+s+'</span>').join('')+
    '<strong class="pluginsLabel">'+d.plugins.length+' plug-ins</strong><div class="chips">'+chips+'</div>'+
    (d.missing.length?'<button class="warn" id="missing">'+icon('alert',14)+d.missing.length+' missing audio</button>':'')+'</div>';
  if($('#reveal'))$('#reveal').onclick=()=>api.reveal(r.file);
  if($('#missing'))$('#missing').onclick=()=>dialog('Unavailable audio','<p>These references could not be played. The other tracks are still available.</p><p>'+d.missing.map(esc).join('<br>')+'</p>');
  $('#about').onclick=()=>dialog(r.name,'<p>'+esc(r.file)+'</p><p><strong>'+(formats[d.format]||'Ableton Live')+' '+esc(d.version||'version unknown')+'</strong> · '+size(r.bytes)+' · '+d.meter+' · '+esc(isFL?d.arrangement:d.keySource)+'</p>'+
    '<p>'+d.clips+' arrangement clips · '+d.notes.toLocaleString()+' MIDI notes<br>'+d.locators.length+(logic||isFL?' markers · ':' locators · ')+d.media.length+' available samples · '+d.missing.length+' missing</p>'+
    '<p>Created &nbsp; '+fullDate(r.created)+'<br>Modified &nbsp; '+fullDate(r.modified)+'<br>Last preview &nbsp; '+fullDate(r.opened)+'<br>File access at indexing &nbsp; '+fullDate(r.accessed)+'</p>'+
    '<strong>'+d.plugins.length+' unique plug-ins · '+d.instances+' instances</strong><div class="group">'+d.plugins.map(p=>'<span class="chip">'+esc(p)+'</span>').join('')+'</div>'+
    (logic?'<strong>Alternative '+esc(d.variant)+'</strong><p>'+esc(d.warning)+' Preview uses the starting tempo and a neutral mix. Logic instruments, effects, automation and Flex processing are skipped.</p>':
    '<strong>'+(isFL?'Channel rack':'Live devices')+'</strong><p>'+esc(d.devices.join(', ')||'None')+'</p>'));
}
function loadPlayer(view){
  $('#inspector').classList.toggle('logic',view.format==='logicx');
  const markers=['flp','logicx'].includes(view.format);
  timeline.scrub.cancel();timeline.set=null;player.load(view);timeline.load(view);
  $('#play').disabled=!player.duration;$('#stop').disabled=!player.duration;
  $('#locators span').textContent=(markers?'Markers':'Locators')+' ('+view.locators.length+')';
  $('#locators').disabled=!!view.patternMode;
  $('#locators').title=markers?'Find markers':'Find locators (L)';
  $('#clock span').textContent=timeText(player.duration*player.spb);
  updatePlayer();
}
let frame;
function updatePlayer(){
  $('#play').innerHTML=icon(player.playing?'pause':'play');
  $('#play').setAttribute('aria-pressed',String(player.playing));
  cancelAnimationFrame(frame);
  function tick(){
    timeline.tick();
    if(player.playing)frame=requestAnimationFrame(tick);
  }
  tick();
}
$('#play').onclick=()=>player.toggle();
$('#stop').onclick=()=>player.stop();
$('#level').oninput=e=>{
  player.setVolume(+e.target.value/100);
  $('#volume').innerHTML=icon(player.volume?'volume':'quiet');
  $('#volume').title=player.volume?'Mute preview':'Unmute preview';
  $('#volume').setAttribute('aria-pressed',String(!player.volume));
};
let previous=64;
$('#volume').onclick=()=>{
  if(player.volume)previous=$('#level').value;
  $('#level').value=player.volume?0:previous;
  $('#level').dispatchEvent(new Event('input'));
};
api.peaks(msg=>{if(details?.revision===msg.revision){details.media[msg.id].peaks=msg.peaks;timeline.redraw();}});
// Intercept Space before native controls synthesize clicks, even in dialogs.
window.addEventListener('keydown',e=>{
  if($('#conversion').open || document.body.classList.contains('starting'))return;
  if(e.target.closest('#daws, #convert') || !transportKey(e))return;
  e.preventDefault();e.stopImmediatePropagation();
  if(!e.repeat && details){
    if(timeline.scrub.active)timeline.scrub.resume=!timeline.scrub.resume;
    else if(details.format==='flp' && (e.ctrlKey || e.metaKey)){
      if(player.playing || player.starting)player.pause();else player.play();
    }
    else player.toggle();
  }
},true);
document.addEventListener('keydown',e=>{
  if($('#conversion').open || document.body.classList.contains('starting'))return;
  if($('#dialog').open){
    if(details?.format==='flp' && ['F5','F6','F7','F9','F11'].includes(e.key)){
      const same=({F6:$('.rackRow'),F7:$('#flRoll'),F9:$('.flStrips'),F11:$('#dialog .group')})[e.key];
      $('#dialog').close();e.preventDefault();
      if(!same)fl.key(e);
    }
    return;
  }
  if(timeline.scrub.active){
    if(e.key==='Escape')timeline.scrub.cancel();
    e.preventDefault();return;
  }
  if(e.key==='Escape'){$('#popover').hidden=true;if(document.body.classList.contains('big'))$('#expand').click();return;}
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();if(document.body.classList.contains('big'))$('#expand').click();$('#search').select();return;}
  if(details?.format==='flp' && fl.key(e)){e.preventDefault();return;}
  if(e.target.matches('input:not([type=range]),select,textarea') || e.metaKey || e.ctrlKey || e.altKey)return;
  if(e.key.toLowerCase()==='f' && details)$('#expand').click();
  else if(e.key.toLowerCase()==='l' && details)timeline.locations();
  else if(e.target.closest('#grid') && ['ArrowDown','ArrowUp'].includes(e.key)){
    e.preventDefault();
    const i=clamp(filtered.indexOf(active)+(e.key==='ArrowDown'?1:-1),0,filtered.length-1);
    if(filtered[i]){
      const grid=$('#grid'),rh=rowHeight();grid.scrollTop=clamp(grid.scrollTop,(i+1)*rh-grid.clientHeight+42,i*rh);select(filtered[i]);
    }
  }
});
$('#split').onpointerdown=e=>{
  const bar=$('#split'),main=$('main');
  bar.setPointerCapture(e.pointerId);
  bar.onpointermove=m=>main.style.setProperty('--split',clamp(100*(m.clientY-main.getBoundingClientRect().top)/main.clientHeight,15,85)+'%');
  bar.onlostpointercapture=()=>bar.onpointermove=null;
};
function setData(useExamples,row){
  demo=useExamples;
  if(demo)examplesData??=examples();
  scope();
  active=row;mode=row?.backup || (allRows.length && allRows.every(r=>r.backup))?'backup':'all';$('#exampleTag').hidden=!demo;
  filters();reset();
  if(row){
    select(row);
    $('#grid').scrollTop=Math.max(0,filtered.indexOf(row)*rowHeight()-rowHeight());
  }
}
function scanUI(busy){
  loading=busy;$('#status').hidden=!busy;
  for(const b of $$('#welcome button'))b.disabled=busy;
  $('#startTitle').textContent=busy?'Looking for projects…':lastScan&&!real.size?'No projects found':'Find your projects';
  $('#startCopy').textContent=lastScan&&!real.size&&!busy?'Try another folder or drop an .als, .flp or .logicx project here. Extract zipped projects first.':'Drop Ableton Live, FL Studio or Logic Pro projects and folders here, or scan your drives.';
  $('#scan').disabled=busy;$('#folder').disabled=busy;$('#refresh').disabled=busy||!lastScan;
}
function settings(){
  dialog('Library settings','<p>Scan mounted disks or choose a folder. Setscope reads Ableton Live (.als), FL Studio (.flp), Logic Pro (.logicx) and referenced audio locally. No plug-ins run. Extract zipped projects before scanning.</p>'+
    (lastScan?'<p><strong>Last scan · '+fullDate(lastScan.time)+'</strong><br>'+lastScan.found+' sets · '+lastScan.parsed+' parsed · '+lastScan.skipped+' paths skipped · '+lastScan.errors+' unreadable<br>'+esc(lastScan.targets.join(' · '))+'</p>':'<p>The example library uses synthesized audio. Your first scan replaces these examples.</p>')+
    '<p>Right-click a project to reveal it or remove it from this library. Removed projects stay on disk and are skipped in future scans. Drop a project directly to bring it back.</p>'+
    '<p>Opened shows your last Setscope preview or, until then, the file access time reported by the system. This estimate can include reads by other apps.</p>'+
    '<p>Preview uses the saved tempo, original recordings, synthesized drums and sawtooth MIDI. Live volume and pan follow arrangement automation. FL automation is visual only. Plug-in effects and sends are skipped.</p>'+
    '<div class="actions"><button id="clear">Clear local index</button><button id="examples" class="outline">'+(demo?'My sets':'Examples')+'</button><button class="primary" id="choose">Add folder</button></div>');
  $('#clear').disabled=loading;
  $('#clear').onclick=async()=>{if(await api.clear()){real.clear();lastScan=null;scanUI(false);$('#dialog').close();setData(false);}};
  $('#examples').onclick=()=>{$('#dialog').close();setData(!demo);};
  $('#choose').disabled=loading;$('#choose').onclick=()=>{$('#dialog').close();api.scan('folder');};
}
for(const b of $$('#settings,#source,#exampleTag'))b.onclick=settings;
$('#scan').onclick=()=>api.scan('disk');
$('#folder').onclick=()=>api.scan('folder');
$('#startScan').onclick=$('#scan').onclick;
$('#startFolder').onclick=$('#folder').onclick;
$('#tryDemo').onclick=()=>setData(true);
$('#refresh').onclick=()=>api.scan('refresh');
$('#cancel').onclick=()=>api.stopScan();
function flush(){
  clearTimeout(scanTimer);scanTimer=null;
  if(demo && real.size){setData(false);return;}
  if(demo)return;
  const prior=daw;scope();
  if(prior!==daw)return setData(false);
  filters();filter(true);
}
function progress(m){
  if(m.cancelled){scanUI(false);flush();return notify('Scan stopped. Indexed sets were kept.');}
  if(!m.done)scanUI(true);
  const s=m.stats;
  $('#status b').textContent=s.found.toLocaleString()+' sets · '+s.folders.toLocaleString()+' folders';
  $('#dir').textContent=m.dir;
  for(const r of m.rows||[]){
    const prev=real.get(r.file);
    real.set(r.file,{...r,favorite:prev?.favorite??r.favorite,opened:prev?.opened??r.opened});
  }
  for(const file of m.lost||[])real.delete(file);
  if(m.done){
    if(m.lastScan)lastScan=m.lastScan;
    scanUI(false);
    if(m.drop){
      clearTimeout(scanTimer);scanTimer=null;
      const row=real.get(m.focus);
      if(row){
        document.body.classList.remove('big');
        $('#popover').hidden=true;
        switchTab(format(row),row);
      }else if(s.found)flush();
      const result=!s.found?(s.folders?'No projects found':'Drop an .als, .flp or .logicx project or a folder'):
        s.added+' added · '+(s.found-s.added)+' already indexed';
      return notify(result+(s.skipped?' · '+s.skipped+' skipped':'')+(s.errors?' · '+s.errors+' unreadable':''));
    }
    if(demo)setData(false);else flush();
    notify('Scan complete · '+s.found+' sets found · '+s.skipped+' paths skipped · '+s.errors+' unreadable');
  }else if(m.rows?.length && !scanTimer)scanTimer=setTimeout(flush,600);
}
api.progress(progress);api.fail(msg=>{scanUI(false);notify(msg);});
async function init(){
  const lib=await api.library();
  platform=lib.platform;$('#shortcut').textContent=platform==='darwin'?'⌘ K':'Ctrl K';
  for(const r of lib.rows)real.set(r.file,r);
  lastScan=lib.lastScan;
  fields();setData(false);scanUI(!!lib.progress);
  if(lib.progress)progress(lib.progress);
}
init();

