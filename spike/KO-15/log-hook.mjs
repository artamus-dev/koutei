import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
const out = process.env.HOOK_LOG;
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  let p = {};
  try { p = JSON.parse(input); } catch {}
  const keep = { hook_event_name: p.hook_event_name, session_id: p.session_id, cwd: p.cwd, tool_name: p.tool_name, notification_type: p.notification_type, keys: Object.keys(p) };
  mkdirSync(dirname(out), { recursive: true });
  appendFileSync(out, JSON.stringify({ t: new Date().toISOString(), ...keep }) + "\n");
});
