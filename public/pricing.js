export const defaults = {
  bw: 100,
  colour: 500,
  duplexDiscount: 0,
  A4: 0,
  A3: 200,
  A5: 0,
  Letter: 0,
  Legal: 50,
  gloss: 500,
  thick: 150,
  staple: 200,
  spiral: 3000,
  laminate: 2000,
  minimum: 0,
  fee: 0,
  bulkSides: 100,
  discount: 0,
  tax: 0,
  retention: 24,
  maxMiB: 25,
  offerA3: true,
  offerA5: true,
  offerLetter: true,
  offerLegal: true,
  offerSpiral: true,
  offerStaple: true,
  offerLaminate: true,
  offerColour: true,
  offerDuplex: true,
  offerGloss: true,
  offerThick: true,
  allowUPI: true,
  allowCash: true,
  open: true,
  prefix: "",
};
export const sizes = ["A4", "A3", "A5", "Letter", "Legal"],
  finishes = ["none", "staple", "spiral", "laminate"];
function valid(v, msg) {
  if (!v) throw Error(msg);
}
export function rules(p) {
  for (const k of Object.keys(defaults)) {
    if (k === "prefix")
      valid(
        typeof p.prefix === "string" && /^[A-Z0-9]{0,8}$/.test(p.prefix),
        "Use an uppercase token prefix",
      );
    else if (k === "retention" && p[k] === -1) continue;
    else if (k === "maxMiB")
      valid(
        Number.isInteger(p[k]) && p[k] > 0 && p[k] <= 25,
        "File size must be 1–25 MiB",
      );
    else if (typeof defaults[k] === "boolean")
      valid(typeof p[k] === "boolean", "Invalid setting " + k);
    else
      valid(
        Number.isInteger(p[k]) &&
          p[k] >= 0 &&
          p[k] <= ({ discount: 100, tax: 100, retention: 720 }[k] ?? 100000),
        "Check " + k,
      );
  }
  valid(
    p.duplexDiscount <= Math.min(p.bw, p.colour),
    "Duplex discount exceeds side rate",
  );
  valid(p.allowCash || p.allowUPI, "Choose at least one payment method");
  return Object.fromEntries(Object.keys(defaults).map((k) => [k, p[k]]));
}
export function pages(range, n) {
  valid(Number.isInteger(n) && n > 0 && n <= 1000, "Expected 1–1000 pages");
  valid(
    typeof range === "string" && range.length <= 500,
    "Check page selection",
  );
  if (["odd", "even"].includes(range.trim().toLowerCase())) {
    const result = Array.from({ length: n }, (_, i) => i + 1).filter(
      (i) => i % 2 === Number(range.trim().toLowerCase() === "odd"),
    );
    valid(result.length, "No matching pages");
    return result;
  }
  const out = new Set();
  for (const part of (range.trim() || "1-" + n).split(",")) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    valid(
      m && +m[1] > 0 && +m[1] <= +(m[2] || m[1]) && +(m[2] || m[1]) <= n,
      "Page range outside document",
    );
    for (let i = +m[1]; i <= +(m[2] || m[1]); i++) out.add(i);
  }
  return [...out].sort((a, b) => a - b);
}
export const maxFile = 25 * 1024 ** 2,
  maxOrder = 4 * maxFile;
export function offered(p, x) {
  return p["offer" + x.charAt(0).toUpperCase() + x.slice(1)] !== false;
}
export function quote(files, p) {
  valid(
    Array.isArray(files) && files.length && files.length <= 20,
    "Select 1–20 files",
  );
  let sides = 0,
    sheets = 0,
    subtotal = 0,
    colour = 0,
    bytes = 0,
    selected = 0;
  const items = files.map((f) => {
    const {
      copies,
      range,
      count,
      mode,
      mixed,
      size,
      nup,
      paper,
      finish,
      binding,
      orientation,
    } = f;
    valid(
      Number.isInteger(f.bytes) &&
        f.bytes > 0 &&
        f.bytes <= maxFile &&
        (bytes += f.bytes) <= maxOrder,
      "Limit 25 MiB per file and 100 MiB per order",
    );
    valid(
      typeof f.sha === "string" &&
        /^[a-f0-9]{64}$/.test(f.sha) &&
        ["pdf", "png", "jpg", "txt", "webp"].includes(f.kind),
      "Invalid file",
    );
    valid(
      Number.isInteger(copies) &&
        copies >= 1 &&
        copies <= 100 &&
        sizes.includes(size) &&
        [1, 2, 4].includes(nup) &&
        ["plain", "gloss", "thick"].includes(paper) &&
        finishes.includes(finish) &&
        ["single", "long", "short"].includes(binding) &&
        ["auto", "portrait", "landscape"].includes(orientation) &&
        ["bw", "colour", "gray", "mixed"].includes(mode),
      "Check print options",
    );
    valid(f.bytes <= p.maxMiB * 1024 ** 2, "File exceeds shop limit");
    valid(
      [
        size,
        paper,
        finish,
        mode === "mixed" ? "colour" : mode,
        binding === "single" ? "single" : "duplex",
      ].every((x) => offered(p, x)),
      "Option unavailable at this shop",
    );
    const list = pages(range, count),
      colors = mode === "mixed" ? pages(mixed, count) : [];
    valid(
      mode !== "mixed" ||
        (mixed.trim() && colors.every((x) => list.includes(x))),
      "Specify selected colour pages",
    );
    const duplex = binding !== "single",
      s = Math.ceil(list.length / nup),
      h = duplex ? Math.ceil(s / 2) : s;
    const c =
      mode === "colour"
        ? s
        : new Set(colors.map((x) => Math.floor(list.indexOf(x) / nup))).size;
    const amount =
      ((s - c) * p.bw +
        c * p.colour -
        (duplex ? p.duplexDiscount * s : 0) +
        h * (p[size] + (p[paper] || 0)) +
        (p[finish] || 0)) *
      copies;
    sides += s * copies;
    sheets += h * copies;
    colour += c * copies;
    subtotal += amount;
    selected += list.length * copies;
    return {
      copies,
      range,
      count,
      mode,
      mixed: mode === "mixed" ? mixed : "",
      size,
      nup,
      paper,
      finish,
      binding,
      orientation,
      bytes: f.bytes,
      sha: f.sha,
      kind: f.kind,
      amount,
    };
  });
  const discount =
    sides >= p.bulkSides ? Math.round((subtotal * p.discount) / 100) : 0;
  const base = Math.max(p.minimum, subtotal - discount + p.fee),
    tax = Math.round((base * p.tax) / 100);
  return {
    items,
    sides,
    sheets,
    subtotal,
    discount,
    tax,
    colour,
    selected,
    total: base + tax,
    bytes,
  };
}
