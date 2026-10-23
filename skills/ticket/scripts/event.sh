#!/usr/bin/env bash
# Append one workflow event for the dashboard.
# Usage: event.sh <ticket> <stage> <status> [detail] [key=value ...]
#   stage:  classify workspace implement review evidence pr ask merge staging done
#   status: start (agent working) wait (external system) needs (human) ok fail skip
#   keys:   title type repo url pr branch link, or data=@file.json to attach a JSON object
# Writes to ${TICKET_TO_SHIP_HOME:-~/.ticket-to-ship}/events/<ticket>.jsonl. Never fails the caller.
set -uo pipefail

[ $# -ge 3 ] || { echo "usage: event.sh <ticket> <stage> <status> [detail] [key=value ...]" >&2; exit 64; }
dir=${TICKET_TO_SHIP_HOME:-$HOME/.ticket-to-ship}/events
mkdir -p "$dir" || exit 0

node - "$dir" "$@" <<'JS' || echo "event.sh: could not record event" >&2
const fs = require("fs"), path = require("path");
const [dir, ticket, stage, status, ...rest] = process.argv.slice(2);
const e = { ts: new Date().toISOString(), ticket, stage, status };
for (const arg of rest) {
  const i = arg.indexOf("=");
  if (i < 1) { e.detail = arg; continue; }
  const k = arg.slice(0, i), v = arg.slice(i + 1);
  if (k === "data") {
    try { e.data = JSON.parse(v.startsWith("@") ? fs.readFileSync(v.slice(1), "utf8") : v); } catch {}
  } else e[k] = v;
}
const file = path.join(dir, ticket.replace(/[^A-Za-z0-9._-]/g, "_") + ".jsonl");
fs.appendFileSync(file, JSON.stringify(e) + "\n");
JS
exit 0
