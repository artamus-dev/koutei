import { readFileSync, existsSync } from "node:fs";
const decisionFile = process.env.DECISION_FILE;
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  const decision = existsSync(decisionFile) ? readFileSync(decisionFile, "utf8").trim() : "ask";
  const permissionDecision = decision === "allow" || decision === "deny" ? decision : "ask";
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, permissionDecisionReason: `dashboard reply: ${decision}` } }));
});
