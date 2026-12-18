import { put, read, remove, keys, parts, serial } from "./storage.js";
import { inspect } from "./files.js";
const chunk = 32768,
  sub = crypto.subtle,
  encoder = new TextEncoder();
export function connect({
  role,
  job,
  secret,
  root,
  ice,
  report,
  ack,
  forceRelay = false,
}) {
  const sender = role === "customer",
    id = job.id,
    items = job.quote.items;
  const ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/link");
  ws.binaryType = "arraybuffer";
  let pc,
    channel,
    key,
    pair,
    transport,
    timeout,
    chain = Promise.resolve(),
    closed = false,
    i = 0,
    offset = 0,
    bytes = 0;
  const send = (x) => ws.send(JSON.stringify(x));
  const heartbeat = setInterval(() => {
    if (transport === channel && channel && ws.readyState === 1)
      ws.send("keep");
  }, 20000);
  const stop = () => {
    clearInterval(heartbeat);
    closed = true;
    clearTimeout(timeout);
    pc?.close();
    ws.close();
  };
  const reset = () => {
    clearTimeout(timeout);
    timeout = setTimeout(stop, 30000);
  };
  reset();
  ws.onopen = () => send({ role, id, secret });
  ws.onclose = () => {
    stop();
    report(null);
  };
  function listen(data) {
    chain = chain
      .then(async () => {
        if (!closed) {
          reset();
          await handle(data);
        }
      })
      .catch((e) => {
        report("Retry needed • " + e.message);
        stop();
      });
  }
  ws.onmessage = (e) => listen(e.data);
  function bind(dc) {
    channel = dc;
    dc.binaryType = "arraybuffer";
    dc.onmessage = (e) => listen(e.data);
    dc.onopen = () => {
      if (sender && !transport) listen("local-ready");
    };
    dc.onclose = () => {
      if (transport === dc) stop();
    };
  }
  async function signal(data) {
    if (data === "start") {
      pair = await sub.generateKey(
        { name: "ECDH", namedCurve: "P-256" },
        false,
        ["deriveKey"],
      );
      send({
        pub: await sub.exportKey("jwk", pair.publicKey),
        rtc: !!window.RTCPeerConnection && !forceRelay,
      });
      return;
    }
    if (data === "local-ready" || data === "fallback") {
      if (!sender || transport || !key) return;
      transport =
        data === "local-ready" && channel?.readyState === "open" ? channel : ws;
      send({ use: transport === ws ? "relay" : "direct" });
      return;
    }
    const m = JSON.parse(data);
    if (m.pub && !key) {
      const pub = await sub.importKey(
        "jwk",
        m.pub,
        { name: "ECDH", namedCurve: "P-256" },
        false,
        [],
      );
      key = await sub.deriveKey(
        { name: "ECDH", public: pub },
        pair.privateKey,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      );
      const rtc = m.rtc && window.RTCPeerConnection && !forceRelay;
      if (sender) setTimeout(() => listen("fallback"), rtc ? 4000 : 0);
      if (!rtc) return;
      try {
        pc = new RTCPeerConnection({ iceServers: ice ? [{ urls: ice }] : [] });
        pc.onicecandidate = (e) => {
          if (e.candidate && ws.readyState === 1) send({ ice: e.candidate });
        };
        pc.ondatachannel = (e) => bind(e.channel);
        if (sender) {
          bind(pc.createDataChannel("files"));
          await pc.setLocalDescription(await pc.createOffer());
          send({ desc: pc.localDescription });
        }
      } catch {
        pc?.close();
      }
    } else if (m.desc && pc && !transport) {
      try {
        await pc.setRemoteDescription(m.desc);
        if (!sender) {
          await pc.setLocalDescription(await pc.createAnswer());
          send({ desc: pc.localDescription });
        }
      } catch {
        pc.close();
      }
    } else if (m.ice && pc && !transport)
      await pc.addIceCandidate(m.ice).catch(() => {});
    else if (m.use && !sender && !transport && key) {
      transport = m.use === "direct" ? channel : ws;
      if (m.use === "direct" && transport?.readyState !== "open") {
        for (
          let tries = 0;
          tries < 40 && channel?.readyState !== "open";
          tries++
        )
          await new Promise((resolve) => setTimeout(resolve, 50));
        transport = channel;
      }
      if (!transport) throw Error("Channel unavailable");
      await serial(root, async () => {
        if (!closed) await request();
      });
    }
  }
  const aad = (dir, index, pos) =>
    encoder.encode([id, dir, index, pos].join(":"));
  async function encrypt(data, extra) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await sub.encrypt(
      { name: "AES-GCM", iv, additionalData: extra },
      key,
      data,
    );
    if (transport.bufferedAmount > 256000) throw Error("Slow connection");
    transport.send(await new Blob([iv, cipher]).arrayBuffer());
  }
  async function decrypt(data, extra) {
    return sub.decrypt(
      { name: "AES-GCM", iv: data.slice(0, 12), additionalData: extra },
      key,
      data.slice(12),
    );
  }
  const base = root + id + ":";
  const tmp = () => base + "part:" + i + ":";
  function progress() {
    report(
      (transport === ws ? "Encrypted relay" : "Direct WebRTC") +
        " · " +
        Math.floor((100 * bytes) / job.quote.bytes) +
        "%",
    );
  }
  async function request() {
    while (i < items.length) {
      const f = items[i];
      if (await read(base + "file:" + i)) {
        // A crash can occur between committing the complete blob and removing
        // the temporary chunks. Clean those chunks before advancing.
        await remove(tmp());
        bytes += f.bytes;
        i++;
        continue;
      }
      const prefix = tmp();
      const saved = await keys(prefix);
      const expected = Math.ceil(f.bytes / chunk);
      if (
        saved.length > expected ||
        saved.some((k, n) => k !== prefix + String(n * chunk).padStart(9, "0"))
      ) {
        // Never resume past a missing or out-of-order checkpoint.
        await remove(prefix);
        offset = 0;
      } else {
        offset = saved.length * chunk;
      }
      if (offset >= f.bytes) {
        await complete();
        bytes += f.bytes;
        continue;
      }
      bytes += offset;
      break;
    }
    await next();
  }
  async function next() {
    if (closed) return;
    if (i === items.length) {
      const hashes = [];
      for (const [index, f] of items.entries()) {
        const blob = await read(base + "file:" + index);
        const metadata = await inspect(blob, f.kind);
        if (metadata.sha !== f.sha || metadata.count !== f.count) {
          await remove(base);
          throw Error("File or page count mismatch");
        }
        hashes.push(metadata.sha);
      }
      if (closed) return;
      await ack(hashes);
      stop();
      return;
    }
    progress();
    await encrypt(
      encoder.encode(JSON.stringify([i, offset])),
      aad("request", 0, 0),
    );
  }
  async function complete() {
    const blob = new Blob(await parts(tmp()));
    if (blob.size !== items[i].bytes) {
      await remove(tmp());
      throw Error("Incomplete file");
    }
    await put(base + "file:" + i, blob);
    await remove(tmp());
    i++;
    offset = 0;
  }
  let current = -1,
    source;
  async function handle(data) {
    if (typeof data === "string") return signal(data);
    if (sender) {
      const [index, pos] = JSON.parse(
        new TextDecoder().decode(await decrypt(data, aad("request", 0, 0))),
      );
      if (
        !Number.isInteger(index) ||
        !items[index] ||
        !Number.isInteger(pos) ||
        pos < 0 ||
        pos >= items[index].bytes ||
        pos % chunk
      )
        throw Error("Invalid offset");
      if (current !== index) {
        current = index;
        source = await read(base + "file:" + current);
      }
      if (!source) throw Error("Original missing");
      bytes = items.slice(0, index).reduce((n, f) => n + f.bytes, 0) + pos;
      progress();
      await encrypt(
        await source.slice(pos, pos + chunk).arrayBuffer(),
        aad("chunk", index, pos),
      );
    } else
      await serial(root, async () => {
        if (closed) return;
        const part = await decrypt(data, aad("chunk", i, offset));
        if (part.byteLength !== Math.min(chunk, items[i].bytes - offset))
          throw Error("Invalid block");
        await put(tmp() + String(offset).padStart(9, "0"), part);
        offset += part.byteLength;
        bytes += part.byteLength;
        if (offset === items[i].bytes) {
          await complete();
          if (i < items.length) return request();
        }
        await next();
      });
  }
  return stop;
}
