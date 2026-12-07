/* Shared bounded offline image normalization for the app and live-image evaluation. */
export const MAX_IMAGE_DIMENSION=12000;
export const MAX_IMAGE_PIXELS=25_000_000;

export function inspectImageDimensions(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<12)return null;
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  // PNG
  if(bytes.length>=24&&bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4e&&bytes[3]===0x47){
    return {width:view.getUint32(16),height:view.getUint32(20)};
  }
  // GIF
  if(bytes.length>=10&&bytes[0]===0x47&&bytes[1]===0x49&&bytes[2]===0x46){
    return {width:view.getUint16(6,true),height:view.getUint16(8,true)};
  }
  // WebP
  if(bytes.length>=30&&bytes[0]===0x52&&bytes[1]===0x49&&bytes[2]===0x46&&bytes[3]===0x46&&bytes[8]===0x57&&bytes[9]===0x45&&bytes[10]===0x42&&bytes[11]===0x50){
    const tag=String.fromCharCode(bytes[12],bytes[13],bytes[14],bytes[15]);
    if(tag==='VP8X'&&bytes.length>=30){
      return {width:1+(bytes[24]|(bytes[25]<<8)|(bytes[26]<<16)),height:1+(bytes[27]|(bytes[28]<<8)|(bytes[29]<<16))};
    }
    if(tag==='VP8 '&&bytes.length>=30){
      return {width:view.getUint16(26,true)&0x3fff,height:view.getUint16(28,true)&0x3fff};
    }
    if(tag==='VP8L'&&bytes.length>=25){
      const bits=view.getUint32(21,true);
      return {width:(bits&0x3fff)+1,height:((bits>>14)&0x3fff)+1};
    }
  }
  // JPEG
  if(bytes[0]===0xff&&bytes[1]===0xd8){
    let offset=2;
    while(offset+4<bytes.length){
      if(bytes[offset]!==0xff)break;
      const marker=bytes[offset+1];
      offset+=2;
      if(marker===0xd8||marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
      if(marker===0xd9||marker===0xda)break;
      const len=view.getUint16(offset);
      if(len<2||offset+len>bytes.length)break;
      if((marker>=0xc0&&marker<=0xc3)||(marker>=0xc5&&marker<=0xc7)||(marker>=0xc9&&marker<=0xcb)||(marker>=0xcd&&marker<=0xcf)){
        if(offset+7<=bytes.length)return {height:view.getUint16(offset+3),width:view.getUint16(offset+5)};
        break;
      }
      offset+=len;
    }
  }
  return null;
}

export function assertSafeDimensions(dims){
  if(!dims)return;
  if(dims.width<=0||dims.height<=0||dims.width>MAX_IMAGE_DIMENSION||dims.height>MAX_IMAGE_DIMENSION||dims.width*dims.height>MAX_IMAGE_PIXELS){
    throw new Error('Image dimensions exceed the safety limit.');
  }
}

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
  // Guard against image pixel-flood decompression bombs before decoding.
  const header=new Uint8Array(await blob.slice(0,65536).arrayBuffer());
  assertSafeDimensions(inspectImageDimensions(header));
  const bitmap=await createImageBitmap(blob);
  try{
    assertSafeDimensions({width:bitmap.width,height:bitmap.height});
    const max=2000,scale=Math.min(1,max/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    // Normalize modern web formats and animations to one static, offline JPEG.
    return {type:'image/jpeg',base64:canvas.toDataURL('image/jpeg',0.9).split(',')[1]};
  }finally{bitmap.close();}
}
