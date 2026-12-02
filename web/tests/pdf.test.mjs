import test from "node:test";
import assert from "node:assert/strict";
import { A4_LANDSCAPE_PT, PdfPage, buildPdf, clipText, textWidth, winAnsiCodes } from "../js/pdf.mjs";

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

function samplePage(withImage) {
  const page = new PdfPage(A4_LANDSCAPE_PT);
  page.text("Zeitraum – Größe µW", 421, 30, { size: 11, align: "center" });
  page.rect(20, 40, 9, 9, "#ff0000");
  if (withImage) page.image(jpeg, 10, 6, 20, 60, 400, 240);
  return page;
}

test("builds a valid A4 landscape PDF with text and images", () => {
  const pdf = buildPdf([samplePage(true), samplePage(false)]);
  const text = Buffer.from(pdf).toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4"));
  assert.ok(text.trimEnd().endsWith("%%EOF"));
  assert.match(text, /\/Count 2/);
  assert.equal(text.match(/\/MediaBox \[0 0 842 595\]/g).length, 2);
  assert.match(text, /\/BaseFont \/Helvetica-Bold/);
  assert.match(text, /\/Subtype \/Image/);
});

test("xref offsets point at the objects", () => {
  const pdf = buildPdf([samplePage(true), samplePage(false)]);
  const text = Buffer.from(pdf).toString("latin1");
  const start = Number(text.match(/startxref\n(\d+)/)[1]);
  const size = Number(text.slice(start).match(/^xref\n0 (\d+)\n/)[1]);
  const entries = text.slice(start).split("\n").slice(2, 2 + size);
  entries.slice(1).forEach((line, i) => {
    const offset = Number(line.slice(0, 10));
    assert.ok(text.slice(offset).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`);
  });
});

test("text is encoded as WinAnsi", () => {
  assert.deepEqual(winAnsiCodes("aä–…"), [0x61, 0xe4, 0x96, 0x85]);
  assert.deepEqual(winAnsiCodes("日"), [63]);
  assert.deepEqual(winAnsiCodes("Ω"), [0x4f, 0x68, 0x6d]);
});

test("text metrics and clipping", () => {
  assert.equal(textWidth("0", 10), 5.56);
  assert.ok(textWidth("Abc", 10, true) > textWidth("Abc", 10, false));
  assert.equal(clipText("short", 9, 200), "short");
  const clipped = clipText("a very long metric name that never fits", 9, 50);
  assert.ok(clipped.endsWith("…"));
  assert.ok(textWidth(clipped, 9) <= 50);
});

test("rejects empty page list", () => {
  assert.throws(() => buildPdf([]));
});
