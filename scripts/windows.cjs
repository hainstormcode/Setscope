'use strict';
// Build-time icon and version resources for the unpacked Electron runtime.
const fs=require('node:fs');
const pe=require('pe-library'),re=require('resedit');
const [source,icon,destination]=process.argv.slice(2);
const original=fs.readFileSync(source);
const exe=pe.NtExecutable.from(original,{ignoreCert:true});
const resources=pe.NtExecutableResource.from(exe);
const iconFile=re.Data.IconFile.from(fs.readFileSync(icon));
const group=resources.entries.find(e=>e.type===14);
if(!group)throw Error('Missing application icon group');
re.Resource.IconGroupEntry.replaceIconsForResource(resources.entries,group.id,group.lang,iconFile.icons.map(i=>i.data));
const version=re.Resource.VersionInfo.fromEntries(resources.entries)[0];
const digits=require('../package.json').version.split('.').map(Number);
for(const lang of version.getAllLanguagesForStringValues()){
  version.setFileVersion(...digits,0,lang.lang);
  version.setProductVersion(...digits,0,lang.lang);
  version.setStringValues(lang,{FileDescription:'Setscope',ProductName:'Setscope',InternalName:'Setscope',
    OriginalFilename:'Setscope.exe',CompanyName:'Setscope'});
}
version.outputToResourceEntries(resources.entries);
resources.outputResource(exe);
const result=Buffer.from(exe.generate());
const verified=pe.NtExecutableResource.from(pe.NtExecutable.from(result));
const v=re.Resource.VersionInfo.fromEntries(verified.entries)[0];
if(v.getStringValues(v.getAllLanguagesForStringValues()[0]).ProductName!=='Setscope')throw Error('Invalid product name');
fs.writeFileSync(destination,result,{flag:'wx'});
