import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
const out = process.env.HOOK_LOG;
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  let p = {};
  try { p = JSON.parse(input); } catch {}
  if (p.hook_event_name === "SessionStart" && typeof p.session_id === "string" && typeof p.cwd === "string") {
    // The isolated runners seed session-scoped fixtures from this event.
    const decisionTemplate = process.env.DECISION_FILE;
    if (process.env.DECISION_VALUE && decisionTemplate?.includes("{session_id}")) {
      writeFileSync(decisionTemplate.replace("{session_id}", p.session_id), JSON.stringify({
        decision: process.env.DECISION_VALUE, session_id: p.session_id, cwd: p.cwd, tool_names: ["Bash", "PowerShell"],
      }));
    }
    const replyTemplate = process.env.REPLY_FILE;
    if (process.env.REPLY_TEXT && replyTemplate?.includes("{session_id}")) {
      writeFileSync(replyTemplate.replace("{session_id}", p.session_id), JSON.stringify({
        session_id: p.session_id, cwd: p.cwd, text: process.env.REPLY_TEXT,
      }));
    }
  }
  const keep = { hook_event_name: p.hook_event_name, session_id: p.session_id, cwd: p.cwd, tool_name: p.tool_name, notification_type: p.notification_type, keys: Object.keys(p) };
  mkdirSync(dirname(out), { recursive: true });
  appendFileSync(out, JSON.stringify({ t: new Date().toISOString(), ...keep }) + "\n");
});
