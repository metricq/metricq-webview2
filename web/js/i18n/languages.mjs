// Registry of all UI languages. To add a language:
//   1. copy en.mjs to <code>.mjs and translate the values,
//   2. add an entry below.
// `name` is shown in the language switcher and should be written in the
// language itself. `locale` drives number and date formatting (Intl).
export const LANGUAGES = [
  { code: "en", name: "English", locale: "en-GB" },
  { code: "de", name: "Deutsch", locale: "de-DE" },
];

export const DEFAULT_LANGUAGE = "en";
