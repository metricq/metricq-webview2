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

// ---- PDF export (A4 landscape): page 1 = chart without legend, page 2+ = analysis table ----

const PDF_SCALE = 3; // canvas pixels per PDF point
const PDF_MARGIN = 28;

function newPdfPageCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = A4_LANDSCAPE_PT.width * PDF_SCALE;
  canvas.height = A4_LANDSCAPE_PT.height * PDF_SCALE;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(PDF_SCALE, PDF_SCALE);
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
  return `${fmt(state.from)} – ${fmt(state.to)}`;
}

function drawPdfChartPage() {
  const { canvas, ctx } = newPdfPageCanvas();
  const source = dom.canvas;
  const availW = A4_LANDSCAPE_PT.width - 2 * PDF_MARGIN;
  const availH = A4_LANDSCAPE_PT.height - 2 * PDF_MARGIN;
  const fit = Math.min(availW / source.width, availH / source.height);
  const w = source.width * fit;
  const h = source.height * fit;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    source,
    (A4_LANDSCAPE_PT.width - w) / 2,
    (A4_LANDSCAPE_PT.height - h) / 2,
    w,
    h,
  );
  return canvas;
}

function drawPdfTablePages(rows) {
  const headers = ["", "Metrik", "Beschreibung", "Einheit", "Startwert", "Minimum", "Mittelwert", "Maximum", "Endwert", "Anzahl"];
  const numW = 62;
  const colorW = 14;
  const unitW = 50;
  const totalW = A4_LANDSCAPE_PT.width - 2 * PDF_MARGIN;
  const flexW = totalW - colorW - unitW - 6 * numW;
  const nameW = Math.floor(flexW * 0.42);
  const descW = flexW - nameW;
  const widths = [colorW, nameW, descW, unitW, numW, numW, numW, numW, numW, numW];
  const xs = [];
  let acc = PDF_MARGIN;
  for (const w of widths) {
    xs.push(acc);
    acc += w;
  }

  const titleBottom = PDF_MARGIN + 30;
  const headerH = 20;
  const rowH = 17;
  const pad = 4;
  const rowsPerPage = Math.floor(
    (A4_LANDSCAPE_PT.height - PDF_MARGIN - titleBottom - headerH) / rowH,
  );

  const pages = [];
  const total = Math.max(1, Math.ceil(rows.length / rowsPerPage));
  for (let p = 0; p < total; p += 1) {
    const { canvas, ctx } = newPdfPageCanvas();
    ctx.textBaseline = "alphabetic";

    ctx.fillStyle = "#1f2937";
    ctx.font = "700 14px sans-serif";
    ctx.fillText("Analyse", PDF_MARGIN, PDF_MARGIN + 10);
    ctx.font = "10px sans-serif";
    ctx.fillStyle = "#5f6b7b";
    const suffix = total > 1 ? ` (Seite ${p + 1}/${total})` : "";
    ctx.fillText(formatPdfRange() + suffix, PDF_MARGIN, PDF_MARGIN + 24);

    let y = titleBottom;
    ctx.fillStyle = "#eef1f6";
    ctx.fillRect(PDF_MARGIN, y, totalW, headerH);
    ctx.fillStyle = "#1f2937";
    ctx.font = "700 9px sans-serif";
    headers.forEach((text, i) => {
      if (i >= 4) {
        ctx.textAlign = "right";
        ctx.fillText(text, xs[i] + widths[i] - pad, y + 13);
      } else {
        ctx.textAlign = "left";
        ctx.fillText(text, xs[i] + pad, y + 13);
      }
    });
    ctx.textAlign = "left";
    y += headerH;

    const pageRows = rows.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
    pageRows.forEach((row, idx) => {
      if (idx % 2 === 1) {
        ctx.fillStyle = "#f7f8fb";
        ctx.fillRect(PDF_MARGIN, y, totalW, rowH);
      }
      ctx.fillStyle = row.color || "#9aa3b2";
      ctx.fillRect(xs[0] + pad, y + 4, 9, 9);

      ctx.font = "9px sans-serif";
      ctx.fillStyle = "#1f2937";
      const text = (value, i) => clipTextToWidth(ctx, value, widths[i] - 2 * pad);
      ctx.fillText(text(row.name, 1), xs[1] + pad, y + 12);
      ctx.fillStyle = "#5f6b7b";
      ctx.fillText(text(row.description, 2), xs[2] + pad, y + 12);
      ctx.fillStyle = "#1f2937";
      ctx.fillText(text(row.unit, 3), xs[3] + pad, y + 12);
      if (row.error) {
        ctx.fillStyle = "#b02a37";
        ctx.fillText(
          clipTextToWidth(ctx, row.error, acc - xs[4] - 2 * pad),
          xs[4] + pad,
          y + 12,
        );
      } else {
        ctx.textAlign = "right";
        row.values.forEach((value, i) => {
          ctx.fillText(value, xs[4 + i] + widths[4 + i] - pad, y + 12);
        });
        ctx.textAlign = "left";
      }
      y += rowH;
    });
    pages.push(canvas);
  }
  return pages;
}

export async function exportPDF() {
  const button = dom.btnExportPdf;
  if (button) button.disabled = true;
  try {
    const rows = await fetchAnalyzeRows();
    const canvases = [drawPdfChartPage(), ...drawPdfTablePages(rows)];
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
