// Finder and Explorer provide Files. Setscope's own row drags carry a custom
// type instead, so they can still reach the conversion handler on each DAW tab.
export function bindFileDrop(root,hint,blocked,add,notify){
  const external=e=>e.dataTransfer?.types.includes('Files');
  const hide=()=>{hint.hidden=true;};
  function over(e){
    if(!external(e))return;
    e.preventDefault();
    const reason=blocked();
    e.dataTransfer.dropEffect=reason?'none':'copy';
    if(hint.hidden){
      hint.querySelector('b').textContent=reason||'Drop to add to your library';
      hint.hidden=false;
    }
  }
  root.addEventListener('dragenter',over);
  root.addEventListener('dragover',over);
  root.addEventListener('dragleave',e=>{if(!e.relatedTarget)hide();});
  root.addEventListener('dragend',hide);
  root.addEventListener('blur',hide);
  root.addEventListener('drop',async e=>{
    hide();
    if(!external(e))return;
    e.preventDefault();
    e.stopPropagation();
    const reason=blocked();
    if(reason)return notify(reason);
    const files=Array.from(e.dataTransfer.files);
    if(!files.length)return notify('Drop a local .als, .flp or .logicx project or a folder.');
    try{await add(files);}
    catch(err){notify(err.message);}
  },true);
}
