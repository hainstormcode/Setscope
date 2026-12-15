import {clamp} from './timing.mjs';

export function inMode(row,mode){
  if(row.backup)return mode==='backup';
  return mode==='all' || (mode==='fav' && !!row.favorite) || (mode==='recent' && !!row.opened);
}

export function transportKey(e){
  if(e.code!=='Space' && e.key!==' ')return false;
  const el=e.target;
  return !el.isContentEditable && !el.matches('textarea,input:not([type]),input:is([type=text],[type=search],[type=number],[type=email],[type=url],[type=tel],[type=password]),[role=textbox]');
}

export function wheelZoom(zoom,delta,mode){
  const pixels=delta*(mode===1?16:mode===2?400:1);
  return clamp(zoom*2**clamp(-pixels/180,-1,1),1,128);
}
