import { fetchAnalyzeRows } from "./analyze.js";
import { getChartLayout } from "./chart.js";
import { AXIS_COLORS } from "./axis-colors.mjs";
import { dom } from "./dom.js";
import { legendBoxPosition, resolveLegendAnchors } from "./legend-position.mjs";
import { shownMetricFactor } from "./factor-format.mjs";
import { A4_LANDSCAPE_PT, buildImagePdf } from "./pdf.mjs";
import {
  metricAxis,
  metricDisplayName,
  metricRenderShowsCounts,
  metricShownUnit,
  secondaryAxisActive,
  state,
  yAxisStackingActive,
} from "./model.js";

function downloadBlob(filename, type, content) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function truncateMiddle(text, maxLen) {
  const raw = String(text || "");
  if (raw.length <= maxLen) return raw;
  const keep = Math.max(8, Math.floor((maxLen - 1) / 2));
  return `${raw.slice(0, keep)}…${raw.slice(raw.length - keep)}`;
}

function clipTextToWidth(ctx, text, maxWidth) {
  const raw = String(text || "");
  if (!raw) return "";
  if (ctx.measureText(raw).width <= maxWidth) return raw;
  const ellipsis = "…";
  const ellipsisWidth = ctx.measureText(ellipsis).width;
  if (ellipsisWidth > maxWidth) return "";

  let lo = 0;
  let hi = raw.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = raw.slice(0, mid) + ellipsis;
    if (ctx.measureText(candidate).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return raw.slice(0, lo) + ellipsis;
}

function drawBootstrapLayersFill(ctx, x, y, size, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = `${size}px bootstrap-icons`;
  ctx.textBaseline = "top";
  ctx.fillText("\uf459", x, y);
  ctx.restore();
}

function drawBootstrapActivityFill(ctx, x, y, size, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = `${size}px bootstrap-icons`;
  ctx.textBaseline = "top";
  ctx.fillText("\uf66b", x, y);
  ctx.restore();
}

export function exportJSON() {
  const payload = {
    from: state.from,
    to: state.to,
    metrics: state.metrics,
    series: Object.fromEntries(state.series.entries()),
  };
  downloadBlob(
    "metricq-webview2.json",
    "application/json",
    JSON.stringify(payload, null, 2),
  );
}

export function exportCSV() {
  const rows = ["metric,timestamp,value,kind"];
  for (const metric of state.metrics) {
    const series = state.series.get(metric.name);
    if (!series) continue;

    if (series.mode === "values") {
      for (const p of series.points || []) {
        rows.push(`${metric.name},${new Date(p.t).toISOString()},${p.v},raw`);
      }
      continue;
    }

    if (series.mode === "candlestick") {
      for (const p of series.aggregatePoints || []) {
        rows.push(`${metric.name},${new Date(p.t).toISOString()},${p.open},open`);
        rows.push(`${metric.name},${new Date(p.t).toISOString()},${p.max},high`);
        rows.push(`${metric.name},${new Date(p.t).toISOString()},${p.min},low`);
        rows.push(`${metric.name},${new Date(p.t).toISOString()},${p.close},close`);
      }
      continue;
    }

    for (const p of series.aggregatePoints || []) {
      rows.push(`${metric.name},${new Date(p.t).toISOString()},${p.avg},avg`);
      rows.push(`${metric.name},${new Date(p.t).toISOString()},${p.min},min`);
      rows.push(`${metric.name},${new Date(p.t).toISOString()},${p.max},max`);
      rows.push(
        `${metric.name},${new Date(p.t).toISOString()},${p.count},count`,
      );
    }
  }
  downloadBlob("metricq-webview2.csv", "text/csv", rows.join("\n"));
}

// One legend per y-axis, placed like the on-screen legends.
function drawLegends(ctx, cssWidth, cssHeight) {
  const visible = state.metrics.filter((m) => m.draw);
  if (visible.length === 0) return;
  const layout = getChartLayout();
  const geometry = layout
    ? { margin: layout.margin, plotW: layout.plotW, plotH: layout.plotH }
    : { margin: { left: 0, right: 0, top: 0, bottom: 0 }, plotW: cssWidth, plotH: cssHeight };
  const split = secondaryAxisActive();
  const anchors = resolveLegendAnchors(state.legendAnchors, split);
  if (!split) {
    drawLegendBox(ctx, cssWidth, visible, { ...geometry, anchor: anchors[0], allowStacking: true });
    return;
  }
  [0, 1].forEach((axis) => {
    drawLegendBox(ctx, cssWidth, visible.filter((m) => metricAxis(m) === axis), {
      ...geometry,
      anchor: anchors[axis],
      allowStacking: axis === 0,
      stripeColor: AXIS_COLORS[axis],
      widthShare: 0.3,
    });
  });
}

function drawLegendBox(ctx, cssWidth, visible, options) {
  const { margin, plotW, plotH, anchor, allowStacking, stripeColor = null, widthShare = 0.42 } = options;
  if (visible.length === 0) return;

  const pad = 8;
  const rowGap = 5;
  const sectionGap = 10;
  const swatchSize = 10;
  const indicatorSize = 12;
  const headerHeight = 18;
  const mainLineHeight = 16;
  const descLineHeight = 13;
  const textX = pad + indicatorSize + 10;
  const maxAllowedWidth = Math.min(
    520,
    Math.max(220, Math.floor(cssWidth * widthShare)),
  );
  const minAllowedWidth = 190;

  const buildRows = (metrics, stacked = false) =>
    metrics.map((metric) => {
      const unit = metricShownUnit(metric);
      const factor = metricRenderShowsCounts() ? "" : shownMetricFactor(metric);
      const formulaPrefix = metric.expr ? "ƒ " : "";
      const main = `${formulaPrefix}${metricDisplayName(metric)}${unit ? ` [${unit}]` : ""}${factor ? ` x${factor}` : ""}`;
      const desc = truncateMiddle(String(metric.description || "").trim(), 84);
      return { metric, main, desc };
    });

  const sections = (() => {
    if (!allowStacking || !yAxisStackingActive()) {
      if (metricRenderShowsCounts()) {
        return [{
          title: `Frequenz (${visible.length})`,
          stacked: false,
          frequency: true,
          showHeader: true,
          rows: buildRows(visible),
        }];
      }
      return [{
        title: "",
        stacked: false,
        frequency: false,
        showHeader: false,
        rows: buildRows(visible),
      }];
    }
    const nonStacked = visible.filter((metric) => metric.stackMode === "normal");
    const stacked = visible.filter((metric) => metric.stackMode !== "normal");
    const out = [];
    if (metricRenderShowsCounts()) {
      out.push({
        title: `Frequenz (${visible.length})`,
        stacked: false,
        frequency: true,
        showHeader: true,
        rows: [],
      });
    }
    if (nonStacked.length > 0) {
      out.push({
        title: "Nicht gestapelt",
        stacked: false,
        frequency: false,
        showHeader: true,
        rows: buildRows(nonStacked, false),
      });
    }
    if (stacked.length > 0) {
      out.push({
        title: `Gestapelt (${stacked.length})`,
        stacked: true,
        frequency: false,
        showHeader: true,
        rows: buildRows(stacked, true),
      });
    }
    return out;
  })();

  let maxTextWidth = 0;
  for (const section of sections) {
    if (section.showHeader) {
      ctx.font = "700 10px sans-serif";
      maxTextWidth = Math.max(maxTextWidth, ctx.measureText(section.title).width);
    }
    ctx.font = "12px sans-serif";
    for (const row of section.rows) {
      maxTextWidth = Math.max(maxTextWidth, ctx.measureText(row.main).width);
      if (row.desc) {
        ctx.font = "11px sans-serif";
        maxTextWidth = Math.max(maxTextWidth, ctx.measureText(row.desc).width);
        ctx.font = "12px sans-serif";
      }
    }
  }
  const neededWidth = Math.ceil(textX + maxTextWidth + pad);
  const boxWidth = Math.max(
    minAllowedWidth,
    Math.min(maxAllowedWidth, neededWidth),
  );

  let boxH = pad;
  for (let i = 0; i < sections.length; i += 1) {
    const section = sections[i];
    if (section.showHeader) boxH += headerHeight;
    for (const row of section.rows) {
      boxH += mainLineHeight;
      if (row.desc) boxH += descLineHeight;
      boxH += rowGap;
    }
    boxH += pad - rowGap;
    if (i < sections.length - 1) boxH += sectionGap;
  }

  const { x: boxX, y: boxY } = legendBoxPosition(
    anchor,
    margin,
    plotW,
    plotH,
    boxWidth,
    boxH,
    margin.left === 0 && margin.top === 0 ? 10 : 4,
  );

  ctx.fillStyle = "rgba(255, 255, 255, 0.86)";
  ctx.strokeStyle = "#cfd6e4";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxWidth, boxH, 7);
  ctx.fill();
  ctx.stroke();
  if (stripeColor) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxWidth, boxH, 7);
    ctx.clip();
    ctx.fillStyle = stripeColor;
    ctx.fillRect(boxX, boxY, 3, boxH);
    ctx.restore();
  }

  let y = boxY + pad;
  const rowMaxTextWidth = boxWidth - textX - pad;
  for (let i = 0; i < sections.length; i += 1) {
    const section = sections[i];
    if (section.showHeader) {
      ctx.fillStyle = section.stacked
        ? "#0b5ed7"
        : section.frequency
          ? "#b86b00"
          : "#5f6b7b";
      ctx.font = "700 11px sans-serif";
      ctx.textBaseline = "top";
      const headerTextX =
        boxX + pad + (section.stacked || section.frequency ? indicatorSize + 7 : 0);
      if (section.stacked) {
        drawBootstrapLayersFill(ctx, boxX + pad - 1, y + 2, indicatorSize, "#0b5ed7");
      } else if (section.frequency) {
        drawBootstrapActivityFill(ctx, boxX + pad - 1, y + 2, indicatorSize, "#b86b00");
      }
      ctx.fillText(section.title, headerTextX, y);

      ctx.strokeStyle = section.stacked
        ? "rgba(15, 111, 163, 0.28)"
        : section.frequency
          ? "rgba(255, 193, 7, 0.42)"
          : "rgba(108, 117, 125, 0.22)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(boxX + pad, y + headerHeight - 3);
      ctx.lineTo(boxX + boxWidth - pad, y + headerHeight - 3);
      ctx.stroke();
      y += headerHeight;
    }

    for (const row of section.rows) {
      const { metric, main, desc } = row;
      const mainTop = y;
      const mainBaseline = mainTop + mainLineHeight - 3;

      ctx.fillStyle = metric.color;
      const indicatorY =
        mainTop + Math.floor((mainLineHeight - indicatorSize) / 2) + 1;
      if (section.stacked) {
        drawBootstrapLayersFill(
          ctx,
          boxX + pad - 1,
          indicatorY,
          indicatorSize,
          metric.color,
        );
      } else {
        ctx.fillRect(
          boxX + pad + Math.floor((indicatorSize - swatchSize) / 2),
          mainTop + Math.floor((mainLineHeight - swatchSize) / 2),
          swatchSize,
          swatchSize,
        );
      }

      ctx.fillStyle = "#1f2937";
      ctx.textBaseline = "alphabetic";
      ctx.font = "12px sans-serif";
      const clippedMain = clipTextToWidth(ctx, main, rowMaxTextWidth);
      ctx.fillText(clippedMain, boxX + textX, mainBaseline);

      y += mainLineHeight;
      if (desc) {
        ctx.fillStyle = "#8a94a6";
        ctx.font = "11px sans-serif";
        const clippedDesc = clipTextToWidth(ctx, desc, rowMaxTextWidth);
        ctx.fillText(clippedDesc, boxX + textX, y + descLineHeight - 3);
        y += descLineHeight;
      }
      y += rowGap;
    }
    y += pad - rowGap;
    if (i < sections.length - 1) y += sectionGap;
  }
}

export function exportPNG() {
  const source = dom.canvas;
  const out = document.createElement("canvas");
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext("2d");
  if (!ctx) return;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(source, 0, 0);

  const cssWidth = source.clientWidth || out.width;
  const cssHeight = source.clientHeight || out.height;
  const ratio = out.width / Math.max(1, cssWidth);
  ctx.save();
  ctx.scale(ratio, ratio);
  drawLegends(ctx, cssWidth, cssHeight);
  ctx.restore();

  out.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "metricq-webview2.png";
    a.click();
    URL.revokeObjectURL(url);
  });
}

// ---- PDF export (A4 landscape): range title, chart without legend, analysis table below ----
// Everything goes on one page; a table too long for page 1 continues on further pages.

const PDF_SCALE = 3; // canvas pixels per PDF point
const PDF_MARGIN = 20;
const PDF_TITLE_H = 18;
const PDF_HEADER_H = 18;
const PDF_ROW_H = 16;
const PDF_GAP = 8;
const PDF_MIN_CHART_H = 280;

function newPdfPageCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = A4_LANDSCAPE_PT.width * PDF_SCALE;
  canvas.height = A4_LANDSCAPE_PT.height * PDF_SCALE;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(PDF_SCALE, PDF_SCALE);
  ctx.textBaseline = "alphabetic";
  return { canvas, ctx };
}

async function canvasToJpegPage(canvas) {
  const dataUrl = canvas.toDataURL("image/jpeg", 0.95);
  const binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const jpeg = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) jpeg[i] = binary.charCodeAt(i);
  return { jpeg, pixelWidth: canvas.width, pixelHeight: canvas.height };
}

function formatPdfRange() {
  const fmt = (ms) => new Date(ms).toLocaleString("de-DE");
  return `${fmt(state.from)} - ${fmt(state.to)}`;
}

function drawPdfTitle(ctx, suffix = "") {
  ctx.fillStyle = "#1f2937";
  ctx.font = "11px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(
    formatPdfRange() + suffix,
    A4_LANDSCAPE_PT.width / 2,
    PDF_MARGIN + 10,
  );
  ctx.textAlign = "left";
}

// Draws header + rows starting at y. Returns the y below the table.
function drawPdfTable(ctx, rows, y) {
  const headers = ["Metrik", "Beschreibung", "Einheit", "Startwert", "Minimum", "Mittelwert", "Maximum", "Endwert", "Anzahl"];
  const numW = 64;
  const unitW = 44;
  const totalW = A4_LANDSCAPE_PT.width - 2 * PDF_MARGIN;
  const flexW = totalW - unitW - 6 * numW;
  const nameW = Math.floor(flexW * 0.42);
  const widths = [nameW, flexW - nameW, unitW, numW, numW, numW, numW, numW, numW];
  const xs = [];
  let x = PDF_MARGIN;
  for (const w of widths) {
    xs.push(x);
    x += w;
  }
  const pad = 4;
  const swatch = 9;

  ctx.fillStyle = "#1f2937";
  ctx.font = "700 9px sans-serif";
  headers.forEach((text, i) => {
    ctx.textAlign = i >= 3 ? "right" : "left";
    ctx.fillText(text, i >= 3 ? xs[i] + widths[i] - pad : xs[i] + pad, y + 12);
  });
  ctx.textAlign = "left";
  y += PDF_HEADER_H;

  rows.forEach((row, idx) => {
    if (idx % 2 === 0) {
      ctx.fillStyle = "#f1f2f4";
      ctx.fillRect(PDF_MARGIN, y, totalW, PDF_ROW_H);
    }
    ctx.fillStyle = row.color || "#9aa3b2";
    ctx.fillRect(xs[0] + pad, y + 3.5, swatch, swatch);

    ctx.font = "9px sans-serif";
    const clip = (value, i, extra = 0) =>
      clipTextToWidth(ctx, value, widths[i] - 2 * pad - extra);
    ctx.fillStyle = "#1f2937";
    ctx.fillText(clip(row.name, 0, swatch + 6), xs[0] + pad + swatch + 6, y + 11.5);
    ctx.fillText(clip(row.description, 1), xs[1] + pad, y + 11.5);
    ctx.fillText(clip(row.unit, 2), xs[2] + pad, y + 11.5);
    if (row.error) {
      ctx.fillStyle = "#b02a37";
      ctx.fillText(
        clipTextToWidth(ctx, row.error, x - xs[3] - 2 * pad),
        xs[3] + pad,
        y + 11.5,
      );
    } else {
      ctx.textAlign = "right";
      row.values.forEach((value, i) => {
        ctx.fillText(value, xs[3 + i] + widths[3 + i] - pad, y + 11.5);
      });
      ctx.textAlign = "left";
    }
    y += PDF_ROW_H;
  });
  return y;
}

function buildPdfPages(rows) {
  const pageH = A4_LANDSCAPE_PT.height;
  const pageW = A4_LANDSCAPE_PT.width;
  const innerW = pageW - 2 * PDF_MARGIN;
  const bodyTop = PDF_MARGIN + PDF_TITLE_H;
  const bodyH = pageH - PDF_MARGIN - bodyTop;

  const firstPageRows = Math.max(
    0,
    Math.floor((bodyH - PDF_GAP - PDF_MIN_CHART_H - PDF_HEADER_H) / PDF_ROW_H),
  );
  const firstRows = rows.slice(0, firstPageRows);
  const restRows = rows.slice(firstPageRows);
  const tableH = firstRows.length > 0 ? PDF_HEADER_H + firstRows.length * PDF_ROW_H : 0;

  // Page 1: title, chart (as large as fits), table directly below.
  const first = newPdfPageCanvas();
  drawPdfTitle(first.ctx);
  const source = dom.canvas;
  const maxChartH = bodyH - tableH - (tableH > 0 ? PDF_GAP : 0);
  const fit = Math.min(innerW / source.width, maxChartH / source.height);
  const w = source.width * fit;
  const h = source.height * fit;
  first.ctx.imageSmoothingQuality = "high";
  first.ctx.drawImage(source, (pageW - w) / 2, bodyTop, w, h);
  if (tableH > 0) drawPdfTable(first.ctx, firstRows, bodyTop + h + PDF_GAP);

  const pages = [first.canvas];

  // Continuation pages for long tables.
  const perPage = Math.floor((bodyH - PDF_HEADER_H) / PDF_ROW_H);
  const extra = Math.ceil(restRows.length / perPage);
  for (let p = 0; p < extra; p += 1) {
    const page = newPdfPageCanvas();
    drawPdfTitle(page.ctx, ` (Fortsetzung ${p + 1}/${extra})`);
    drawPdfTable(page.ctx, restRows.slice(p * perPage, (p + 1) * perPage), bodyTop);
    pages.push(page.canvas);
  }
  return pages;
}

export async function exportPDF() {
  const button = dom.btnExportPdf;
  if (button) button.disabled = true;
  try {
    const rows = await fetchAnalyzeRows();
    const canvases = buildPdfPages(rows);
    const pages = await Promise.all(canvases.map(canvasToJpegPage));
    const pdf = buildImagePdf(pages, A4_LANDSCAPE_PT);
    downloadBlob("metricq-webview2.pdf", "application/pdf", pdf);
  } catch (err) {
    console.error("PDF export failed", err);
    window.alert(`PDF-Export fehlgeschlagen: ${err?.message || err}`);
  } finally {
    if (button) button.disabled = false;
  }
}
