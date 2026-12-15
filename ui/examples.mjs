import {overview} from '../src/overview.mjs';
// Original, procedural sound examples. No project files or plug-in binaries are shipped.
const titles=[
  ['Glass Horizon',112,'F♯ Minor','Night Sessions',['Serum','ValhallaRoom','Comeback Kid','Pro-Q 3']],
  ['Static Bloom',128,'A Minor','Sketches',['Diva','Pro-Q 3','Decapitator']],
  ['Late Checkout',94,'E♭ Major','Weekend EP',['Analog Lab V','Comeback Kid','Kontakt 7']],
  ['Overcast',120,'D Minor','Night Sessions',['Serum','Kontakt 7','ValhallaRoom']],
  ['Halogen',140,'G Minor','Sketches',['Diva','Serum']],
  ['Still Water',76,'C Major','Piano studies',['BBC Symphony Orchestra','ValhallaRoom']],
  ['Southbound',105,'G Major','Weekend EP',['Analog Lab V','Pro-Q 3']],
  ['Soft Focus',88,'A♭ Major','Piano studies',['Kontakt 7','Pro-Q 3','ValhallaRoom']]
];
const specs=[['Top loop',7,'audio'],['Sub bass',10,'midi'],['Electric piano',11,'midi'],['Guitar L',1,'audio'],
  ['Lead vocal',0,'audio'],['Air pad',20,'midi'],['Kick',29,'midi'],['Instruments',24,'group'],['Shimmer',8,'return'],['Main',41,'main']];
export function example(i){
  const [name,bpm,key,folder,plugins]=titles[i];
  const media=[],tracks=[],base=[42,45,39,38,43,36,43,44][i],spb=60/bpm;
  const locators=['Intro','Verse','Chorus','Bridge','Outro']
    .map((name,j)=>({time:[0,16,48,80,112][j],name}));
  let notes=0,clips=0;
  for(let j=0;j<specs.length;j++){
    const [title,col,type]=specs[j];
    const t={name:title,type,color:(col+i*5)%70,id:String(j),group:[1,2,3,5].includes(j)?'7':'-1',
      plugins:[],devices:[],volume:1,pan:0,muted:false,clips:[],drum:j===6};
    if(j<plugins.length)t.plugins.push({name:plugins[j],format:'VST3'});
    if(j===2)t.devices=['EQ Eight','Chorus'];
    if(j===3)t.pan=-.32;
    if(j===5)t.pan=.42;
    if(j===5)t.automation={pan:[[0,.42],[56,.42],[64,-.55],[80,.4],[112,.4],[128,0]]};
    if(j===3)t.automation={volume:[[0,.8],[40,.8],[48,.3],[52,.85],[112,.85],[128,0]]};
    if(j<7)for(let k=0;k<16;k++){
      if((j===0&&[10,11].includes(k)) || (j===2&&k<1) || (j===3&&[0,1,4,9,12,15].includes(k)) ||
          (j===4 && (k<3||[5,10,11,14,15].includes(k))) || (j===5&&k<6) || (j===6&&k===10))continue;
      // Give each example its own arrangement while retaining the same instruments.
      if(i && j<6 && ((k+2*j+i)%7===0 || (j===3 && (i+k)%4===0) || (j===1 && k<i)))continue;
      const root=base+[0,3,-5,-2][k%4];
      const c={kind:type,name:title,start:k*8,end:k*8+8,color:t.color,loop:false,loopStart:0,offset:0,loopEnd:8,
        gain:1,coarse:0,fine:0,warped:false,notes:[],warp:[]};
      if(type==='midi') {
        const keys=j===2?[root+12,root+15,root+19]:j===5?[root+19,root+24]:j===6?[36]:[root-12];
        const len=j===2?2:j===5?4:j===6?1:.5;
        for(let a=0;a<8;a+=len)for(const key of keys)c.notes.push([a,len*.82,key+(j===1 && a%3===1?12:0),85]);
        notes+=c.notes.length;
      }else{
        c.media=media.length;
        media.push({demo:true,spb,root,j,seed:k,peaks:makeSound(null,{spb,root,j,seed:k})});
      }
      clips++; t.clips.push(c);
    }
    tracks.push(t);
  }
  const date=Date.now()-(i+1)*67000000;
  return {example:true,file:'example/'+i,name,folder,dir:'Example library / '+folder,bpm,key,keySource:'Example scale',
    meter:'4/4',barsize:4,beats:128,locators,version:'12',plugins,instances:plugins.length,
    counts:{audio:3,midi:4,group:1,return:1},trackCount:9,trackNames:tracks.map(t=>t.name),devices:['EQ Eight','Chorus'],
    colors:tracks.map(t=>t.color),overview:overview(tracks,128),tracks,missing:[],media,notes,clips,modified:date,opened:date+300000,
    created:date-(i+6)*86400000,bytes:452006+i*99224,favorite:i===1||i===3};
}
export function examples(){return titles.map((_,i)=>example(i));}
function makeSound(ctx,{spb,root,j,seed}){
  const sr=ctx?24000:1500,n=Math.ceil(8*spb*sr);
  const buffer=ctx?.createBuffer(1,n,sr),out=buffer?.getChannelData(0),peaks=new Float32Array(256);
  const freq=440*2**((root+12-69)/12),tau=2*Math.PI;
  let state=74+seed;
  for(let i=0;i<n;i++){
    const t=i/sr,b=t/spb,beat=b%1*spb,half=b%.5*spb;
    const noise=((state=(Math.imul(1664525,state)+1013904223)>>>0)/2147483648)-1;
    let v;
    if(j===0){
      v=.32*Math.sin(tau*(49*beat+2.8*(1-Math.exp(-beat*46))))*Math.exp(-11*beat)
        +noise*(.09*Math.exp(-65*half)+(b%2>=1?.23*Math.exp(-24*beat):0));
    }else if(j===3){
      const f=freq*2**([0,7,12,15,7,12,3,7][Math.floor(b)%8]/12);
      v=.14*(Math.sin(tau*f*beat)+.36*Math.sin(2*tau*f*beat))*Math.exp(-5.4*beat)*(1-Math.exp(-400*beat));
    }else{
      const f=freq*2**([12,7,10,7][Math.floor(b/2)%4]/12);
      v=.11*Math.sin(Math.PI*(b%2)/2)**2*(Math.sin(tau*f*t+.18*Math.sin(32*t))+.23*Math.sin(tau*f*2*t));
    }
    if(out)out[i]=v;
    else {const k=Math.floor(256*i/n);peaks[k]=Math.max(peaks[k],Math.abs(v));}
  }
  return buffer||peaks;
}
export const synthesize=(ctx,h)=>makeSound(ctx,h);
