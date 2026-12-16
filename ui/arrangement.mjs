import {clamp,color} from './timing.mjs';

// Use every arrangement clip, including notes outside the viewport.
export function pitchAxis(track){
  let low=Infinity,high=-Infinity;
  for(const clip of track.clips){
    if(clip.kind!=='midi')continue;
    for(const note of clip.notes){
      const pitch=note[2];
      if(!(pitch>=0 && pitch<=127))continue;
      low=Math.min(low,pitch);high=Math.max(high,pitch);
    }
  }
  return low<=high?{center:(low+high)/2,span:Math.max(6,high-low)}:{center:60,span:12};
}

export function noteY(pitch,axis,height){
  return height/2-(pitch-axis.center)/axis.span*Math.max(0,height-4);
}

export function barPosition(beat,barSize,meter){
  const perBeat=4/(Number(meter.split('/')[1])||4);
  const bar=Math.floor((beat+1e-8)/barSize);
  const position=(beat+1e-8-bar*barSize)/perBeat;
  const pulse=Math.floor(position);
  return [bar+1,pulse+1,Math.floor((position-pulse)*perBeat*4)+1].join('.');
}

export function laneLayout(tracks,height,large){
  const weights=tracks.map(t=>{
    if(t.unfolded===false)return 23;
    if(['return','main'].includes(t.type))return 32;
    return clamp(t.laneHeight || (t.type==='group'?44:68),28,196);
  });
  const sum=values=>values.reduce((a,b)=>a+b,0);
  const minimum=tracks.map(t=>t.unfolded===false || ['main','return'].includes(t.type)?23:large?42:32);
  const factor=clamp(height/Math.max(1,sum(weights)),large ? .83 : .52,large?1.45:.84);
  const sizes=weights.map((weight,i)=>clamp(Math.floor(weight*factor),minimum[i],large?196:88));
  // Recover the pixels reserved for small mixer lanes when the whole song is
  // just a few pixels taller than the viewport. Keep large sets scrollable.
  const total=sum(sizes),minHeight=sum(minimum);
  const fit=total>height && height>=minHeight?(height-minHeight)/(total-minHeight):1;
  let top=0;
  return tracks.map((t,index)=>{
    const h=minimum[index]+Math.floor((sizes[index]-minimum[index])*fit);
    const row={top,h,index,track:t};
    top+=h;
    return row;
  });
}

// Units are quarter notes. Keep every division aligned to a bar, even in
// odd meters, and derive clicks and ruler marks from the same spacing.
export function timelineGrid(scale,bar,meter){
  const beat=4/(Number(meter.split('/')[1])||4);
  const beats=Math.round(bar/beat);
  const min=10/Math.max(scale,Number.EPSILON);
  let division=beat;
  if(bar<min){
    division=bar*2**Math.ceil(Math.log2(min/bar));
  }else if(beat<min){
    let group=Math.ceil(min/beat);
    while(group<beats && beats%group)group++;
    division=Math.min(bar,group*beat);
  }else{
    while(division/2>=Math.max(min,1/32))division/=2;
  }
  const labelBars=2**Math.max(0,Math.ceil(Math.log2(4*min/bar)));
  return {division,beat,bar,labelBars};
}

export function pointerBeat(x,left,scale,duration,division){
  const beat=clamp((x+left)/scale,0,duration);
  if(!division)return beat;
  // The very end has no audio after it. Use the final playable grid line.
  const last=Math.max(0,Math.ceil(duration/division)-1);
  return Math.min(last,Math.round(beat/division))*division;
}
const contrast=new Map();
export function captionColor(hex){
  if(!contrast.has(hex)){
    const [r,g,b]=[1,3,5].map(offset=>{
      const v=parseInt(hex.slice(offset,offset+2),16)/255;
      return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
    });
    contrast.set(hex,.2126*r+.7152*g+.0722*b>.19?'#101110':'#ffffff');
  }
  return contrast.get(hex);
}
export function clipColor(clip,track){return clip.tint||track.tint||color(clip.color>=0?clip.color:track.color);}

export function miniature(rows,colors,palette){
  const paint=i=>palette?.[i]||color(i);
  if(!rows?.length){
    const stripes=colors?.length?colors.slice(0,10):[-1];
    return '<span class="swatches" aria-hidden="true">'+stripes.map(c=>'<i style="background:'+paint(c)+'"></i>').join('')+'</span>';
  }
  const h=20/rows.length;
  let markup='<svg class="mini" viewBox="0 0 64 20" aria-hidden="true" preserveAspectRatio="none">';
  rows.forEach((row,y)=>{
    let start=0;
    while(start<row.length){
      let end=start+1;
      while(end<row.length && row[end]===row[start])end++;
      const id=row.charCodeAt(start)-49;
      if(id>=0)markup+='<rect x="'+start+'" y="'+y*h+'" width="'+(end-start)+'" height="'+(h-.45)+'" fill="'+paint(id)+'"/>';
      start=end;
    }
  });
  return markup+'</svg>';
}
