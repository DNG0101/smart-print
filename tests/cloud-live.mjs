import {chromium} from "playwright-core";
import assert from "node:assert/strict";
const browser=await chromium.launch({executablePath:process.env.CHROME,args:["--no-sandbox"]});
const merchant=await browser.newPage(),customer=await browser.newPage();
const base="http://127.0.0.1:8008/smart-print/";
try{
 for(const page of [merchant,customer])page.setDefaultTimeout(45000);
 merchant.on("dialog",d=>d.accept());
 await merchant.goto(base+"?merchant=venkateshwara-xerox");
 await merchant.getByText("Automatic pairing — PeerJS Cloud",{exact:true}).click();
 await merchant.getByRole("button",{name:"Create online invitation",exact:true}).click();
 await merchant.getByText("Online invitation ready.",{exact:false}).first().waitFor();
 const code=await merchant.locator("#cloud-code").inputValue();
 assert.match(code,/^[a-f0-9]{32}$/);
 await customer.goto(base+"?customer=venkateshwara-xerox#peer="+code);
 await customer.getByRole("button",{name:"Find invited merchant",exact:true}).click();
 await customer.getByText("Connected. Send the sample document.",{exact:true}).waitFor();
 await customer.getByRole("button",{name:"Send sample document",exact:true}).click();
 await customer.getByText("Verified delivery acknowledged by merchant.",{exact:false}).waitFor();
 await merchant.getByRole("heading",{name:/Received practice token/}).waitFor();
 console.log("PeerJS Cloud private invitation and verified sample receipt passed");
}finally{await browser.close();}
