import { fetchAnalyzeRows } from "./analyze.js";
import { getChartLayout } from "./chart.js";
import { AXIS_COLORS } from "./axis-colors.mjs";
import { getUiLocale } from "./locale.mjs";
import { dom } from "./dom.js";
import { legendBoxPosition, resolveLegendAnchors } from "./legend-position.mjs";
import { shownMetricFactor } from "./factor-format.mjs";
import { A4_LANDSCAPE_PT, PdfPage, buildPdf, clipText } from "./pdf.mjs";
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
// Title and table are real PDF text; only the chart is an image. Everything goes
// on one page; a table too long for page 1 continues on further pages.

const PDF_MARGIN = 20;
const PDF_TITLE_H = 18;
const PDF_HEADER_H = 18;
const PDF_ROW_H = 16;
const PDF_GAP = 8;
const PDF_FONT = 9;

function chartJpeg() {
  const source = dom.canvas;
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff"; // JPEG has no alpha channel
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.95);
  const binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const jpeg = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) jpeg[i] = binary.charCodeAt(i);
  return { jpeg, pixelWidth: canvas.width, pixelHeight: canvas.height };
}

// Any CSS color -> "#rrggbb" (the canvas normalizes opaque colors to that form).
function normalizeColor(color) {
  const ctx = document.createElement("canvas").getContext("2d");
  ctx.fillStyle = "#9aa3b2";
  ctx.fillStyle = color || "#9aa3b2";
  return ctx.fillStyle;
}

function formatPdfRange() {
  const fmt = (ms) => new Date(ms).toLocaleString(getUiLocale());
  return `${fmt(state.from)} - ${fmt(state.to)}`;
}

function drawPdfTitle(page, suffix = "") {
  page.text(formatPdfRange() + suffix, page.width / 2, PDF_MARGIN + 10, {
    size: 11,
    align: "center",
    color: "#1f2937",
  });
}

// Draws header + rows starting at y (top). Returns the y below the table.
function drawPdfTable(page, rows, y) {
  const headers = ["Metrik", "Beschreibung", "Einheit", "Startwert", "Minimum", "Mittelwert", "Maximum", "Endwert", "Anzahl"];
  const numW = 64;
  const unitW = 44;
  const totalW = page.width - 2 * PDF_MARGIN;
  const flexW = totalW - unitW - 6 * numW;
  const nameW = Math.floor(flexW * 0.42);
  const widths = [nameW, flexW - nameW, unitW, numW, numW, numW, numW, numW, numW];
  const xs = [];
  let x = PDF_MARGIN;
  for (const w of widths) {
    xs.push(x);
    x += w;
  }
  const tableRight = x;
  const pad = 4;
  const swatch = 9;
  const ink = "#1f2937";

  headers.forEach((text, i) => {
    if (i >= 3) page.text(text, xs[i] + widths[i] - pad, y + 12, { size: PDF_FONT, bold: true, align: "right", color: ink });
    else page.text(text, xs[i] + pad, y + 12, { size: PDF_FONT, bold: true, color: ink });
  });
  y += PDF_HEADER_H;

  rows.forEach((row, idx) => {
    if (idx % 2 === 0) page.rect(PDF_MARGIN, y, totalW, PDF_ROW_H, "#f1f2f4");
    page.rect(xs[0] + pad, y + 3.5, swatch, swatch, normalizeColor(row.color));
    const base = y + 11.5;
    const clip = (value, i, extra = 0) => clipText(value, PDF_FONT, widths[i] - 2 * pad - extra);
    page.text(clip(row.name, 0, swatch + 6), xs[0] + pad + swatch + 6, base, { size: PDF_FONT, color: ink });
    page.text(clip(row.description, 1), xs[1] + pad, base, { size: PDF_FONT, color: ink });
    page.text(clip(row.unit, 2), xs[2] + pad, base, { size: PDF_FONT, color: ink });
    if (row.error) {
      page.text(clipText(row.error, PDF_FONT, tableRight - xs[3] - 2 * pad), xs[3] + pad, base, { size: PDF_FONT, color: "#b02a37" });
    } else {
      row.values.forEach((value, i) => {
        page.text(value, xs[3 + i] + widths[3 + i] - pad, base, { size: PDF_FONT, align: "right", color: ink });
      });
    }
    y += PDF_ROW_H;
  });
  return y;
}

function buildPdfPages(rows) {
  const first = new PdfPage(A4_LANDSCAPE_PT);
  const pageH = first.height;
  const innerW = first.width - 2 * PDF_MARGIN;
  const bodyTop = PDF_MARGIN + PDF_TITLE_H;
  const bodyH = pageH - PDF_MARGIN - bodyTop;

  // The chart always spans the full inner width; the table only gets the space
  // left below it and continues on further pages otherwise.
  const img = chartJpeg();
  const fullW = innerW;
  const fullH = (innerW / img.pixelWidth) * img.pixelHeight;
  const chartH = Math.min(fullH, bodyH);
  const chartW = chartH < fullH ? img.pixelWidth * (chartH / img.pixelHeight) : fullW;
  const firstPageRows = Math.max(
    0,
    Math.floor((bodyH - chartH - PDF_GAP - PDF_HEADER_H) / PDF_ROW_H),
  );
  const firstRows = rows.slice(0, firstPageRows);
  const restRows = rows.slice(firstPageRows);
  const tableH = firstRows.length > 0 ? PDF_HEADER_H + firstRows.length * PDF_ROW_H : 0;

  drawPdfTitle(first);
  first.image(img.jpeg, img.pixelWidth, img.pixelHeight, (first.width - chartW) / 2, bodyTop, chartW, chartH);
  if (tableH > 0) drawPdfTable(first, firstRows, bodyTop + chartH + PDF_GAP);

  const pages = [first];

  // Continuation pages for long tables.
  const perPage = Math.floor((bodyH - PDF_HEADER_H) / PDF_ROW_H);
  const extra = Math.ceil(restRows.length / perPage);
  for (let p = 0; p < extra; p += 1) {
    const page = new PdfPage(A4_LANDSCAPE_PT);
    drawPdfTitle(page, ` (Fortsetzung ${p + 1}/${extra})`);
    drawPdfTable(page, restRows.slice(p * perPage, (p + 1) * perPage), bodyTop);
    pages.push(page);
  }
  return pages;
}

export async function exportPDF() {
  const button = dom.btnExportPdf;
  if (button) button.disabled = true;
  try {
    const rows = await fetchAnalyzeRows();
    const pdf = buildPdf(buildPdfPages(rows));
    downloadBlob("metricq-webview2.pdf", "application/pdf", pdf);
  } catch (err) {
    console.error("PDF export failed", err);
    window.alert(`PDF-Export fehlgeschlagen: ${err?.message || err}`);
  } finally {
    if (button) button.disabled = false;
  }
}
