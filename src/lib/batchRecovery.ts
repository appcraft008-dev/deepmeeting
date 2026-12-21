export type PendingFile = { owner: string; key: string; file: File };

async function store<T>(query: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open("deepmeeting-batch", 1);
    open.onupgradeneeded = () => {
      const files = open.result.createObjectStore("files", { keyPath: ["owner","key"] });
      files.createIndex("owner","owner");
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("files","readwrite");
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve(request.result);
      db.close();
      const request = query(tx.objectStore("files"));
    };
  });
}

export const pendingFiles = (owner: string): Promise<PendingFile[]> => store(s=>s.index("owner").getAll(owner));
export const forgetFile = (owner: string, key: string) => store(s=>s.delete([owner,key]));

export async function uploadBatchFile({owner,key,file}: PendingFile) {
  const form = new FormData();
  for (const [k,v] of Object.entries({ owner, uploadId:key, title:file.name.slice(0,200), batch:"1",
    meetingAt:new Date().toISOString(), asrOutputLang:"auto" })) form.set(k,v);
  form.set("file",file);
  for (let attempt=0;attempt<2;attempt++) {
    const res = await fetch("/api/meetings",{method:"POST",body:form}).catch(()=>null);
    if (res?.ok) {
      const result = await res.json().catch(()=>null);
      if (!result?.id) continue;
      await forgetFile(owner,key).catch(()=>{});
      return {id: result.id as string};
    }
    if (res && res.status<500) break;
  }
  const saved = await store(s=>s.put({owner,key,file})).then(()=>true,()=>false);
  return {failed:true, saved};
}
