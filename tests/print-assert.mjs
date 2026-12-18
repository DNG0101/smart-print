import assert from "node:assert/strict";
export async function assertDirectPrint(page,expected,button=page.getByRole("button",{name:"Print directly",exact:true}).first()){
  // Native dialogs are not automated in CI. Capture the complete print DOM
  // at the instant the browser print API would be called.
  await page.evaluate(()=>{
    window.__printResult=null;
    window.print=()=>{
      const root=document.querySelector("#smart-print-output");
      window.__printResult=root?[...root.querySelectorAll(".smart-print-sheet")].map(p=>({
        copy:Number(p.dataset.copy),blank:p.dataset.blank==="true",
        sources:[...p.querySelectorAll("img")].map(i=>Number(i.dataset.source)),
        ready:[...p.querySelectorAll("img")].every(i=>i.complete&&i.naturalWidth>0)
      })):null;
      window.dispatchEvent(new Event("afterprint"));
    };
  });
  let downloads=0;
  const onDownload=()=>downloads++;
  page.on("download",onDownload);
  try{
    await button.click();
    await page.waitForFunction(()=>Array.isArray(window.__printResult));
    const printed=await page.evaluate(()=>window.__printResult);
    assert.deepEqual(printed,expected.map(x=>({...x,ready:true})));
    assert.equal(await page.locator("#smart-print-output").count(),0);
    assert.equal(downloads,0);
  }finally{page.off("download",onDownload);}
}
export async function receivedBytes(page){
  return Buffer.from(await page.evaluate(async()=>{
    const db=await new Promise((resolve,reject)=>{
      const request=indexedDB.open("smart-print:peer-practice:v1",1);
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    });
    try{
      const rows=await new Promise((resolve,reject)=>{
        const tx=db.transaction("orders","readonly"),req=tx.objectStore("orders").getAll();
        req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
      });
      if(rows.length!==1)throw Error("Expected exactly one received document");
      return Array.from(new Uint8Array(await rows[0].document.arrayBuffer()));
    }finally{db.close();}
  }));
}
export const onePageCopies=n=>Array.from({length:n},(_,i)=>({copy:i+1,blank:false,sources:[1]}));
