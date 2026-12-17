// Minimal i18n runtime: no build step, catalogs are plain ES modules.
// English is always loaded and serves as fallback for missing keys; other
// catalogs are imported on demand.
import en from "./en.mjs";
import { DEFAULT_LANGUAGE, LANGUAGES } from "./languages.mjs";
import { setUiLocale } from "../locale.mjs";

export { DEFAULT_LANGUAGE, LANGUAGES };

const STORAGE_KEY = "metricq-webview2.lang";
const TRANSLATED_ATTRS = ["title", "placeholder", "aria-label", "data-help"];
// help.js moves `title` here while the help overlay hovers an element.
const TITLE_STASH_ATTR = "data-help-native-title";

const loaded = new Map([["en", en]]);
const listeners = new Set();
let currentCode = DEFAULT_LANGUAGE;
let currentCatalog = en;

function languageEntry(code) {
  return LANGUAGES.find((l) => l.code === code) || null;
}

export async function loadCatalog(code) {
  if (!languageEntry(code)) throw new Error(`Unknown language: ${code}`);
  if (!loaded.has(code)) {
    // Reuse this module's cache-busting query (?v=<hash>, stamped by the
    // server), which the static import rewriting cannot reach here.
    const version = new URL(import.meta.url).search;
    const mod = await import(`./${code}.mjs${version}`);
    loaded.set(code, mod.default);
  }
  return loaded.get(code);
}

export function getLanguage() {
  return currentCode;
}

export function getLanguageEntry() {
  return languageEntry(currentCode);
}

function interpolate(text, params) {
  return String(text).replace(/\{(\w+)\}/g, (m, name) =>
    params[name] === undefined ? m : String(params[name]),
  );
}

function resolve(catalog, key, params, locale) {
  const value = catalog?.[key];
  if (value == null) return null;
  if (typeof value === "string") return value;
  // Plural object: pick the form via Intl.PluralRules, fall back to "other".
  const n = Number(params.n);
  const category = Number.isFinite(n)
    ? new Intl.PluralRules(locale).select(n)
    : "other";
  return value[category] ?? value.other ?? null;
}

// Translate `key`. Missing keys fall back to English, then to the key itself.
// `params` fills `{name}` placeholders; `params.n` selects plural forms.
export function t(key, params = {}) {
  const locale = getLanguageEntry()?.locale || "en";
  const text =
    resolve(currentCatalog, key, params, locale) ??
    resolve(en, key, params, "en") ??
    key;
  return interpolate(text, params);
}

// Pick the best supported language for a list of BCP 47 tags (most preferred
// first): exact match, then base language ("de-AT" -> "de").
export function matchLanguage(preferred = []) {
  const codes = LANGUAGES.map((l) => l.code);
  const lower = new Map(codes.map((c) => [c.toLowerCase(), c]));
  for (const tag of preferred) {
    const norm = String(tag || "").trim().toLowerCase();
    if (!norm) continue;
    if (lower.has(norm)) return lower.get(norm);
    const base = norm.split("-")[0];
    if (lower.has(base)) return lower.get(base);
  }
  return null;
}

function readStoredLanguage() {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) || null;
  } catch (_) {
    return null;
  }
}

function storeLanguage(code) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, code);
  } catch (_) {
    // storage unavailable (private mode etc.): choice lasts for this page only
  }
}

export function detectLanguage({
  stored = readStoredLanguage(),
  preferred = globalThis.navigator?.languages ||
    [globalThis.navigator?.language].filter(Boolean),
} = {}) {
  if (stored && languageEntry(stored)) return stored;
  return matchLanguage(preferred) || DEFAULT_LANGUAGE;
}

function setTranslatedAttr(el, attr, value) {
  if (attr === "title" && !el.hasAttribute("title") && el.hasAttribute(TITLE_STASH_ATTR)) {
    el.setAttribute(TITLE_STASH_ATTR, value);
    return;
  }
  el.setAttribute(attr, value);
}

// Fill elements marked with data-i18n (text content) and
// data-i18n-<attr> (attribute values) under `root`.
export function applyTranslations(root = globalThis.document) {
  if (!root?.querySelectorAll) return;
  for (const el of root.querySelectorAll("[data-i18n]")) {
    el.textContent = t(el.getAttribute("data-i18n"));
  }
  for (const attr of TRANSLATED_ATTRS) {
    for (const el of root.querySelectorAll(`[data-i18n-${attr}]`)) {
      setTranslatedAttr(el, attr, t(el.getAttribute(`data-i18n-${attr}`)));
    }
  }
}

export function onLanguageChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Switch the UI language. `persist` stores the choice for future visits.
export async function setLanguage(code, { persist = false } = {}) {
  const entry = languageEntry(code) || languageEntry(DEFAULT_LANGUAGE);
  const catalog = await loadCatalog(entry.code);
  currentCode = entry.code;
  currentCatalog = catalog;
  setUiLocale(entry.locale); // also sets <html lang>
  if (persist) storeLanguage(entry.code);
  applyTranslations();
  for (const listener of listeners) listener(entry.code);
  return entry.code;
}

export async function initI18n() {
  try {
    return await setLanguage(detectLanguage());
  } catch (err) {
    console.error("i18n: falling back to default language", err);
    return setLanguage(DEFAULT_LANGUAGE);
  }
}
