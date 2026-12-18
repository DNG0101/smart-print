import {inspect} from "./public/files.js";
import {quote,defaults} from "./public/pricing.js";

// Deliberately bounded for the public non-commercial trial. Actual production
// documents use the separately deployed, authenticated printing application.
export const maxTestBytes=1024*1024, frameSize=16*1024;
export const mime={txt:"text/plain",png:"image/png",jpg:"image/jpeg",webp:"image/webp"};
export async function describeTestFile(file,options){
  if(!file || file.size<1 || file.size>maxTestBytes)throw Error("Choose a non-sensitive test file of 1 byte–1 MiB.");
  const kind=file.name.split(".").pop().toLowerCase().replace("jpeg","jpg");
  if(!Object.hasOwn(mime,kind))throw Error("Test upload supports TXT, PNG, JPG and WebP. The full hosted app also supports PDF.");
  const name=file.name.replace(/[\x00-\x1f\x7f/\\]/g,"_").slice(0,120);
  const meta=await inspect(file,kind);
  const q=quote([{...options,...meta}],defaults);
  return {name,item:q.items[0],total:q.total};
}
export function validateTestManifest(manifest){
  if(!manifest || typeof manifest.name!=="string" || !manifest.name.length ||
     manifest.name.length>120 || /[\x00-\x1f\x7f/\\]/.test(manifest.name) ||
     !Object.hasOwn(mime,manifest.item?.kind) ||
     manifest.item.bytes>maxTestBytes)throw Error("Invalid test document");
  const q=quote([manifest.item],defaults);
  if(q.total!==manifest.total)throw Error("Incorrect test price");
  return {name:manifest.name,item:q.items[0],total:q.total};
}
export async function verifyTestFile(manifest,parts){
  const checked=validateTestManifest(manifest), item=checked.item;
  const blob=new Blob(parts,{type:mime[item.kind]});
  if(blob.size!==item.bytes)throw Error("Incorrect file size");
  const meta=await inspect(blob,item.kind);
  if(meta.sha!==item.sha || meta.count!==item.count)throw Error("Document integrity or page-count mismatch");
  return blob;
}
