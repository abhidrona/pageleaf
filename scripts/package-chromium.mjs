import {readdir,readFile,writeFile,mkdtemp,rm,mkdir} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

const project=path.resolve(import.meta.dirname,'..');
const extension=path.join(project,'extension');
const output=path.resolve(process.argv[2]||path.join(project,'..','PageLeaf_Chromium.zip'));
const zip=new JSZip();
async function collect(dir,prefix=''){
  for(const item of await readdir(dir,{withFileTypes:true})){
    const name=prefix+item.name;
    if(item.isDirectory())await collect(path.join(dir,item.name),name+'/');
    else if(item.isFile())zip.file(name,await readFile(path.join(dir,item.name)));
  }
}
await collect(extension);
zip.file('INSTALL.txt',`PAGELEAF FOR CHROMIUM — INSTALLATION

1. Extract this ZIP into a permanent folder named PageLeaf_Chromium.
2. Open chrome://extensions (Chrome/Brave) or edge://extensions (Edge).
3. Turn on Developer mode.
4. Click Load unpacked.
5. Select the extracted PageLeaf_Chromium folder.

IMPORTANT: Open that folder first in Finder/File Explorer. You must see
manifest.json directly inside it, next to app.html, popup.html and vendor/.
Select that folder, not the ZIP and not its parent directory.

Pin PageLeaf in the Extensions menu, then click it (or press Cmd/Ctrl+Shift+K)
to download immediately or open the reading queue.
There is no npm installation or build step for the extension itself.
For email sending, set up the separate PageLeaf_Mail_Service download
outside this extension folder; see its README.

If you downloaded the full source archive instead, select its
pageleaf-extension/extension folder. The firefox-extension folder is for Firefox.

To update an existing unpacked installation, replace its files and click
Reload on its existing card. Uninstalling can delete local saved articles.
`);
const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
const checked=await JSZip.loadAsync(bytes,{checkCRC32:true});
assert.ok(checked.file('manifest.json'),'ZIP must have a manifest at its root');
const manifest=JSON.parse(await checked.file('manifest.json').async('string'));
assert.equal(manifest.manifest_version,3);
assert.ok(!manifest.browser_specific_settings,'Chromium build must not contain Firefox metadata');
for(const target of [manifest.action.default_popup,manifest.options_ui.page,manifest.background?.service_worker].filter(Boolean))assert.ok(checked.file(target),`Missing manifest target ${target}`);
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
// Check the exact archive after extraction, the way Load unpacked reads it.
const temp=await mkdtemp(path.join(os.tmpdir(),'pageleaf-package-'));
try{
  for(const entry of entries){const target=path.join(temp,entry.name);const {mkdir}=await import('node:fs/promises');await mkdir(path.dirname(target),{recursive:true});await writeFile(target,await entry.async('nodebuffer'));}
  assert.equal(JSON.parse(await readFile(path.join(temp,'manifest.json'),'utf8')).version,manifest.version);
  assert.ok((await readFile(path.join(temp,manifest.action.default_popup))).length);
}finally{await rm(temp,{recursive:true,force:true});}
await mkdir(path.dirname(output),{recursive:true});
await writeFile(output,bytes);
console.log(JSON.stringify({file:output,version:manifest.version,bytes:bytes.length,files:entries.length,rootManifest:true,crcAndReferences:'passed'}));
