import {readdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import assert from 'node:assert/strict';
const root=path.resolve(import.meta.dirname,'..'),zip=new JSZip();
async function collect(folder,prefix=''){
  for(const entry of await readdir(folder,{withFileTypes:true})){
    const name=prefix+entry.name;
    if(['node_modules','test-output','.git','data'].includes(entry.name)||entry.name==='local-config.json'||(entry.name.startsWith('.env')&&entry.name!=='.env.example')||entry.name.endsWith('.zip'))continue;
    if(entry.isDirectory())await collect(path.join(folder,entry.name),name+'/');
    else if(entry.isFile())zip.file('PageLeaf/'+name,await readFile(path.join(folder,entry.name)));
  }
}
await collect(root);const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'}),check=await JSZip.loadAsync(bytes,{checkCRC32:true});
assert.ok(check.file('PageLeaf/extension/manifest.json'));assert.ok(check.file('PageLeaf/server/mail-service.mjs'));assert.ok(check.file('PageLeaf/docs/EMAIL_SETUP.md'));
for(const name of Object.keys(check.files))assert.ok(!/(?:^|\/)(?:local-config\.json|\.env|data)(?:\/|$)/.test(name),'Private runtime files must not be included');
const output=path.join(root,'..','PageLeaf_Source.zip');await writeFile(output,bytes);console.log(JSON.stringify({file:output,bytes:bytes.length,version:JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version}));
