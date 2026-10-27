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
MSYS2_ARG_CONV_EXCL="${MSYS2_ARG_CONV_EXCL:-};link=" node --input-type=module - "$dir" "$here/usage.mjs" "$here/delivery.mjs" "$@" <<'JS' || echo "event.sh: could not record event" >&2
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const [dir, usageModule, deliveryModule, ticket, stage, status, ...rest] = process.argv.slice(2);
const e = { worktree: process.cwd(), ts: new Date().toISOString(), ticket, stage, status };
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
const reasoning = process.env.TICKET_AGENT_REASONING || (/claude/i.test(e.harness || "") ? process.env.CLAUDE_EFFORT || process.env.CLAUDE_CODE_EFFORT_LEVEL : "");
if (reasoning?.trim()) e.reasoning = reasoning.trim();
if (process.env.TICKET_AGENT_USAGE) {
  try {
    if (!e.sessionId) throw new Error("Usage requires the original session ID");
    const { normalizeUsage } = await import(pathToFileURL(usageModule).href);
    e.usage = normalizeUsage(JSON.parse(process.env.TICKET_AGENT_USAGE), e.harness);
  } catch (error) { console.error(`event.sh: usage unavailable: ${error.message}`); }
}
const file = path.join(dir, ticket.replace(/[^A-Za-z0-9._-]/g, "_") + ".jsonl");
const lock = file + ".event-lock";
let acquired = false;
for (let attempt = 0; attempt < 20; attempt++) {
  try { fs.mkdirSync(lock); acquired = true; break; }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    if (attempt < 19) await new Promise(resolve => setTimeout(resolve, 25));
  }
}
if (!acquired) throw new Error("event log is busy");
try {
  if (e.data && typeof e.data === "object" && !Array.isArray(e.data)) {
    let previous = [];
    if (Object.hasOwn(e.data, "acceptance")) try {
      const lines = fs.readFileSync(file, "utf8").trim().split(/\r?\n/).filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const prior = JSON.parse(lines[i]);
          if (Array.isArray(prior.data?.acceptance)) { previous = prior.data.acceptance; break; }
        } catch {}
      }
    } catch {}
    const { normalizeDelivery } = await import(pathToFileURL(deliveryModule).href);
    const normalized = normalizeDelivery(e.data, previous);
    e.data = normalized.data;
    for (const diagnostic of normalized.diagnostics) console.error(`event.sh: ${diagnostic}`);
  }
  fs.appendFileSync(file, JSON.stringify(e) + "\n");
}
finally { fs.rmdirSync(lock); }
JS
exit 0
