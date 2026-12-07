export function serviceURL(value){
  const url=new URL(value.trim());
  if(url.username||url.password||url.search||url.hash||url.pathname!=='/')throw new Error('Use a service origin such as http://127.0.0.1:8931 or https://mail.example.com, without a path.');
  const local=['127.0.0.1','localhost','[::1]'].includes(url.hostname);
  if(url.protocol!=='https:'&&!(url.protocol==='http:'&&local))throw new Error('Use HTTPS for a remote delivery service. HTTP is allowed only on this computer.');
  return url.origin;
}
export function servicePermission(value){const url=new URL(serviceURL(value));return url.protocol+'//'+url.hostname+'/*';}
export function kindleEmail(value){
  if(typeof value!=='string'||!value.trim())throw new Error('Enter your Kindle email address.');
  const address=value.trim();
  if(!/^[A-Za-z0-9._%+-]+@(?:free\.)?kindle\.com$/i.test(address))throw new Error('Use your Send to Kindle address, such as yourname@kindle.com.');
  return address;
}
export async function deliveryRequest(config,path,{method='GET',body}={}){
  const origin=serviceURL(config.url);
  if(!config.token||config.token.length<32)throw new Error('Enter the delivery service API key from local setup.');
  const response=await fetch(origin+path,{method,headers:{Authorization:'Bearer '+config.token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(75000)});
  let data;try{data=await response.json();}catch{throw new Error('The delivery service returned an invalid response.');}
  if(!response.ok&&!data.status)throw new Error(data.error||`Delivery service returned HTTP ${response.status}.`);
  return data;
}
export function encodeAttachment(bytes){let text='';for(let i=0;i<bytes.length;i+=32768)text+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(text);}
