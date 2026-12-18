import { defaults, quote } from "./public/pricing.js";
const $ = (s) => document.querySelector(s);
const q = new URLSearchParams(location.search);
const merchant = q.has("merchant");
const slug = q.get("merchant") ?? q.get("customer") ?? "venkateshwara-xerox";
const shops = new Map([
  ["venkateshwara-xerox", "Venkateshwara Xerox"],
  ["sai-xerox", "Sai Xerox"],
]);
const key = "smart-print:demo:v1:" + slug;
const body = $("#body");
const currency = (n) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    n / 100,
  );
const statuses = ["In demo queue", "Printing", "Ready for pickup", "Collected"];
function display() {
  if (
    !shops.has(slug) ||
    q.size > 1 ||
    (q.size === 1 && !merchant && !q.has("customer"))
  ) {
    $("#notice").textContent =
      "This demo accepts only the two sample shops. Choose one from Sample shops.";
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
    if (!jobs.length)
      body.innerHTML +=
        '<section>No sample orders yet. <a href="?customer=' +
        slug +
        '">Try a quote in this tab →</a></section>';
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
  const latest = jobs.at(-1);
  if (latest)
    $("#status").textContent =
      "Demo #" + latest.number + " · " + statuses[latest.step];
  let current;
  function update() {
    current = null;
    try {
      const f = Object.fromEntries(new FormData(form));
      for (const k of ["count", "copies", "nup"]) f[k] = Number(f[k]);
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
try {
  display();
} catch {
  $("output").textContent = "Enable session storage to use this demo.";
}
