export async function database() {
  return new Promise((resolve,reject)=>{const r=indexedDB.open('pageleaf',2);r.onupgradeneeded=()=>{for(const name of ['articles','settings','deliveries'])if(!r.result.objectStoreNames.contains(name))r.result.createObjectStore(name,{keyPath:'id'});};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
}
async function operation(mode,action,store='articles') {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(store,mode);const req=action(tx.objectStore(store));let result;
    req.onsuccess=()=>{result=req.result;};tx.oncomplete=()=>{db.close();resolve(result);};tx.onerror=()=>{db.close();reject(tx.error);};tx.onabort=()=>{db.close();reject(tx.error || new Error('Could not save the article.'));};
  });
}
export const allArticles=()=>operation('readonly',s=>s.getAll());
export const getArticle=id=>operation('readonly',s=>s.get(id));
export const putArticle=article=>operation('readwrite',s=>s.put(article));
export const deleteArticle=id=>operation('readwrite',s=>s.delete(id));
export const getSetting=async id=>(await operation('readonly',s=>s.get(id),'settings'))?.value;
export const putSetting=(id,value)=>operation('readwrite',s=>s.put({id,value}),'settings');
export const allDeliveries=()=>operation('readonly',s=>s.getAll(),'deliveries');
export const putDelivery=value=>operation('readwrite',s=>s.put(value),'deliveries');
