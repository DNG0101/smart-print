import { WebSocketServer } from "ws";
import { randomBytes } from "node:crypto";

// Optional, bounded signaling for synthetic practice sessions. No file relay,
// account credentials, database persistence, or real order API access.
export function installPracticeSignaling(server, origin) {
  const allowed = new Set(["https://dng0101.github.io"]);
  if (origin === "http://127.0.0.1:3100") allowed.add("http://127.0.0.1:8008");
  const rooms = new Map();
  const sockets = new WebSocketServer({ noServer:true, maxPayload:32000, perMessageDeflate:false });
  const slugPattern = /^(?:venkateshwara-xerox|sai-xerox|demo-[a-z0-9-]{2,45}-[a-f0-9]{12})$/;
  const send=(ws,msg)=>{if(ws?.readyState===1)ws.send(JSON.stringify(msg));};
  function end(room) {
    if(rooms.get(room.code)!==room)return;
    rooms.delete(room.code);
    clearTimeout(room.timer);
    for(const ws of [room.merchant,room.customer]) {
      if(ws?.readyState===1)ws.close(1000);
    }
  }
  server.on("upgrade",(req,sock,head)=>{
    if(req.url!=="/practice-signal")return;
    if(process.env.PRACTICE_SIGNAL!=="1" || req.headers.host!==new URL(origin).host ||
       !allowed.has(req.headers.origin) || sockets.clients.size>=64) {sock.destroy();return;}
    sockets.handleUpgrade(req,sock,head,ws=>{
      let room, role, stage=0;
      const initial=setTimeout(()=>ws.terminate(),5000);
      ws.on("error",()=>ws.terminate());
      ws.on("close",()=>{
        clearTimeout(initial);
        if(room)end(room);
      });
      ws.on("message",(raw,binary)=>{
        try {
          if(binary)throw Error("Only signaling is supported");
          const m=JSON.parse(raw.toString());
          if(!room){
            if(!slugPattern.test(m.slug) || raw.length>512)throw Error("Bad shop");
            if(m.type==="create"){
              if(rooms.size>=32)throw Error("Capacity");
              const code=randomBytes(16).toString("hex");
              room={code,slug:m.slug,merchant:ws,customer:null,offered:false,answered:false};
              role="merchant";rooms.set(code,room);
              room.timer=setTimeout(()=>end(room),180000);
              send(ws,{type:"invite",code});
            }else if(m.type==="join" && /^[a-f0-9]{32}$/.test(m.code)){
              const found=rooms.get(m.code);
              if(!found || found.slug!==m.slug || found.customer)throw Error("Invalid or used invite");
              room=found;role="customer";room.customer=ws;
              send(ws,{type:"joined"});
              send(room.merchant,{type:"joined"});
            }else throw Error("Invalid action");
            clearTimeout(initial);
            return;
          }
          if(++stage>2 || !room.customer || typeof m.sdp!=="string" || m.sdp.length>30000)throw Error("Invalid signal");
          if(role==="customer" && m.type==="offer" && !room.offered){
            room.offered=true;send(room.merchant,{type:"offer",sdp:m.sdp});
          }else if(role==="merchant" && m.type==="answer" && room.offered && !room.answered){
            room.answered=true;send(room.customer,{type:"answer",sdp:m.sdp});
          }else throw Error("Invalid sequence");
        }catch{ws.close(1008,"Invalid or expired practice connection");}
      });
    });
  });
  server.on("close",()=>{
    for(const room of rooms.values())end(room);
    for(const ws of sockets.clients)ws.terminate();
    sockets.close();
  });
}
