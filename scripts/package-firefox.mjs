import {readdir,readFile,writeFile,mkdtemp,rm,mkdir} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

const project=path.resolve(import.meta.dirname,'..');
const extension=path.join(project,'firefox-extension');
const output=path.resolve(process.argv[2]||path.join(project,'..','PageLeaf_Firefox.zip'));
const zip=new JSZip();
async function collect(dir,prefix=''){
  for(const item of await readdir(dir,{withFileTypes:true})){
    const name=prefix+item.name;
    if(item.isDirectory())await collect(path.join(dir,item.name),name+'/');
    else if(item.isFile())zip.file(name,await readFile(path.join(dir,item.name)));
  }
}
await collect(extension);
zip.file('INSTALL.txt',`PAGELEAF FOR FIREFOX (v128+) — INSTALLATION

1. Extract this ZIP into a folder named PageLeaf_Firefox.
2. Open about:debugging#/runtime/this-firefox in Firefox.
3. Click Load Temporary Add-on…
4. Select manifest.json inside the extracted PageLeaf_Firefox folder.

Note: Temporary Firefox add-ons unload when Firefox restarts, which can clear
IndexedDB queue data. Export any EPUBs you want to keep. Permanent installation
in release Firefox requires signing through Mozilla AMO.
`);
const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
const checked=await JSZip.loadAsync(bytes,{checkCRC32:true});
assert.ok(checked.file('manifest.json'),'ZIP must have a manifest at its root');
const manifest=JSON.parse(await checked.file('manifest.json').async('string'));
assert.equal(manifest.manifest_version,3);
assert.ok(manifest.browser_specific_settings?.gecko?.id,'Firefox build must declare gecko id');
assert.ok(Array.isArray(manifest.background?.scripts)&&manifest.background.scripts.length,'Firefox build must use background.scripts');
for(const target of [manifest.action.default_popup,manifest.options_ui.page,...manifest.background.scripts])assert.ok(checked.file(target),`Missing manifest target ${target}`);
const entries=Object.values(checked.files).filter(f=>!f.dir);
for(const entry of entries){
  if(entry.name.endsWith('.html')){
    const html=await entry.async('string');
    const refs=[...html.matchAll(/(?:src|href)="([^"#]+)"/g)].map(m=>m[1]).filter(v=>!/^https?:|^data:/.test(v));
    for(const ref of refs)assert.ok(checked.file(path.posix.normalize(path.posix.join(path.posix.dirname(entry.name),ref))),`Missing HTML reference: ${entry.name} -> ${ref}`);
  }
  if(entry.name.endsWith('.js')&&!entry.name.startsWith('vendor/')){
    const js=await entry.async('string');
    for(const m of js.matchAll(/from\s+['"](\.\/[^'"]+)['"]/g))assert.ok(checked.file(path.posix.normalize(path.posix.join(path.posix.dirname(entry.name),m[1]))),`Missing module: ${entry.name} -> ${m[1]}`);
  }
}
const temp=await mkdtemp(path.join(os.tmpdir(),'pageleaf-firefox-package-'));
try{
  for(const entry of entries){const target=path.join(temp,entry.name);await mkdir(path.dirname(target),{recursive:true});await writeFile(target,await entry.async('nodebuffer'));}
  assert.equal(JSON.parse(await readFile(path.join(temp,'manifest.json'),'utf8')).version,manifest.version);
}finally{await rm(temp,{recursive:true,force:true});}
await mkdir(path.dirname(output),{recursive:true});
await writeFile(output,bytes);
console.log(JSON.stringify({file:output,version:manifest.version,bytes:bytes.length,files:entries.length,rootManifest:true,crcAndReferences:'passed'}));
