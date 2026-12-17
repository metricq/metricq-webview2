import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import en from "../js/i18n/en.mjs";
import {
  DEFAULT_LANGUAGE,
  LANGUAGES,
  detectLanguage,
  getLanguage,
  loadCatalog,
  matchLanguage,
  setLanguage,
  t,
} from "../js/i18n/index.mjs";
import { getUiLocale } from "../js/locale.mjs";

const webDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const i18nDir = join(webDir, "js", "i18n");

function placeholders(value) {
  const forms = typeof value === "string" ? [value] : Object.values(value);
  const names = new Set();
  for (const form of forms) {
    for (const m of String(form).matchAll(/\{(\w+)\}/g)) names.add(m[1]);
  }
  return [...names].sort();
}

function isValidValue(value) {
  if (typeof value === "string") return true;
  return (
    value !== null &&
    typeof value === "object" &&
    typeof value.other === "string" &&
    Object.values(value).every((v) => typeof v === "string")
  );
}

test("language registry is well-formed", () => {
  assert.ok(LANGUAGES.length > 0);
  const codes = LANGUAGES.map((l) => l.code);
  assert.equal(new Set(codes).size, codes.length, "duplicate language codes");
  assert.ok(codes.includes(DEFAULT_LANGUAGE), "default language not registered");
  assert.ok(codes.includes("en"), "English is the fallback and must be registered");
  for (const { code, name, locale } of LANGUAGES) {
    assert.match(code, /^[a-z]{2,3}(-[A-Za-z0-9]+)*$/, `bad code ${code}`);
    assert.ok(String(name).trim(), `${code}: missing name`);
    assert.doesNotThrow(() => new Intl.PluralRules(locale), `${code}: bad locale ${locale}`);
    assert.ok(existsSync(join(i18nDir, `${code}.mjs`)), `${code}: catalog file missing`);
  }
});

test("English catalog values are valid", () => {
  for (const [key, value] of Object.entries(en)) {
    assert.ok(isValidValue(value), `en: ${key} must be a string or plural object with "other"`);
  }
});

for (const { code, locale } of LANGUAGES) {
  if (code === "en") continue;

  test(`catalog ${code} matches the English reference`, async () => {
    const catalog = await loadCatalog(code);
    assert.equal(typeof catalog, "object");
    const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
    for (const [key, value] of Object.entries(catalog)) {
      assert.ok(key in en, `${code}: unknown key "${key}" (typo, or missing in en.mjs?)`);
      assert.ok(isValidValue(value), `${code}: ${key} must be a string or plural object with "other"`);
      assert.equal(
        typeof value,
        typeof en[key],
        `${code}: ${key} must be ${typeof en[key] === "string" ? "a string" : "a plural object"} like in en`,
      );
      assert.deepEqual(placeholders(value), placeholders(en[key]), `${code}: placeholders of ${key}`);
      if (typeof value === "object") {
        for (const form of Object.keys(value)) {
          assert.ok(categories.includes(form), `${code}: ${key} has plural form "${form}" not used by ${locale}`);
        }
      }
    }
    // Missing keys fall back to English at runtime, so they are only reported.
    const missing = Object.keys(en).filter((key) => !(key in catalog));
    if (missing.length) {
      console.log(`i18n: ${code} lacks ${missing.length} key(s), English is shown instead: ${missing.join(", ")}`);
    }
  });
}

function collectUsedKeys() {
  const keys = new Map();
  const add = (key, where) => keys.set(key, where);
  const html = readFileSync(join(webDir, "index.html"), "utf8");
  for (const m of html.matchAll(/\bdata-i18n(?:-[\w-]+)?="([^"]+)"/g)) add(m[1], "index.html");
  const jsDir = join(webDir, "js");
  const files = [
    ...readdirSync(jsDir).map((f) => join(jsDir, f)),
    ...readdirSync(i18nDir).map((f) => join(i18nDir, f)),
  ].filter((f) => /\.m?js$/.test(f));
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/\bt\(\s*["']([\w.-]+)["']/g)) add(m[1], file);
  }
  return keys;
}

test("every key used in index.html and t(\"...\") calls exists in en.mjs", () => {
  const keys = collectUsedKeys();
  assert.ok(keys.size > 0, "no translation keys found - scanner broken?");
  const missing = [...keys].filter(([key]) => !(key in en)).map(([k, w]) => `${k} (${w})`);
  assert.deepEqual(missing, []);
});

test("t() interpolates, pluralizes and falls back", async () => {
  await setLanguage("en");
  assert.equal(getLanguage(), "en");
  assert.equal(t("timeRange.label.h", { n: 1 }), "Last hour");
  assert.equal(t("timeRange.label.h", { n: 24 }), "Last 24 hours");
  assert.equal(t("does.not.exist"), "does.not.exist");

  await setLanguage("de");
  assert.equal(getUiLocale(), "de-DE");
  assert.equal(t("timeRange.label.d", { n: 1 }), "Letzter Tag");
  assert.equal(t("timeRange.label.d", { n: 3 }), "Letzten 3 Tagen");

  await setLanguage("xx-unknown");
  assert.equal(getLanguage(), DEFAULT_LANGUAGE);
});

test("language detection prefers stored choice, then browser languages", () => {
  assert.equal(matchLanguage(["de-AT", "en"]), "de");
  assert.equal(matchLanguage(["fr-FR", "EN-us"]), "en");
  assert.equal(matchLanguage(["zz"]), null);
  assert.equal(detectLanguage({ stored: "de", preferred: ["en"] }), "de");
  assert.equal(detectLanguage({ stored: "zz", preferred: ["de-CH"] }), "de");
  assert.equal(detectLanguage({ stored: null, preferred: ["zz"] }), DEFAULT_LANGUAGE);
  assert.equal(detectLanguage({ stored: null, preferred: [] }), DEFAULT_LANGUAGE);
});
