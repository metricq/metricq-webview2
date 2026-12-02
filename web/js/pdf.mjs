// Minimal dependency-free PDF writer (browser + Node).
// Supports JPEG images, filled rectangles and real text in the PDF standard
// fonts Helvetica / Helvetica-Bold (WinAnsi encoding, selectable text).
// Page coordinates are in points with the origin at the TOP-left.

export const A4_LANDSCAPE_PT = { width: 842, height: 595 };

const encoder = new TextEncoder();

// ---- Helvetica metrics (AFM advance widths, 1/1000 em) for ASCII 32..126 ----

const HELVETICA_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const HELVETICA_BOLD_WIDTHS = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

// Unicode -> WinAnsi code for characters outside Latin-1 that WinAnsi has.
const WIN_ANSI_EXTRA = new Map([
  [0x20ac, 0x80], [0x201a, 0x82], [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87],
  [0x2030, 0x89], [0x0160, 0x8a], [0x2039, 0x8b], [0x0152, 0x8c], [0x017d, 0x8e],
  [0x2018, 0x91], [0x2019, 0x92], [0x201c, 0x93], [0x201d, 0x94], [0x2022, 0x95],
  [0x2013, 0x96], [0x2014, 0x97], [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b],
  [0x0153, 0x9c], [0x017e, 0x9e], [0x0178, 0x9f],
]);

const TEXT_SUBSTITUTIONS = new Map([
  ["Ω", "Ohm"],
  ["Ω", "Ohm"],
  ["−", "-"], // minus sign
  [" ", " "],
  [" ", " "],
]);

/** Text -> array of WinAnsi byte codes; unsupported characters become "?". */
export function winAnsiCodes(text) {
  const codes = [];
  for (const ch of String(text ?? "")) {
    const sub = TEXT_SUBSTITUTIONS.get(ch);
    for (const c of sub ?? ch) {
      const cp = c.codePointAt(0);
      if ((cp >= 32 && cp <= 126) || (cp >= 161 && cp <= 255)) codes.push(cp);
      else if (WIN_ANSI_EXTRA.has(cp)) codes.push(WIN_ANSI_EXTRA.get(cp));
      else codes.push(63);
    }
  }
  return codes;
}

function glyphWidth(code, table) {
  if (code >= 32 && code <= 126) return table[code - 32];
  if (code === 0x85) return 1000; // ellipsis
  if (code === 0x96) return 556; // en dash
  if (code === 0x97) return 1000; // em dash
  if (code === 176) return 400; // degree
  if (code === 181) return 556; // micro
  // Accented Latin-1 letters share the width of their base letter.
  const base = String.fromCharCode(code).normalize("NFD")[0];
  const baseCode = base.charCodeAt(0);
  if (baseCode >= 32 && baseCode <= 126) return table[baseCode - 32];
  return 556;
}

/** Text width in points. */
export function textWidth(text, size, bold = false) {
  const table = bold ? HELVETICA_BOLD_WIDTHS : HELVETICA_WIDTHS;
  let sum = 0;
  for (const code of winAnsiCodes(text)) sum += glyphWidth(code, table);
  return (sum * size) / 1000;
}

/** Shortens text with an ellipsis so it fits maxWidth points. */
export function clipText(text, size, maxWidth, bold = false) {
  const raw = String(text ?? "");
  if (textWidth(raw, size, bold) <= maxWidth) return raw;
  const ellipsis = "…";
  if (textWidth(ellipsis, size, bold) > maxWidth) return "";
  const chars = [...raw];
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (textWidth(chars.slice(0, mid).join("") + ellipsis, size, bold) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return chars.slice(0, lo).join("") + ellipsis;
}

function num(value) {
  return String(Math.round(value * 1000) / 1000);
}

function rgb(color) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(color || ""));
  const hex = m ? m[1] : "9aa3b2";
  const c = [0, 2, 4].map((i) => num(parseInt(hex.slice(i, i + 2), 16) / 255));
  return c.join(" ");
}

export class PdfPage {
  constructor(size = A4_LANDSCAPE_PT) {
    this.width = size.width;
    this.height = size.height;
    this.ops = [];
    this.images = [];
  }

  /** Filled rectangle; (x, y) is its top-left corner. */
  rect(x, y, w, h, color) {
    this.ops.push(`${rgb(color)} rg ${num(x)} ${num(this.height - y - h)} ${num(w)} ${num(h)} re f`);
  }

  /** JPEG placed with its top-left corner at (x, y). */
  image(jpeg, pixelWidth, pixelHeight, x, y, w, h) {
    this.images.push({ jpeg, pixelWidth, pixelHeight });
    const name = `Im${this.images.length}`;
    this.ops.push(
      `q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(this.height - y - h)} cm /${name} Do Q`,
    );
  }

  /** Text with its baseline at y. align: "left" | "right" | "center" (relative to x). */
  text(str, x, y, { size = 10, bold = false, color = "#000000", align = "left" } = {}) {
    const codes = winAnsiCodes(str);
    if (codes.length === 0) return;
    const w = textWidth(str, size, bold);
    const left = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
    const hex = codes.map((c) => c.toString(16).padStart(2, "0")).join("");
    this.ops.push(
      `BT ${rgb(color)} rg /${bold ? "F2" : "F1"} ${num(size)} Tf ` +
        `${num(left)} ${num(this.height - y)} Td <${hex}> Tj ET`,
    );
  }
}

/** @param {PdfPage[]} pages @returns {Uint8Array} */
export function buildPdf(pages) {
  if (!Array.isArray(pages) || pages.length === 0) {
    throw new Error("PDF needs at least one page");
  }
  const chunks = [];
  const offsets = [];
  let length = 0;
  const push = (data) => {
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  const beginObject = (n) => {
    offsets[n] = length;
    push(`${n} 0 obj\n`);
  };
  const endObject = () => push("\nendobj\n");

  // Objects: 1 catalog, 2 page tree, 3 Helvetica, 4 Helvetica-Bold, then
  // per page: page, content, images...
  let next = 5;
  const layout = pages.map((page) => {
    const pageNum = next;
    const contentNum = next + 1;
    const imageNums = page.images.map((_, i) => next + 2 + i);
    next += 2 + page.images.length;
    return { pageNum, contentNum, imageNums };
  });
  const objectCount = next;

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

  beginObject(1);
  push("<< /Type /Catalog /Pages 2 0 R >>");
  endObject();

  beginObject(2);
  push(
    `<< /Type /Pages /Kids [${layout.map((l) => `${l.pageNum} 0 R`).join(" ")}] /Count ${pages.length} >>`,
  );
  endObject();

  beginObject(3);
  push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  endObject();
  beginObject(4);
  push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  endObject();

  pages.forEach((page, i) => {
    const { pageNum, contentNum, imageNums } = layout[i];
    const xobjects = imageNums.map((n, k) => `/Im${k + 1} ${n} 0 R`).join(" ");
    beginObject(pageNum);
    push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ${xobjects} >> >> ` +
        `/Contents ${contentNum} 0 R >>`,
    );
    endObject();

    const content = page.ops.join("\n");
    beginObject(contentNum);
    push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    endObject();

    page.images.forEach((img, k) => {
      beginObject(imageNums[k]);
      push(
        `<< /Type /XObject /Subtype /Image /Width ${img.pixelWidth} /Height ${img.pixelHeight} ` +
          `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpeg.length} >>\nstream\n`,
      );
      push(img.jpeg);
      push("\nendstream");
      endObject();
    });
  });

  const xrefOffset = length;
  let xref = `xref\n0 ${objectCount}\n0000000000 65535 f \n`;
  for (let n = 1; n < objectCount; n += 1) {
    xref += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  }
  push(xref);
  push(`trailer\n<< /Size ${objectCount} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}
