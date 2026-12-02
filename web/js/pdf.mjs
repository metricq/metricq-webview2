// Minimal PDF writer: every page is a single full-page JPEG image.
// No dependencies, works in browsers and Node.

export const A4_LANDSCAPE_PT = { width: 842, height: 595 };

const encoder = new TextEncoder();

function ascii(text) {
  return encoder.encode(text);
}

/**
 * @param {Array<{jpeg: Uint8Array, pixelWidth: number, pixelHeight: number}>} pages
 *   Each JPEG is stretched over the whole page.
 * @param {{width: number, height: number}} pageSize page size in PDF points
 * @returns {Uint8Array}
 */
export function buildImagePdf(pages, pageSize = A4_LANDSCAPE_PT) {
  if (!Array.isArray(pages) || pages.length === 0) {
    throw new Error("PDF needs at least one page");
  }
  const { width, height } = pageSize;
  const chunks = [];
  const offsets = []; // offsets[n] = byte offset of object n (1-based)
  let length = 0;
  const push = (data) => {
    const bytes = typeof data === "string" ? ascii(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  const beginObject = (num) => {
    offsets[num] = length;
    push(`${num} 0 obj\n`);
  };
  const endObject = () => push("\nendobj\n");

  // Object layout: 1 catalog, 2 page tree, then 3 objects per page
  // (page, content stream, image).
  const firstPageObj = 3;
  const pageObj = (i) => firstPageObj + i * 3;

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

  beginObject(1);
  push("<< /Type /Catalog /Pages 2 0 R >>");
  endObject();

  beginObject(2);
  const kids = pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ");
  push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  endObject();

  pages.forEach((page, i) => {
    const pageNum = pageObj(i);
    const contentNum = pageNum + 1;
    const imageNum = pageNum + 2;

    beginObject(pageNum);
    push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ` +
        `/Resources << /XObject << /Im0 ${imageNum} 0 R >> >> ` +
        `/Contents ${contentNum} 0 R >>`,
    );
    endObject();

    const content = `q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`;
    beginObject(contentNum);
    push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    endObject();

    beginObject(imageNum);
    push(
      `<< /Type /XObject /Subtype /Image /Width ${page.pixelWidth} ` +
        `/Height ${page.pixelHeight} /ColorSpace /DeviceRGB ` +
        `/BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
    );
    push(page.jpeg);
    push("\nendstream");
    endObject();
  });

  const objectCount = firstPageObj + pages.length * 3; // = highest object number + 1
  const xrefOffset = length;
  let xref = `xref\n0 ${objectCount}\n0000000000 65535 f \n`;
  for (let n = 1; n < objectCount; n += 1) {
    xref += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  }
  push(xref);
  push(
    `trailer\n<< /Size ${objectCount} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  const out = new Uint8Array(length);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}
