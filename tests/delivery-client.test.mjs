import {test} from 'node:test';
import assert from 'node:assert/strict';
import {serviceURL,servicePermission,encodeAttachment,kindleEmail} from '../src/delivery.js';
test('delivery configuration uses HTTPS remotely and a valid port-independent host permission locally',()=>{
  assert.equal(serviceURL('http://127.0.0.1:8931'),'http://127.0.0.1:8931');assert.equal(servicePermission('http://127.0.0.1:8931'),'http://127.0.0.1/*');assert.equal(servicePermission('https://mail.example.com:8443'),'https://mail.example.com/*');
  for(const value of ['http://mail.example.com','https://user:password@mail.example.com','https://mail.example.com/path'])assert.throws(()=>serviceURL(value));
});
test('attachment encoding handles binary content larger than a JavaScript argument spread safely',()=>{
  const bytes=Uint8Array.from({length:1024*1024},(_,i)=>i%256);assert.deepEqual(Buffer.from(encodeAttachment(bytes),'base64'),Buffer.from(bytes));
});
test('the Kindle email field accepts a document address and rejects other mailboxes or multiple recipients',()=>{
  assert.equal(kindleEmail(' reader@kindle.com '),'reader@kindle.com');assert.equal(kindleEmail('reader@free.kindle.com'),'reader@free.kindle.com');
  for(const value of ['',null,'reader@gmail.com','first@kindle.com,second@kindle.com','reader@kindle.com\nBcc: other@kindle.com'])assert.throws(()=>kindleEmail(value));
});
