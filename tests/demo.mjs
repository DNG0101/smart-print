import { chromium } from "playwright-core";
const b = await chromium.launch({
  executablePath: process.env.CHROME,
  args: ["--no-sandbox"],
});
const p = await b.newPage(),
  m = await b.newPage();
for (const t of [p, m]) {
  t.setDefaultTimeout(4000);
  t.on("pageerror", (e) => console.log(e.message));
}
await p.goto("http://127.0.0.1:8008/auth/");
await p.locator(".btn").click();
await p.getByText("₹20.00").waitFor();
await p.locator("[name=range]").fill("1-3");
await p.getByText("₹6.00").waitFor();
await p.context().grantPermissions(["clipboard-read", "clipboard-write"]);
await p.getByText("Copy demo link").click();
const link = await p.evaluate(() => navigator.clipboard.readText());
await m.goto(link);
await m.getByText("Add shared sample to this queue").click();
await m.getByText("Simulate printing").click();
await m.getByText("Mark ready").click();
await m.getByText("Mark collected").click();
await m
  .locator("article")
  .filter({ hasText: "₹6.00" })
  .filter({ hasText: "Collected" })
  .waitFor();
await b.close();
