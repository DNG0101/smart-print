import { offered, quote, sizes, finishes, maxOrder } from "./pricing.js";
import { inspect, preview, hex, prepare } from "./files.js";
import {
  removeOne,
  put,
  read,
  remove,
  keys,
  serial,
  unlock,
} from "./storage.js";
import { connect } from "./transfer.js";
const $ = (s, el = document) => el.querySelector(s),
  main = $("main"),
  params = new URLSearchParams(location.search),
  merchant = params.has("merchant"),
  slug = params.get(merchant ? "merchant" : "customer");
let shop,
  user,
  root,
  stopped = false;
const esc = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");
const money = (n) =>
  (n / 100).toLocaleString("en-IN", { style: "currency", currency: "INR" });
const date = (n) =>
  new Date(n).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
const iso = (n) => new Date(n + 19800000).toISOString().slice(0, 10);
const error = (e) =>
  ($("[role=alert]").textContent = e?.message || String(e || ""));
const lang = $("#language");
lang.value = localStorage.getItem("smart-print:lang") || "en";
lang.onchange = () => {
  localStorage.setItem("smart-print:lang", lang.value);
  location.reload();
};
const t = (en, te, hi) => ({ en, te, hi })[lang.value] || en;
function button(el, label, fn, primary = false) {
  const b = document.createElement("button");
  el.append(b);
  b.textContent = label;
  b.className = primary ? "primary" : "";
  b.onclick = async () => {
    b.disabled = true;
    try {
      error("");
      await fn(b);
    } catch (e) {
      error(e);
      alert(e.message);
    } finally {
      b.disabled = false;
    }
  };
  return b;
}
async function api(op, data = {}) {
  const r = await fetch(
    "/api/v1/" + (op.startsWith("auth/") ? op : "print/" + op),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...data, slug }),
    },
  );
  if (merchant && r.status === 401 && user && op !== "auth/login") {
    stopped = true;
    location.reload();
    throw Error("Session ended. Sign in again.");
  }
  const result = await r.json();
  if (!r.ok) throw Object.assign(Error(result.error || "Request failed"), { status: r.status });
  return result;
}
function download(name, blob) {
  const a = document.createElement("a");
  a.download = name;
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const describe = (f) =>
  `${f.kind.toUpperCase()} · ${f.count} pages · ${f.range || "all"} × ${f.copies} · ${f.mode} ${f.mixed || ""} · ${f.size} ${f.paper} · ${f.orientation} · ${f.binding} · ${f.nup} up · ${f.finish} · ${money(f.amount)}`;
const totals = (q) =>
  `${q.selected} selected incl. copies · ${q.sides} sides · ${q.sheets} sheets · ${money(q.total)}`;
function summary(j) {
  return [
    shop.name,
    date(j.created),
    j.token || "Provisional " + j.id,
    j.status,
    ...j.quote.items.map(describe),
    totals(j.quote),
    "Discount " + money(j.quote.discount) + " · Tax " + money(j.quote.tax),
    "Received " + money(j.paid) + " " + j.method,
    "Balance " + money(j.quote.total - j.paid),
    j.note,
  ].join("\n");
}
function receipt(el, j) {
  button(el, "Save summary", () =>
    download("order.txt", new Blob([summary(j)], { type: "text/plain" })),
  );
  button(el, "Print receipt", () => {
    const pre = document.createElement("pre");
    pre.textContent = summary(j);
    main.hidden = true;
    document.body.append(pre);
    try {
      window.print();
    } finally {
      main.hidden = false;
      pre.remove();
    }
  });
}
const common = {
  range: "",
  mixed: "",
  mode: "bw",
  size: "A4",
  copies: 1,
  binding: "single",
  paper: "plain",
  finish: "none",
  orientation: "auto",
  nup: 1,
};
function options(el, f, change) {
  const modes = {
    mode: ["bw", "gray", "colour", "mixed"],
    size: sizes,
    binding: ["single", "long", "short"],
    nup: [1, 2, 4],
    paper: ["plain", "gloss", "thick"],
    finish: finishes,
    orientation: ["auto", "portrait", "landscape"],
  };
  const labels = {
    range: "Pages · blank for all",
    mixed: "Colour pages in mixed mode",
    mode: "Ink",
    size: "Sheet",
    copies: t("Copies", "కాపీలు", "प्रतियाँ"),
    binding: "Sides / duplex edge",
    nup: "Pages per side",
    paper: "Paper",
    finish: "Finishing per copy",
    orientation: "Orientation",
  };
  for (const k in common) {
    const label = document.createElement("label");
    label.textContent = labels[k];
    el.append(label);
    const input = document.createElement(modes[k] ? "select" : "input");
    label.append(input);
    if (modes[k]) {
      for (const v of modes[k]) {
        const service = ["long", "short"].includes(v)
          ? "duplex"
          : v === "mixed"
            ? "colour"
            : String(v);
        if (offered(shop.rates, service)) input.add(new Option(v, v));
      }
    } else if (k === "copies") {
      input.type = "number";
      input.min = 1;
      input.max = 100;
    } else input.placeholder = "odd, even or 1,3-5";
    input.value = f[k];
    input.oninput = () => {
      f[k] = typeof common[k] === "number" ? Number(input.value) : input.value;
      change();
    };
  }
}
async function customer() {
  const track = location.hash.slice(1).split(".");
  if (
    track.length === 2 &&
    /^[a-f0-9-]{36}$/.test(track[0]) &&
    /^[a-f0-9]{64}$/.test(track[1])
  )
    return tracking(...track);
  const p = shop.rates;
  main.innerHTML = `<span class=tag>${!p.open ? "Closed" : shop.online ? "Receiving orders" : "Offline · delivery will wait"}</span><h1>${esc(shop.name)}</h1>${esc(shop.hours)} · ${esc(shop.contact)}<p>B&W ${money(p.bw)} per side. ${p.offerColour ? "Colour " + money(p.colour) + " per side." : ""} ${p.offerDuplex ? "Duplex discount " + money(p.duplexDiscount) + " per side." : ""} Payment at collection · ${[p.allowCash ? "Cash" : "", p.allowUPI ? "UPI" : ""].filter(Boolean).join(" or ")}.</p><div id=pending></div><section id=drop><h2>${t("Choose documents", "ఫైళ్లు ఎంచుకోండి", "दस्तावेज़ चुनें")}</h2>Drop PDF, JPG, PNG, WebP or TXT files here. Up to 20 files, ${p.maxMiB} MiB each, 100 MiB total. Convert Office files to PDF.<input type=file multiple aria-label="Documents" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"><label>Camera<input type=file accept="image/*" capture=environment></label><output></output></section><details><summary>Defaults for all documents</summary><div class=grid></div></details><div id=files></div><section id=checkout><label>Shop instructions · avoid personal details<textarea maxlength=500></textarea></label><h2 id=amount></h2><p id=cost></p><small>Review the settings above. Pay at the shop. Files are kept in your browser until transfer and on the receiving device afterwards. The server retains order details and instructions. Keep the tab open until you receive a token.</small><br></section>`;
  const info = document.createElement("div");
  info.className = "row";
  if (shop.logo) {
    const img = new Image();
    img.src = shop.logo;
    img.width = 76;
    img.alt = "Shop logo";
    info.append(img);
  }
  for (const [label, url] of [
    ["Call shop", shop.phone && "tel:+" + shop.phone],
    ["WhatsApp shop", shop.whatsapp && "https://wa.me/" + shop.whatsapp],
  ]) {
    if (url) {
      const a = document.createElement("a");
      a.href = url;
      a.textContent = label;
      a.rel = "noopener noreferrer";
      info.append(a);
    }
  }
  $("h1").after(info);
  for (const key of await keys(root + "draft:")) {
    const d = await read(key);
    if (!d) continue;
    button($("#pending"), "Resume " + d.id.slice(0, 8), () => submit(d));
    button($("#pending"), "Discard local draft", async () => {
      if (
        confirm(
          "This removes local files only. Cancel any pending order on its tracking page first.",
        )
      ) {
        await remove(root + d.id + ":");
        await removeOne(key);
        location.reload();
      }
    });
  }
  const files = [],
    defaults = { ...common };
  let draft,
    busy = false;
  const order = button(
    $("#checkout"),
    t("Submit order", "ఆర్డర్ పంపండి", "ऑर्डर भेजें"),
    async () => {
      if (busy) return;
      if (draft) return submit(draft);
      const q = quote(files, p);
      if (!confirm("Confirm " + totals(q) + "?")) return;
      const id = crypto.randomUUID(),
        secret = hex(crypto.getRandomValues(new Uint8Array(32)));
      const d = {
        id,
        secret,
        files: q.items,
        total: q.total,
        note: $("textarea").value,
        version: shop.version,
      };
      try {
        for (const [i, f] of files.entries())
          await put(root + id + ":file:" + i, f.file);
        await put(root + "draft:" + id, d);
      } catch (e) {
        await remove(root + id + ":");
        throw e;
      }
      draft = d;
      await submit(d);
    },
    true,
  );
  async function submit(d) {
    try {
      await api("submit", d);
    } catch (e) {
      if (e.status !== 409) throw e;
      const latest = await api("shop");
      let revised;
      try {
        revised = quote(d.files, latest.rates);
      } catch (err) {
        throw Error("Shop options changed. Discard this draft and select the files and options again. " + err.message);
      }
      if (!latest.rates.open) throw Error("Shop is not accepting orders.");
      if (!confirm("Shop prices changed. Previous " + money(d.total) + " · New " + money(revised.total) + ". Submit at the new price?")) return;
      const next = { ...d, files: revised.items, total: revised.total, version: latest.version };
      await put(root + "draft:" + d.id, next);
      Object.assign(d, next);
      await api("submit", d);
    }
    location.hash = d.id + "." + d.secret;
    location.reload();
  }
  function price() {
    try {
      const q = quote(files, p);
      $("#amount").textContent = totals(q);
      $("#cost").textContent =
        `Print & finishing ${money(q.subtotal)} · Discount ${money(q.discount)} · Service ${money(p.fee)} · Minimum ${money(p.minimum)} · Tax ${money(q.tax)}`;
      order.disabled = !p.open || busy;
    } catch (e) {
      $("#amount").textContent = files.length
        ? e.message
        : "No documents selected";
      $("#cost").textContent = "";
      order.disabled = true;
    }
  }
  options($("details .grid"), defaults, () => {});
  button($("details"), "Apply to all", () => {
    files.forEach((f) => Object.assign(f, defaults));
    render();
  });
  function render() {
    $("#files").replaceChildren();
    files.forEach((f, i) => {
      const el = document.createElement("article");
      $("#files").append(el);
      el.innerHTML = `<h2>${i + 1}. ${esc(f.file.name)}</h2>${f.count} pages · ${Math.ceil(f.bytes / 1024)} KiB<div class=grid></div>`;
      options($(".grid", el), f, price);
      button(el, "Preview", () => preview(f.file, f));
      button(el, "Replace file", () => {
        const pick = document.createElement("input");
        pick.type = "file";
        pick.accept = ".pdf,.jpg,.jpeg,.png,.webp,.txt";
        pick.onchange = async () => {
          const file = pick.files[0];
          if (!file || busy) return;
          busy = true;
          price();
          try {
            if (
              file.size > p.maxMiB * 1048576 ||
              files.reduce((n, x) => n + (x === f ? 0 : x.bytes), file.size) >
                maxOrder
            )
              throw Error("File or order limit exceeded");
            const info = await inspect(file);
            if (files.some((x) => x !== f && x.sha === info.sha))
              throw Error("Duplicate document");
            Object.assign(f, info, { file, range: "", mixed: "" });
          } catch (e) {
            error(e);
          } finally {
            busy = false;
            render();
          }
        };
        pick.click();
      });
      button(el, "Remove", () => {
        files.splice(i, 1);
        render();
      });
      if (i)
        button(el, "Move up", () => {
          files.splice(i, 1);
          files.splice(i - 1, 0, f);
          render();
        });
    });
    price();
  }
  async function add(list) {
    if (busy) return;
    busy = true;
    price();
    const messages = [];
    for (const file of list) {
      try {
        $("output").textContent = "Checking " + file.name;
        if (
          files.length >= 20 ||
          files.reduce((n, x) => n + x.bytes, file.size) > maxOrder
        )
          throw Error("Order limit reached");
        if (file.size > p.maxMiB * 1048576)
          throw Error("Shop limit " + p.maxMiB + " MiB");
        const info = await inspect(file);
        if (files.some((f) => f.sha === info.sha))
          throw Error("Duplicate. Change copies instead.");
        files.push({ ...defaults, ...info, file });
      } catch (e) {
        messages.push(file.name + " • " + e.message);
      }
    }
    $("output").textContent = messages.join(" / ");
    busy = false;
    render();
  }
  for (const input of document.querySelectorAll("input[type=file]"))
    input.onchange = () => {
      add([...input.files]);
      input.value = "";
    };
  $("#drop").ondragover = (e) => e.preventDefault();
  $("#drop").ondrop = (e) => {
    e.preventDefault();
    add([...e.dataTransfer.files]);
  };
  price();
}
const live = new Map(),
  retry = new Map();
function transfer(j, secret) {
  if (live.has(j.id) || live.size >= 3) return;
  const r = retry.get(j.id) || { at: 0, n: 0 };
  if (r.at > Date.now()) return;
  if (r.n >= 10) {
    retry.delete(j.id);
    return;
  }
  const report = (m) => {
    const el = document.getElementById("progress" + j.id);
    if (el) el.textContent = m || "Waiting for confirmation or reconnect…";
    if (m === null) {
      live.delete(j.id);
      retry.set(j.id, {
        at: Date.now() + (r.n >= 9 ? 60000 : Math.min(30000, 1000 * 2 ** r.n)),
        n: r.n + 1,
      });
    }
  };
  const stop = connect({
    job: j,
    role: merchant ? "merchant" : "customer",
    root,
    secret,
    ice: shop.ice,
    forceRelay: r.n >= 2,
    report,
    ack: (hashes) => api("ack", { id: j.id, hashes }),
  });
  live.set(j.id, stop);
}
async function tracking(id, secret) {
  const data = { id, secret };
  let revision = -1;
  async function poll() {
    try {
      const j = await api("track", data);
      if (j.revision !== revision) {
        main.innerHTML = `<span class=tag>${esc(shop.name)}</span><h1>${j.token ? "Token " + j.token : j.status === "Pending" ? "Pending delivery" : "No collection token"}</h1><h2>${j.status}</h2><output id="progress${id}"></output><article><pre>${esc(summary(j))}</pre></article><a href="?customer=${slug}">New order</a> `;
        if (j.status === "Pending")
          $("output").textContent =
            "Provisional only. Keep this device online and this tab open. Pending orders expire after 48 hours.";
        if (j.token)
          button(main, "Copy token", async (b) => {
            await navigator.clipboard.writeText(j.token);
            b.textContent = "Token copied";
          });
        button(main, "Copy private tracking link", () =>
          navigator.clipboard.writeText(location.href),
        );
        if (["Pending", "Delivered"].includes(j.status))
          button(main, "Cancel order", async () => {
            if (confirm("Cancel order?")) {
              await api("cancel", data);
              location.reload();
            }
          });
        receipt(main, j);
        revision = j.revision;
      }
      if (j.status === "Pending") {
        if ((await keys(root + id + ":file:0")).length) transfer(j, secret);
        else $("output").textContent = "Reopen on the original sending device.";
        if (retry.get(id)?.n >= 10)
          $("output").textContent =
            "Pausing retries for a minute. Reload to resume now.";
      } else {
        live.get(id)?.();
        await remove(root + id + ":");
        await remove(root + "draft:" + id);
      }
      if (["Collected", "Cancelled", "Expired"].includes(j.status)) return;
    } catch (e) {
      error(e);
    }
    setTimeout(poll, revision === 0 ? 1800 : 6000);
  }
  await poll();
}

function merchantLogin() {
  main.innerHTML = `<section class="narrow"><span class="tag">Merchant workspace</span><h1>${esc(shop.name)}</h1><h2>Merchant login</h2><p>Sign in with the email and password registered for this shop.</p><form id="merchant-login"><label>Email ID<input type="email" name="email" autocomplete="username" required></label><label>Password<input type="password" name="password" autocomplete="current-password" minlength="12" maxlength="128" required></label><label><input type="checkbox" name="remember" checked> Keep me logged in on this trusted device</label><button type="submit" class="primary">Merchant login</button><output aria-live="polite"></output></form><p><a href="/auth/?account=create">Create a shop account</a> · <a href="/auth/?account=forgot-password">Forgot password?</a> · <a href="/auth/?account=resend">Resend verification</a></p></section>`;
  const form = $("#merchant-login");
  form.onsubmit = async event => {
    event.preventDefault();
    const btn = $("button",form), output = $("output",form);
    btn.disabled = true;output.textContent = "";
    try {
      const data = Object.fromEntries(new FormData(form));
      const result = await api("auth/login", {...data, shop:slug});
      if(result.slug!==slug)throw Error("Incorrect shop account");
      form.reset();
      location.reload();
    } catch(e) { output.textContent=e.message; }
    finally { btn.disabled=false; }
  };
}
async function dashboard() {
  try {
    user = await api("auth/me");
  } catch(e) {
    if(e.status!==401)throw e;
    user=null;
    return merchantLogin();
  }
  if (user.id !== shop.id) {
    user=null;
    return merchantLogin();
  }
  await unlock((await api("vault")).material);
  let jobs = [],
    signature = "",
    receiving = localStorage.getItem("smart-print:paused:" + shop.id) !== "1",
    loaded = false;
  main.innerHTML = `<span class=tag>Merchant workspace</span><h1>${esc(shop.name)}</h1><div id=tools></div><details id=config><summary>Prices, availability & retention</summary><p>Enter prices in paise. 100 paise = ₹1. Paper surcharges apply per sheet. Finish charges apply per copy. One colour page makes the whole side colour.</p><form><div class=grid></div><button class=primary>Save configuration</button></form></details><details id=storage><summary>Local Storage Management</summary><output></output><p>Clearing files keeps server order details. Browser eviction can also remove files. External downloads and printer queues must be cleared separately.</p></details><details id=stats><summary>Business summary</summary><div class=row><label>From<input type=date id=from></label><label>Through<input type=date id=to></label></div><pre></pre></details><h2>${t("Order queue", "ఆర్డర్లు", "ऑर्डर कतार")}</h2><div class=row><label>Search<input id=search placeholder="Token or reference"></label><label>Status<select id=filter><option>All</option><option>Pending</option><option>Delivered</option><option>Accepted</option><option>Printing</option><option>Ready</option><option>Collected</option><option>Cancelled</option><option>Expired</option></select></label></div><div id=list></div>`;
  const store = $("#storage"),
    tools = $("#tools"),
    stats = $("#stats");
  const overview = document.createElement("section");
  tools.after(overview);
  function showToday() {
    const today = jobs.filter((j) => iso(j.created) === iso(Date.now()));
    const active = today.filter((j) => j.token && j.status !== "Cancelled");
    const sum = (fn) => active.reduce((n, j) => n + fn(j), 0);
    const count = (status) => today.filter((j) => j.status === status).length;
    overview.innerHTML = '<h2>Today · IST</h2><div class="row"></div>';
    for (const text of [
      today.length + " orders",
      count("Delivered") + " new",
      count("Pending") + " pending",
      count("Accepted") + " accepted",
      count("Printing") + " printing",
      count("Ready") + " ready",
      count("Collected") + " collected",
      count("Cancelled") + " cancelled",
      sum((j) => j.quote.items.length) + " documents",
      sum((j) => j.quote.selected) + " pages",
      money(sum((j) => j.quote.total)) + " value",
      money(sum((j) => j.paid)) + " received",
    ]) {
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = text;
      $(".row", overview).append(tag);
    }
  }
  const channel = window.BroadcastChannel ? new BroadcastChannel(root) : null;
  channel?.addEventListener("message", () => location.reload());
  const logout = async () => {
    await api("auth/logout");
    channel?.postMessage("logout");
    location.replace("/auth/");
  };
  button(tools, "Log out", logout);
  button(tools, receiving ? "Pause receiving" : "Resume receiving", async (b) => {
    receiving = !receiving;
    localStorage.setItem("smart-print:paused:" + shop.id, receiving ? "0" : "1");
    b.textContent = receiving ? "Pause receiving" : "Resume receiving";
    if (!receiving) for (const stop of live.values()) stop();
    await api("queue", { receive: receiving });
  });
  if ("Notification" in window)
    button(tools, "Enable alerts", async (b) => {
      b.textContent = await Notification.requestPermission();
    });
  let audio;
  function chime() {
    if (!audio || audio.state !== "running") return;
    const tone = audio.createOscillator(),
      gain = audio.createGain();
    tone.frequency.value = 740;
    gain.gain.setValueAtTime(0.09, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.45);
    tone.connect(gain);
    gain.connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + 0.46);
  }
  if (window.AudioContext)
    button(tools, "Enable sound", async (b) => {
      if (audio) {
        await audio.close();
        audio = null;
        b.textContent = "Enable sound";
      } else {
        audio = new AudioContext();
        await audio.resume();
        chime();
        b.textContent = "Mute sound";
      }
    });
  const form = $("#config form");
  for (const [k, v] of Object.entries(shop.rates)) {
    const label = document.createElement("label");
    $(".grid", form).append(label);
    label.textContent =
      {
        retention: "Delete collected files",
        maxMiB: "Maximum file size (MiB)",
        tax: "Tax %",
        discount: "Bulk discount %",
        bulkSides: "Bulk threshold in sides",
        open: "Accept orders",
        prefix: "Token prefix",
        bw: "Black & white",
        duplexDiscount: "Duplex discount per side",
      }[k] ||
      k.replace(/^(offer|allow)/, (x) => (x === "offer" ? "Offer " : "Allow "));
    const input = document.createElement(
      k === "retention" ? "select" : "input",
    );
    if (k === "retention")
      for (const hours of new Set([-1, 0, 1, 6, 12, 24, 48, 168, v]))
        input.add(
          new Option(
            hours === -1
              ? "Manual deletion"
              : hours === 0
                ? "Immediately"
                : hours + " hours",
            hours,
          ),
        );
    label.append(input);
    input.name = k;
    if (typeof v === "boolean") {
      input.type = "checkbox";
      input.checked = v;
    } else {
      if (!["prefix", "retention"].includes(k)) {
        input.type = "number";
        input.min = 0;
        input.required = true;
      }
      input.value = v;
    }
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const rates = Object.fromEntries(
        Object.keys(shop.rates).map((k) => [
          k,
          typeof shop.rates[k] === "boolean"
            ? form.elements[k].checked
            : k === "prefix"
              ? form.elements[k].value
              : +form.elements[k].value,
        ]),
      );
      await api("settings", { rates, version: shop.version });
      location.reload();
    } catch (e) {
      error(e);
    }
  };
  async function usage() {
    const estimate = await navigator.storage?.estimate?.(),
      local = await keys(root);
    let bytes = 0,
      temp = 0,
      count = 0;
    for (const key of local) {
      const file = await read(key);
      if (!file) continue;
      if (key.includes(":part:")) temp += file.byteLength;
      else {
        bytes += file.size;
        count++;
      }
    }
    const mb = (n) => (n / 1048576).toFixed(2) + " MiB";
    $("output", store).textContent =
      `${count} documents · ${mb(bytes)} · Temporary ${mb(temp)} · ${new Set(local.map((k) => k.slice(root.length, root.length + 36))).size} local orders. ${estimate ? "Origin usage " + mb(estimate.usage) + " · available " + mb(estimate.quota - estimate.usage) : "Quota unavailable"}`;
    return mb(bytes + temp);
  }
  store.ontoggle = () => {
    if (store.open) usage().catch(error);
  };
  const done = (j) => ["Collected", "Cancelled", "Expired"].includes(j.status);
  async function clear(mode, signout = false) {
    const size = await usage();
    const current = await api("queue", { receive: false });
    const local = await keys(root);
    const active = current
      .filter((j) => !done(j) && local.some((k) => k.startsWith(root + j.id + ":")))
      .map((j) => j.token || j.id.slice(0, 8));
    if (mode === "all" && active.length) {
      await api("queue", { receive: receiving });
      throw Error("Active orders still have local documents: " + active.join(", ") + ". Complete or cancel them before clearing all data. Use Delete completed files to free space now.");
    }
    if (
      !confirm(
        (mode === "all"
          ? "Delete this shop’s local files, partial transfers and shared app shell cache (" +
            size +
            " of files)? Active orders: " +
            (active.join(", ") || "none") +
            ". Delivered files may be permanently lost."
          : "Delete " + mode + " files?") + " Server records remain.",
      )
    ) {
      await api("queue", { receive: receiving });
      return;
    }
    stopped = true;
    for (const stop of live.values()) stop();
    try {
    await serial(root, async () => {
      if (mode === "all") {
        // Recheck after transfers have stopped and the storage lock is held.
        const latest = await api("queue", { receive: false });
        const remaining = await keys(root);
        if (latest.some((j) => !done(j) && remaining.some((k) => k.startsWith(root + j.id + ":")))) {
          throw Error("An active order arrived during cleanup. Reload the dashboard and complete it first.");
        }
        await remove(root);
        if (window.caches) {
          await caches.delete("smart-print-shell-v1");
          await caches.delete("smart-print-shell-v2");
        }
      } else if (mode === "temporary") {
        for (const k of await keys(root))
          if (k.includes(":part:")) await removeOne(k);
      } else for (const j of current.filter(done)) await remove(root + j.id + ":");
    });
    } catch (e) {
      stopped = false;
      await api("queue", { receive: receiving }).catch(() => {});
      throw e;
    }
    channel?.postMessage("clear");
    if (signout) return logout();
    await api("auth/me");
    location.reload();
  }
  button(store, "Delete completed files", () => clear("completed"));
  button(store, "Delete temporary files", () => clear("temporary"));
  button(store, "Clear All Local Data — Keep Me Logged In", () => clear("all"));
  button(store, "Logout and Clear Local Data", () => clear("all", true));
  if (navigator.storage?.persist)
    button(store, "Request persistent storage", async (b) => {
      b.textContent = (await navigator.storage.persist())
        ? "Storage persisted"
        : "Permission unavailable";
    });
  function report() {
    const range = jobs.filter(
      (j) =>
        (!$("#from").value || iso(j.created) >= $("#from").value) &&
        (!$("#to").value || iso(j.created) <= $("#to").value),
    );
    const actual = range.filter((j) => j.token && j.status !== "Cancelled");
    const sum = (fn) => actual.reduce((n, j) => n + fn(j), 0);
    const total = sum((j) => j.quote.total),
      paid = sum((j) => j.paid);
    $("pre", stats).textContent =
      `IST · ${range.length} orders · ${actual.filter((j) => j.status === "Collected").length} collected · ${range.filter((j) => j.status === "Cancelled").length} cancelled
Value ${money(total)} · Received ${money(paid)} · Due ${money(total - paid)}
Documents ${sum((j) => j.quote.items.length)} · Selected pages ${sum((j) => j.quote.selected)} · Pending ${range.filter((j) => j.status === "Pending").length} · Printing ${range.filter((j) => j.status === "Printing").length}
B&W sides ${sum((j) => j.quote.sides - j.quote.colour)} · Colour ${sum((j) => j.quote.colour)} · Sheets ${sum((j) => j.quote.sheets)}`;
    return range;
  }
  $("#from").onchange = $("#to").onchange = () => {
    report();
    render().catch(error);
  };
  for (const [label, days] of [
    ["Today", 1],
    ["This month", 2],
    ["All dates", 0],
  ])
    button(stats, label, () => {
      const today = iso(Date.now());
      $("#from").value =
        days === 1 ? today : days === 2 ? today.slice(0, 8) + "01" : "";
      $("#to").value = days ? today : "";
      $("#from").onchange();
    });
  button(stats, "Export CSV", () =>
    download(
      "orders.csv",
      new Blob(
        [
          [
            "Date,Token,Status,Sides,Sheets,TotalPaise,PaidPaise",
            ...report().map((j) =>
              [
                iso(j.created),
                j.token,
                j.status,
                j.quote.sides,
                j.quote.sheets,
                j.quote.total,
                j.paid,
              ].join(","),
            ),
          ].join("\n"),
        ],
        { type: "text/csv" },
      ),
    ),
  );
  async function render() {
    const list = document.createDocumentFragment();
    for (const j of jobs.filter(
      (j) =>
        (!$("#from").value || iso(j.created) >= $("#from").value) &&
        (!$("#to").value || iso(j.created) <= $("#to").value) &&
        ($("#filter").value === "All" || $("#filter").value === j.status) &&
        (j.id + " " + j.token)
          .toLowerCase()
          .includes($("#search").value.toLowerCase()),
    )) {
      const el = document.createElement("article");
      list.append(el);
      el.innerHTML = `<span class=tag>${j.status}</span><h2>${j.token || "Reference " + j.id.slice(0, 8)}</h2>${date(j.created)} · ${totals(j.quote)}<p>${esc(j.note)}</p><output id="progress${j.id}"></output>`;
      let available = true;
      for (const [i, f] of j.quote.items.entries()) {
        const key = root + j.id + ":file:" + i,
          p = document.createElement("p");
        el.append(p);
        p.textContent = describe(f) + " ";
        if (j.token && (await keys(key)).includes(key)) {
          const file = async () => {
            const me = await api("auth/me");
            if (me.id !== user.id) throw Error("Wrong account");
            const blob = await read(key);
            if (!blob) throw Error("Local file missing");
            return blob;
          };
          button(p, "Preview", async () => preview(await file(), f));
          button(p, "Download original", async () =>
            download(j.token + "-" + (i + 1) + "." + f.kind, await file()),
          );
          button(p, "Prepare print PDF", async () => {
            if (
              confirm(
                "Creates a flattened, fitted PDF with selected pages, layout and copies. Check image quality and page order. Print one copy, one page per side, with requested paper and duplex settings.",
              )
            )
              download(
                j.token + "-" + (i + 1) + "-print.pdf",
                await prepare(await file(), f),
              );
          });
          if (j.status === "Printing")
            button(p, "Open print dialog", async () => {
              const current = (await api("queue", {})).find(
                (x) => x.id === j.id,
              );
              if (current?.revision !== j.revision)
                throw Error("Refresh the order first");
              const blob = await file();
              if (
                !confirm(
                  "Manually set these options in the print dialog. For mixed pages, print each colour group separately. " +
                    describe(f),
                )
              )
                return;
              if (f.kind === "pdf") {
                const url = URL.createObjectURL(
                  new Blob([blob], { type: "application/pdf" }),
                );
                window.open(url, "_blank", "noopener");
                setTimeout(() => URL.revokeObjectURL(url), 300000);
                alert(
                  "Use Print in the PDF viewer. If blocked, download the original.",
                );
              } else {
                const area = document.createElement("div");
                if (f.kind === "txt") {
                  const text = (await blob.text())
                    .replaceAll("\r", "")
                    .split("\n")
                    .flatMap((l) => l.match(/.{1,76}/gu) || [""]);
                  const { pages } = await import("./pricing.js");
                  for (const n of pages(f.range, f.count)) {
                    const page = document.createElement("pre");
                    page.style.breakAfter = "page";
                    page.textContent = text
                      .slice((n - 1) * 55, n * 55)
                      .join("\n");
                    area.append(page);
                  }
                } else {
                  const img = new Image();
                  img.src = URL.createObjectURL(blob);
                  await img.decode();
                  area.append(img);
                }
                main.hidden = true;
                document.body.append(area);
                try {
                  window.print();
                } finally {
                  main.hidden = false;
                  area.remove();
                  if ($("img", area)) URL.revokeObjectURL($("img", area).src);
                }
              }
            });
          if (done(j))
            button(p, "Delete local file", async () => {
              if (confirm("Delete this file?")) {
                await removeOne(key);
                await render();
              }
            });
        } else {
          available = false;
          if (j.token) p.append("Not on this device or removed.");
        }
      }
      const change = async (op, fields) => {
        const result = await api(op, {
          id: j.id,
          revision: j.revision,
          ...fields,
        });
        Object.assign(j, result);
        signature = "";
        await render();
        report();
      };
      const step = (label, status) =>
        button(
          el,
          label,
          async () => {
            if (!confirm(label + "?")) return;
            if (status === "Printing" && j.receiver !== user.device) {
              if (!available || !confirm("This session differs from the original receiving session. Verify that this browser has every document and that another counter is not printing it. Take over this order?")) return;
              for (const [i, item] of j.quote.items.entries()) {
                const blob = await read(root + j.id + ":file:" + i);
                if (!blob || (await inspect(blob, item.kind)).sha !== item.sha)
                  throw Error("Local file missing or damaged. Ask the customer to resend.");
              }
            }
            await change("status", { status, local: available });
          },
          true,
        );
      if (j.status === "Delivered") step("Accept order", "Accepted");
      if (["Delivered", "Accepted"].includes(j.status) && available)
        step("Start printing", "Printing");
      if (j.status === "Printing") {
        step("Confirm printed · Ready", "Ready");
        step("Return to queue", "Delivered");
      }
      if (j.status === "Ready") {
        step("Confirm collection", "Collected");
        if (available) step("Reprint", "Printing");
      }
      if (["Pending", "Delivered", "Accepted"].includes(j.status))
        step("Reject order", "Cancelled");
      if (j.token) {
        el.append(
          document.createElement("br"),
          "Received " +
            money(j.paid) +
            " · Balance " +
            money(j.quote.total - j.paid) +
            " ",
        );
        for (const method of ["Cash", "UPI", "Refund"].filter((x) =>
          x === "Refund"
            ? j.paid > 0
            : j.status !== "Cancelled" && j.rates["allow" + x] !== false,
        ))
          button(el, method, async () => {
            const v = prompt(
              "After verifying " +
                method +
                ", enter total received in paise after this change",
              String(method === "Refund" ? 0 : j.quote.total),
            );
            if (
              v !== null &&
              /^\d+$/.test(v) &&
              confirm("Confirm received balance " + money(+v) + "?")
            )
              await change("payment", { method, paid: +v });
          });
        receipt(el, j);
      }
    }
    $("#list").replaceChildren(
      list.childNodes.length ? list : "No matching orders.",
    );
  }
  $("#search").oninput = $("#filter").onchange = () => render().catch(error);
  async function refresh() {
    if (stopped) return;
    try {
      const next = await api("queue", { receive: receiving });
      if (stopped) return;
      if (
        loaded &&
        next.some(
          (j) =>
            j.status === "Delivered" &&
            !jobs.some((x) => x.id === j.id && x.token),
        )
      ) {
        chime();
        if (window.Notification?.permission === "granted")
          try {
            new Notification("New print order received");
          } catch {}
      }
      jobs = next;
      loaded = true;
      const sig = iso(Date.now()) + jobs.map((j) => j.id + j.revision).join();
      const local = await keys(root);
      let deleted = false;
      if (local.length) {
        const known = new Set(jobs.map((j) => j.id));
        for (const orphan of new Set(
          local.map((k) => k.slice(root.length, root.length + 36)),
        ))
          if (
            !known.has(orphan) &&
            (await api("retired", { id: orphan }).then((r) => r.retired))
          )
            await serial(root, () => remove(root + orphan + ":"));
      }
      for (const j of jobs) {
        if (j.status === "Pending" && receiving && j.waiting) transfer(j);
        else live.get(j.id)?.();
        if (
          done(j) &&
          (j.status !== "Collected" ||
            (shop.rates.retention >= 0 &&
              Date.now() - j.updated >= shop.rates.retention * 3600000)) &&
          local.some((k) => k.startsWith(root + j.id + ":"))
        ) {
          await serial(root, () => remove(root + j.id + ":"));
          deleted = true;
        }
      }
      if (deleted || signature !== sig || !$("#list").hasChildNodes()) {
        await render();
        report();
        showToday();
        signature = sig;
        if (store.open) await usage();
      }
    } catch (e) {
      error(e);
    }
    setTimeout(refresh, 3000);
  }
  await refresh();
}
async function init() {
  if (!params.size) {
    location.replace("/auth/?account=existing");
    return;
  }
  if (params.size !== 1 || !slug || !/^[a-z0-9-]{1,90}$/.test(slug))
    throw Error("Check your shop URL");
  shop = await api("shop");
  root = (merchant ? "merchant:" : "customer:") + shop.id + ":";
  await (merchant ? dashboard() : customer());
}
const theme = document.createElement("select");
theme.setAttribute("aria-label", "Theme");
for (const mode of ["System", "Light", "Dark"])
  theme.add(new Option(mode, mode.toLowerCase()));
theme.value = localStorage.getItem("smart-print:theme") || "system";
theme.onchange = () => {
  document.documentElement.dataset.theme = theme.value;
  localStorage.setItem("smart-print:theme", theme.value);
};
$("nav").append(theme);
theme.onchange();
window.addEventListener("offline", () =>
  error("Offline. Reconnect to resume."),
);
window.addEventListener("online", () => error(""));
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("./sw.js").catch(() => {});
init().catch((e) => {
  main.textContent = e.message;
  button(main, "Retry", () => location.reload());
});
