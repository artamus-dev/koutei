#!/usr/bin/env node
// Usage: koutei init [dir] [--channel <#name|ID>]
// Adds Koutei's PR template, conventions check and agent notes to a repository. Existing files are kept.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const kit = fileURLToPath(new URL("../", import.meta.url));
const USAGE = "usage: koutei init [dir] [--channel <#name|ID>]";

const conventions = `## Conventions

Enforced by \`scripts/check-conventions.mjs\` (CI: \`.github/workflows/conventions.yml\`).

- Commits: \`type(scope): subject\`; types feat, fix, refactor, perf, docs, test, chore, ci, build, spike. No ticket in the scope.
- Branch: \`<type>/<slug>\`, e.g. \`feat/acme-12-retry-captures\`.
- PR title: commit style, \`feat(payments): retry failed card captures\`. The ticket lives only in the PR body.
- PR body: \`.github/pull_request_template.md\`: a filled Summary and a \`Ticket:\` line (\`KO-14\`, \`owner/repo#14\`, \`#14\` or a URL).
`;

export function init(dir, { channel, log = console.log } = {}) {
  const explicit = channel !== undefined;
  channel ??= "#code-review";
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${dir} is not a directory`);
  if (/[\r\n]/.test(channel) || !channel.trim()) throw new Error("--channel must be a single line");
  const target = (rel) => path.join(dir, rel);
  const exists = (rel) => fs.existsSync(target(rel));
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(target(rel)), { recursive: true });
    fs.writeFileSync(target(rel), text, { flag: "wx" });
    log(`wrote ${rel}`);
  };
  const copy = (rel, from) => exists(rel) ? log(`skip ${rel}: exists`) : write(rel, fs.readFileSync(path.join(kit, from), "utf8"));

  copy(".github/pull_request_template.md", "skills/ticket/templates/pull_request_template.md");
  copy(".github/workflows/conventions.yml", "skills/ticket/templates/conventions.yml");
  copy("scripts/check-conventions.mjs", "scripts/check-conventions.mjs");

  const notes = `Repository workflow settings live in \`.koutei/settings.json\`.\n\nReview channel: ${channel.trim()}\n\n${conventions}`;
  if (!exists("AGENTS.md")) write("AGENTS.md", `# Agent notes\n\n${notes}`);
  else {
    const current = fs.readFileSync(target("AGENTS.md"), "utf8");
    const hasChannel = /^Review channel:/m.test(current);
    if (explicit && hasChannel) log("skip --channel: AGENTS.md already sets Review channel");
    if (/^## Conventions\b/m.test(current)) log("skip AGENTS.md: has a Conventions section");
    else {
      const block = hasChannel ? conventions : notes;
      fs.appendFileSync(target("AGENTS.md"), `${current.endsWith("\n") ? "" : "\n"}\n${block}`);
      log("updated AGENTS.md: appended Koutei notes");
    }
  }

  if (!exists("CLAUDE.md")) write("CLAUDE.md", "@AGENTS.md\n");
  else if (fs.readFileSync(target("CLAUDE.md"), "utf8").includes("AGENTS.md")) log("skip CLAUDE.md: already references AGENTS.md");
  else { fs.appendFileSync(target("CLAUDE.md"), "\n@AGENTS.md\n"); log("updated CLAUDE.md: imports AGENTS.md"); }

  if (exists(".koutei/settings.json")) log("skip .koutei/settings.json: exists");
  else {
    write(".koutei/settings.json", `${JSON.stringify({ completion: "staging" }, null, 2)}\n`);
    log("  .koutei/ is globally ignored by install.sh; commit it with: git add -f .koutei/settings.json");
  }
}

function main(argv) {
  const [command, ...rest] = argv;
  if (command !== "init") { console.error(USAGE); return 2; }
  let dir = ".", channel;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--channel" && i + 1 < rest.length) channel = rest[++i];
    else if (rest[i].startsWith("-")) { console.error(USAGE); return 2; }
    else dir = rest[i];
  }
  try { init(path.resolve(dir), channel === undefined ? {} : { channel }); }
  catch (err) { console.error(`error: ${err.message}`); return 1; }
  return 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
