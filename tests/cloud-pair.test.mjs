import test from "node:test";
import assert from "node:assert/strict";
import {newInvite,roomId,proof,verify,readInvite,iceOptions} from "../cloud-pair.js";
test("private invitation is shop scoped and proof is role and challenge scoped",async()=>{
 const code=newInvite(),c=newInvite(),m=newInvite();
 assert.match(code,/^[a-f0-9]{32}$/);
 assert.notEqual(await roomId("shop-a",code),await roomId("shop-b",code));
 const mac=await proof(code,"merchant","shop-a",c,m);
 assert(await verify(code,"merchant","shop-a",c,m,mac));
 assert.equal(await verify(code,"customer","shop-a",c,m,mac),false);
 assert.equal(await verify(code,"merchant","shop-b",c,m,mac),false);
 assert.equal(await verify(newInvite(),"merchant","shop-a",c,m,mac),false);
 assert.equal(await verify(code,"merchant","shop-a",newInvite(),m,mac),false);
 const base="https://dng0101.github.io/smart-print/?customer=shop-a";
 assert.equal(readInvite(base+"#peer="+code,base,"shop-a"),code);
 assert.throws(()=>readInvite(base.replace("shop-a","shop-b")+"#peer="+code,base,"shop-a"));
 assert.throws(()=>readInvite("https://example.org/smart-print/?customer=shop-a#peer="+code,base,"shop-a"));
 assert(iceOptions().config.iceServers.every(s=>s.urls.startsWith("stun:")));
});
