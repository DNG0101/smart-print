import { defaults, quote } from "./public/pricing.js";
import { newInvite, readInvite, startCloud, iceOptions } from "./cloud-pair.js";
import qrcode from "./qr.js";
import {describeTestFile,validateTestManifest,verifyTestFile,maxTestBytes,frameSize,batchManifest,validateBatchManifest,manifestBytes,verifyBatch,mime,maxTestFiles} from "./test-document.js";
import {preview,printDocument,printInstructions} from "./public/files.js";
import {pilotSlug,savedShop,getShop,unlockShop,logoutShop,restoreShopBackup,publicShops} from "../auth/pilot-identity.js";
import {listenShop,findShop} from "./pilot-peer.js";

const params = new URLSearchParams(location.search);
const merchant = params.has("merchant");
const slug = params.get(merchant ? "merchant" : "customer") || "venkateshwara-xerox";
const validSlug = /^(?:venkateshwara-xerox|sai-xerox|demo-[a-z0-9-]{2,45}-[a-f0-9]{12})$/;
const sample = new TextEncoder().encode("SMART PRINT PRACTICE DOCUMENT\nThis synthetic document contains no personal information.\n");
const hex = (buffer) => Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2,"0")).join("");
const sha = async bytes => hex(await crypto.subtle.digest("SHA-256", bytes));
const day = () => new Intl.DateTimeFormat("sv-SE", { timeZone:"Asia/Kolkata" }).format();
const db = () => new Promise((resolve,reject)=>{
  const req = indexedDB.open("smart-print:peer-practice:v1",1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore("orders",{keyPath:"id"});
    req.result.createObjectStore("counters");
  };
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(req.error);
});
async function storeOrder(id, settings, bytes, manifest=null) {
  const database = await db();
  try {
    return await new Promise((resolve,reject)=>{
      const tx=database.transaction(["orders","counters"],"readwrite");
      const orders=tx.objectStore("orders"), counters=tx.objectStore("counters");
      let result;
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(tx.error || Error("Storage transaction aborted"));
      const lookup=orders.get(id);
      lookup.onsuccess=()=>{
        if(lookup.result){
          result=lookup.result;
          if(result.slug!==slug||JSON.stringify(result.manifest||null)!==JSON.stringify(manifest)||
            JSON.stringify(result.settings)!==JSON.stringify(settings))tx.abort();
          return;
        }
        const date=day(), key=slug+":"+date, count=counters.get(key);
        count.onsuccess=()=>{
          const n=(count.result || 0)+1;
          counters.put(n,key);
          result={id,slug,date,token:date+"-"+String(n).padStart(3,"0"),settings,
            document:manifest?bytes:new Blob([bytes],{type:"text/plain"}),manifest,state:"Delivered",created:Date.now()};
          orders.add(result);
        };
      };
    });
  } finally {database.close();}
}
async function stored(clear=false){
  const database=await db();
  try{
    return await new Promise((resolve,reject)=>{
      const tx=database.transaction("orders",clear?"readwrite":"readonly"), os=tx.objectStore("orders");
      const req=os.getAll();
      let result=[];
      req.onsuccess=()=>{
        result=req.result.filter(x=>x.slug===slug);
        if(clear)for(const order of result)os.delete(order.id);
      };
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(tx.error || Error("Storage unavailable"));
    });
  }finally{database.close();}
}
async function updateOrderState(id,next){
  const database=await db();
  try{
    await new Promise((resolve,reject)=>{
      const tx=database.transaction("orders","readwrite"),os=tx.objectStore("orders"),r=os.get(id);
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||Error("Order changed or is missing"));
      r.onsuccess=()=>{
        const row=r.result, current=row?.state||"Delivered";
        if(!row||row.slug!==slug||!({Delivered:["Printing","Cancelled"],Printing:["Ready","Cancelled"],Ready:["Collected"],Collected:[],Cancelled:[]}[current]||[]).includes(next)){tx.abort();return;}
        row.state=next;row.updated=Date.now();os.put(row);
      };
    });
  }finally{database.close();}
}
function settings(){
  const f=Object.fromEntries(new FormData(document.querySelector("#body form")));
  return {copies:Number(f.copies), mode:f.mode, binding:f.binding};
}
function price(s){
  if(!s || !["bw","colour"].includes(s.mode) || !["single","long"].includes(s.binding))throw Error("Invalid sample settings");
  return quote([{...s,count:1,range:"",mixed:"",size:"A4",nup:1,orientation:"auto",paper:"plain",finish:"none",
    kind:"txt",bytes:sample.byteLength,sha:"0".repeat(64)}],defaults).total;
}
function encode(description){
  return JSON.stringify({version:1,slug,type:description.type,sdp:description.sdp});
}
function decode(value,type){
  if(value.length>30000)throw Error("Connection code too large");
  const parsed=JSON.parse(value);
  if(parsed.version!==1 || parsed.slug!==slug || parsed.type!==type || typeof parsed.sdp!=="string")throw Error("Connection code is for a different shop or step.");
  return {type,sdp:parsed.sdp};
}
async function gather(pc, description){
  await pc.setLocalDescription(description);
  if(pc.iceGatheringState==="complete")return pc.localDescription;
  await new Promise(resolve=>{
    const finish=()=>{clearTimeout(timer);pc.removeEventListener("icegatheringstatechange",check);resolve();};
    const check=()=>{if(pc.iceGatheringState==="complete")finish();};
    const timer=setTimeout(finish,10000);
    pc.addEventListener("icegatheringstatechange",check);check();
  });
  return pc.localDescription;
}
async function init(){
  const pilot=pilotSlug.test(slug);
  if((!validSlug.test(slug)&&!pilot) || params.size!==1 || (!params.has("merchant")&&!params.has("customer")))return;
  let identity=null;
  if(pilot){
    document.body.classList.add("simple-shop",merchant?"merchant-view":"customer-view");
    document.querySelector("main > .tag").textContent="TEST MODE";
    document.querySelector("#notice").textContent="Use only non-sensitive test documents and test credentials.";
    document.querySelector("#switch").hidden=true;
    document.querySelector("header nav a").textContent="My shops";
    if(merchant){
      document.querySelector("#body").replaceChildren();
      identity=await savedShop(slug);
      if(!identity){
        const local=await getShop(slug);

        const panel=document.createElement("section");
        panel.innerHTML='<h2>Merchant login</h2><p>Use the fictional test account created on this browser.</p><form><label>Test email ID<input type="email" name="email" required autocomplete="off"></label><label>Test passphrase<input type="password" name="password" minlength="12" required autocomplete="current-password"></label><label><input type="checkbox" name="remember" checked> Keep me logged in on this trusted test device</label><button>Merchant login</button><output aria-live="polite"></output></form>';
        document.querySelector("#body").append(panel);
        const form=panel.querySelector("form");
        if(!local){
          panel.querySelector("p").textContent="First time on this browser? Restore your private shop backup.";
          const backup=document.createElement("label");backup.textContent="Private shop backup";
          const file=document.createElement("input");file.name="backup";file.type="file";file.accept=".json";file.required=true;backup.append(file);form.prepend(backup);
        }
        identity=await new Promise(resolve=>{
          form.onsubmit=async e=>{
            e.preventDefault();const btn=form.querySelector("button"),out=form.querySelector("output");btn.disabled=true;
            try{const f=Object.fromEntries(new FormData(form));
              if(!await getShop(slug)){
                if(!f.backup||f.backup.size<1||f.backup.size>8192)throw Error("Choose your private shop backup.");
                await restoreShopBackup(await f.backup.text(),f.email,f.password,slug);
              }
              const u=await unlockShop(slug,f.email,f.password,!!f.remember);form.reset();resolve(u);}catch(e){out.textContent=e.message;}finally{btn.disabled=false;}
          };
        });
        document.querySelector("#body").replaceChildren();
      }
      document.querySelector("#shop").textContent=identity.name;
    }else{
      void publicShops().then(rows=>{const shop=rows.find(r=>r.slug===slug);if(shop)document.querySelector("#shop").textContent=shop.name;}).catch(()=>{});
      // The permanent customer portal has one actual quote, not a sample
      // amount based on a user-entered hypothetical page count.
      const body=document.querySelector("#body");
      const form=body.querySelector("form");
      if(!form)throw Error("Customer options are unavailable");
      const count=form.elements.count;count.readOnly=true;count.value="1";
      count.closest("label").textContent="Actual document pages are detected after file selection.";
      const hiddenCount=document.createElement("input");hiddenCount.type="hidden";hiddenCount.name="count";hiddenCount.value="1";form.prepend(hiddenCount);
      body.querySelector("h2").textContent="Print settings";
      body.querySelector("h2 + p")?.remove();
      form.elements.copies.value="1";
      for(const id of ["add","handoff","quantity","amount","status"])document.querySelector("#"+id)?.style.setProperty("display","none");
      body.querySelectorAll("section")[1].hidden=true;
      document.querySelector("#switch").hidden=true;
    }
  }
  const section=document.createElement("section");
  section.innerHTML='<h2>Browser-to-browser transfer lab</h2><p>Educational test only. Sends a built-in sample text document, not your files. Exchange the connection codes privately with the other test device. A direct connection may fail on restricted networks. No real login, orders or payments.</p><label><input type="checkbox" id="peer-stun"> Use Google public STUN (optional; sends connection discovery requests to Google)</label><label>Received connection code<textarea id="peer-in" rows="3" maxlength="30000" autocomplete="off" spellcheck="false"></textarea></label><label>My connection code<textarea id="peer-out" rows="3" readonly></textarea></label><div class="row" id="peer-buttons"></div><p id="peer-status" role="status" aria-live="polite">Not connected.</p><div id="peer-orders"></div>';
  document.querySelector("main").append(section);
  const get=id=>section.querySelector("#peer-"+id), status=s=>get("status").textContent=s;
  let pc, channel, expected, outgoing, sent=false, received=false, ticket, signalSocket, cloudController, privateChannel=false, incomingTest=null, sendingTest=null;
  let selectedFile, selectedManifest, selectionVersion=0, shopController=null, pilotConnection=null;
  const additionalForms=[];
  let probeTimer=null,probeFailures=0,submitting=false,leaving=false;
  let connecting=null,heartbeat=null,heartbeatAt=0;
  const pilotSessions=new Set(),activeTransfers=new Set();
  let clearing=false;
  const availability=document.createElement("p");
  availability.id="merchant-availability";availability.setAttribute("role","status");availability.setAttribute("aria-live","polite");
  const showAvailability=(state,message)=>{availability.dataset.state=state;availability.textContent=message;};
  function stopProbe(){
    clearTimeout(probeTimer);probeTimer=null;
  }
  function scheduleProbe(delay){
    stopProbe();
    if(!leaving&&!submitting)probeTimer=setTimeout(()=>void checkMerchant(),delay);
  }
  function startHeartbeat(dc){
    clearInterval(heartbeat);heartbeatAt=Date.now();
    heartbeat=setInterval(()=>{
      if(channel!==dc||dc.readyState!=="open"){clearInterval(heartbeat);return;}
      if(Date.now()-heartbeatAt>65000){dc.close();return;}
      try{dc.send(JSON.stringify({type:"ping"}));}catch{dc.close();}
    },20000);
  }
  function checkMerchant(){
    if(!pilot||merchant||leaving)return Promise.resolve(null);
    if(channel?.readyState==="open")return Promise.resolve(channel);
    if(connecting)return connecting;
    stopProbe();
    if(!navigator.onLine){
      showAvailability("offline","No internet connection");
      scheduleProbe(5000);return Promise.resolve(null);
    }
    pilotConnection?.abort();
    const controller=pilotConnection=new AbortController();
    showAvailability("checking","Connecting…");
    const task=(async()=>{
      try{
        const dc=await findShop(slug,controller.signal,()=>{});
        if(controller!==pilotConnection||controller.signal.aborted||leaving){dc.close();return null;}
        reset();bind(dc,true);probeFailures=0;
        availability.dataset.connection="open";
        showAvailability("verified","Connected to shop");
        startHeartbeat(dc);
        return dc;
      }catch(e){
        if(controller!==pilotConnection||controller.signal.aborted)return null;
        availability.dataset.connection="closed";
        if(/identity verification/.test(e.message)){
          showAvailability("rejected","Shop verification failed");
          return null;
        }
        probeFailures++;
        showAvailability("offline","Shop unavailable — retrying");
        scheduleProbe(Math.min(30000,2000*2**Math.min(probeFailures-1,4)));
        return null;
      }
    })();
    connecting=task;
    task.finally(()=>{if(connecting===task)connecting=null;});
    return task;
  }
  function resumeDiscovery(){
    submitting=false;
    if(pilot&&!merchant&&!leaving&&channel?.readyState!=="open")scheduleProbe(1000);
  }
  if(pilot){
    section.querySelector("h2").textContent=merchant?"Merchant order queue":"Print order";
    section.querySelector("p").textContent=merchant?"Keep this page open.":"";
    for(const label of section.querySelectorAll("label"))label.hidden=true;
    if(!merchant){
      section.querySelector("h2").after(availability);
      showAvailability("checking","Connecting to your shop…");
    }
  }
  const testBox=document.createElement("section");
  testBox.innerHTML=merchant
    ? '<h3>Private test document orders</h3><p>Use an approved PeerJS invitation. Only non-sensitive test documents; no real shop transactions or account authentication.</p>'
    : '<h3>Send a selected test document</h3><p>For non-commercial testing only. Choose a file you created for testing, with no personal or confidential information. PDF, TXT, PNG, JPG, WebP; 1 MiB maximum.</p><label>Test document<input id="test-file" type="file" accept=".pdf,.txt,.png,.jpg,.jpeg,.webp"></label><label><input id="test-consent" type="checkbox"> This file contains no personal or confidential information</label><output id="test-quote" aria-live="polite"></output>';
  section.append(testBox);
  if(pilot&&!merchant){
    const form=document.querySelector("#body form");
    const extra=document.createElement("div");
    extra.innerHTML='<label>Paper size<select name="size"><option>A4</option><option>A3</option><option>A5</option><option>Letter</option><option>Legal</option></select></label><label>Orientation<select name="orientation"><option value="auto">Automatic</option><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label><label>Paper type<select name="paper"><option value="plain">Plain</option><option value="gloss">Glossy</option><option value="thick">Thick</option></select></label><label>Finishing<select name="finish"><option value="none">None</option><option value="staple">Staple</option><option value="spiral">Spiral</option><option value="laminate">Laminate</option></select></label><label>Colour pages in mixed mode<input name="mixed" maxlength="500" placeholder="e.g. 1,3-5"></label>';
    const advanced=document.createElement("details");advanced.className="advanced-print";
    advanced.innerHTML="<summary>More print settings</summary>";
    advanced.append(form.elements.nup.closest("label"),extra);
    form.append(advanced);
    form.elements.mode.add(new Option("Grayscale","gray"));
    form.elements.mode.add(new Option("Mixed colour / monochrome","mixed"));
    form.elements.binding.add(new Option("Double-sided (short edge)","short"));
    testBox.querySelector("h3").hidden=true;
    const picker=testBox.querySelector("#test-file").closest("label");
    picker.firstChild.textContent="Select files";
    const consent=testBox.querySelector("#test-consent").closest("label");
    consent.className="test-consent";
    const body=document.querySelector("#body");
    body.querySelector("h2").textContent="Print settings";
    body.querySelectorAll("section")[1].remove();
    picker.after(body);
    const amount=testBox.querySelector("#test-quote");
    amount.className="simple-total";
    amount.before(consent);
    const input=testBox.querySelector("#test-file");input.multiple=true;
    const info=document.createElement("p");info.textContent="Select up to 5 non-sensitive test documents, each at most 1 MiB. Each document has independent print settings.";
    testBox.prepend(info);
    const others=document.createElement("div");others.id="additional-options";testBox.querySelector("#test-quote").before(others);
    input.addEventListener("change",()=>{
      others.replaceChildren();additionalForms.length=0;
      const list=Array.from(input.files);
      for(let i=1;i<Math.min(list.length,maxTestFiles);i++){
        const field=document.createElement("section"),name=document.createElement("h4");
        name.textContent="Document "+(i+1)+" — "+list[i].name;
        const copy=form.cloneNode(true);copy.removeAttribute("id");copy.querySelectorAll("details").forEach(d=>d.open=false);
        for(const el of copy.querySelectorAll("[id]"))el.removeAttribute("id");
        copy.onsubmit=e=>e.preventDefault();
        field.append(name,copy);others.append(field);additionalForms.push(copy);
        copy.addEventListener("input",()=>void updateTestQuote());
      }
      info.textContent=list.length?list.length+" file(s) selected":"PDF, TXT, images · 5 files · 1 MiB each";
    });
    const msg=testBox.querySelector("p");if(msg)msg.textContent="Up to 5 files, 1 MiB each. PDF, TXT and images.";
    const paragraphs=testBox.querySelectorAll(":scope > p");for(const p of paragraphs)if(p!==info)p.hidden=true;
    info.textContent="PDF, TXT, images · 5 files · 1 MiB each";
  }
  function testOptions(form=document.querySelector("#body form")){
    const f=Object.fromEntries(new FormData(form));
    return {copies:Number(f.copies),range:f.range||"",mode:f.mode,mixed:f.mixed||"",size:f.size||"A4",nup:Number(f.nup),orientation:f.orientation||"auto",paper:f.paper||"plain",finish:f.finish||"none",binding:f.binding};
  }
  async function updateTestQuote(){
    const v=++selectionVersion;
    const list=Array.from(testBox.querySelector("#test-file").files);
    selectedFile=null;selectedManifest=null;
    const output=testBox.querySelector("#test-quote");
    if(!list.length){output.textContent="Choose a test file.";return;}
    output.textContent="Checking documents and calculating amount…";
    try{
      if(list.length>(pilot?maxTestFiles:1))throw Error("Too many documents.");
      const manifests=[];
      for(const [i,file] of list.entries()){
        manifests.push(await describeTestFile(file,testOptions(i===0?document.querySelector("#body form"):additionalForms[i-1])));
        if(v!==selectionVersion)return;
      }
      const manifest=manifests.length===1?manifests[0]:batchManifest(manifests);
      selectedFile=list.length===1?list[0]:new Blob(list);selectedManifest=manifest;
      const q=quote(manifests.map(m=>m.item),defaults);
      output.replaceChildren();
      if(manifests.length>1){
        const details=document.createElement("details");details.innerHTML="<summary>Price details</summary>";
        for(const m of manifests){
          const line=document.createElement("div");line.textContent=m.name+" · "+m.item.count+" pages · ₹"+(m.total/100).toFixed(2);details.append(line);
        }
        output.append(details);
      }
      const total=document.createElement("strong");total.textContent="Total: ₹"+(manifest.total/100).toFixed(2)+" · "+q.sides+" printed sides · "+q.sheets+" sheets";output.append(total);
    }catch(e){if(v===selectionVersion)output.textContent=e.message;}
  }
  if(!merchant){
    testBox.querySelector("#test-file").addEventListener("change",updateTestQuote);
    document.querySelector("#body form").addEventListener("input",()=>{if(testBox.querySelector("#test-file").files.length)void updateTestQuote();});
  }
  const action=(label,fn)=>{
    const b=document.createElement("button");b.type="button";b.textContent=label;get("buttons").append(b);
    b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){status(e.message);}finally{b.disabled=false;}};
    return b;
  };
  async function render(){
    if(!merchant)return;
    const el=get("orders");el.replaceChildren();
    const orders=(await stored()).sort((a,b)=>b.created-a.created);
    if(pilot&&!orders.length){const empty=document.createElement("p");empty.className="empty-queue";empty.textContent="No orders yet. New orders will appear here automatically.";el.append(empty);}
    for(const order of orders){
      const row=document.createElement("article"), title=document.createElement("h3");
      title.textContent=(order.manifest?"Received test document token ":"Received practice token ")+order.token;
      row.append(title);
      const docs=order.manifest?.files||[order.manifest||null];
      let offset=0;
      for(const manifest of docs){
        const item=manifest?.item||{...order.settings,count:1,range:"",mixed:"",size:"A4",nup:1,orientation:"auto",paper:"plain",finish:"none",kind:"txt"};
        const blob=order.manifest?.files?order.document.slice(offset,offset+item.bytes,mime[item.kind]):order.document;
        offset+=item.bytes||0;
        const detail=document.createElement("p");
        detail.textContent=manifest?manifest.name+" · "+item.count+" pages · "+item.copies+" copies · "+item.mode+" · "+item.binding+" · "+item.size+" · "+item.nup+" pages per side · ₹"+(manifest.total/100).toFixed(2):"Verified sample document · ₹"+(price(order.settings)/100).toFixed(2);
        const print=document.createElement("button");print.type="button";print.className="primary";print.textContent="Print directly";
        print.disabled=pilot&&["Cancelled","Collected"].includes(order.state);
        print.onclick=async()=>{print.disabled=true;try{if(confirm(printInstructions(item)))await printDocument(blob,item);}catch(e){status(e.message);}finally{print.disabled=pilot&&["Cancelled","Collected"].includes(order.state);}};
        const previewButton=document.createElement("button");previewButton.textContent="Preview document";
        previewButton.onclick=()=>preview(blob,item).catch(e=>status(e.message));
        const group=document.createElement("section");group.append(detail,print,previewButton);row.append(group);
      }
      const hint=document.createElement("p");hint.textContent="Order total ₹"+((order.manifest?.total??price(order.settings))/100).toFixed(2)+". Print directly in the browser; no download required. Confirm printer settings in the dialog.";
      row.append(hint);
      if(pilot){
        row.className="order-card";
        hint.textContent="Order total ₹"+((order.manifest?.total??price(order.settings))/100).toFixed(2);
        const state=order.state||"Delivered",tag=document.createElement("p");
        tag.textContent="Order status: "+state;row.prepend(tag);

        const next={Delivered:["Start printing","Printing"],Printing:["Confirm printed · Ready","Ready"],Ready:["Confirm collection","Collected"]}[state];
        const advance=(label,target)=>{
          const button=document.createElement("button");button.type="button";button.textContent=label;
          button.onclick=async()=>{button.disabled=true;try{if(confirm(label+"?")){await updateOrderState(order.id,target);await render();}}catch(e){status(e.message);}finally{button.disabled=false;}};
          row.append(button);
        };
        if(next)advance(...next);
        if(["Delivered","Printing"].includes(state))advance("Cancel order","Cancelled");
      }
      el.append(row);
    }
  }
  function reset(){
    privateChannel=false;incomingTest=null;sendingTest=null;
    if(cloudController){cloudController.abort();cloudController=null;}
    section.querySelector("#cloud-qr")?.replaceChildren();
    if(signalSocket){signalSocket.onclose=null;signalSocket.close();signalSocket=null;}
    const previousChannel=channel,previousPc=pc;
    pc=null;channel=null;
    if(previousChannel){previousChannel.onclose=null;previousChannel.onerror=null;previousChannel.onmessage=null;previousChannel.close();}
    previousPc?.close();expected=null;outgoing=null;sent=false;received=false;ticket=null;
    get("out").value="";status("Not connected.");
  }
  function bindPilotMerchant(dc){
    let job=null,closed=false,transferTimer=null,chain=Promise.resolve();
    pilotSessions.add(dc);
    const finish=()=>{clearTimeout(transferTimer);transferTimer=null;activeTransfers.delete(dc);job=null;};
    const touch=()=>{clearTimeout(transferTimer);transferTimer=setTimeout(()=>dc.close(),90000);};
    const close=()=>{closed=true;finish();pilotSessions.delete(dc);};
    dc.onclose=close;
    dc.onerror=()=>{close();dc.close();};
    dc.onmessage=e=>{
      chain=chain.then(async()=>{
        if(closed)return;
        if(typeof e.data==="string"){
          if(e.data.length>16384)throw Error("Invalid order");
          const m=JSON.parse(e.data);
          if(m.type==="ping"){dc.send(JSON.stringify({type:"pong"}));return;}
          if(m.type!=="test-offer"||job||m.slug!==slug||!/^[-a-f0-9]{36}$/.test(m.id))throw Error("Invalid order");
          const manifest=m.manifest?.files?validateBatchManifest(m.manifest):validateTestManifest(m.manifest);
          if(clearing||activeTransfers.size>=3){
            dc.send(JSON.stringify({type:"test-decline",id:m.id,reason:"Shop busy. Please try again."}));return;
          }
          if(!confirm("Receive "+(manifest.files?.length||1)+" test document(s) for ₹"+(manifest.total/100).toFixed(2)+"?")){
            dc.send(JSON.stringify({type:"test-decline",id:m.id}));return;
          }
          if(closed||dc.readyState!=="open")return;
          activeTransfers.add(dc);job={id:m.id,manifest,parts:[],offset:0};touch();
          dc.send(JSON.stringify({type:"test-next",id:job.id,offset:0}));
          return;
        }
        if(!job||!(e.data instanceof ArrayBuffer)||e.data.byteLength!==Math.min(frameSize,manifestBytes(job.manifest)-job.offset))throw Error("Invalid file chunk");
        const current=job;current.parts.push(e.data);current.offset+=e.data.byteLength;touch();
        if(current.offset<manifestBytes(current.manifest)){
          dc.send(JSON.stringify({type:"test-next",id:current.id,offset:current.offset}));return;
        }
        const blob=current.manifest.files?await verifyBatch(current.manifest,current.parts):await verifyTestFile(current.manifest,current.parts);
        if(closed||job!==current)return;
        const order=await storeOrder(current.id,null,blob,current.manifest);
        if(closed||job!==current){await render();return;}
        finish();
        dc.send(JSON.stringify({type:"receipt",id:current.id,token:order.token,total:current.manifest.total}));
        status("New order · "+order.token);await render();
      }).catch(e=>{status(e.message);close();dc.close();});
    };
  }
  function bind(dc,verifiedInvitation=false){
    channel=dc;privateChannel=verifiedInvitation;dc.binaryType="arraybuffer";
    dc.onopen=()=>status(merchant?"Connected. Waiting for sample.":"Connected. Send the sample document.");
    dc.onclose=()=>{
      if(channel!==dc)return;
      if(pilot&&!merchant){
        clearInterval(heartbeat);channel=null;
        availability.dataset.connection="closed";
        showAvailability("offline","Reconnecting…");
        if(submitting&&!received)status("Order not confirmed. Please retry.");
        sent=false;sendingTest=null;
        resumeDiscovery();
      }else if(!received)status("Connection closed. Exchange fresh codes to retry.");
    };
    dc.onerror=()=>status("Data channel error. Exchange fresh connection codes.");
    let chain=Promise.resolve();
    dc.onmessage=e=>{
      chain=chain.then(async()=>{
        if(channel!==dc)return;
        if(typeof e.data==="string"){
          if(e.data.length>16384)throw Error("Invalid message");
          const message=JSON.parse(e.data);
          if(pilot&&!merchant&&message.type==="pong"){heartbeatAt=Date.now();return;}
          if(privateChannel && message.type==="test-offer" && merchant){
            if(expected||incomingTest||received||!/^[-a-f0-9]{36}$/.test(message.id)||message.slug!==slug)throw Error("Invalid test order");
            const manifest=message.manifest?.files&&pilot?validateBatchManifest(message.manifest):validateTestManifest(message.manifest);
            if(!confirm("Receive non-sensitive test order ("+(manifest.files?.length||1)+" document(s)) for ₹"+(manifest.total/100).toFixed(2)+"?")){dc.send(JSON.stringify({type:"test-decline",id:message.id}));return;}
            if(channel!==dc)return;
            incomingTest={id:message.id,manifest,parts:[],offset:0};
            dc.send(JSON.stringify({type:"test-next",id:message.id,offset:0}));
            return;
          }
          if(privateChannel && !merchant && message.type==="test-next"){
            const job=sendingTest;
            if(!job||message.id!==job.id||message.offset!==job.offset||job.offset>=job.file.size)throw Error("Invalid transfer checkpoint");
            const frame=await job.file.slice(job.offset,job.offset+frameSize).arrayBuffer();
            if(channel!==dc||sendingTest!==job)return;
            job.offset+=frame.byteLength;
            dc.send(frame);status("Sending test document "+Math.floor(job.offset/job.file.size*100)+"% · awaiting verified receipt");
            return;
          }
          if(privateChannel && !merchant && message.type==="test-decline"){
            if(message.id!==sendingTest?.id)throw Error("Invalid decline");
            sendingTest=null;sent=false;status(message.reason||"Shop declined the order.");
            if(pilot)resumeDiscovery();
            return;
          }
          if(merchant){
            if(expected || message.type!=="sample" || !/^[a-f0-9-]{36}$/.test(message.id) || message.slug!==slug || message.bytes!==sample.byteLength || message.sha!==await sha(sample))throw Error("Invalid practice sample");
            price(message.settings);expected=message;
          }else{
            if(!sent || message.type!=="receipt" || message.id!==ticket || !/^\d{4}-\d{2}-\d{2}-\d{3,}$/.test(message.token))throw Error("Invalid receipt");
            if(sendingTest && (message.total!==sendingTest.manifest.total||sendingTest.offset!==sendingTest.file.size))throw Error("Invalid test receipt");
            received=true;status("Verified delivery acknowledged by merchant. Practice token "+message.token);
            if(pilot){sent=false;sendingTest=null;resumeDiscovery();}
          }
        }else{
          if(privateChannel && merchant && incomingTest){
            const job=incomingTest;
            if(received||!(e.data instanceof ArrayBuffer)||e.data.byteLength!==Math.min(frameSize,manifestBytes(job.manifest)-job.offset))throw Error("Invalid test file chunk");
            job.parts.push(e.data);job.offset+=e.data.byteLength;
            if(job.offset<manifestBytes(job.manifest)){
              dc.send(JSON.stringify({type:"test-next",id:job.id,offset:job.offset}));return;
            }
            const blob=job.manifest.files?await verifyBatch(job.manifest,job.parts):await verifyTestFile(job.manifest,job.parts);
            if(channel!==dc)return;
            const order=await storeOrder(job.id,null,blob,job.manifest);
            if(channel!==dc)return;
            incomingTest=null;received=true;
            dc.send(JSON.stringify({type:"receipt",id:job.id,token:order.token,total:job.manifest.total}));
            status("Verified test document stored. Practice token "+order.token);await render();return;
          }
          if(!merchant || !expected || received || !(e.data instanceof ArrayBuffer) || e.data.byteLength!==sample.byteLength || await sha(e.data)!==expected.sha)throw Error("Sample integrity check failed");
          const order=await storeOrder(expected.id,expected.settings,e.data);
          if(channel!==dc)return;
          dc.send(JSON.stringify({type:"receipt",id:expected.id,token:order.token}));
          received=true;status("Verified and saved in this browser. Practice token "+order.token);await render();
        }
      }).catch(e=>{if(channel===dc)status(e.message);dc.close();});
    };
  }
  function make(){
    reset();
    if(!window.RTCPeerConnection || !crypto.subtle)throw Error("This browser does not support secure WebRTC.");
    pc=new RTCPeerConnection({iceServers:get("stun").checked?[{urls:"stun:stun.l.google.com:19302"}]:[]});
    pc.onconnectionstatechange=()=>{if(pc?.connectionState==="failed")status("Direct connection failed. Try a different network or enable STUN and exchange fresh codes.");};
    return pc;
  }
  if(merchant){
    if(!pilot)action("Accept customer offer",async()=>{
      const offer=decode(get("in").value,"offer"), connection=make();
      connection.ondatachannel=e=>bind(e.channel);
      await connection.setRemoteDescription(offer);
      get("out").value=encode(await gather(connection,await connection.createAnswer()));
      status("Copy this answer to the customer device.");
    });
    action(pilot?"Clear All Local Data — Keep Me Logged In":"Clear received practice files",async()=>{
      if(pilot&&activeTransfers.size)throw Error("Wait until orders finish receiving.");
      if(confirm("Delete local test documents?")){
        clearing=true;
        try{await stored(true);await render();status("Practice documents cleared. Token counter retained.");}
        finally{clearing=false;}
      }
    });
    if(pilot){
      const start=async()=>{
        shopController?.abort();
        const controller=shopController=new AbortController();
        status("Starting shop discovery…");
        await listenShop(identity,controller.signal,status,dc=>{
          if(controller.signal.aborted){dc.close();return;}
          bindPilotMerchant(dc);
        });
      };
      const tools=document.createElement("details");tools.innerHTML="<summary>Shop settings</summary>";tools.className="shop-tools";
      const clear=get("buttons").querySelector("button");if(clear)tools.append(clear);
      tools.append(action("Start / retry receiving",start));
      tools.append(action("Pause receiving",()=>{shopController?.abort();reset();status("Receiving paused.");}));
      tools.append(action("Log out",async()=>{shopController?.abort();reset();await logoutShop(slug);location.reload();}));
      section.append(tools);
      testBox.hidden=true;
      const link=new URL(location.href);link.search="?customer="+slug;link.hash="";
      const a=document.createElement("a");a.href=link.href;a.textContent="Open customer page";a.className="btn";
      const qrPanel=document.createElement("details");qrPanel.innerHTML="<summary>Customer QR and link</summary>";
      const qr=qrcode(0,"M");qr.addData(link.href);qr.make();
      const image=new Image();image.src=qr.createDataURL(5);image.width=220;image.alt="Permanent customer QR for "+identity.name;
      const copy=document.createElement("button");copy.type="button";copy.textContent="Copy customer link";
      copy.onclick=async()=>{try{await navigator.clipboard.writeText(link.href);copy.textContent="Copied";}catch{prompt("Copy customer link",link.href);}};
      qrPanel.append(image,document.createElement("br"),copy,a);
      get("buttons").after(qrPanel);
      void start().catch(e=>status(e.message));
    }
    render().catch(e=>status(e.message));
  }else{
    if(!pilot)action("Create customer offer",async()=>{
      outgoing=settings();price(outgoing);
      const chosen=outgoing, connection=make();outgoing=chosen;
      bind(connection.createDataChannel("practice"));
      get("out").value=encode(await gather(connection,await connection.createOffer()));
      status("Copy this offer to the merchant device.");
    });
    if(!pilot)action("Connect to merchant",async()=>{
      if(!pc)throw Error("Create an offer first.");
      await pc.setRemoteDescription(decode(get("in").value,"answer"));
      if(channel?.readyState!=="open")status("Connecting…");
    });
    const sendTest=document.createElement("button");sendTest.type="button";sendTest.className="primary submit-order";sendTest.textContent=pilot?"Submit test order":"Submit test document";testBox.append(sendTest);
    sendTest.onclick=async()=>{
      sendTest.disabled=true;
      let started=false;
      try{
        if(!testBox.querySelector("#test-consent").checked||!selectedManifest||!selectedFile)throw Error("Choose a test file and confirm it contains no private data.");
        const manifest=selectedManifest, file=selectedFile, id=crypto.randomUUID();
        if(!pilot&&!confirm("Submit "+(manifest.files?.length||1)+" document(s) for ₹"+(manifest.total/100).toFixed(2)+"?"))return;
        if(pilot){
          if(submitting||(sent&&!received&&channel?.readyState==="open"))throw Error("An order is still being transferred.");
          // Reuse the authenticated data channel established on page load.
          const connection=await checkMerchant();
          if(!connection||connection.readyState!=="open")throw Error("Shop unavailable. Please try again when connected.");
          submitting=true;started=true;stopProbe();
          received=false;
        }else{
          if(!privateChannel||channel?.readyState!=="open")throw Error("Connect through an approved private PeerJS invitation first.");
          if(sent)throw Error("An order is already submitted on this connection. Create a fresh invitation.");
        }
        const dc=channel;
        sendingTest={id,file,manifest,offset:0};ticket=id;sent=true;
        dc.send(JSON.stringify({type:"test-offer",id,slug,manifest}));
        status("Waiting for merchant approval.");
      }catch(e){
        status(e.message);
        if(started){
          pilotConnection?.abort();reset();status(e.message);
          if(/identity verification/.test(e.message))showAvailability("rejected","Merchant identity could not be verified. No documents were sent.");
          resumeDiscovery();
        }
      }finally{sendTest.disabled=false;}
    };
    if(!pilot)action("Send sample document",async()=>{
      if(channel?.readyState!=="open")throw Error("Connect to the merchant first.");
      if(sent)throw Error("Sample already sent. Reset to start another test.");
      const id=crypto.randomUUID(), digest=await sha(sample);
      channel.send(JSON.stringify({type:"sample",id,slug,settings:outgoing,bytes:sample.byteLength,sha:digest}));
      ticket=id;sent=true;channel.send(sample);status("Sent. Waiting for storage acknowledgement.");
    });
  }
  if(pilot){
    if(!merchant){
      void checkMerchant();
      window.addEventListener("online",()=>void checkMerchant());
      window.addEventListener("offline",()=>{
        stopProbe();pilotConnection?.abort();showAvailability("offline","No internet connection");
      });
    }
    if(!merchant){
      section.querySelector("h2").after(availability);
      testBox.after(get("status"));
    }
    window.addEventListener("pagehide",()=>{leaving=true;stopProbe();clearInterval(heartbeat);shopController?.abort();pilotConnection?.abort();channel?.close();});
    window.addEventListener("pageshow",e=>{if(e.persisted)location.reload();});
    return;
  }
  action("Copy my connection code",async()=>{
    if(!get("out").value)throw Error("Generate a connection code first.");
    if(navigator.clipboard)try{await navigator.clipboard.writeText(get("out").value);return;}catch{}
    get("out").focus();get("out").select();status("Copy the selected code manually.");
  });
  action("Reset connection",reset);
  // Optional trusted signaling host. Manual offer/answer remains available.
  async function enablePairing(){
    const cfg=await fetch("../auth/deployment.json",{cache:"no-cache"}).then(r=>{if(!r.ok)throw Error("Config unavailable");return r.json();});
    if(!cfg.practiceSignalOrigin)return;
    const base=new URL(cfg.practiceSignalOrigin);
    const local=location.hostname==="127.0.0.1" && base.origin==="http://127.0.0.1:3100";
    if(base.origin!==cfg.practiceSignalOrigin || (!local && base.protocol!=="https:"))return;
    const endpoint=base.origin.replace(/^http/,"ws")+"/practice-signal";
    const label=document.createElement("label");
    label.textContent=merchant?"Private one-time invitation":"Merchant invitation";
    const invite=document.createElement("input");
    invite.id="peer-invite";invite.maxLength=32;invite.readOnly=merchant;invite.autocomplete="off";invite.spellcheck=false;
    label.append(invite);get("buttons").before(label);
    action(merchant?"Create private invitation":"Join private invitation",async()=>{
      const code=invite.value.trim();
      if(!merchant && !/^[a-f0-9]{32}$/.test(code))throw Error("Paste the merchant's 32-character invitation.");
      const chosen=merchant?null:settings();
      if(chosen)price(chosen);
      const connection=make();
      if(merchant)connection.ondatachannel=e=>bind(e.channel);
      else{outgoing=chosen;bind(connection.createDataChannel("practice"));}
      const ws=signalSocket=new WebSocket(endpoint);
      const send=m=>ws.send(JSON.stringify(m));
      let chain=Promise.resolve();
      ws.onopen=()=>send(merchant?{type:"create",slug}:{type:"join",slug,code});
      ws.onerror=()=>status("Automatic signaling unavailable. Use manual connection codes.");
      ws.onclose=()=>{if(channel?.readyState!=="open" && !received)status("Invitation expired or signaling disconnected. Create a fresh invitation or use manual codes.");};
      ws.onmessage=e=>{
        chain=chain.then(async()=>{
          if(ws!==signalSocket)return;
          const m=JSON.parse(e.data);
          if(m.type==="invite" && merchant){
            invite.value=m.code;status("Share this private one-time invitation with the customer.");
          }else if(m.type==="joined"){
            status("Peer joined. Connecting…");
            if(!merchant){
              const d=await gather(connection,await connection.createOffer());
              send({type:"offer",sdp:d.sdp});
            }
          }else if(m.type==="offer" && merchant){
            await connection.setRemoteDescription({type:"offer",sdp:m.sdp});
            const d=await gather(connection,await connection.createAnswer());
            send({type:"answer",sdp:d.sdp});
          }else if(m.type==="answer" && !merchant){
            await connection.setRemoteDescription({type:"answer",sdp:m.sdp});
          }else throw Error("Unexpected signaling response");
        }).catch(e=>{status(e.message);ws.close();});
      };
    });
    if(merchant)action("Copy private invitation",async()=>{
      if(!invite.value)throw Error("Create an invitation first.");
      try{await navigator.clipboard.writeText(invite.value);}catch{invite.focus();invite.select();}
    });
  }
  enablePairing().catch(()=>{});
  const cloudBox=document.createElement("details");
  cloudBox.innerHTML='<summary>Automatic pairing — PeerJS Cloud</summary><p>No self-hosted signaling server needed for this practice mode. Both devices must be online. PeerJS and STUN services receive connection metadata. Only the built-in sample is sent. Share invitations privately and approve the connection on the merchant device.</p><label>Private invitation or link<input id="cloud-code" autocomplete="off" spellcheck="false" maxlength="2048"></label><div class="row" id="cloud-actions"></div><p id="cloud-info"></p><div id="cloud-qr"></div>';
  section.append(cloudBox);
  const cloudCode=cloudBox.querySelector("#cloud-code"), cloudInfo=cloudBox.querySelector("#cloud-info");
  const cloudButton=(label,fn)=>{
    const b=document.createElement("button");b.type="button";b.textContent=label;cloudBox.querySelector("#cloud-actions").append(b);
    b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){status(e.message);cloudInfo.textContent=e.message;}finally{b.disabled=false;}};
  };
  if(merchant)cloudCode.readOnly=true;
  else{
    const code=new URLSearchParams(location.hash.slice(1)).get("peer");
    if(code && /^[a-f0-9]{32}$/.test(code)){
      cloudCode.value=code;cloudBox.open=true;
      history.replaceState(null,"",location.pathname+location.search);
    }
  }
  cloudButton(merchant?"Create online invitation":"Find invited merchant",async()=>{
    if(!navigator.onLine)throw Error("Internet is offline. Try manual codes on the same network.");
    if(!window.isSecureContext||!window.RTCPeerConnection||!crypto.subtle)throw Error("Secure WebRTC is unavailable.");
    const code=merchant?newInvite():readInvite(cloudCode.value,location.href,slug);
    const chosen=merchant?null:settings();if(chosen)price(chosen);
    reset();outgoing=chosen;cloudCode.value=code;
    const controller=cloudController=new AbortController();
    const link=new URL(location.href);link.search="?customer="+slug;link.hash="peer="+code;
    if(merchant)cloudInfo.textContent="Starting online invitation…";
    await startCloud({merchant,slug,code,signal:controller.signal,
      onStatus:message=>{if(!controller.signal.aborted){
        status(message);cloudInfo.textContent=message;
        if(merchant && message.startsWith("Online invitation ready.")){
          const qr=qrcode(0,"M");qr.addData(link.href);qr.make();
          const image=new Image();image.src=qr.createDataURL(5);image.alt="Private customer invitation QR";image.width=220;
          const text=document.createElement("p");text.textContent="Scan privately on the customer device. The invitation is single-use and expires in ten minutes.";
          cloudBox.querySelector("#cloud-qr").replaceChildren(image,text);
        }else if(merchant)cloudBox.querySelector("#cloud-qr").replaceChildren();
      }},
      approve:()=>confirm("Approve this invited practice customer? No personal files are accepted."),
      onReady:dc=>{if(!controller.signal.aborted){bind(dc,true);cloudInfo.textContent="Private connection verified.";cloudBox.querySelector("#cloud-qr").replaceChildren();}}
    });
  });
  if(merchant)cloudButton("Copy customer invitation link",async()=>{
    if(!cloudBox.querySelector("#cloud-qr img")||!cloudCode.value)throw Error("Create an active online invitation first.");
    const link=new URL(location.href);link.search="?customer="+slug;link.hash="peer="+cloudCode.value;
    try{await navigator.clipboard.writeText(link.href);cloudInfo.textContent="Invitation link copied.";}catch{prompt("Copy private invitation link",link.href);}
  });
  cloudButton("Check network compatibility",async()=>{
    if(!navigator.onLine)throw Error("Internet offline.");
    if(!window.isSecureContext||!window.RTCPeerConnection)throw Error("Secure WebRTC unsupported.");
    const probe=new RTCPeerConnection(iceOptions().config);
    const routes=new Set();
    try{
      probe.createDataChannel("route-check");
      probe.onicecandidate=e=>{if(e.candidate?.type)routes.add(e.candidate.type);};
      await gather(probe,await probe.createOffer());
      cloudInfo.textContent=routes.has("srflx")?"STUN route detected. Peer-to-peer connection may work; TURN is not configured.":routes.has("host")?"Local route detected. Internet-assisted STUN route not confirmed; try the same Wi-Fi.":"No connection candidates found. Check browser permissions, VPN and network restrictions.";
    }finally{probe.close();}
  });
  window.addEventListener("pagehide",()=>{cloudController?.abort();signalSocket?.close();channel?.close();pc?.close();});
}
init().catch(e=>{
  console.error("Practice transfer:",e.message);
  const out=document.querySelector("[role=alert]");if(out)out.textContent=e.message;
});
