import {chromium} from "playwright-core";
import assert from "node:assert/strict";
import {PDFDocument,StandardFonts} from "pdf-lib";
const b=await chromium.launch({executablePath:process.env.CHROME,args:["--no-sandbox"]});
try{
 const p=await b.newPage();
 await p.goto("http://127.0.0.1:8008/smart-print/?customer=venkateshwara-xerox");
 const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica);
 for(let i=1;i<=3;i++)pdf.addPage().drawText("Test page "+i,{x:50,y:700,font});
 const data=Array.from(await pdf.save());
 const result=await p.evaluate(async bytes=>{
   const {describeTestFile,verifyTestFile}=await import("./test-document.js");
   const {printDocument}=await import("./public/files.js");
   const f=new File([new Uint8Array(bytes)],"test.pdf",{type:"application/pdf"});
   const manifest=await describeTestFile(f,{range:"2",copies:3,mode:"bw",binding:"single",size:"A4",nup:1,orientation:"auto",paper:"plain",finish:"none",mixed:""});
   const blob=await verifyTestFile(manifest,[await f.arrayBuffer()]);
   let pages;
   window.print=()=>{pages=[...document.querySelectorAll("#smart-print-output img")].map(i=>({source:Number(i.dataset.source),ready:i.complete&&i.naturalWidth>0}));window.dispatchEvent(new Event("afterprint"));};
   await printDocument(blob,manifest.item);
   return {count:manifest.item.count,total:manifest.total,pages,clean:!document.querySelector("#smart-print-output")};
 },data);
 assert.deepEqual(result,{count:3,total:300,pages:Array.from({length:3},()=>({source:2,ready:true})),clean:true});
 console.log("Static PDF file detection, quote, receiver verification and direct print passed");
}finally{await b.close();}
