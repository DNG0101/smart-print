import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
process.env.DB=":memory:";
process.env.PRACTICE_SIGNAL="1";
const {server}=await import("../server.js");
const {start}=await import("../../auth/server.js");
start(server);
const browser=await chromium.launch({executablePath:process.env.CHROME,args:["--no-sandbox"]});
const customer=await browser.newPage(),merchant=await browser.newPage();
const base="http://127.0.0.1:8008/smart-print/";
try{
  for(const p of [customer,merchant]){
    p.setDefaultTimeout(35000);
    await p.route("**/auth/deployment.json",r=>r.fulfill({json:{origin:null,practiceSignalOrigin:"http://127.0.0.1:3100"}}));
  }
  await merchant.goto(base+"?merchant=venkateshwara-xerox");
  await customer.goto(base+"?customer=venkateshwara-xerox");
  await merchant.getByRole("button",{name:"Create private invitation",exact:true}).click();
  await merchant.waitForFunction(()=>document.querySelector("#peer-invite").value.length===32);
  const code=await merchant.locator("#peer-invite").inputValue();
  assert.match(code,/^[a-f0-9]{32}$/);
  // A valid invitation must not join a different shop.
  const wrong=new WebSocket("ws://127.0.0.1:3100/practice-signal",{origin:"http://127.0.0.1:8008"});
  await new Promise((resolve,reject)=>{
    wrong.on("error",reject);
    wrong.on("open",()=>wrong.send(JSON.stringify({type:"join",slug:"sai-xerox",code})));
    wrong.on("close",c=>{try{assert.equal(c,1008);resolve();}catch(e){reject(e);}});
  });
  await customer.locator("#peer-invite").fill(code);
  await customer.getByRole("button",{name:"Join private invitation",exact:true}).click();
  await customer.getByText("Connected. Send the sample document.",{exact:true}).waitFor();
  await customer.getByRole("button",{name:"Send sample document",exact:true}).click();
  await customer.getByText("Verified delivery acknowledged by merchant.",{exact:false}).waitFor();
  await merchant.getByRole("heading",{name:/Received practice token/}).waitFor();
  console.log("Cross-origin automatic invitation, wrong-shop rejection, WebRTC receipt passed");
}finally{await browser.close();server.close();}
