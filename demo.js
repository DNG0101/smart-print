import { defaults, quote } from "./public/pricing.js";
const $ = (s) => document.querySelector(s);
const q = new URLSearchParams(location.search);
const merchant = q.has("merchant");
const slug = q.get("merchant") ?? q.get("customer") ?? "venkateshwara-xerox";
const shops = new Map([
  ["venkateshwara-xerox", "Venkateshwara Xerox"],
  ["sai-xerox", "Sai Xerox"],
]);
const custom = /^demo-([a-z0-9-]{2,45})-[a-f0-9]{12}$/.exec(slug) || /^pilot-([a-z0-9-]{2,35})-[a-f0-9]{32}$/.exec(slug);
if (custom)
  shops.set(
    slug,
    custom[1]
      .split("-")
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" "),
  );
const key = "smart-print:demo:v1:" + slug;
const body = $("#body");
const currency = (n) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    n / 100,
  );
const statuses = ["In demo queue", "Printing", "Ready for pickup", "Collected"];
import qrcode from "./qr.js";
function calculate(f) {
  const result = quote(
    [
      {
        ...f,
        kind: "pdf",
        bytes: 1,
        sha: "0".repeat(64),
        orientation: "auto",
        size: "A4",
        paper: "plain",
        finish: "none",
        mixed: "",
      },
    ],
    defaults,
  );
  const summary =
    result.sides +
    " sides · " +
    result.sheets +
    " sheets · " +
    f.copies +
    " copies · " +
    (f.mode === "bw" ? "Black and white" : "Colour");

  return { result, summary };
}
function addQR(el, url, label) {
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  const image = new Image();
  image.src = qr.createDataURL(5);
  image.alt = label;
  image.width = 220;
  const title = document.createElement("p");
  title.textContent = label;
  const copy = document.createElement("button");
  copy.textContent = "Copy demo link";
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(url);
      copy.textContent = "Copied";
    } catch {
      prompt("Copy demo link", url);
    }
  };
  const save = document.createElement("a");
  save.download = "smart-print-demo.gif";
  save.href = image.src;
  save.textContent = "Save QR";
  el.append(title, image, document.createElement("br"), copy, save);
}
function display() {
  if (
    !shops.has(slug) ||
    q.size > 1 ||
    (q.size === 1 && !merchant && !q.has("customer"))
  ) {
    $("#notice").textContent =
      "Unknown demo link. Choose a sample shop or create a practice shop.";
    return;
  }
  $("#shop").textContent = shops.get(slug);
  const change = $("#switch");
  change.textContent = merchant ? "Customer quote" : "Merchant queue";
  change.href = "?" + (merchant ? "customer" : "merchant") + "=" + slug;
  const jobs = JSON.parse(sessionStorage.getItem(key) || "[]");
  function save() {
    sessionStorage.setItem(key, JSON.stringify(jobs));
  }
  if (merchant) {
    body.innerHTML = "<h2>Merchant queue</h2>";
    const code = location.hash.slice(1);
    if (code) {
      const box = document.createElement("section");
      body.append(box);
      try {
        const fields = new URLSearchParams(code);
        if (code.length > 1800 || fields.size !== 6) throw Error();
        const f = {
          count: Number(fields.get("count")),
          copies: Number(fields.get("copies")),
          nup: Number(fields.get("nup")),
          range: fields.get("range"),
          binding: fields.get("binding"),
          mode: fields.get("mode"),
        };
        if (
          !["bw", "colour"].includes(f.mode) ||
          !["long", "single"].includes(f.binding)
        )
          throw Error();
        const { summary, result } = calculate(f);
        const desc = document.createElement("p");
        desc.textContent =
          "Shared sample · " +
          summary +
          " · " +
          currency(result.total) +
          " · Pages " +
          (f.range || "All") +
          " · " +
          f.nup +
          " per side";
        const accept = document.createElement("button");
        accept.className = "primary";
        accept.textContent = "Add shared sample to this queue";
        accept.onclick = () => {
          jobs.push({
            summary,
            total: result.total,
            number: jobs.length + 1,
            step: 0,
          });
          save();
          history.replaceState(null, "", location.pathname + location.search);
          display();
        };
        box.append(desc, accept);
      } catch {
        box.textContent = "Invalid sample quote. Request a fresh demo link.";
      }
    }
    const counter = document.createElement("details");
    counter.innerHTML = "<summary>Customer demo QR</summary>";
    addQR(counter, change.href, "Scan to try the customer view");
    body.append(counter);
    if (!jobs.length && !code)
      body.insertAdjacentHTML(
        "beforeend",
        '<section>No sample orders yet. <a href="?customer=' +
          slug +
          '">Try a quote in this tab →</a></section>',
      );
    for (const job of jobs.slice().reverse()) {
      const card = document.createElement("article");
      const title = document.createElement("h3");
      title.textContent = "Demo #" + job.number + " · " + statuses[job.step];
      const desc = document.createElement("p");
      desc.textContent = job.summary + " · " + currency(job.total);
      card.append(title, desc);
      if (job.step < 3) {
        const next = document.createElement("button");
        next.textContent = [
          "Simulate printing",
          "Mark ready",
          "Mark collected",
        ][job.step];
        next.onclick = () => {
          job.step++;
          save();
          display();
        };
        card.append(next);
      }
      body.append(card);
    }
    if (jobs.length) {
      const reset = document.createElement("button");
      reset.textContent = "Clear sample orders";
      reset.onclick = () => {
        sessionStorage.removeItem(key);
        display();
      };
      body.append(reset);
    }
    return;
  }
  body.replaceChildren($("#customer").content.cloneNode(true));
  const form = $("form");
  if(slug.startsWith("pilot-")){
    form.onsubmit=e=>e.preventDefault();
    return;
  }
  const latest = jobs.at(-1);
  if (latest)
    $("#status").textContent =
      "Demo #" + latest.number + " · " + statuses[latest.step];
  let current;
  function update() {
    current = null;
    $("#handoff").replaceChildren();
    try {
      const f = Object.fromEntries(new FormData(form));
      for (const k of ["count", "copies", "nup"]) f[k] = Number(f[k]);
      const { summary, result } = calculate(f);
      const dest = new URL(change.href, location.href);
      dest.hash = new URLSearchParams(f);
      $("#handoff").replaceChildren();
      addQR(
        $("#handoff"),
        dest.href,
        "Scan on another device to review this sample quote",
      );
      $("#quantity").textContent = summary;
      $("#amount").textContent = currency(result.total);
      current = {
        summary,
        total: result.total,
        number: jobs.length + 1,
        step: 0,
      };
    } catch (e) {
      $("#quantity").textContent = e.message;
      $("#amount").textContent = "—";
    }
    $("#add").disabled = !current;
  }
  form.oninput = update;
  form.onsubmit = (e) => e.preventDefault();
  $("#add").onclick = () => {
    if (current && form.reportValidity()) {
      jobs.push(current);
      save();
      location.href = change.href;
    }
  };
  update();
}
if(!slug.startsWith("pilot-"))window.addEventListener("hashchange", display);
try {
  display();
} catch {
  $("output").textContent = "Enable session storage to use this demo.";
}
