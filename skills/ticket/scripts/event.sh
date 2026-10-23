#!/usr/bin/env bash
# Append one workflow event for the dashboard.
# Usage: event.sh <ticket> <stage> <status> [detail] [key=value ...]
#   stage:  classify workspace implement review evidence pr ask merge staging done
#   status: start (agent working) wait (external system) needs (human) ok fail skip
#   keys:   title type repo url pr branch link, or data=@file.json to attach a JSON object
# Writes to ${KOUTEI_HOME:-~/.koutei}/events/<ticket>.jsonl. Never fails the caller.
set -uo pipefail

[ $# -ge 3 ] || { echo "usage: event.sh <ticket> <stage> <status> [detail] [key=value ...]" >&2; exit 64; }
dir=${KOUTEI_HOME:-$HOME/.koutei}/events
mkdir -p "$dir" || exit 0

here=$(cd "$(dirname "$0")" && pwd)
# Git Bash must preserve dashboard-relative links when launching Windows Node.
MSYS2_ARG_CONV_EXCL="${MSYS2_ARG_CONV_EXCL:-};link=" node - "$dir" "$here/jira.mjs" "$@" <<'JS' || echo "event.sh: could not record event" >&2
const fs = require("fs"), path = require("path");
const { pathToFileURL } = require("url");
const [dir, jira, ticket, stage, status, ...rest] = process.argv.slice(2);
const e = { ts: new Date().toISOString(), ticket, stage, status };
const sessionId = process.env.TICKET_AGENT_SESSION_ID || process.env.CODEX_SESSION_ID;
if (sessionId) e.sessionId = sessionId;
if (process.env.TICKET_AGENT_MODEL) e.model = process.env.TICKET_AGENT_MODEL;
if (process.env.TICKET_AGENT_HARNESS) e.harness = process.env.TICKET_AGENT_HARNESS;
else if (process.env.CODEX_SESSION_ID) e.harness = "Codex";
for (const arg of rest) {
  const i = arg.indexOf("=");
  if (i < 1) { e.detail = arg; continue; }
  const k = arg.slice(0, i), v = arg.slice(i + 1);
  if (k === "data") {
    try { e.data = JSON.parse(v.startsWith("@") ? fs.readFileSync(v.slice(1), "utf8") : v); } catch {}
  } else e[k] = v;
}
const file = path.join(dir, ticket.replace(/[^A-Za-z0-9._-]/g, "_") + ".jsonl");
let recorded = false;
function record() {
  fs.appendFileSync(file, JSON.stringify(e) + "\n");
  recorded = true;
}
if (process.env.JIRA_PROVIDER && process.env.JIRA_PROVIDER !== "mock") {
  import(pathToFileURL(jira).href)
    .then(async ({ syncEvent }) => {
      const lock = file + ".jira-lock";
      const deadline = Date.now() + 60000;
      while (true) {
        try { fs.mkdirSync(lock); break; }
        catch (err) {
          if (err.code !== "EEXIST") throw err;
          if (Date.now() >= deadline) throw new Error(`Jira sync lock busy: ${lock}. If no sync process is running, remove this directory and retry.`);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }
      try {
        record();
        await syncEvent(e, fs.readFileSync(file, "utf8").trim().split("\n").map(JSON.parse));
      }
      finally { fs.rmdirSync(lock); }
    })
    .catch((err) => {
      if (!recorded) record();
      console.error(`event.sh: Jira sync failed for ${ticket} (${stage} ${status}): ${err.message} Retry the same event after fixing Jira access/configuration.`);
    });
} else record();
JS
exit 0
