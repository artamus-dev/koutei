import { randomUUID } from "node:crypto";
import { readFileSync, existsSync, renameSync } from "node:fs";
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  let request;
  try { request = JSON.parse(input); } catch {}
  const template = process.env.DECISION_FILE;
  const decisionFile = typeof request?.session_id === "string" && template?.includes("{session_id}")
    ? template.replace("{session_id}", request.session_id) : null;
  let decision = "deny";
  if (request?.hook_event_name === "PreToolUse" && typeof request.cwd === "string"
    && ["Bash", "PowerShell"].includes(request.tool_name) && decisionFile && existsSync(decisionFile)) {
    try {
      const record = JSON.parse(readFileSync(decisionFile, "utf8"));
      const toolMatches = record.tool_name === request.tool_name
        || (Array.isArray(record.tool_names) && record.tool_names.includes(request.tool_name));
      if (["allow", "deny"].includes(record.decision) && record.session_id === request.session_id
        && record.cwd === request.cwd && toolMatches) {
        renameSync(decisionFile, `${decisionFile}.consumed-${randomUUID()}`);
        decision = record.decision;
      }
    } catch {}
  }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decision, permissionDecisionReason: `dashboard reply: ${decision}` } }));
});
