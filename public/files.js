import { maxFile, pages } from "./pricing.js";
export const hex = (b) =>
  Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join(
    "",
  );
export const digest = async (data) =>
  hex(await crypto.subtle.digest("SHA-256", data));
async function pdf(blob) {
  const lib = await import("./pdf.min.mjs");
  lib.GlobalWorkerOptions.workerSrc = new URL(
    "./pdf.worker.min.mjs",
    import.meta.url,
  ).href;
  const task = lib.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    isEvalSupported: false,
    stopAtErrors: true,
    maxImageSize: 32000000,
    useWasm: false,
  });
  const doc = await task.promise;
  return {
    numPages: doc.numPages,
    getPage: (n) => doc.getPage(n),
    destroy: () => task.destroy(),
  };
}
async function lines(file) {
  if (file.size > 1500000) throw Error("Text limit 1.5 MB");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(
    await file.arrayBuffer(),
  );
  if (/[\x00-\x08\x0e-\x1f]/.test(text))
    throw Error("Expected UTF-8 plain text");
  return text
    .replaceAll("\r", "")
    .split("\n")
    .flatMap((l) => l.match(/.{1,76}/gu) || [""]);
}
export async function inspect(
  file,
  kind = file.name.split(".").pop().toLowerCase().replace("jpeg", "jpg"),
) {
  if (!file.size || file.size > maxFile)
    throw Error("Files must be nonempty and at most 25 MiB");
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer()),
    sig = hex(head);
  const mime = {
    pdf: "application/pdf",
    jpg: "image/jpeg",
    png: "image/png",
    txt: "text/plain",
    webp: "image/webp",
  }[kind];
  if (
    !mime ||
    (file.type && mime !== file.type) ||
    !{
      pdf: sig.startsWith("255044462d"),
      png: sig.startsWith("89504e470d0a1a0a"),
      jpg: sig.startsWith("ffd8ff"),
      webp: sig.startsWith("52494646") && sig.slice(16, 24) === "57454250",
      txt: true,
    }[kind]
  )
    throw Error("Check the file format or convert to PDF first");
  let count = 1;
  if (kind === "pdf") {
    try {
      const doc = await pdf(file);
      count = doc.numPages;
      await doc.getPage(1);
      await doc.destroy();
    } catch {
      throw Error("Unreadable or password-protected PDF");
    }
  } else if (kind === "txt") count = Math.ceil((await lines(file)).length / 55);
  else {
    const img = await createImageBitmap(file);
    const area = img.width * img.height;
    img.close();
    if (area > 32000000) throw Error("Image exceeds 32 megapixels");
  }
  pages("", count);
  return {
    count,
    kind,
    bytes: file.size,
    sha: await digest(await file.arrayBuffer()),
  };
}
export async function preview(blob, f) {
  const dialog = document.createElement("dialog"),
    canvas = document.createElement("canvas");
  dialog.innerHTML =
    '<div class="hidePrint"><button>Close</button><button>Previous</button><button>Next</button><span></span></div>';
  document.body.append(dialog);
  dialog.append(canvas);
  const doc = f.kind === "pdf" ? await pdf(blob) : null;
  const list = pages(f.range, f.count);
  let index = 0;
  const [close, prev, next] = dialog.querySelectorAll("button");
  close.onclick = () => dialog.close();
  dialog.onclose = () => {
    doc?.destroy();
    dialog.remove();
  };
  async function paint() {
    const num = list[index],
      ctx = canvas.getContext("2d");
    prev.disabled = next.disabled = true;
    await draw(canvas, num, doc, blob, f);
    dialog.querySelector("span").textContent =
      " Source page " + num + " of " + f.count;
    prev.disabled = index === 0;
    next.disabled = index === list.length - 1;
  }
  prev.onclick = () => {
    index--;
    paint();
  };
  next.onclick = () => {
    index++;
    paint();
  };
  await paint();
  dialog.showModal();
}
async function draw(canvas, num, doc, blob, f) {
  const ctx = canvas.getContext("2d");
  if (doc) {
    const page = await doc.getPage(num),
      v = page.getViewport({ scale: 1 }),
      viewport = page.getViewport({
        scale: 1500 / Math.max(v.width, v.height),
      });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: ctx, viewport }).promise;
  } else if (f.kind === "txt") {
    canvas.width = 1100;
    canvas.height = 1500;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 1100, 1500);
    ctx.fillStyle = "black";
    ctx.font = "20px monospace";
    (await lines(blob))
      .slice((num - 1) * 55, num * 55)
      .forEach((l, i) => ctx.fillText(l, 50, 60 + i * 25, 1000));
  } else {
    const img = await createImageBitmap(blob),
      k = Math.min(1, 1600 / Math.max(img.width, img.height));
    canvas.width = img.width * k;
    canvas.height = img.height * k;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    img.close();
  }
}
// Rasterizing prevents active content or attachment streams entering the output.
export async function prepare(blob, f) {
  const list = pages(f.range, f.count);
  if (list.length > 80 || list.length * f.copies > 1200)
    throw Error("For large batches use the original with manual settings");
  const { PDFDocument } = await import("./layout.js");
  const out = await PDFDocument.create(),
    doc = f.kind === "pdf" ? await pdf(blob) : null;
  const canvas = document.createElement("canvas");
  const dims = {
    A4: [595, 842],
    A5: [420, 595],
    A3: [842, 1191],
    Letter: [612, 792],
    Legal: [612, 1008],
  }[f.size];
  const [w, h] =
    f.orientation === "landscape" || (f.orientation === "auto" && f.nup === 2)
      ? dims.reverse()
      : dims;
  const cols = f.nup === 1 ? 1 : 2,
    rows = f.nup / cols,
    cw = w / cols,
    ch = h / rows;
  const tiles = [];
  try {
    for (const n of list) {
      await draw(canvas, n, doc, blob, f);
      const mono =
        ["bw", "gray"].includes(f.mode) ||
        (f.mode === "mixed" && !pages(f.mixed, f.count).includes(n));
      const base = document.createElement("canvas");
      base.width = canvas.width;
      base.height = canvas.height;
      const ctx = base.getContext("2d");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, base.width, base.height);
      if (mono) ctx.filter = "grayscale(100%)";
      ctx.drawImage(canvas, 0, 0);
      const image = await new Promise((resolve) =>
        base.toBlob(resolve, "image/jpeg", 0.94),
      );
      tiles.push(await out.embedJpg(await image.arrayBuffer()));
    }
    for (let copy = 0; copy < f.copies; copy++) {
      let page;
      for (const [index, img] of tiles.entries()) {
        const pos = index % f.nup;
        if (!pos) page = out.addPage([w, h]);
        const { width, height } = img.scaleToFit(cw - 24, ch - 24);
        page.drawImage(img, {
          x: (pos % cols) * cw + (cw - width) / 2,
          y: h - Math.floor(pos / cols) * ch - (ch + height) / 2,
          width,
          height,
        });
      }
      if (
        copy + 1 < f.copies &&
        f.binding !== "single" &&
        Math.ceil(tiles.length / f.nup) % 2
      )
        out.addPage([w, h]);
    }
    return new Blob([await out.save()], { type: "application/pdf" });
  } finally {
    await doc?.destroy();
  }
}
