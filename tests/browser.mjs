import { chromium } from "playwright-core";
import assert from "node:assert/strict";
process.env.DB = ":memory:";
process.env.TEST_MAIL = "1";
const { server } = await import("../server.js");
const { start, outbox, origin } = await import("../../auth/server.js");
start(server);
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
const m = await browser.newPage(),
  c = await browser.newPage({ viewport: { width: 390, height: 844 } });
for (const p of [m, c]) {
  p.setDefaultTimeout(30000);
  p.on("pageerror", (e) => console.error(e.message));
}
const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
const wait = (p, text) => p.getByText(text, { exact: false }).first().waitFor();
const email = "testing@example.invalid",
  password = crypto.randomUUID();
try {
  await m.goto(origin + "/auth/?account=create");
  await m.fill("[name=name]", "Paper Corner");
  await m.fill("[name=email]", email);
  await m.fill("[name=password]", password);
  await m.fill("[autocomplete=new-password]", password + "1");
  await click(m, "Create your shop");
  await wait(m, "Passwords do not match");
  await m.fill("[autocomplete=new-password]", password);
  await click(m, "Create your shop");
  await wait(m, "If eligible");
  await m.goto(outbox.get(email));
  await click(m, "Verify email");
  await wait(m, "Success.");
  const url = origin + "/smart-print/?merchant=paper-corner";
  await m.goto(url);
  assert.equal(m.url(),url,"Merchant signs in at the exact merchant route");
  await m.fill("[name=email]", email);
  await m.fill("[name=password]", password+"-incorrect");
  await click(m, "Merchant login");
  await wait(m, "Check credentials");
  assert.equal(m.url(),url);
  assert.equal(await m.getByText("Order queue",{exact:true}).count(),0);
  await m.fill("[name=password]", password);
  await click(m, "Merchant login");
  await wait(m, "Order queue");
  assert.equal(m.url(),url);
  await m.goto(origin+"/auth/?account=existing");
  await wait(m,"Your registered merchant account");
  await wait(m,email);
  await m.goto(url);
  await wait(m,"Order queue");
  await click(m, "Pause receiving");
  await wait(m, "Resume receiving");
  await m.reload();
  await wait(m, "Order queue");
  await wait(m, "Resume receiving");
  await click(m, "Resume receiving");
  await m.locator("#config summary").click();
  await m.selectOption("[name=retention]", "-1");
  await m.uncheck("[name=offerA3]");
  await Promise.all([
    m.waitForEvent("domcontentloaded"),
    click(m, "Save configuration"),
  ]);
  await wait(m, "Order queue");
  assert.equal(await m.locator("[name=retention]").inputValue(), "-1");
  assert.equal(await m.locator("[name=offerA3]").isChecked(), false);
  assert.equal(
    await m.evaluate(async () => {
      const storage = await import("./storage.js");
      const prefix = "merchant:check:file:";
      await storage.put(prefix + 1, new Blob(["one"]));
      await storage.put(prefix + 10, new Blob(["ten"]));
      await storage.removeOne(prefix + "1");
      const remaining = await storage.read(prefix + 10);
      await storage.remove(prefix);
      return remaining.text();
    }),
    "ten",
  );
  await m.goto(origin + "/auth/?account=profile");
  await wait(m, "Merchant dashboard");
  assert.equal(await m.locator("img").count(), 2);
  console.log("Verified, signed in, QR links present");
  c.on("dialog", (d) => {
    d.accept();
  });
  m.on("dialog", (d) => d.accept(d.defaultValue()));
  for (const relay of [false, true]) {
    if (relay)
      await c.addInitScript(() => {
        window.RTCPeerConnection = undefined;
        const original = WebSocket.prototype.send;
        let n = 0;
        WebSocket.prototype.send = function (data) {
          if (
            data instanceof ArrayBuffer &&
            ++n === 3 &&
            !sessionStorage.interrupted
          ) {
            sessionStorage.interrupted = "yes";
            this.close();
            return;
          }
          original.call(this, data);
        };
      });
    await c.goto(origin + "/smart-print/?customer=paper-corner");
    const pdf = await c.pdf();
    await c.locator("input[multiple]").setInputFiles([
      { name: "bill.pdf", mimeType: "application/pdf", buffer: pdf },
      {
        name: "text.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("hello\n".repeat(15000)),
      },
    ]);
    await wait(c, "2. text.txt");
    console.log("documents ready");
    await c.getByRole("button", { name: "Preview" }).first().click();
    await click(c, "Close");
    await click(c, "Submit order");
    await wait(c, "Pending delivery");
    await c.reload();
    await wait(c, "Pending delivery");
    assert(
      !(await c
        .locator("h1")
        .innerText()
        .then((x) => x.includes("Token"))),
    );
    const start = Date.now();
    const paths = new Set();
    m.on("websocket", (s) =>
      s.on("framereceived", ({ payload }) => {
        if (typeof payload === "string" && payload.includes('"use"'))
          paths.add(JSON.parse(payload).use);
      }),
    );
    await m.goto(url);
    await wait(c, "Token ");
    console.log([...paths], Date.now() - start, "ms to token");
    assert(paths.has("relay") || (!relay && paths.has("direct")));
    if (relay)
      assert.equal(await c.evaluate(() => sessionStorage.interrupted), "yes");
    const [file] = await Promise.all([
      m.waitForEvent("download"),
      m.getByRole("button", { name: "Prepare print PDF" }).first().click(),
    ]);
    const { PDFDocument } = await import("pdf-lib");
    const { readFile } = await import("node:fs/promises");
    assert.equal(
      (
        await PDFDocument.load(await readFile(await file.path()))
      ).getPageCount(),
      1,
    );
    await click(m, "Accept order");
    await click(m, "Start printing");
    await click(m, "Confirm printed · Ready");
    await m
      .locator("#list .tag")
      .filter({ hasText: "Ready" })
      .first()
      .waitFor();
    await m.getByRole("button", { name: "Cash", exact: true }).first().click();
    await m
      .locator("#list article")
      .first()
      .getByText("Balance ₹0.00", { exact: false })
      .or(
        m.locator("#list article").first().filter({ hasText: "Balance ₹0.00" }),
      )
      .first()
      .waitFor();
    await click(m, "Confirm collection");
    await m
      .locator("#list .tag")
      .first()
      .filter({ hasText: "Collected" })
      .waitFor();
    await m.locator("#storage summary").click();
    await Promise.all([
      m.waitForEvent("domcontentloaded"),
      click(m, "Clear All Local Data — Keep Me Logged In"),
    ]);
    await m.waitForLoadState("domcontentloaded");
    await wait(m, "Order queue");
    await m.reload();
    await wait(m, "Order queue");
    await wait(m, "Not on this device");
    await m.goto(origin + "/auth/?account=profile");
  }
  console.log("Two deliveries, payments and authenticated cleanup passed");
} catch (e) {
  console.error(
    (await m.locator("body").innerText()).slice(-700),
    (await c.locator("body").innerText()).slice(-700),
  );
  throw e;
} finally {
  await browser.close();
  server.close();
}
