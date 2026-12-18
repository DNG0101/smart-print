import { defaults, quote } from "./public/pricing.js";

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
async function storeOrder(id, settings, bytes) {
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
        if(lookup.result){result=lookup.result; if(result.slug!==slug)tx.abort(); return;}
        const date=day(), key=slug+":"+date, count=counters.get(key);
        count.onsuccess=()=>{
          const n=(count.result || 0)+1;
          counters.put(n,key);
          result={id,slug,date,token:date+"-"+String(n).padStart(3,"0"),settings,
            document:new Blob([bytes],{type:"text/plain"}),created:Date.now()};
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
function init(){
  if(!validSlug.test(slug) || params.size!==1 || (!params.has("merchant")&&!params.has("customer")))return;
  const section=document.createElement("section");
  section.innerHTML='<h2>Browser-to-browser transfer lab</h2><p>Educational test only. Sends a built-in sample text document, not your files. Exchange the connection codes privately with the other test device. A direct connection may fail on restricted networks. No real login, orders or payments.</p><label><input type="checkbox" id="peer-stun"> Use Google public STUN (optional; sends connection discovery requests to Google)</label><label>Received connection code<textarea id="peer-in" rows="3" maxlength="30000" autocomplete="off" spellcheck="false"></textarea></label><label>My connection code<textarea id="peer-out" rows="3" readonly></textarea></label><div class="row" id="peer-buttons"></div><p id="peer-status" role="status" aria-live="polite">Not connected.</p><div id="peer-orders"></div>';
  document.querySelector("main").append(section);
  const get=id=>section.querySelector("#peer-"+id), status=s=>get("status").textContent=s;
  let pc, channel, expected, outgoing, sent=false, received=false, ticket;
  const action=(label,fn)=>{
    const b=document.createElement("button");b.type="button";b.textContent=label;get("buttons").append(b);
    b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){status(e.message);}finally{b.disabled=false;}};
    return b;
  };
  async function render(){
    if(!merchant)return;
    const el=get("orders");el.replaceChildren();
    for(const order of (await stored()).sort((a,b)=>b.created-a.created)){
      const row=document.createElement("article"), title=document.createElement("h3");
      title.textContent="Received practice token "+order.token;
      const detail=document.createElement("p");detail.textContent="Verified sample document · ₹"+(price(order.settings)/100).toFixed(2);
      const download=document.createElement("button");download.textContent="Download verified sample";
      download.onclick=()=>{const url=URL.createObjectURL(order.document);const a=document.createElement("a");a.href=url;a.download="smart-print-sample.txt";a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);};
      row.append(title,detail,download);el.append(row);
    }
  }
  function reset(){
    channel?.close();pc?.close();pc=null;channel=null;expected=null;outgoing=null;sent=false;received=false;ticket=null;
    get("out").value="";status("Not connected.");
  }
  function bind(dc){
    channel=dc;dc.binaryType="arraybuffer";
    dc.onopen=()=>status(merchant?"Connected. Waiting for sample.":"Connected. Send the sample document.");
    dc.onclose=()=>{if(!received)status("Connection closed. Exchange fresh codes to retry.");};
    dc.onerror=()=>status("Data channel error. Exchange fresh connection codes.");
    let chain=Promise.resolve();
    dc.onmessage=e=>{
      chain=chain.then(async()=>{
        if(typeof e.data==="string"){
          if(e.data.length>2048)throw Error("Invalid message");
          const message=JSON.parse(e.data);
          if(merchant){
            if(expected || message.type!=="sample" || !/^[a-f0-9-]{36}$/.test(message.id) || message.slug!==slug || message.bytes!==sample.byteLength || message.sha!==await sha(sample))throw Error("Invalid practice sample");
            price(message.settings);expected=message;
          }else{
            if(!sent || message.type!=="receipt" || message.id!==ticket || !/^\d{4}-\d{2}-\d{2}-\d{3,}$/.test(message.token))throw Error("Invalid receipt");
            received=true;status("Verified delivery acknowledged by merchant. Practice token "+message.token);
          }
        }else{
          if(!merchant || !expected || received || !(e.data instanceof ArrayBuffer) || e.data.byteLength!==sample.byteLength || await sha(e.data)!==expected.sha)throw Error("Sample integrity check failed");
          const order=await storeOrder(expected.id,expected.settings,e.data);
          dc.send(JSON.stringify({type:"receipt",id:expected.id,token:order.token}));
          received=true;status("Verified and saved in this browser. Practice token "+order.token);await render();
        }
      }).catch(e=>{status(e.message);dc.close();});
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
    action("Accept customer offer",async()=>{
      const offer=decode(get("in").value,"offer"), connection=make();
      connection.ondatachannel=e=>bind(e.channel);
      await connection.setRemoteDescription(offer);
      get("out").value=encode(await gather(connection,await connection.createAnswer()));
      status("Copy this answer to the customer device.");
    });
    action("Clear received practice files",async()=>{
      if(confirm("Delete practice documents for this shop?")){await stored(true);await render();status("Practice documents cleared. Token counter retained.");}
    });
    render().catch(e=>status(e.message));
  }else{
    action("Create customer offer",async()=>{
      outgoing=settings();price(outgoing);
      const chosen=outgoing, connection=make();outgoing=chosen;
      bind(connection.createDataChannel("practice"));
      get("out").value=encode(await gather(connection,await connection.createOffer()));
      status("Copy this offer to the merchant device.");
    });
    action("Connect to merchant",async()=>{
      if(!pc)throw Error("Create an offer first.");
      await pc.setRemoteDescription(decode(get("in").value,"answer"));
      status("Connecting…");
    });
    action("Send sample document",async()=>{
      if(channel?.readyState!=="open")throw Error("Connect to the merchant first.");
      if(sent)throw Error("Sample already sent. Reset to start another test.");
      const id=crypto.randomUUID(), digest=await sha(sample);
      channel.send(JSON.stringify({type:"sample",id,slug,settings:outgoing,bytes:sample.byteLength,sha:digest}));
      ticket=id;sent=true;channel.send(sample);status("Sent. Waiting for storage acknowledgement.");
    });
  }
  action("Copy my connection code",async()=>{
    if(!get("out").value)throw Error("Generate a connection code first.");
    if(navigator.clipboard)try{await navigator.clipboard.writeText(get("out").value);return;}catch{}
    get("out").focus();get("out").select();status("Copy the selected code manually.");
  });
  action("Reset connection",reset);
  window.addEventListener("pagehide",()=>{channel?.close();pc?.close();});
}
try{init();}catch(e){console.error("Practice transfer:",e.message);}
