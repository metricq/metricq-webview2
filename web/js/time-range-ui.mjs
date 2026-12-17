import { dom } from "./dom.js";
import { state } from "./model.js";
import { t } from "./i18n/index.mjs";
import { getUiLocale } from "./locale.mjs";

const RELATIVE_UNITS = ["m", "h", "d", "w", "M", "y"];

function formatRelativeRangeLabel() {
  const amount = Math.max(
    1,
    Number.parseInt(dom.relativeAmount?.value || "1", 10) || 1,
  );
  const unit = String(dom.relativeUnit?.value || "h");
  const key = RELATIVE_UNITS.includes(unit) ? unit : "h";
  return t(`timeRange.label.${key}`, { n: amount });
}

const absoluteDateFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
};

function formatAbsoluteRangeDate(date) {
  return date.toLocaleString(getUiLocale(), absoluteDateFormatOptions);
}

export function toLocalInput(date) {
  const pad = (x) => String(x).padStart(2, "0");
  const ms = String(date.getMilliseconds()).padStart(3, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${ms}`;
}

export function setInitialRange() {
  const now = new Date();
  const before = new Date(now.getTime() - 24 * 3600 * 1000);
  dom.fromInput.value = toLocalInput(before);
  dom.toInput.value = toLocalInput(now);
  state.from = before.getTime();
  state.to = now.getTime();
  updateRangeButtonLabel();
}

export function parseRangeFromInputs() {
  const from = new Date(dom.fromInput.value).getTime();
  const to = new Date(dom.toInput.value).getTime();
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) {
    throw new Error(t("timeRange.error.invalid"));
  }
  state.from = from;
  state.to = to;
  updateRangeButtonLabel();
}

export function updateRangeButtonLabel() {
  if (!dom.btnTimeRange) return;
  if (state.timeMode === "relative") {
    const relLabel = formatRelativeRangeLabel();
    dom.btnTimeRange.innerHTML = `<i class="bi bi-clock-history me-1"></i>${relLabel}`;
    if (dom.timePopupCurrentRange) {
      const from = new Date(state.from);
      const to = new Date(state.to);
      dom.timePopupCurrentRange.textContent =
        Number.isFinite(from.getTime()) && Number.isFinite(to.getTime())
          ? `${formatAbsoluteRangeDate(from)} - ${formatAbsoluteRangeDate(to)}`
          : relLabel;
    }
    return;
  }

  const from = new Date(state.from);
  const to = new Date(state.to);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime())) {
    dom.btnTimeRange.textContent = t("timeRange.button");
    if (dom.timePopupCurrentRange) dom.timePopupCurrentRange.textContent = "-";
    return;
  }
  const label = `${formatAbsoluteRangeDate(from)} - ${formatAbsoluteRangeDate(to)}`;
  dom.btnTimeRange.innerHTML = `<i class="bi bi-clock-history me-1"></i>${label}`;
  if (dom.timePopupCurrentRange) dom.timePopupCurrentRange.textContent = label;
}
