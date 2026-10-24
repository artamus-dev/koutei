#!/usr/bin/env node
// Usage: check-conventions.mjs [--title T] [--branch B] [--body-file F] [--commits RANGE]
// CI passes the PR title, branch and body through env (PR_TITLE, PR_BRANCH, PR_BODY) so they are never shell-interpolated.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const TYPES = "feat|fix|refactor|perf|docs|test|chore|ci|build|spike";
const TICKET = String.raw`[A-Z][A-Z0-9]*-\d+`;
const COMMIT = new RegExp(String.raw`^(${TYPES})(\(([a-z0-9][a-z0-9._/-]*)\))?!?: \S.*$`);
const TITLE_TICKET = new RegExp(String.raw` \(${TICKET}\)$`);
const TICKET_REF = new RegExp(String.raw`^Ticket: .*(?:${TICKET}|[\w.-]+/[\w.-]+#\d+|#\d+|https?://\S+)`, "m");
const BRANCH = new RegExp(`^(${TYPES})/[a-z0-9][a-z0-9._-]*$`);
const SCOPE_TICKET = new RegExp(`^${TICKET}$`, "i");

export function checkCommit(subject) {
  if (subject.startsWith('Revert "')) return [];
  const m = COMMIT.exec(subject);
  if (!m) return [`commit "${subject}" must be "type(scope): subject" with type in ${TYPES}`];
  if (m[3] && SCOPE_TICKET.test(m[3])) return [`commit "${subject}": the ticket is not a scope`];
  return [];
}

export function checkTitle(title) {
  if (TITLE_TICKET.test(title)) return [`PR title "${title}": the ticket belongs in the body's "Ticket:" line`];
  return checkCommit(title);
}

export const checkBranch = (branch) => BRANCH.test(branch) ? [] : [`branch "${branch}" must be "<type>/<slug>" with type in ${TYPES}`];

export function checkBody(body) {
  const errors = [];
  const summary = /^## Summary[ \t]*\n([\s\S]*?)(?=^(?:##|Ticket:)|(?![\s\S]))/m.exec(body)?.[1].replace(/<!--[\s\S]*?-->/g, "").trim();
  if (!summary) errors.push("PR body needs a filled '## Summary' section (use .github/pull_request_template.md)");
  if (!TICKET_REF.test(body.replace(/<!--[\s\S]*?-->/g, ""))) errors.push("PR body needs a 'Ticket: <KEY-123 | owner/repo#123 | #123 | url>' line");
  return errors;
}

function main(argv, env) {
  const arg = (name) => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1]; };
  const title = arg("--title") ?? env.PR_TITLE;
  const branch = arg("--branch") ?? env.PR_BRANCH;
  const bodyFile = arg("--body-file");
  const body = bodyFile ? readFileSync(bodyFile, "utf8") : env.PR_BODY;
  const range = arg("--commits");
  const errors = [];
  if (title !== undefined) errors.push(...checkTitle(title));
  if (branch !== undefined) errors.push(...checkBranch(branch));
  if (body !== undefined) errors.push(...checkBody(body));
  if (range) {
    const log = spawnSync("git", ["log", "--no-merges", "--format=%s", range], { encoding: "utf8" });
    if (log.status !== 0) errors.push(`git log ${range} failed: ${log.stderr.trim()}`);
    else for (const subject of log.stdout.split("\n").filter(Boolean)) errors.push(...checkCommit(subject));
  }
  for (const e of errors) console.error(`error: ${e}`);
  return errors.length ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2), process.env);
