/* Shared bounded offline image normalization for the app and live-image evaluation. */
export async function readLimited(response,limit){
  if(Number(response.headers.get('content-length'))>limit)throw new Error('Image exceeds the size limit.');
  const reader=response.body.getReader(),chunks=[];let length=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;length+=value.length;if(length>limit)throw new Error('Image exceeds the size limit.');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}
  return new Blob(chunks,{type:response.headers.get('content-type') || 'application/octet-stream'});
}
export async function imageAsset(src){
  let blob;
  if(src.startsWith('data:')){
    if(src.length>7*1024*1024)throw new Error('Image exceeds the size limit.');
    const match=/^data:(image\/(?:png|jpeg|gif|webp|avif));base64,([A-Za-z0-9+/=\s]+)$/.exec(src);
    if(!match)throw new Error('This image encoding is not supported.');
    const binary=atob(match[2].replace(/\s/g,''));blob=new Blob([Uint8Array.from(binary,c=>c.charCodeAt(0))],{type:match[1]});
  }
  else{const response=await fetch(src,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(12000)});if(!response.ok)throw new Error('Image request failed.');blob=await readLimited(response,5*1024*1024);}
  if(!/^image\/(png|jpeg|gif|webp|avif)(;|$)/i.test(blob.type))throw new Error('This image type is not supported.');
  const bitmap=await createImageBitmap(blob);
  try{
    const max=2000,scale=Math.min(1,max/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    // Normalize modern web formats and animations to one static, offline JPEG.
    return {type:'image/jpeg',base64:canvas.toDataURL('image/jpeg',0.9).split(',')[1]};
  }finally{bitmap.close();}
}
