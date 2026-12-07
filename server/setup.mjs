import {createInterface} from 'node:readline/promises';
import {stdin,stdout} from 'node:process';
import {randomBytes} from 'node:crypto';
import {writeFile,mkdir} from 'node:fs/promises';
import {configFromEnv} from './mail-service.mjs';
const rl=createInterface({input:stdin,output:stdout});
try{
  console.log('Configure your own approved sender. Credentials stay in server/local-config.json on this computer.');
  const sender=(await rl.question('Sender email address: ')).trim();
  const kindle=(await rl.question('Default Kindle email (optional; you can enter it in the app): ')).trim();
  const host=(await rl.question('SMTP host [smtp.gmail.com]: ')).trim()||'smtp.gmail.com';
  const port=(await rl.question('SMTP port [587]: ')).trim()||'587';
  const user=(await rl.question(`SMTP login [${sender}]: `)).trim()||sender;
  console.log('Enter the SMTP app password locally. Input is hidden when supported by this terminal.');
  let pass;
  if(stdin.isTTY){
    // readline's output writer can suppress input echo while retaining input handling.
    stdout.write('SMTP app password: ');const previous=rl._writeToOutput;rl._writeToOutput=()=>{};
    try{pass=await rl.question('');}finally{rl._writeToOutput=previous;stdout.write('\n');}
  }else pass=await rl.question('SMTP app password: ');
  const token=randomBytes(32).toString('hex');
  const config={SMTP_HOST:host,SMTP_PORT:port,SMTP_USER:user,SMTP_PASS:host==='smtp.gmail.com'?pass.replace(/\s/g,''):pass.trim(),SENDER_EMAIL:sender,KINDLE_EMAIL:kindle,DELIVERY_API_TOKEN:token,LISTEN_HOST:'127.0.0.1',LISTEN_PORT:'8931',DELIVERY_DATA_DIR:'server/data'};
  configFromEnv(config);
  await mkdir('server',{recursive:true});
  await writeFile('server/local-config.json',JSON.stringify(config,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log('\nSaved. Start with: npm run mail');
  console.log('In PageLeaf → Kindle email setup:');console.log('Delivery service: http://127.0.0.1:8931');console.log('Delivery API key: '+token);
  console.log('Approve '+sender+' in Amazon’s Approved Personal Document Email List before sending.');
}catch(error){console.error(error.code==='EEXIST'?'server/local-config.json already exists. Edit that file locally or move it aside before configuring again.':error.message);process.exitCode=1;}finally{rl.close();}
