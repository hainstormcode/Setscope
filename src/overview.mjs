// Store a compact, color-indexed picture with the catalog. No notes or audio
// buffers are needed when scrolling through thousands of sets.
export function overview(tracks,duration) {
  if(!duration)return [];
  const lanes=tracks.filter(t=>t.clips.length);
  const height=Math.min(lanes.length,10),width=64;
  const rows=Array.from({length:height},()=>new Uint8Array(width));
  for(let i=0;i<lanes.length;i++){
    const t=lanes[i],row=rows[Math.floor(i*height/lanes.length)];
    for(const c of t.clips){
      if(c.end<=0 || c.start>=duration || c.end<=c.start)continue;
      const left=Math.max(0,Math.floor(c.start*width/duration));
      const right=Math.min(width,Math.ceil(c.end*width/duration));
      const index=c.color>=0?c.color:t.color;
      row.fill(index>=0 && index<70 ? index+1 : 71,left,right);
    }
  }
  return rows.map(row=>String.fromCharCode(...row.map(x=>x+48)));
}
