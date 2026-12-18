import {chromium} from "playwright-core";
import assert from "node:assert/strict";
const browser=await chromium.launch({executablePath:process.env.CHROME,args:["--no-sandbox"]});
const merchant=await browser.newPage(),customer=await browser.newPage();
const base=process.env.SMART_PRINT_TEST_URL || "http://127.0.0.1:8008/smart-print/";
const selected=process.env.TEST_SCENARIO==="selected-document";
try{
 for(const page of [merchant,customer]){
   page.setDefaultTimeout(45000);
   page.on("pageerror",e=>console.error("Page error:",e.message));
 }
 merchant.on("dialog",d=>d.accept());
 await merchant.goto(base+"?merchant=venkateshwara-xerox");
 await merchant.getByText("Automatic pairing — PeerJS Cloud",{exact:true}).click();
 await merchant.getByRole("button",{name:"Create online invitation",exact:true}).click();
 await merchant.getByText("Online invitation ready.",{exact:false}).first().waitFor();
 const code=await merchant.locator("#cloud-code").inputValue();
 assert.match(code,/^[a-f0-9]{32}$/);
 await customer.goto(base+"?customer=venkateshwara-xerox#peer="+code);
 assert.equal(await customer.locator("#cloud-code").inputValue(),code);
 assert.equal(new URL(customer.url()).hash,"");
 await customer.getByRole("button",{name:"Find invited merchant",exact:true}).click();
 await customer.getByText("Connected. Send the sample document.",{exact:true}).waitFor();
 if(selected){
   const contents=Buffer.from("Generated non-sensitive test file\n"+"A".repeat(65)+"\n");
   await customer.locator("#test-file").setInputFiles({name:"test-order.txt",mimeType:"text/plain",buffer:contents});
   await customer.locator("#body [name=copies]").fill("3");
   await customer.waitForFunction(()=>document.querySelector("#test-quote").textContent.includes("₹3.00"));
   await customer.locator("#test-consent").check();
   customer.on("dialog",d=>d.accept());
   await customer.getByRole("button",{name:"Submit test document",exact:true}).click();
   await customer.getByText("Verified delivery acknowledged by merchant.",{exact:false}).waitFor();
   await merchant.getByRole("heading",{name:/Received test document token/}).waitFor();
   const [download]=await Promise.all([merchant.waitForEvent("download"),merchant.getByRole("button",{name:"Download verified test document"}).click()]);
   const {readFile}=await import("node:fs/promises");
   assert.deepEqual(await readFile(await download.path()),contents);
 }else{
   await customer.getByRole("button",{name:"Send sample document",exact:true}).click();
   await customer.getByText("Verified delivery acknowledged by merchant.",{exact:false}).waitFor();
   await merchant.getByRole("heading",{name:/Received practice token/}).waitFor();
 }
 await merchant.reload();
 await merchant.getByRole("heading",{name:selected?/Received test document token/:/Received practice token/}).waitFor();
 await merchant.getByRole("button",{name:"Clear received practice files"}).click();
 await merchant.getByText("Practice documents cleared. Token counter retained.",{exact:true}).waitFor();
 console.log("PeerJS Cloud "+(selected?"selected document and byte verification":"sample document")+" receipt, reload and cleanup passed");

}catch(e){
 for(const [role,page] of [["merchant",merchant],["customer",customer]]) {
   console.error(role,await page.locator("#peer-status").innerText().catch(()=>"(missing)"));
 }
 throw e;
}finally{await browser.close();}
