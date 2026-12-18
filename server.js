import {
  serve,
  start,
  origin,
  check,
  shop,
  session,
  renewSession,
  db,
  run,
  one,
  all,
  limit,
  hash,
} from "../auth/server.js";
import { defaults, rules, quote } from "./public/pricing.js";
import { randomBytes } from "node:crypto";
import { WebSocketServer } from "ws";
import { installPracticeSignaling } from "./practice-signal.js";
db.exec(`create table if not exists vault(tenant text primary key,material text);
create table if not exists prices(tenant text primary key,version integer,data text);
create table if not exists jobs(id text primary key,tenant text,proof text,created integer,updated integer,status text,token text,quote text,rates text,note text,paid integer default 0,method text default '',receiver text,revision integer default 0,unique(tenant,token));
create index if not exists queue on jobs(tenant,created);
create table if not exists counters(tenant text,day text,n integer,primary key(tenant,day));`);
const online = new Map(),
  rooms = new Map();
const prices = (id) => {
  const row = one("select * from prices where tenant=?", id);
  return row
    ? { version: row.version, rates: { ...defaults, ...JSON.parse(row.data) } }
    : { version: 0, rates: defaults };
};
const uuid = (s) => typeof s === "string" && /^[a-f0-9-]{36}$/.test(s);
function get(id) {
  check(uuid(id));
  return one("select * from jobs where id=?", id);
}
function customer(j, b) {
  check(
    j &&
      typeof b.secret === "string" &&
      /^[0-9a-f]{64}$/.test(b.secret) &&
      j.proof === hash(b.secret),
    "Invalid tracking link",
    403,
  );
}
function view({ proof, tenant, ...j }) {
  return { ...j, quote: JSON.parse(j.quote), rates: JSON.parse(j.rates) };
}
const transitions = {
  Pending: ["Cancelled"],
  Delivered: ["Accepted", "Printing", "Cancelled"],
  Accepted: ["Printing", "Cancelled"],
  Printing: ["Ready", "Delivered"],
  Ready: ["Collected", "Printing"],
};
function allocate(tenant) {
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" })
    .format()
    .replaceAll("-", "");
  const { n } = one(
    "insert into counters values(?,?,1) on conflict(tenant,day) do update set n=n+1 returning n",
    tenant,
    day,
  );
  return prices(tenant).rates.prefix + day + "-" + String(n).padStart(3, "0");
}
function available(tenant, now) {
  const devices = online.get(tenant);
  if (!devices) return false;
  for (const [device, seen] of devices)
    if (seen <= now - 30000 ||
        !one("select 1 from sessions join shops using(id) where device=? and id=? and expires>? and verified and active",device,tenant,now))
      devices.delete(device);
  if (!devices.size) online.delete(tenant);
  return devices.size > 0;
}
function api(op, b, req, res) {
  if (op === "health") return one("select 1 as version");
  const s = shop(b.slug),
    p = prices(s.id),
    now = Date.now();
  if (op === "shop")
    return {
      ...s,
      ...p,
      online: available(s.id, now),
      ice: process.env.STUN || "",
    };
  const j = b.id ? get(b.id) : null;
  if (j) check(j.tenant === s.id, "Order unavailable", 404);
  if (op === "submit") {
    check(
      uuid(b.id) &&
        typeof b.secret === "string" &&
        /^[a-f0-9]{64}$/.test(b.secret),
    );
    if (j) {
      customer(j, b);
      return view(j);
    }
    limit(req.client + "submit", 15);
    limit(s.id + "orders", 100);
    check(p.rates.open, "Shop closed");
    check(p.version === b.version, "Prices changed. Reload and review.", 409);
    check(typeof b.note === "string" && b.note.length <= 500);
    let q;
    try {
      q = quote(b.files, p.rates);
    } catch (e) {
      check(false, "Invalid files or print options");
    }
    check(q.total === b.total, "Review the new amount");
    run(
      "insert into jobs(id,tenant,proof,created,updated,status,quote,rates,note) values(?,?,?,?,?,'Pending',?,?,?)",
      b.id,
      s.id,
      hash(b.secret),
      now,
      now,
      JSON.stringify(q),
      JSON.stringify(p.rates),
      b.note,
    );
    return view(get(b.id));
  }
  if (["track", "cancel"].includes(op)) {
    customer(j, b);
    if (op === "cancel") {
      check(
        ["Pending", "Delivered"].includes(j.status),
        "Printing already started",
      );
      run(
        "update jobs set status='Cancelled',updated=?,revision=revision+1 where id=?",
        now,
        j.id,
      );
      closeRoom(j.id);
    }
    return view(get(j.id));
  }
  const u = session(req, s.slug);
  if (op === "retired") {
    check(uuid(b.id));
    return { retired: !j };
  }
  if (op === "vault") {
    run(
      "insert or ignore into vault values(?,?)",
      u.id,
      randomBytes(32).toString("base64"),
    );
    return one("select material from vault where tenant=?", u.id);
  }
  if (op === "settings") {
    check(p.version === b.version, "Settings changed. Reload first.", 409);
    let rates;
    try {
      rates = rules(b.rates);
    } catch (e) {
      check(false, e.message);
    }
    run(
      "insert or replace into prices values(?,?,?)",
      u.id,
      p.version + 1,
      JSON.stringify(rates),
    );
    return prices(u.id);
  }
  if (op === "queue") {
    renewSession(req, res, u);
    if (b.receive === true) {
      const devices = online.get(s.id) || new Map();
      devices.set(u.device, now);
      online.set(s.id, devices);
    } else if (b.receive === false) {
      online.get(s.id)?.delete(u.device);
    }
    available(s.id, now);
    return all(
      "select * from jobs where tenant=? and (status not in ('Collected','Cancelled','Expired') or updated>?) order by created desc",
      u.id,
      now - 90 * 86400000,
    ).map((j) => ({ ...view(j), waiting: !!rooms.get(j.id)?.customer }));
  }
  check(j, "Missing order", 404);
  if (op === "ack") {
    if (j.token) return view(j);
    check(
      j.status === "Pending" && rooms.get(j.id)?.merchant?.device === u.device,
      "Reconnect before confirming delivery",
    );
    const items = JSON.parse(j.quote).items;
    check(
      b.hashes?.length === items.length &&
        items.every((f, i) => f.sha === b.hashes[i]),
      "File verification failed",
    );
    db.exec("begin immediate");
    try {
      run(
        "update jobs set status='Delivered',updated=?,receiver=?,token=?,revision=revision+1 where id=? and status='Pending'",
        now,
        u.device,
        allocate(u.id),
        j.id,
      );
      db.exec("commit");
    } catch (e) {
      db.exec("rollback");
      throw e;
    }
    closeRoom(j.id);
  } else {
    check(
      b.revision === j.revision,
      "Order changed. Refresh before retrying.",
      409,
    );
    if (op === "status") {
      check(transitions[j.status]?.includes(b.status), "Invalid order change");
      if (b.status === "Printing") {
        check(j.receiver === u.device || b.local === true, "Use the receiving device or confirm local file access");
        run(
          "update jobs set status=?,updated=?,receiver=?,revision=revision+1 where id=?",
          b.status, now, u.device, j.id,
        );
      } else
        run(
          "update jobs set status=?,updated=?,revision=revision+1 where id=?",
          b.status,
          now,
          j.id,
        );
      if (b.status === "Cancelled") closeRoom(j.id);
    } else if (op === "payment") {
      check(
        j.token &&
          ["Cash", "UPI", "Refund"].includes(b.method) &&
          (b.method === "Refund"
            ? b.paid <= j.paid
            : j.status !== "Cancelled" &&
              JSON.parse(j.rates)["allow" + b.method] !== false &&
              b.paid >= j.paid) &&
          Number.isInteger(b.paid) &&
          b.paid >= 0 &&
          b.paid <= JSON.parse(j.quote).total,
      );
      run(
        "update jobs set paid=?,method=?,revision=revision+1 where id=?",
        b.paid,
        b.method,
        j.id,
      );
    } else check(false);
  }
  return view(get(j.id));
}
function closeRoom(id) {
  const room = rooms.get(id);
  rooms.delete(id);
  room?.merchant?.close();
  room?.customer?.close();
}
const files = [
  "index.html",
  "app.js",
  "pricing.js",
  "files.js",
  "transfer.js",
  "storage.js",
  "sw.js",
  "icon.svg",
  "app.webmanifest",
];
const assets = Object.fromEntries(
  files.map((f) => [
    "/smart-print/" + (f === "index.html" ? "" : f),
    new URL("./public/" + f, import.meta.url),
  ]),
);
assets["/smart-print/layout.js"] = new URL(
  "./node_modules/pdf-lib/dist/pdf-lib.esm.min.js",
  import.meta.url,
);
for (const f of ["pdf.min.mjs", "pdf.worker.min.mjs"])
  assets["/smart-print/" + f] = new URL(
    "./node_modules/pdfjs-dist/build/" + f,
    import.meta.url,
  );
export const server = serve(api, assets);
installPracticeSignaling(server, origin);
const relay = new WebSocketServer({
  noServer: true,
  maxPayload: 70000,
  perMessageDeflate: false,
});
server.on("upgrade", (req, sock, head) => {
  if (req.url === "/practice-signal") return;
  if (
    req.headers.origin !== origin ||
    req.headers.host !== new URL(origin).host ||
    req.url !== "/link" ||
    relay.clients.size >= 160
  )
    return sock.destroy();
  relay.handleUpgrade(req, sock, head, (ws) => {
    let id,
      role,
      tenant,
      room,
      expires = Date.now() + 8000,
      remaining;
    ws.on("error", () => ws.terminate());
    ws.on("message", (data, binary) => {
      try {
        if (!room) {
          check(!binary && data.length < 1024);
          const b = JSON.parse(data),
            j = get(b.id);
          check(j?.status === "Pending");
          tenant = j.tenant;
          id = j.id;
          role = b.role;
          if (role === "merchant") {
            const u = session(req);
            check(u.id === tenant);
            ws.device = u.device;
          } else {
            check(role === "customer");
            customer(j, b);
          }
          const r = rooms.get(id) || {};
          check(!r[role], "Already connected");
          room = r;
          rooms.set(id, room);
          room[role] = ws;
          expires = Date.now() + 60000;
          remaining = JSON.parse(j.quote).bytes * 3 + 1000000;
          if (room.customer && room.merchant)
            for (const peer of Object.values(room)) peer.send("start");
          return;
        }
        const dest = room[role === "customer" ? "merchant" : "customer"];
        check(
          dest?.readyState === 1 &&
            dest.bufferedAmount < 500000 &&
            (remaining -= data.length) >= 0,
        );
        expires = Date.now() + 90000;
        if (!binary && data.toString() === "keep") return;
        if (!binary) check(data.length < 24000 && data.toString() !== "start");
        dest.send(data, { binary });
      } catch {
        ws.close(1008);
      }
    });
    const timer = setInterval(() => {
      try {
        check(Date.now() < expires);
        if (role === "merchant") check(session(req).id === tenant);
      } catch {
        ws.terminate();
      }
    }, 4000);
    ws.on("close", () => {
      clearInterval(timer);
      if (room && rooms.get(id) === room) closeRoom(id);
    });
  });
});
setInterval(() => {
  const now = Date.now();
  for (const tenant of online.keys()) available(tenant, now);
  run(
    "update jobs set status='Expired',updated=? where status='Pending' and created<?",
    now,
    now - 48 * 3600000,
  );
  run(
    "delete from jobs where status in ('Collected','Cancelled','Expired') and updated<?",
    now - 90 * 86400000,
  );
  for (const id of rooms.keys())
    if (get(id)?.status !== "Pending") closeRoom(id);
}, 60000).unref();
if (import.meta.main) start(server);
