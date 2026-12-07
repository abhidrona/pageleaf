import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {SMTPServer} from 'smtp-server';
import {simpleParser} from 'mailparser';
import {createDeliveryServer,validateEPUB,configFromEnv} from '../server/mail-service.mjs';
const bytes=await readFile(new URL('../examples/Sample_Reading.epub',import.meta.url));
const token='local-integration-test-key-32-characters-minimum';
const attachment=(title='A readable collection')=>({id:randomUUID(),title,epubBase64:bytes.toString('base64')});
const listen=server=>new Promise(r=>server.listen(0,'127.0.0.1',r));
async function fixture(transport){
  const dataDir=await mkdtemp(path.join(tmpdir(),'pagebound-mail-'));
  const config={apiToken:token,sender:'approved-sender@example.com',kindleAddress:'test-reader@kindle.com',dataDir};
  const app=await createDeliveryServer(config,{transport});await listen(app.server);
  return {...app,config,url:`http://127.0.0.1:${app.server.address().port}`,async dispose(){await app.close();await rm(dataDir,{recursive:true,force:true});}};
}
async function call(app,route,{body,auth=token,origin}={}){
  const response=await fetch(app.url+route,{method:body?'POST':'GET',headers:{...(auth?{Authorization:'Bearer '+auth}:{}),...(body?{'Content-Type':'application/json'}:{}),...(origin?{Origin:origin}:{})},body:body?JSON.stringify(body):undefined});
  return {status:response.status,body:await response.json()};
}
test('EPUB travels as an actual MIME attachment through local SMTP; replay and restart do not resend',async()=>{
  const messages=[];
  const smtp=new SMTPServer({authOptional:true,disabledCommands:['AUTH','STARTTLS'],logger:false,onData(stream,session,done){const chunks=[];stream.on('data',c=>chunks.push(c));stream.on('end',()=>{messages.push({envelope:session.envelope,raw:Buffer.concat(chunks)});done();});}});
  await listen(smtp);const dataDir=await mkdtemp(path.join(tmpdir(),'pagebound-smtp-'));
  const config=configFromEnv({DELIVERY_API_TOKEN:token,SENDER_EMAIL:'approved-sender@example.com',KINDLE_EMAIL:'test-reader@kindle.com',SMTP_HOST:'127.0.0.1',SMTP_PORT:String(smtp.server.address().port),SMTP_ALLOW_INSECURE_LOCAL:'true',DELIVERY_DATA_DIR:dataDir});
  let app=await createDeliveryServer(config);await listen(app.server);app.url=`http://127.0.0.1:${app.server.address().port}`;
  try{
    const payload=attachment();const result=await call(app,'/api/deliveries',{body:payload});assert.equal(result.status,200);assert.equal(result.body.status,'submitted');assert.match(result.body.message,/not yet confirmed/);
    assert.equal(messages.length,1);const parsed=await simpleParser(messages[0].raw);
    assert.equal(parsed.to.value[0].address,config.kindleAddress);assert.equal(parsed.from.value[0].address,config.sender);assert.equal(parsed.attachments.length,1);assert.equal(parsed.attachments[0].contentType,'application/epub+zip');assert.match(parsed.attachments[0].filename,/\.epub$/);assert.deepEqual(parsed.attachments[0].content,bytes);
    const replay=await call(app,'/api/deliveries',{body:payload});assert.equal(replay.body.replayed,true);assert.equal(messages.length,1);
    await app.close();app=await createDeliveryServer(config);await listen(app.server);app.url=`http://127.0.0.1:${app.server.address().port}`;
    const afterRestart=await call(app,'/api/deliveries',{body:payload});assert.equal(afterRestart.body.status,'submitted');assert.equal(messages.length,1);
    assert.equal((await call(app,'/api/deliveries/'+payload.id)).body.status,'submitted');
    const conflict=await call(app,'/api/deliveries',{body:{...payload,title:'Changed document'}});assert.equal(conflict.status,409);assert.equal(messages.length,1);
  }finally{await app.close();await new Promise(r=>smtp.close(r));await rm(dataDir,{recursive:true,force:true});}
});
test('delivery requires the token and rejects web origins, recipient overrides and non-EPUB payloads',async()=>{
  let sent=0;const app=await fixture({sendMail:async()=>{sent++;return{accepted:['test-reader@kindle.com']};}});
  try{
    assert.equal((await call(app,'/api/config',{auth:''})).status,401);
    assert.equal((await call(app,'/api/config',{origin:'https://untrusted.example'})).status,403);
    const config=await call(app,'/api/config');assert.equal(config.body.sender,app.config.sender);assert.equal('apiToken' in config.body,false);
    assert.equal((await call(app,'/api/deliveries',{body:{...attachment(),to:'someone@example.com'}})).status,400);
    assert.equal((await call(app,'/api/deliveries',{body:{...attachment(),epubBase64:Buffer.from('not an EPUB').toString('base64')}})).status,400);
    assert.equal((await call(app,'/api/deliveries',{body:attachment('Bad\r\nBcc: another@example.com')})).status,400);
    assert.equal(sent,0);
  }finally{await app.dispose();}
});
test('SMTP rejections and uncertain timeouts have distinct states and never auto-resend the intent',async()=>{
  for(const [code,status] of [['EAUTH','failed'],['ETIMEDOUT','uncertain']]){
    let attempts=0;const app=await fixture({sendMail:async()=>{attempts++;throw Object.assign(new Error('test provider failure'),{code});}});
    try{const payload=attachment();const first=await call(app,'/api/deliveries',{body:payload});assert.equal(first.body.status,status);assert.equal(first.status,502);const second=await call(app,'/api/deliveries',{body:payload});assert.equal(second.body.status,status);assert.equal(second.status,409);assert.equal(attempts,1);}finally{await app.dispose();}
  }
});
test('concurrent requests with the same ID result in one SMTP submission',async()=>{
  let sent=0;const app=await fixture({sendMail:async()=>{sent++;await new Promise(r=>setTimeout(r,20));return {accepted:['test-reader@kindle.com'],messageId:'test'};}});
  try{const payload=attachment();const results=await Promise.all([call(app,'/api/deliveries',{body:payload}),call(app,'/api/deliveries',{body:payload})]);assert.ok(results.some(r=>r.body.status==='submitted'));assert.equal(sent,1);}finally{await app.dispose();}
});
test('SMTP configuration requires TLS except for an explicitly configured local test inbox',()=>{
  assert.throws(()=>configFromEnv({DELIVERY_API_TOKEN:token,SENDER_EMAIL:'sender@example.com',KINDLE_EMAIL:'reader@kindle.com',SMTP_HOST:'smtp.example.com',SMTP_ALLOW_INSECURE_LOCAL:'true'}),/only for a local/);
  const config=configFromEnv({DELIVERY_API_TOKEN:token,SENDER_EMAIL:'sender@example.com',KINDLE_EMAIL:'reader@kindle.com',SMTP_HOST:'smtp.example.com',SMTP_USER:'sender@example.com',SMTP_PASS:'local-test-value'});assert.equal(config.smtp.requireTLS,true);assert.equal(config.smtp.secure,false);
});
test('invalid base64 and tiny buffers fail as validation errors rather than service errors',async()=>{
  for(const b of ['AQ==','invalid','=AAA',''])await assert.rejects(validateEPUB(b),e=>e.status===400);
});
test('an authenticated Kindle address input selects the recipient and becomes part of the immutable retry intent',async()=>{
  const recipients=[];const app=await fixture({sendMail:async message=>{recipients.push(message.to);return {accepted:[message.to],messageId:'input-test'};}});
  try{
    const payload={...attachment(),kindleAddress:'typed-reader@kindle.com'};const result=await call(app,'/api/deliveries',{body:payload});
    assert.equal(result.body.kindleAddress,'typed-reader@kindle.com');assert.deepEqual(recipients,['typed-reader@kindle.com']);
    assert.equal((await call(app,'/api/deliveries',{body:{...payload,kindleAddress:'another@kindle.com'}})).status,409);assert.equal(recipients.length,1);
    for(const kindleAddress of ['reader@example.com','first@kindle.com,second@kindle.com','invalid',''])assert.equal((await call(app,'/api/deliveries',{body:{...attachment(),kindleAddress}})).status,400);
    assert.equal(recipients.length,1);
  }finally{await app.dispose();}
});
test('a mail service can start without a default Kindle address and requires an input on send',async()=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'pagebound-no-default-'));
  const app=await createDeliveryServer({apiToken:token,sender:'sender@example.com',dataDir},{transport:{sendMail:async message=>({accepted:[message.to]})}});await listen(app.server);app.url=`http://127.0.0.1:${app.server.address().port}`;
  try{const info=await call(app,'/api/config');assert.equal(info.body.recipientInput,true);assert.equal(info.body.defaultKindleAddress,'');assert.equal((await call(app,'/api/deliveries',{body:attachment()})).status,400);assert.equal((await call(app,'/api/deliveries',{body:{...attachment(),kindleAddress:'typed@kindle.com'}})).body.status,'submitted');}finally{await app.close();await rm(dataDir,{recursive:true,force:true});}
});
