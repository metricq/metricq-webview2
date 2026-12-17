// Prints how much of each UI language is translated, relative to en.mjs.
// Usage: node web/tests/i18n-coverage.mjs [--missing]
import en from "../js/i18n/en.mjs";
import { LANGUAGES, loadCatalog } from "../js/i18n/index.mjs";

const showMissing = process.argv.includes("--missing");
const total = Object.keys(en).length;

for (const { code, name } of LANGUAGES) {
  const catalog = await loadCatalog(code);
  const missing = Object.keys(en).filter((key) => !(key in catalog));
  const done = total - missing.length;
  const pct = ((100 * done) / total).toFixed(1).padStart(5);
  console.log(`${code.padEnd(6)} ${name.padEnd(16)} ${pct}%  (${done}/${total})`);
  if (showMissing) for (const key of missing) console.log(`         - ${key}`);
}
