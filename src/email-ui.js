import {getSetting,putSetting,allDeliveries,putDelivery} from './db.js';
import {serviceURL,servicePermission,deliveryRequest,encodeAttachment,kindleEmail} from './delivery.js';
const $=s=>document.querySelector(s);
export async function initDelivery({engine,setBusy,setStatus,getOptions,showWarnings}){
  let config=await getSetting('kindle-delivery');
  const recipient=$('#kindle-email'),savedAddress=await getSetting('kindle-address');
  recipient.value=savedAddress!==undefined?savedAddress:(config?.kindleAddress||'');
  const labels={submitted:'Accepted by email provider',submitting:'Submission started — check status',failed:'Not accepted',uncertain:'Provider outcome uncertain',unconfirmed:'Response not confirmed'};
  function summary(){
    $('#email-summary').textContent=config?`EPUB email: ${config.sender} → ${recipient.value.trim()||'enter your Kindle email address above'}`:'Enter your Kindle email address above and set up an approved sender.';
  }
  recipient.addEventListener('input',()=>{recipient.setCustomValidity('');summary();});
  recipient.addEventListener('change',async()=>{
    try{const value=recipient.value.trim()?kindleEmail(recipient.value):'';recipient.value=value;recipient.setCustomValidity('');await putSetting('kindle-address',value);$('#kindle-address-status').textContent=value?'Saved on this browser. Used for article and collection emails.':'Enter an address when you want to email an EPUB.';}catch(error){recipient.setCustomValidity(error.message);$('#kindle-address-status').textContent=error.message;}
    summary();
  });
  function setup(){
    $('#delivery-url').value=config?.url||'http://127.0.0.1:8931';$('#delivery-token').value=config?.token||'';$('#sender-approved').checked=!!config?.approved;
    $('#email-setup-status').textContent=config?`Saved sender: ${config.sender}. Enter the destination in the Kindle email field in the reading queue.`:'Run the included mail-service setup on your computer, then enter its address and API key here.';
    $('#email-settings').showModal();
  }
  $('#email-setup').addEventListener('click',setup);$('#email-setup-inline').addEventListener('click',setup);
  $('#close-email-settings').addEventListener('click',()=>$('#email-settings').close());
  $('#email-settings-form').addEventListener('submit',async event=>{
    event.preventDefault();const button=$('#save-email-settings');button.disabled=true;
    try{
      const url=serviceURL($('#delivery-url').value),token=$('#delivery-token').value.trim();
      const api=globalThis.browser||globalThis.chrome;
      if(api?.permissions?.request){const allowed=await api.permissions.request({origins:[servicePermission(url)]});if(!allowed)throw new Error('Access to the delivery service was not granted.');}
      const next={url,token,approved:$('#sender-approved').checked};
      const service=await deliveryRequest(next,'/api/config');
      if(!service.sender||service.recipientInput!==true)throw new Error('Update the mail service to version 0.6 or newer to use the Kindle email address field.');
      if(!next.approved)throw new Error(`Approve ${service.sender} in Amazon’s Personal Document Settings, then check the approval box.`);
      config={...next,sender:service.sender,kindleAddress:service.defaultKindleAddress||'',maxBytes:service.maxBytes};
      if(!recipient.value.trim()&&service.defaultKindleAddress){recipient.value=kindleEmail(service.defaultKindleAddress);await putSetting('kindle-address',recipient.value);}
      await putSetting('kindle-delivery',config);summary();$('#email-setup-status').textContent=`Connected sender: ${config.sender}. SMTP credentials remain in your mail service.`;
      $('#email-settings').close();setStatus('Kindle email setup saved. Choose Send EPUB to Kindle when you are ready.');
    }catch(error){$('#email-setup-status').textContent=error.message;}finally{button.disabled=false;}
  });
  async function checkedConfig(record){
    if(!config?.approved)throw new Error('Complete Kindle email setup first.');
    if(record&&record.serviceURL!==config.url)throw new Error('This submission belongs to another delivery service. Restore that service in setup to check it.');
    const service=await deliveryRequest(config,'/api/config');
    if(service.recipientInput!==true)throw new Error('Update the mail service to version 0.6 or newer to use the Kindle email address field.');
    if(service.sender!==config.sender||(record&&record.sender!==service.sender))throw new Error('The service sender changed. Review and save email setup again before sending.');
    return service;
  }
  async function applyResult(record,result){
    record.status=result.status||'unconfirmed';record.message=result.message||result.error||'No confirmed submission result.';record.updatedAt=Date.now();record.messageId=result.messageId;
    if(['submitted','failed'].includes(record.status))delete record.epubBase64;
    await putDelivery(record);await history();setStatus(record.message);
  }
  async function submit(record){
    try{
      await checkedConfig(record);
      const result=await deliveryRequest(config,'/api/deliveries',{method:'POST',body:{id:record.id,title:record.title,epubBase64:record.epubBase64,kindleAddress:record.kindleAddress}});
      await applyResult(record,result);
    }catch(error){record.status='unconfirmed';record.message=`${error.message} Check status or retry this same submission; do not start a new copy until the outcome is clear.`;record.updatedAt=Date.now();await putDelivery(record);await history();setStatus(record.message);}
  }
  async function history(){
    const records=(await allDeliveries()).sort((a,b)=>b.createdAt-a.createdAt).slice(0,20),list=$('#email-history');list.replaceChildren();$('#email-history-section').hidden=!records.length;
    for(const record of records){
      const row=document.createElement('li'),title=document.createElement('strong'),meta=document.createElement('span'),message=document.createElement('p');
      title.textContent=record.title;meta.textContent=`${labels[record.status]||record.status} · To: ${record.kindleAddress} · ${new Date(record.createdAt).toLocaleString()}`;message.textContent=record.message||'';row.append(title,meta,message);
      if(['unconfirmed','submitting','uncertain'].includes(record.status)){
        const check=document.createElement('button');check.className='secondary';check.textContent='Check status';check.addEventListener('click',async()=>{check.disabled=true;try{await checkedConfig(record);await applyResult(record,await deliveryRequest(config,'/api/deliveries/'+record.id));}catch(error){setStatus(error.message);}finally{check.disabled=false;}});row.append(check);
      }
      if(record.status==='unconfirmed'&&record.epubBase64){
        const retry=document.createElement('button');retry.className='secondary';retry.textContent='Retry same submission';retry.addEventListener('click',async()=>{setBusy(true);retry.disabled=true;try{await submit(record);}finally{setBusy(false);retry.disabled=false;}});row.append(retry);
      }
      list.append(row);
    }
  }
  async function send(items,title){
    let destination;
    try{destination=kindleEmail(recipient.value);recipient.setCustomValidity('');}catch(error){recipient.setCustomValidity(error.message);recipient.focus();recipient.reportValidity();$('#kindle-address-status').textContent=error.message;return;}
    if(!config?.approved){setup();return;}
    setBusy(true);setStatus('Preparing an EPUB for your Kindle email…');
    try{
      await putSetting('kindle-address',destination);
      const service=await checkedConfig();
      const artifact=await engine.makeEPUB(items,{...getOptions(),title});
      if(artifact.bytes.length>Math.min(service.maxBytes||20*1024*1024,20*1024*1024))throw new Error('This EPUB exceeds the 20 MiB email limit. Choose fewer articles or exclude images.');
      showWarnings([...new Set([...items.flatMap(a=>a.warnings||[]),...artifact.warnings])]);
      if(artifact.warnings.length&&!confirm('The EPUB has formatting or missing-image warnings. Review them in the app. Send this version anyway?'))return;
      const record={id:crypto.randomUUID(),title:artifact.title,epubBase64:encodeAttachment(artifact.bytes),serviceURL:config.url,kindleAddress:destination,sender:config.sender,status:'unconfirmed',createdAt:Date.now(),message:'Prepared for submission.'};
      await putDelivery(record);setStatus(`Submitting EPUB from ${config.sender} to ${destination}…`);await submit(record);
    }catch(error){setStatus(`Email not started: ${error.message}`);}finally{setBusy(false);}
  }
  summary();await history();return {send};
}
