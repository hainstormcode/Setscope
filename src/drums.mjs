// Match whole words, including numbered stems, common abbreviations and CamelCase.
const names=[
  ['kick',/^(?:kicks?|bass drum|kickdrum|bd|kik|kck)$/],
  ['snare',/^(?:snares?|snr|sd|sn|snaredrum)$/],
  ['clap',/^(?:hand ?claps?|claps?)$/],
  ['open hat',/^(?:open ?(?:hi ?)?hats?|open hh|ohh?|hho)$/],
  ['hat',/^(?:(?:closed ?)?(?:hi ?)?hats?|hh|chh?|hhc)$/],
  ['ride',/^(?:rides?|ridebell)$/],
  ['crash',/^(?:crash(?:es)?|cymbals?|splash)$/],
  ['shaker',/^(?:shakers?|tamb(?:ourines?)?|maracas?)$/],
  ['tom',/^(?:toms?|floortom|congas?|bongos?|djembe)$/],
  ['rim',/^(?:rim(?:shots?)?|sticks?|cowbell|woodblock|clave|click)$/],
  ['kit',/^(?:drums?|drum(?:kit|rack|loop|machine|bus|beat|set|groove)s?|kit|drm|breakbeats?|beatbox|percs?|percussion)$/]
];
export function drumType(name){
  for(const raw of [name,name.replace(/([a-z])([A-Z])/g,'$1 $2')]){
    const words=raw.toLowerCase().replace(/[^a-z]+/g,' ').trim().split(' ');
    for(const [kind,pattern] of names){
      if(words.some((word,i)=>pattern.test(word)||pattern.test(words.slice(i,i+2).join(' '))||pattern.test(words.slice(i,i+3).join(' '))))return kind;
    }
  }
  return null;
}
export function drumVoice(kind,key){
  if(kind!=='kit')return kind;
  if([35,36].includes(key))return 'kick';
  if([38,40].includes(key))return 'snare';
  if(key===39)return 'clap';
  if([42,44].includes(key))return 'hat';
  if(key===46)return 'open hat';
  if([49,52,55,57].includes(key))return 'crash';
  if([51,53,59].includes(key))return 'ride';
  if([41,43,45,47,48,50,60,61,62,63,64].includes(key))return 'tom';
  if([54,69,70,82].includes(key))return 'shaker';
  if([37,56,75,76,77].includes(key))return 'rim';
  return ['kick','rim','snare','clap','snare','tom','hat','tom','hat','tom','open hat','tom'][key%12];
}
