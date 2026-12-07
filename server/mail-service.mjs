import {createServer} from 'node:http';
import {createHash,timingSafeEqual} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,readdir} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import nodemailer from 'nodemailer';
import JSZip from 'jszip';

export const MAX_EPUB_BYTES=20*1024*1024;
const MAX_ENTRY_UNPACKED=32*1024*1024;
const MAX_TOTAL_UNPACKED=64*1024*1024;
const fail=(status,message,extra={})=>Object.assign(new Error(message),{status,extra});
const email=/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/;
export function kindleDestination(value){
  if(typeof value!=='string'||!value.trim()||!(/^[A-Za-z0-9._%+-]+@(?:free\.)?kindle\.com$/i.test(value.trim())))throw fail(400,'Enter a valid @kindle.com destination.');
  return value.trim();
}
export function validateConfig(c){
  if(typeof c.apiToken!=='string'||c.apiToken.length<32||/[\r\n]/.test(c.apiToken))throw Error('Set DELIVERY_API_TOKEN to a random value of at least 32 characters.');
  if(!email.test(c.sender||'')||/[\r\n]/.test(c.sender||''))throw Error('Configure a plain sender email.');
  if(c.kindleAddress)kindleDestination(c.kindleAddress);
  if(!c.dataDir)throw Error('A private delivery data directory is required.');
  return c;
}
export function configFromEnv(env=process.env){
  const smtpPort=Number(env.SMTP_PORT||587),allowLocal=env.SMTP_ALLOW_INSECURE_LOCAL==='true';
  const host=env.SMTP_HOST||'',loopback=['127.0.0.1','localhost','::1'].includes(host);
  if(!host||!Number.isInteger(smtpPort)||smtpPort<1||smtpPort>65535)throw Error('Set SMTP_HOST and a valid SMTP_PORT.');
  if(allowLocal&&!loopback)throw Error('Unencrypted SMTP is allowed only for a local test inbox.');
  if(!allowLocal&&(!env.SMTP_USER||!env.SMTP_PASS))throw Error('Set SMTP_USER and SMTP_PASS in the service environment.');
  return validateConfig({apiToken:env.DELIVERY_API_TOKEN,sender:env.SENDER_EMAIL,kindleAddress:env.KINDLE_EMAIL,dataDir:path.resolve(env.DELIVERY_DATA_DIR||'server/data'),listenHost:env.LISTEN_HOST||'127.0.0.1',listenPort:Number(env.LISTEN_PORT||8931),smtp:{host,port:smtpPort,secure:smtpPort===465,requireTLS:!allowLocal,ignoreTLS:allowLocal,tls:allowLocal?undefined:{minVersion:'TLSv1.2',rejectUnauthorized:true},auth:allowLocal&&!env.SMTP_USER?undefined:{user:env.SMTP_USER,pass:env.SMTP_PASS},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:30000,logger:false,debug:false}});
}
function isSafeZipPath(name){
  if(!name||typeof name!=='string')return false;
  if(name.startsWith('/')||name.includes('\\')||/[\x00-\x1f\x7f]/.test(name)||/^[A-Za-z]:/.test(name))return false;
  if(name.split('/').includes('..'))return false;
  return true;
}
function readBoundedEntry(entry,maxEntryBytes,budget){
  return new Promise((resolve,reject)=>{
    let entrySize=0,settled=false;
    const chunks=[];
    const stream=entry.nodeStream('nodebuffer');
    const abort=err=>{
      if(settled)return;
      settled=true;
      try{stream.pause();}catch{}
      reject(err);
    };
    stream.on('data',chunk=>{
      if(settled)return;
      entrySize+=chunk.length;
      budget.total+=chunk.length;
      if(entrySize>maxEntryBytes||budget.total>MAX_TOTAL_UNPACKED){
        abort(fail(400,'The expanded EPUB exceeds the service limit.'));
        return;
      }
      if(budget.collect)chunks.push(chunk);
    });
    stream.on('error',()=>abort(fail(400,'The EPUB ZIP checksum or compression stream is invalid.')));
    stream.on('end',()=>{
      if(settled)return;
      settled=true;
      resolve(budget.collect?Buffer.concat(chunks):null);
    });
  });
}
export async function validateEPUB(base64){
  if(typeof base64!=='string'||base64.length>Math.ceil(MAX_EPUB_BYTES/3)*4||!base64.length||base64.length%4||/[^A-Za-z0-9+/=]/.test(base64))throw fail(400,'Provide a valid EPUB attachment under 20 MiB.');
  const bytes=Buffer.from(base64,'base64');
  if(bytes.length<4||bytes.length>MAX_EPUB_BYTES||bytes.toString('base64')!==base64||bytes.readUInt32LE(0)!==0x04034b50)throw fail(400,'The attachment is not a supported EPUB ZIP.');
  let zip;try{zip=await JSZip.loadAsync(bytes,{checkCRC32:true});}catch{throw fail(400,'The EPUB ZIP could not be read.');}
  const entries=Object.values(zip.files);let declaredUnpacked=0;
  if(entries.length>5000)throw fail(400,'The EPUB contains too many entries.');
  for(const entry of entries){
    const name=entry.unsafeOriginalName||entry.name;
    if(!isSafeZipPath(name))throw fail(400,'The EPUB contains an invalid path.');
    const size=entry._data?.uncompressedSize;
    if(typeof size==='number'&&Number.isFinite(size)){
      if(size<0||size>MAX_ENTRY_UNPACKED)throw fail(400,'The expanded EPUB exceeds the service limit.');
      declaredUnpacked+=size;
      if(declaredUnpacked>MAX_TOTAL_UNPACKED)throw fail(400,'The expanded EPUB exceeds the service limit.');
    }
  }
  const mime=zip.file('mimetype'),container=zip.file('META-INF/container.xml');
  if(!mime||!container)throw fail(400,'The attachment is not an EPUB publication.');
  // Stream-bound actual decompressed bytes and verify CRC32 for every entry (defends against forged ZIP headers / zip bombs).
  const budget={total:0,collect:false};
  let mimeText='',containerText='';
  for(const entry of entries){
    if(entry.dir)continue;
    if(entry===mime){
      budget.collect=true;
      const buf=await readBoundedEntry(entry,64,budget);
      budget.collect=false;
      mimeText=buf.toString('utf8');
    }else if(entry===container){
      budget.collect=true;
      const buf=await readBoundedEntry(entry,64*1024,budget);
      budget.collect=false;
      containerText=buf.toString('utf8');
    }else{
      await readBoundedEntry(entry,MAX_ENTRY_UNPACKED,budget);
    }
  }
  if(mimeText!=='application/epub+zip')throw fail(400,'The attachment is not an EPUB publication.');
  const rootfile=/full-path\s*=\s*["']([^"']+)["']/.exec(containerText)?.[1];
  if(!rootfile||!isSafeZipPath(rootfile)||!zip.file(rootfile)||!rootfile.endsWith('.opf'))throw fail(400,'The EPUB package document is missing.');
  return bytes;
}
function tokenDigest(value){return createHash('sha256').update(String(value||'')).digest();}
function authorized(request,token){
  return timingSafeEqual(tokenDigest(request.headers.authorization||''),tokenDigest('Bearer '+token));
}
function allowedHost(hostHeader,listenHost){
  const localBind=!listenHost||['127.0.0.1','localhost','::1'].includes(listenHost);
  if(!localBind)return true;
  if(!hostHeader)return false;
  try{
    const u=new URL('http://'+hostHeader);
    return ['127.0.0.1','localhost','[::1]'].includes(u.hostname);
  }catch{return false;}
}
function allowedOrigin(origin){if(!origin)return true;try{const u=new URL(origin);return ['chrome-extension:','moz-extension:'].includes(u.protocol)||(['http:','https:'].includes(u.protocol)&&['localhost','127.0.0.1','[::1]'].includes(u.hostname));}catch{return false;}}
function safeAttachmentName(title){
  const cleaned=String(title||'document').replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'-').replace(/^[.\s-]+/,'').slice(0,120).trim();
  return (cleaned||'document')+'.epub';
}
function respond(response,status,body){response.writeHead(status,{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','cross-origin-resource-policy':'same-site'});response.end(JSON.stringify(body));}
async function jsonBody(request){
  if((request.headers['content-type']||'').split(';')[0].trim().toLowerCase()!=='application/json')throw fail(415,'Send application/json.');
  const chunks=[];let size=0;
  for await(const chunk of request){size+=chunk.length;if(size>29*1024*1024)throw fail(413,'The request is too large.');chunks.push(chunk);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw fail(400,'The request JSON is invalid.');}
}
export async function createDeliveryServer(config,{transport}={}){
  validateConfig(config);await mkdir(config.dataDir,{recursive:true,mode:0o700});
  const mailer=transport||nodemailer.createTransport(config.smtp),recent=[],authFailures=[];
  for(const name of await readdir(config.dataDir)){if(!/^[a-zA-Z0-9-]{16,80}\.json$/.test(name))continue;try{const job=JSON.parse(await readFile(path.join(config.dataDir,name),'utf8'));if(job.createdAt>Date.now()-3600000)recent.push(job.createdAt);}catch{}}
  const active=new Set();
  async function readJob(id){try{return JSON.parse(await readFile(path.join(config.dataDir,id+'.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw fail(503,'The saved submission cannot be read. Check the service before retrying.');}}
  async function update(job){const file=path.join(config.dataDir,job.id+'.json'),temp=file+'.tmp';await writeFile(temp,JSON.stringify(job),{mode:0o600});await rename(temp,file);}
  const server=createServer(async(request,response)=>{
    if(!allowedHost(request.headers.host,config.listenHost)){respond(response,403,{error:'Invalid Host header.'});return;}
    const origin=request.headers.origin;
    if(!allowedOrigin(origin)){respond(response,403,{error:'This browser origin is not permitted.'});return;}
    if(origin){response.setHeader('access-control-allow-origin',origin);response.setHeader('vary','Origin');}
    response.setHeader('access-control-allow-headers','Authorization, Content-Type');response.setHeader('access-control-allow-methods','GET, POST, OPTIONS');
    if(request.method==='OPTIONS'){response.writeHead(204);response.end();return;}
    while(authFailures.length&&authFailures[0]<Date.now()-60000)authFailures.shift();
    if(authFailures.length>=30){respond(response,429,{error:'Too many invalid authentication attempts. Try again shortly.'});return;}
    if(!authorized(request,config.apiToken)){authFailures.push(Date.now());respond(response,401,{error:'The delivery API key is invalid.'});return;}
    try{
      const url=new URL(request.url,'http://localhost');
      if(url.pathname==='/api/config'&&request.method==='GET'){respond(response,200,{sender:config.sender,kindleAddress:config.kindleAddress||'',defaultKindleAddress:config.kindleAddress||'',recipientInput:true,maxBytes:MAX_EPUB_BYTES});return;}
      const statusID=/^\/api\/deliveries\/([a-zA-Z0-9-]{16,80})$/.exec(url.pathname)?.[1];
      if(statusID&&request.method==='GET'){const job=await readJob(statusID);if(!job)throw fail(404,'No saved submission was found.');const {hash,...visible}=job;respond(response,200,visible);return;}
      if(url.pathname!=='/api/deliveries'||request.method!=='POST')throw fail(404,'Endpoint not found.');
      const input=await jsonBody(request);
      if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['id','title','epubBase64','kindleAddress'].includes(k)))throw fail(400,'Only an ID, title, Kindle address and EPUB attachment are accepted.');
      if(!/^[a-zA-Z0-9-]{16,80}$/.test(input.id||'')||typeof input.title!=='string'||!input.title.trim()||input.title.length>300||/[\r\n\x00-\x1f]/.test(input.title))throw fail(400,'Provide a valid submission ID and title.');
      const destination=kindleDestination(input.kindleAddress===undefined?config.kindleAddress:input.kindleAddress);
      const bytes=await validateEPUB(input.epubBase64),hash=createHash('sha256').update(config.sender+'\n'+destination+'\n'+input.title+'\n').update(bytes).digest('hex');
      const existing=await readJob(input.id);
      if(existing){
        if(existing.hash!==hash)throw fail(409,'This submission ID belongs to a different document.');
        const {hash:_,...visible}=existing;respond(response,existing.status==='submitted'?200:409,{...visible,replayed:true});return;
      }
      if(active.has(input.id))throw fail(409,'This submission is already being processed.');
      while(recent.length&&recent[0]<Date.now()-3600000)recent.shift();
      if(recent.length>=20)throw fail(429,'The personal delivery limit is 20 submissions per hour.');
      const job={id:input.id,hash,title:input.title,sender:config.sender,kindleAddress:destination,status:'submitting',createdAt:Date.now(),message:'Submission started. If interrupted, check your sender account before sending another copy.'};
      active.add(job.id);
      try{
        try{await writeFile(path.join(config.dataDir,job.id+'.json'),JSON.stringify(job),{flag:'wx',mode:0o600});}catch(e){if(e.code==='EEXIST')throw fail(409,'This submission is already recorded. Check its status.');throw e;}
        recent.push(job.createdAt);
        try{
          const filename=safeAttachmentName(input.title);
          const result=await mailer.sendMail({from:{name:'PageLeaf',address:config.sender},to:destination,subject:input.title,text:'Your reading document is attached as an EPUB.',attachments:[{filename,content:bytes,contentType:'application/epub+zip',contentDisposition:'attachment'}],disableFileAccess:true,disableUrlAccess:true});
          if(!result.accepted?.some(a=>String(a).toLowerCase()===destination.toLowerCase()))throw Object.assign(new Error('Recipient rejected'),{code:'EENVELOPE'});
          job.status='submitted';job.messageId=result.messageId;job.message='Accepted by the email provider. Amazon conversion and delivery to your Kindle are not yet confirmed.';
        }catch(error){
          const definite=['EAUTH','EENVELOPE','EDNS','ECONNECTION','ETLS'].includes(error.code);
          job.status=definite?'failed':'uncertain';job.errorCode=error.code||'SMTP_ERROR';job.message=definite?'The email provider did not accept the message. Check SMTP settings or the recipient before starting a new submission.':'The provider response was interrupted. Check your sender account before starting another submission; a copy may have been accepted.';
        }
        job.updatedAt=Date.now();
        try{await update(job);}catch{throw fail(503,'Submission status could not be saved. Check your sender account before sending another copy.',{id:job.id,status:'uncertain'});}
        const {hash:_,...visible}=job;respond(response,job.status==='submitted'?200:502,visible);
      }finally{active.delete(job.id);}
    }catch(error){if(!response.headersSent)respond(response,error.status||500,{error:error.status?error.message:'The delivery service could not process the request.',...error.extra});}
  });
  server.requestTimeout=45000;server.headersTimeout=15000;
  return {server,close:()=>{mailer.close?.();return new Promise(r=>server.close(r));}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{process.loadEnvFile('server/.env');}catch(error){if(error.code!=='ENOENT')throw error;}
  try{let saved={};try{saved=JSON.parse(await readFile('server/local-config.json','utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}const config=configFromEnv({...saved,...process.env});const {server}=await createDeliveryServer(config);server.listen(config.listenPort,config.listenHost,()=>{console.log(`PageLeaf delivery service listening on ${config.listenHost}:${config.listenPort}. Configure the extension using your delivery API key.`);});}catch(error){console.error(error.message);process.exitCode=1;}
}
