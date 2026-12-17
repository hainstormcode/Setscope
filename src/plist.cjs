'use strict';
const sax=require('sax');

// Only decode property-list values. Never instantiate archived objects or load DTDs.
function ensure(valid){if(!valid)throw Error('Invalid Logic property list');}
function xml(buf){
  const parser=sax.parser(true,{strictEntities:true}),stack=[];
  let result,count=0;
  parser.onopentag=({name})=>{
    ensure(stack.length<48 && ++count<200000);
    stack.push({name,text:'',value:name==='dict'?Object.create(null):name==='array'?[]:undefined});
  };
  parser.ontext=parser.oncdata=s=>{if(stack.length)stack.at(-1).text+=s;};
  parser.onclosetag=()=>{
    const {name,text,value}=stack.pop(),parent=stack.at(-1);
    if(!parent){ensure(name==='plist');result=value;return;}
    if(name==='key'){parent.key=text;return;}
    const item=name==='string'?text:name==='real'||name==='integer'?Number(text):
      name==='true'?true:name==='false'?false:value;
    if(parent.name==='dict'){ensure(typeof parent.key==='string');parent.value[parent.key]=item;delete parent.key;}
    else if(parent.name==='array')parent.value.push(item);
    else if(parent.name==='plist')parent.value=item;
  };
  parser.write(buf.toString('utf8')).close();
  return result;
}
function binary(b){
  const trailer=b.length-32;
  ensure(trailer>=8);
  const uint=(pos,n)=>n===8?Number(b.readBigUInt64BE(pos)):b.readUIntBE(pos,n);
  const width=b[trailer+6],ref=b[trailer+7],count=uint(trailer+8,8);
  const root=uint(trailer+16,8),table=uint(trailer+24,8);
  ensure([1,2,4,8].includes(width)&&[1,2,4,8].includes(ref)&&count<=200000&&table+width*count<=trailer);
  const cache=new Map(),visiting=new Set();
  let budget=4*b.length;
  function get(id,depth){
    ensure(id<count && depth<48 && !visiting.has(id));
    if(cache.has(id))return cache.get(id);
    visiting.add(id);
    let p=uint(table+id*width,width);
    ensure(p>=8 && p<table);
    const tag=b[p++],kind=tag>>4;
    let n=tag&15,value;
    if(n===15 && kind>=4){
      const length=b[p++];
      ensure(length>=16 && length<=19);
      const bytes=2**(length-16);
      n=uint(p,bytes);p+=bytes;
    }
    const size=kind===13?n*2*ref:kind===10?n*ref:kind===6?n*2:n;
    ensure(p+size<=table || kind<4);
    ensure((budget-=size)>=0);
    if(kind===0)value=tag===9;
    else if(kind===1 && n<=3)value=n===3?Number(b.readBigInt64BE(p)):uint(p,2**n);
    else if(kind===2 && (n===2 || n===3))value=n===2?b.readFloatBE(p):b.readDoubleBE(p);
    else if(kind===5 || kind===7)value=b.toString('utf8',p,p+n);
    else if(kind===6)value=Buffer.from(b.subarray(p,p+size)).swap16().toString('utf16le');
    else if(kind===10 || kind===13){
      ensure(n<=100000);
      const child=i=>get(uint(p+i*ref,ref),depth+1);
      value=kind===10?[]:Object.create(null);
      for(let i=0;i<n;i++){
        if(kind===10)value.push(child(i));
        else{
          const key=child(i);
          ensure(typeof key==='string' && key.length<1024);
          value[key]=child(i+n);
        }
      }
    }
    visiting.delete(id);cache.set(id,value);
    return value;
  }
  return get(root,0);
}
module.exports=buf=>buf.toString('ascii',0,8)==='bplist00'?binary(buf):xml(buf);
