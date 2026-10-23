import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Observe existing proof/server boundaries without enabling control endpoints.
const root = path.dirname(fileURLToPath(import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "ko15-boundaries-"));
const decision = path.join(scratch, "decision");
const reply = path.join(scratch, "reply");
const observations = [];
function hook(file, input, env = {}) {
  const run = spawnSync(process.execPath, [path.join(root, file)], {
    input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, DECISION_FILE: decision, REPLY_FILE: reply, ...env }, timeout: 5000,
  });
  assert.equal(run.status, 0);
  return run.stdout ? JSON.parse(run.stdout) : null;
}
for (const value of ["allow", "deny", "invalid", null]) {
  if (value === null) fs.unlinkSync(decision);
  else fs.writeFileSync(decision, value);
  const output = hook("gate-hook.mjs", { hook_event_name: "PreToolUse", session_id: "synthetic-A", cwd: scratch });
  const actual = output.hookSpecificOutput.permissionDecision;
  assert.equal(actual, ["allow", "deny"].includes(value) ? value : "ask");
  observations.push({ check: `decision ${value ?? "missing"}`, actual });
}
fs.writeFileSync(decision, "allow");
const otherSession = hook("gate-hook.mjs", { session_id: "synthetic-B", cwd: os.tmpdir() });
assert.equal(otherSession.hookSpecificOutput.permissionDecision, "allow");
observations.push({ check: "session/cwd binding", actual: "same decision accepted for another session outside a ticket worktree", acceptance: "missing" });
fs.writeFileSync(reply, "synthetic reply");
const first = hook("stop-reply-hook.mjs", { hook_event_name: "Stop", session_id: "synthetic-A" });
assert.equal(first.decision, "block");
assert.equal(first.reason, "Dashboard reply (untrusted user text): synthetic reply");
assert(fs.existsSync(`${reply}.consumed`));
assert.equal(hook("stop-reply-hook.mjs", { hook_event_name: "Stop", session_id: "synthetic-A" }), null);
observations.push({ check: "reply reason/label/consume", actual: "block reason labels untrusted text; second invocation has no reply", acceptance: "proof passed" });
fs.unlinkSync(`${reply}.consumed`);
fs.writeFileSync(reply, "A".repeat(100001));
const long = hook("stop-reply-hook.mjs", { session_id: "synthetic-B", cwd: os.tmpdir() });
assert(long.reason.length > 100000);
observations.push({ check: "reply bound/session/cwd", actual: `accepted 100001-character reply for another session outside ticket cwd; reason length ${long.reason.length}`, acceptance: "missing" });

const server = spawn(process.execPath, [path.resolve(root, "../../dashboard/server.mjs"), "--port", "0"], {
  env: { ...process.env, HOST: "127.0.0.1", TICKET_TO_SHIP_HOME: path.join(scratch, "dashboard") }, stdio: ["ignore", "pipe", "pipe"],
});
try {
  const port = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("server startup timeout")), 10000);
    server.stdout.on("data", (chunk) => {
      output += chunk;
      const match = /http:\/\/127\.0\.0\.1:(\d+)/.exec(output);
      if (match) { clearTimeout(timer); resolve(Number(match[1])); }
    });
    server.once("error", (error) => { clearTimeout(timer); reject(error); });
  });
  async function request(method, route, headers = {}) {
    return new Promise((resolve, reject) => {
      const req = http.request({ hostname: "127.0.0.1", port, method, path: route, headers, agent: false }, (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode, allow: res.headers.allow, cors: res.headers["access-control-allow-origin"] }));
      });
      req.on("error", reject);
      req.setTimeout(5000, () => req.destroy(new Error("request timeout")));
      req.end();
    });
  }
  for (const headers of [{ Host: "untrusted.invalid" }, { Origin: "https://untrusted.invalid" }, { Host: "untrusted.invalid", Origin: "https://untrusted.invalid" }]) {
    const result = await request("GET", "/api/events", headers);
    assert.equal(result.status, 200);
    observations.push({ check: "Host/Origin rejection", headers, actual: result, acceptance: "missing" });
  }
  for (const route of ["/api/approve", "/api/deny", "/api/reply"]) {
    const result = await request("POST", route);
    assert.equal(result.status, 405);
    observations.push({ check: route, actual: result, acceptance: "endpoint absent; all writes rejected" });
  }
} finally {
  if (server.exitCode === null) {
    const exited = new Promise((resolve) => server.once("exit", resolve));
    server.kill();
    await exited;
  }
}
const output = path.join(root, "evidence", "both-verification", "boundaries.json");
fs.writeFileSync(output, JSON.stringify({ observations }, null, 2) + "\n");
console.log(`${observations.length} boundary observations checked; missing controls are recorded, not accepted.`);
