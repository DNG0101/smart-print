import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { WebSocket } from "ws";
import { once } from "node:events";
import { defaults, quote, pages } from "../public/pricing.js";
process.env.DB = ":memory:";
const { server } = await import("../server.js");
const { start, origin, hash, run } = await import("../../auth/server.js");
const f = {
  bytes: 5,
  sha: hash("hello"),
  kind: "txt",
  count: 10,
  copies: 2,
  range: "",
  mode: "bw",
  nup: 1,
  binding: "long",
  orientation: "auto",
  paper: "plain",
  size: "A4",
  finish: "none",
};
test("pricing and selection boundaries", () => {
  const q = quote([f], defaults);
  assert.equal(q.sides, 20);
  assert.equal(q.sheets, 10);
  assert.equal(q.total, 2000);
  const mixed = quote(
    [{ ...f, mode: "mixed", mixed: "1,3-4", nup: 2 }],
    defaults,
  );
  assert.equal(mixed.colour, 4);
  assert.equal(mixed.sheets, 6);
  assert.equal(mixed.total, 2600);
  assert.deepEqual(pages("1,2-4,4", 5), [1, 2, 3, 4]);
  assert.throws(() => pages("0", 5));
  assert.throws(() => pages("2-8", 5));
  assert.throws(() => quote([{ ...f, bytes: 260000000 }], defaults));
  const start = performance.now();
  for (let i = 0; i < 10000; i++) quote([f], defaults);
  console.log("10k quotes in ms", Math.round(performance.now() - start));
});
test("shop boundaries, immutable quotes, scoped tickets and concurrent acknowledgments", async (t) => {
  start(server);
  t.after(() => server.close());
  async function call(path, b, cookie = "", status = 200) {
    const r = await fetch(origin + "/api/v1/" + path, {
      method: "POST",
      headers: { origin, "content-type": "application/json", cookie },
      body: JSON.stringify(b),
    });
    assert.equal(r.status, status, path);
    return r.headers.get("set-cookie")?.split(";")[0] || r.json();
  }
  async function account(i) {
    const b = {
      email: i + "@example.invalid",
      name: "Blue Print",
      password: randomUUID(),
      remember: true,
    };
    await call("auth/create", b);
    return call("auth/login", b);
  }
  const a = await account(1),
    b = await account(2),
    slug = "blue-print";
  await call("print/queue", { slug }, b, 401);
  await call("print/queue", { slug: "blue-print-2" }, a, 401);
  await call("print/queue", { slug }, "", 401);
  await call("print/queue", { slug, receive: true }, a);
  assert.equal((await call("print/shop", { slug })).online, true);
  await call("print/queue", { slug, receive: false }, a);
  assert.equal((await call("print/shop", { slug })).online, false);
  const profile = await call("auth/me", {}, a);
  const nearExpiry = Date.now() + 60_000;
  run("update sessions set expires=? where device=?", nearExpiry, profile.device);
  const refreshed = await fetch(origin + "/api/v1/print/queue", {
    method: "POST",
    headers: { origin, "content-type": "application/json", cookie: a },
    body: JSON.stringify({ slug, receive: true }),
  });
  assert.equal(refreshed.status, 200);
  assert.equal(refreshed.headers.get("set-cookie").split(";")[0], a);
  await refreshed.json();
  const renewed = await call("auth/me", {}, a);
  assert.equal(renewed.device, profile.device);
  assert(renewed.sessions.find((s) => s.device === profile.device).expires > nearExpiry);
  const create = () => ({
    id: randomUUID(),
    secret: randomBytes(32).toString("hex"),
    slug,
    version: 0,
    total: 100,
    note: "",
    files: [{ ...f, count: 1, copies: 1 }],
  });
  await call("print/submit", { ...create(), total: 0 }, "", 400);
  const list = Array.from({ length: 6 }, create);
  await Promise.all(
    list.map(async (data) => {
      const j = await call("print/submit", data);
      assert.equal(j.token, null);
      assert.equal((await call("print/submit", data)).id, j.id);
      await call("print/track", { ...data, secret: create().secret }, "", 403);
      await call("print/ack", { ...data, hashes: [f.sha] }, a, 400);
    }),
  );
  await call(
    "print/settings",
    { slug, rates: { ...defaults, bw: 200 }, version: 0 },
    a,
  );
  await call("print/submit", create(), "", 409);
  const tokens = await Promise.all(
    list.map(async (data) => {
      const url = origin.replace("http", "ws") + "/link";
      const peer = new WebSocket(url, { origin, headers: { cookie: a } });
      const sender = new WebSocket(url, { origin });
      const ready = once(peer, "message");
      await Promise.all([once(peer, "open"), once(sender, "open")]);
      peer.send(JSON.stringify({ role: "merchant", id: data.id }));
      sender.send(
        JSON.stringify({ role: "customer", id: data.id, secret: data.secret }),
      );
      await ready;
      const ack = () =>
        call("print/ack", { id: data.id, slug, hashes: [f.sha] }, a);
      const result = await ack();
      assert.equal(result.quote.total, 100);
      assert.equal((await ack()).token, result.token);
      // The other tenant cannot claim a file is local to bypass authorization.
      await call("print/status", { id: data.id, slug, revision: result.revision, status: "Printing", local: true }, b, 401);
      await call(
        "print/status",
        { id: data.id, slug, revision: 0, status: "Printing" },
        a,
        409,
      );
      return result.token;
    }),
  );
  assert.equal(new Set(tokens).size, list.length);
});
test("Shop restrictions, manual retention and alternating pages", async () => {
  const { rules } = await import("../public/pricing.js");
  const rates = rules({
    ...defaults,
    retention: -1,
    maxMiB: 2,
    offerColour: false,
    offerSpiral: false,
    offerA3: false,
  });
  assert.equal(rates.retention, -1);
  assert.deepEqual(pages("odd", 5), [1, 3, 5]);
  assert.deepEqual(pages("even", 5), [2, 4]);
  assert.throws(() => pages("even", 1));
  assert.throws(() =>
    rules({ ...defaults, allowUPI: false, allowCash: false }),
  );
  for (const override of [
    { size: "A3" },
    { mode: "colour" },
    { finish: "spiral" },
    { bytes: 2097153 },
  ])
    assert.throws(() => quote([{ ...f, ...override }], rates));
});
