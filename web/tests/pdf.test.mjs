import test from "node:test";
import assert from "node:assert/strict";
import { A4_LANDSCAPE_PT, buildImagePdf } from "../js/pdf.mjs";

const fakePage = (n) => ({
  jpeg: new Uint8Array([0xff, 0xd8, n, 0xff, 0xd9]),
  pixelWidth: 10,
  pixelHeight: 6,
});

test("builds a valid A4 landscape PDF with one page per image", () => {
  const pdf = buildImagePdf([fakePage(1), fakePage(2)]);
  const text = Buffer.from(pdf).toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4"));
  assert.ok(text.trimEnd().endsWith("%%EOF"));
  assert.match(text, /\/Count 2/);
  assert.equal(text.match(/\/MediaBox \[0 0 842 595\]/g).length, 2);
  assert.equal(A4_LANDSCAPE_PT.width, 842);
});

test("xref offsets point at the objects", () => {
  const pdf = buildImagePdf([fakePage(1), fakePage(2), fakePage(3)]);
  const text = Buffer.from(pdf).toString("latin1");
  const start = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.ok(text.slice(start).startsWith("xref\n0 12\n"));
  const entries = text.slice(start).split("\n").slice(3, 3 + 11);
  entries.forEach((line, i) => {
    const offset = Number(line.slice(0, 10));
    assert.ok(text.slice(offset).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`);
  });
});

test("rejects empty page list", () => {
  assert.throws(() => buildImagePdf([]));
});
