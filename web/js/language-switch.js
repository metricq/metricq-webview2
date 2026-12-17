import {
  LANGUAGES,
  getLanguage,
  onLanguageChange,
  setLanguage,
} from "./i18n/index.mjs";

// Builds the navbar language dropdown from the LANGUAGES registry, so a new
// language shows up here without touching the HTML.
export function wireLanguageSwitch() {
  const menu = document.getElementById("languageMenu");
  const current = document.getElementById("languageCurrent");
  if (!menu) return;

  menu.replaceChildren(
    ...LANGUAGES.map(({ code, name }) => {
      const li = document.createElement("li");
      const item = document.createElement("button");
      item.type = "button";
      item.className = "dropdown-item";
      item.dataset.lang = code;
      item.lang = code;
      item.textContent = name;
      li.append(item);
      return li;
    }),
  );

  const sync = (code) => {
    if (current) current.textContent = code;
    for (const item of menu.querySelectorAll("[data-lang]")) {
      const active = item.dataset.lang === code;
      item.classList.toggle("active", active);
      item.setAttribute("aria-current", active ? "true" : "false");
    }
  };

  menu.addEventListener("click", (event) => {
    const item = event.target.closest("[data-lang]");
    if (!item || item.dataset.lang === getLanguage()) return;
    setLanguage(item.dataset.lang, { persist: true }).catch((err) =>
      console.error("i18n: could not switch language", err),
    );
  });

  onLanguageChange(sync);
  sync(getLanguage());
}
