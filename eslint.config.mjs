import globals from "globals";

const rules = { "no-undef": "error", "no-useless-escape": "error" };
const browserScripts = ["**/*.browser.js", "tests/session-ui.js"];
const browserModules = ["dashboard/app.js"];
const shared = ["dashboard/fold.js"];

export default [
  {
    files: ["**/*.{js,mjs}"],
    ignores: [...browserScripts, ...browserModules, ...shared],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: globals.node },
    rules,
  },
  {
    files: browserModules,
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: globals.browser },
    rules,
  },
  {
    files: shared,
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: { ...globals.browser, ...globals.node } },
    rules,
  },
  {
    files: browserScripts,
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: { ...globals.browser, page: "readonly" } },
    rules,
  },
];
