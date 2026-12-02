import { apiFetch } from "./api.js";
import { dom } from "./dom.js";
import { metricByName, metricDisplayName, state } from "./model.js";
import { formatFixed, formatInteger } from "./number-format.mjs";
import { buildQueryTargetsResolved } from "./targets.mjs";
import { parseRangeFromInputs } from "./time-range-ui.mjs";

function createCell(text, className = "") {
  const td = document.createElement("td");
  if (className) td.className = className;
  td.textContent = text;
  return td;
}

function createColorCell(color) {
  const td = document.createElement("td");
  const swatch = document.createElement("span");
  swatch.style.display = "inline-block";
  swatch.style.width = "12px";
  swatch.style.height = "12px";
  swatch.style.borderRadius = "2px";
  swatch.style.background = color || "#9aa3b2";
  td.appendChild(swatch);
  return td;
}

async function buildAnalyzeTargets() {
  const visibleMetrics = state.metrics.filter((metric) => metric.draw);
  const now = Date.now();
  const tenYearsMs = 10 * 365 * 24 * 60 * 60 * 1000;
  return buildQueryTargetsResolved(
    visibleMetrics,
    async (metricName) => {
      const body = await apiFetch(
        `api/metadata?metric=${encodeURIComponent(metricName)}`,
      );
      return body?.metadata?.unit || "";
    },
    async (metricName) => {
      const body = await apiFetch("api/query/range", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          metrics: [metricName],
          from: now - tenYearsMs,
          to: now,
        }),
      });
      return { minimum: body?.minimum, maximum: body?.maximum };
    },
  );
}

function scaleAnalyzeValue(value, factor) {
  const num = Number(value);
  if (!Number.isFinite(num)) return num;
  return num * factor;
}

function scaledAnalyzeStats(entry, factor) {
  const minimum = scaleAnalyzeValue(entry.minimum, factor);
  const maximum = scaleAnalyzeValue(entry.maximum, factor);
  return {
    minimum: Math.min(minimum, maximum),
    mean: scaleAnalyzeValue(entry.mean, factor),
    maximum: Math.max(minimum, maximum),
    sum: scaleAnalyzeValue(entry.sum, factor),
    count: entry.count,
  };
}

async function ensureDescriptions() {
  const missing = state.metrics.filter(
    (m) => !String(m.description || "").trim(),
  );
  await Promise.all(
    missing.map(async (metric) => {
      try {
        const body = await apiFetch(
          `api/metadata?metric=${encodeURIComponent(metric.name)}`,
        );
        metric.description = String(body?.metadata?.description || "");
      } catch (_) {}
    }),
  );
}

// Fetches the analysis for all visible metrics and returns display-ready rows
// (numbers already scaled and formatted). Shared by the Analyze dialog and the
// PDF export.
export async function fetchAnalyzeRows() {
  const visibleMetrics = state.metrics.filter((metric) => metric.draw);
  if (visibleMetrics.length === 0) return [];

  await ensureDescriptions();
  parseRangeFromInputs();
  const body = await apiFetch("api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      targets: await buildAnalyzeTargets(),
      from: state.from,
      to: state.to,
    }),
  });
  const byMetric = new Map(
    (body.entries || []).map((entry) => [entry.metric, entry]),
  );

  const rows = [];
  for (const metricRow of visibleMetrics) {
    const entry = byMetric.get(metricRow.name);
    if (!entry) continue;
    const metric = metricByName(entry.metric);
    const row = {
      color: metric?.color || "",
      name: metric ? metricDisplayName(metric) : entry.metric,
      description: metric?.description || "",
      unit: metric?.displayUnit || metric?.unit || "",
      error: "",
      values: null,
    };
    if (entry.error) {
      row.error = entry.error === "no data" ? "Keine Werte im ausgewählten Zeitraum" : entry.error;
    } else {
      const factor = Number.isFinite(Number(metric?.factor)) ? Number(metric.factor) : 1;
      const scaled = scaledAnalyzeStats(entry, factor);
      const endpoint = (value) => (
        value == null ? "–" : formatFixed(scaleAnalyzeValue(value, factor), 3)
      );
      row.values = [
        endpoint(entry.first),
        formatFixed(scaled.minimum, 3),
        formatFixed(scaled.mean, 3),
        formatFixed(scaled.maximum, 3),
        endpoint(entry.last),
        formatInteger(scaled.count),
      ];
    }
    rows.push(row);
  }
  return rows;
}

export async function runAnalyze() {
  const rows = await fetchAnalyzeRows();
  dom.analyzeTableBody.innerHTML = "";
  for (const row of rows) {
    const tr = document.createElement("tr");
    tr.appendChild(createColorCell(row.color));
    tr.appendChild(createCell(row.name));
    tr.appendChild(createCell(row.description));
    tr.appendChild(createCell(row.unit));
    if (row.error) {
      const err = createCell(row.error, "text-danger");
      err.colSpan = 6;
      tr.appendChild(err);
    } else {
      for (const value of row.values) tr.appendChild(createCell(value, "text-end"));
    }
    dom.analyzeTableBody.appendChild(tr);
  }
}
