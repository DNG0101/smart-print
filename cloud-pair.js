// Private, consent-based rendezvous adapted from wifi-file-transfer-web.
// PeerJS Cloud sees signaling metadata, not the built-in practice document.
const encoder=new TextEncoder();
const validCode=c=>typeof c==="string" && /^[a-f0-9]{32}$/.test(c);
const hex=b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,"0")).join("");
const bytes=h=>Uint8Array.from(h.match(/../g),x=>parseInt(x,16));
export const newInvite=()=>hex(crypto.getRandomValues(new Uint8Array(16)));
export async function roomId(slug,code){
  if(!validCode(code)||!/^[a-z0-9-]{1,90}$/.test(slug))throw Error("Invalid invitation");
  return "sp-practice-"+hex(await crypto.subtle.digest("SHA-256",encoder.encode("smart-print-v1:"+slug+":"+code)));
}
async function proofKey(code){
  if(!validCode(code))throw Error("Invalid invitation");
  return crypto.subtle.importKey("raw",bytes(code),{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
}
function challenge(role,slug,c,m){
  if(!["merchant","customer","ready"].includes(role)||!validCode(c)||!validCode(m))throw Error("Invalid challenge");
  return encoder.encode(JSON.stringify(["sp-practice-v1",role,slug,c,m]));
}
export async function proof(code,role,slug,c,m){
  return hex(await crypto.subtle.sign("HMAC",await proofKey(code),challenge(role,slug,c,m)));
}
export async function verify(code,role,slug,c,m,value){
  return typeof value==="string" && /^[a-f0-9]{64}$/.test(value) &&
    crypto.subtle.verify("HMAC",await proofKey(code),bytes(value),challenge(role,slug,c,m));
}
export function iceOptions(){
  return {debug:0,config:{iceServers:[
    {urls:"stun:stun.l.google.com:19302"},
    {urls:"stun:stun.cloudflare.com:3478"}
  ]}};
}
export function readInvite(input,base,slug){
  let value=input.trim();
  if(/^https?:\/\//i.test(value)){
    const link=new URL(value),here=new URL(base);
    if(link.origin!==here.origin||link.pathname.replace(/index\.html$/,"")!==here.pathname.replace(/index\.html$/,"")||
       link.searchParams.size!==1||link.searchParams.get("customer")!==slug)throw Error("Invitation belongs to another shop or website");
    value=new URLSearchParams(link.hash.slice(1)).get("peer")||"";
  }
  if(!validCode(value))throw Error("Enter the 32-character private invitation or its link.");
  return value;
}
// Adapter lets the existing native WebRTC sample receiver use PeerJS without
// duplicating the verified document storage and receipt protocol.
export function adapter(conn){
  const dc={
    get readyState(){return conn.open?"open":"closed";},
    binaryType:"arraybuffer",
    send(data){conn.send(ArrayBuffer.isView(data)?data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength):data);},
    close(){conn.close();}
  };
  let chain=Promise.resolve();
  conn.on("data",data=>{
    chain=chain.then(async()=>{
      if(data instanceof Blob)data=await data.arrayBuffer();
      if(ArrayBuffer.isView(data))data=data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength);
      dc.onmessage?.({data});
    }).catch(()=>dc.onerror?.());
  });
  conn.on("close",()=>dc.onclose?.());
  conn.on("error",()=>dc.onerror?.());
  return dc;
}
export async function startCloud({merchant,slug,code,signal,onStatus,onReady,approve}){
  const id=await roomId(slug,code);
  await import("./vendor/peerjs-1.5.5.min.js");
  if(signal.aborted)throw Error("Pairing cancelled");
  const Peer=window.Peer;
  if(typeof Peer!=="function")throw Error("PeerJS failed to load");
  const peer=merchant?new Peer(id,iceOptions()):new Peer(iceOptions());
  const expires=Date.now()+10*60*1000;
  let accepted=false,ready=false,active=null,closed=false,retries=0,reconnectTimer=null,joinTimer=null,joinAttempts=0,retryJoin=false;
  const pending=new Set(),timers=new Set(),obsolete=new WeakSet();
  function later(fn,ms){const t=setTimeout(()=>{timers.delete(t);if(!closed)fn();},ms);timers.add(t);return t;}
  function cancel(t){clearTimeout(t);timers.delete(t);}
  function stop(){
    if(closed)return;closed=true;
    signal.removeEventListener("abort",stop);
    for(const t of timers)clearTimeout(t);timers.clear();
    for(const c of pending)c.close();
    pending.clear();active?.close();peer.destroy();
  }
  signal.addEventListener("abort",stop,{once:true});
  if(signal.aborted){stop();throw Error("Pairing cancelled");}
  function fail(msg){if(!closed){onStatus(msg);stop();}}
  function handshake(conn){
    if(closed||accepted||Date.now()>expires||pending.size>=3||
       (merchant&&(conn.metadata?.kind!=="sp-practice-v1"||conn.metadata?.slug!==slug))){
      conn.on("open",()=>conn.close());conn.close();return;
    }
    pending.add(conn);
    let stage=0,c="",m="",done=false,chain=Promise.resolve();
    const timeout=later(()=>{conn.close();if(!merchant)fail("Invitation connection timed out. Try again or use manual codes.");},30000);
    const finish=()=>{
      if(closed||accepted||done||!conn.open||Date.now()>expires)throw Error("Invitation expired or used");
      done=true;accepted=true;ready=true;active=conn;pending.delete(conn);cancel(timeout);
      for(const other of pending)other.close();pending.clear();
      conn.off("data",receive);
      const dc=adapter(conn);onReady(dc);dc.onopen?.();
    };
    const receive=value=>{
      chain=chain.then(async()=>{
        if(closed||done)return;
        if(typeof value!=="string"||value.length>512)throw Error("Invalid invitation handshake");
        const x=JSON.parse(value);
        if(merchant && stage===0 && x.type==="hello" && validCode(x.c)){
          c=x.c;m=newInvite();stage=1;
          conn.send(JSON.stringify({type:"challenge",m,mac:await proof(code,"merchant",slug,c,m)}));
        }else if(!merchant && stage===1 && x.type==="challenge" && validCode(x.m) &&
          await verify(code,"merchant",slug,c,x.m,x.mac)){
          m=x.m;stage=2;
          conn.send(JSON.stringify({type:"confirm",mac:await proof(code,"customer",slug,c,m)}));
        }else if(merchant && stage===1 && x.type==="confirm" &&
          await verify(code,"customer",slug,c,m,x.mac)){
          if(Date.now()>expires||accepted||closed||!await approve())throw Error("Invitation declined or expired");
          const response=JSON.stringify({type:"ready",mac:await proof(code,"ready",slug,c,m)});
          finish();conn.send(response);
        }else if(!merchant && stage===2 && x.type==="ready" &&
          await verify(code,"ready",slug,c,m,x.mac)){
          finish();
        }else throw Error("Invitation verification failed");
      }).catch(e=>{if(!closed&&!done)onStatus(e.message);conn.close();});
    };
    conn.on("data",receive);
    conn.on("open",()=>{
      if(!merchant && stage===0){c=newInvite();stage=1;conn.send(JSON.stringify({type:"hello",c}));}
    });
    conn.on("close",()=>{
      cancel(timeout);pending.delete(conn);
      if(done){stop();return;}
      if(!merchant&&!closed&&!retryJoin&&!obsolete.has(conn))fail("Merchant invitation unavailable or declined. Ask for a fresh code.");
    });
    conn.on("error",()=>{conn.close();if(!merchant&&!closed&&!obsolete.has(conn))fail("Could not connect to merchant. Try the same Wi-Fi or manual codes.");});
  }
  function join(){
    if(closed||ready||merchant)return;
    retryJoin=false;joinAttempts++;
    onStatus("Finding invited merchant…");
    const conn=peer.connect(id,{reliable:true,serialization:"binary",metadata:{kind:"sp-practice-v1",slug}});
    if(conn)handshake(conn);else fail("Merchant connection could not be started.");
  }
  peer.on("connection",conn=>merchant?handshake(conn):conn.close());
  const opening=later(()=>fail("PeerJS Cloud did not respond. Retry or use manual codes."),20000);
  peer.on("open",()=>{
    cancel(opening);if(reconnectTimer!==null){cancel(reconnectTimer);reconnectTimer=null;}retries=0;
    if(ready)return;
    if(merchant){onStatus("Online invitation ready. Share it privately; expires in 10 minutes.");}
    else if(!pending.size&&joinTimer===null)join();
  });
  peer.on("error",e=>{
    if(ready||closed)return;
    if(!merchant&&e.type==="peer-unavailable"&&joinAttempts<4){
      if(joinTimer!==null)return;
      retryJoin=true;
      for(const conn of pending){obsolete.add(conn);conn.close();}pending.clear();
      onStatus("Merchant not found yet. Retrying discovery…");
      joinTimer=later(()=>{joinTimer=null;join();},[1000,2000,4000][joinAttempts-1]||4000);
      return;
    }
    fail("PeerJS connection unavailable ("+(e.type||"network")+"). Retry or use manual codes.");
  });
  peer.on("disconnected",()=>{
    if(ready||closed||reconnectTimer!==null)return;
    const retry=()=>{
      reconnectTimer=null;
      if(closed||ready||!peer.disconnected)return;
      if(retries>=3){fail("Pairing service offline. Use manual connection codes.");return;}
      onStatus("Reconnecting to pairing service…");retries++;
      try{peer.reconnect();}catch{}
      if(!closed&&peer.disconnected&&reconnectTimer===null)reconnectTimer=later(retry,5000);
    };
    reconnectTimer=later(retry,1000);
  });
  later(()=>{if(!ready)fail("Invitation expired. Create or request a new one.");},10*60*1000);
}
