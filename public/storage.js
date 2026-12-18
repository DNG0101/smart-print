const db = new Promise((resolve, reject) => {
  const r = indexedDB.open("smart-print:v1", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("records");
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
async function tx(mode, fn) {
  const t = (await db).transaction("records", mode),
    request = fn(t.objectStore("records"));
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve(request?.result);
    t.onabort = () => reject(t.error);
  });
}
export const removeOne = (key) => tx("readwrite", (s) => s.delete(key));
const bounds = (k) => IDBKeyRange.bound(k, k + "\uffff");
export const remove = (prefix) =>
    tx("readwrite", (s) => s.delete(bounds(prefix))),
  keys = (k) => tx("readonly", (s) => s.getAllKeys(bounds(k)));
export const serial = (name, fn) =>
  navigator.locks ? navigator.locks.request("print:" + name, fn) : fn();
// Only the authenticated shop gets its vault material. Keep the imported key in memory.
let vault;
const aad = (k) => new TextEncoder().encode(k);
export async function unlock(base64) {
  vault = await crypto.subtle.importKey(
    "raw",
    Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}
export async function put(k, value) {
  if (k.startsWith("merchant:")) {
    const iv = crypto.getRandomValues(new Uint8Array(12)),
      blob = value instanceof Blob;
    const data = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad(k) },
      vault,
      blob ? await value.arrayBuffer() : value,
    );
    value = { iv, data, blob };
  }
  return tx("readwrite", (s) => s.put(value, k));
}
export async function read(k) {
  const result = await tx("readonly", (s) => s.get(k));
  if (!result || !k.startsWith("merchant:")) return result;
  const data = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: result.iv, additionalData: aad(k) },
    vault,
    result.data,
  );
  return result.blob ? new Blob([data]) : data;
}
export const parts = async (prefix) =>
  Promise.all((await keys(prefix)).map(read));
