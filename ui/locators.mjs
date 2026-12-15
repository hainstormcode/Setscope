// Keep original indices when filtering. Separate locators can share a name or a beat.
export function findLocators(locators,query) {
  const words=query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const hits=[];
  locators.forEach((loc,index)=>{
    const label=loc.name || 'Locator '+(index+1);
    const text=label.toLowerCase();
    if(words.every(w=>text.includes(w)))hits.push({index,label,loc});
  });
  return hits;
}

// The library query may also contain a project name, tempo, plug-in, etc.
export function libraryMatches(locators,query) {
  if(!query.trim() || !locators?.length)return null;
  const words=query.trim().split(/\s+/);
  const text=locators.map(l=>l.name).join(' ').toLowerCase();
  const term=words.filter(w=>text.includes(w.toLowerCase())).join(' ');
  if(!term)return null;
  const hits=findLocators(locators,term);
  return hits.length ? {term,hits} : null;
}
