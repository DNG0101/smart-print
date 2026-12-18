import {signChallenge,verifyShop,pilotSlug} from "../auth/pilot-identity.js";
import {adapter,iceOptions,newInvite} from "./cloud-pair.js";
const peerID=slug=>"sp-pilot-"+slug;
async function peerClass(){
 await import("./vendor/peerjs-1.5.5.min.js");
 if(typeof window.Peer!=="function")throw Error("PeerJS unavailable");
 return window.Peer;
}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
// Only the browser that owns the key matching the URL can answer a fresh
// challenge. PeerJS signaling remains a trusted dependency, not an identity registry.
export async function listenShop(identity,signal,status,onReady){
 if(!pilotSlug.test(identity.slug))throw Error("Invalid shop");
 const Peer=await peerClass();
 if(signal.aborted)return;
 const peer=new Peer(peerID(identity.slug),iceOptions());
 let busy=null,timer,attempts=0;
 const pending=new Set();
 function stop(){clearTimeout(timer);for(const c of pending)c.close();busy?.close();peer.destroy();}
 signal.addEventListener("abort",stop,{once:true});
 if(signal.aborted){stop();return;}
 peer.on("open",()=>{attempts=0;clearTimeout(timer);timer=null;status("Shop online · accepting test orders");});
 peer.on("error",e=>{if(!signal.aborted)status(e.type==="unavailable-id"?"Shop is already open elsewhere or the previous connection is being released. Retry receiving.":"Shop discovery error ("+(e.type||"network")+"). Retry receiving.");});
 peer.on("disconnected",()=>{
  if(signal.aborted||timer)return;
  const retry=()=>{timer=null;if(signal.aborted||!peer.disconnected)return;if(attempts++>=3){status("Shop offline. Retry receiving.");return;}try{peer.reconnect();}catch{}if(peer.disconnected&&!timer)timer=setTimeout(retry,3000);};
  status("Shop reconnecting…");timer=setTimeout(retry,1000);
 });
 peer.on("connection",conn=>{
  if(signal.aborted||busy||pending.size>=2||conn.metadata?.kind!=="sp-pilot-v1"||conn.metadata?.slug!==identity.slug){conn.on("open",()=>conn.close());conn.close();return;}
  pending.add(conn);let done=false,started=false;
  const expire=setTimeout(()=>conn.close(),15000);
  conn.on("close",()=>{clearTimeout(expire);pending.delete(conn);if(busy===conn){busy=null;if(!signal.aborted)status("Shop online · accepting test orders");}});
  conn.on("error",()=>conn.close());
  const hello=async raw=>{
   try{
    if(started||typeof raw!=="string"||raw.length>256)throw Error("Invalid challenge");
    started=true;
    const m=JSON.parse(raw);
    if(m.type!=="identify"||! /^[a-f0-9]{32}$/.test(m.nonce))throw Error("Invalid challenge");
    const signature=await signChallenge(identity,m.nonce);
    if(signal.aborted||busy||!conn.open)throw Error("Shop busy");
    busy=conn;done=true;clearTimeout(expire);pending.delete(conn);conn.off("data",hello);
    const dc=adapter(conn);onReady(dc);
    conn.send(JSON.stringify({type:"identity",publicKey:identity.publicKey,signature}));
   }catch{conn.close();}
  };
  conn.on("data",hello);
 });
}
async function connectOnce(Peer,slug,signal,status){
 return new Promise((resolve,reject)=>{
  const peer=new Peer(iceOptions());let conn,finished=false,nonce=newInvite();
  const timeout=setTimeout(()=>fail(Error("Shop connection timed out")),15000);
  function fail(e){if(finished)return;finished=true;clearTimeout(timeout);signal.removeEventListener("abort",cancel);conn?.close();peer.destroy();reject(e);}
  function cancel(){if(finished){conn?.close();peer.destroy();}else fail(Error("Cancelled"));}
  signal.addEventListener("abort",cancel,{once:true});if(signal.aborted){cancel();return;}
  peer.on("error",e=>fail(Error("Shop unavailable ("+(e.type||"network")+")")));
  peer.on("open",()=>{
   if(finished)return;
   conn=peer.connect(peerID(slug),{reliable:true,serialization:"binary",metadata:{kind:"sp-pilot-v1",slug}});
   if(!conn){fail(Error("Connection unavailable"));return;}
   conn.on("open",()=>conn.send(JSON.stringify({type:"identify",nonce})));
   conn.on("close",()=>{if(!finished)fail(Error("Shop busy or offline"));else{signal.removeEventListener("abort",cancel);peer.destroy();}});
   conn.on("error",e=>fail(e));
   const identify=async raw=>{
    try{
     if(finished||typeof raw!=="string"||raw.length>1024)throw Error("Invalid shop response");
     const m=JSON.parse(raw);
     if(m.type!=="identity"||!await verifyShop(slug,nonce,m.publicKey,m.signature))throw Error("Shop identity verification failed");
     if(finished||!conn.open)throw Error("Connection closed");
     finished=true;clearTimeout(timeout);conn.off("data",identify);
     resolve(adapter(conn));
    }catch(e){fail(e);}
   };
   conn.on("data",identify);
  });
 });
}
export async function findShop(slug,signal,status){
 if(!pilotSlug.test(slug))throw Error("Invalid shop URL");
 const Peer=await peerClass();
 let last;
 for(let n=0;n<3&&!signal.aborted;n++){
  status("Finding shop · attempt "+(n+1));
  try{return await connectOnce(Peer,slug,signal,status);}catch(e){last=e;if(/identity verification/.test(e.message))throw e;}
  if(n<2&&!signal.aborted)await delay(1000*2**n);
 }
 throw last||Error("Connection cancelled");
}
