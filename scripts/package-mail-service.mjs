import {mkdir,cp,readFile,writeFile,mkdtemp,readdir,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import JSZip from 'jszip';
import assert from 'node:assert/strict';
const root=path.resolve(import.meta.dirname,'..'),temp=await mkdtemp(path.join(os.tmpdir(),'pageleaf-mail-release-'));
const source=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
try{
  await mkdir(path.join(temp,'server'));for(const name of ['mail-service.mjs','setup.mjs','.env.example'])await cp(path.join(root,'server',name),path.join(temp,'server',name));
  const manifest={name:'pageleaf-mail-service',version:source.version,private:true,type:'module',engines:{node:'>=22'},scripts:{'setup:mail':'node server/setup.mjs',mail:'node server/mail-service.mjs'},dependencies:{nodemailer:source.dependencies.nodemailer,jszip:source.dependencies.jszip}};
  await writeFile(path.join(temp,'package.json'),JSON.stringify(manifest,null,2)+'\n');
  await cp(path.join(root,'docs/EMAIL_SETUP.md'),path.join(temp,'README.md'));
  execFileSync(process.platform==='win32'?'npm.cmd':'npm',['install','--package-lock-only','--ignore-scripts','--no-audit','--no-fund','--fetch-timeout=20000','--fetch-retries=1'],{cwd:temp,stdio:'pipe'});
  const zip=new JSZip();
  async function add(folder,prefix=''){for(const entry of await readdir(folder,{withFileTypes:true})){if(entry.name==='node_modules')continue;const name=prefix+entry.name;if(entry.isDirectory())await add(path.join(folder,entry.name),name+'/');else zip.file(name,await readFile(path.join(folder,entry.name)));}}
  await add(temp);
  const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'}),check=await JSZip.loadAsync(bytes,{checkCRC32:true});
  assert.ok(check.file('package-lock.json'));assert.ok(check.file('server/mail-service.mjs'));assert.equal(check.file('server/local-config.json'),null);assert.equal(check.file('server/.env'),null);
  const output=path.resolve(process.argv[2]||path.join(root,'..','PageLeaf_Mail_Service.zip'));await mkdir(path.dirname(output),{recursive:true});await writeFile(output,bytes);console.log(JSON.stringify({file:output,bytes:bytes.length,version:source.version,configurationIncluded:false}));
}finally{await rm(temp,{recursive:true,force:true});}
