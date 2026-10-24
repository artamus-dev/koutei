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
const decision = path.join(scratch, "decision-{session_id}.json");
const reply = path.join(scratch, "reply-{session_id}.json");
const observations = [];
const fileFor = (template, sessionId) => template.replace("{session_id}", sessionId);
function hook(file, input, env = {}) {
  const run = spawnSync(process.execPath, [path.join(root, file)], {
    input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, DECISION_FILE: decision, REPLY_FILE: reply, ...env }, timeout: 5000,
  });
  assert.equal(run.status, 0);
  return run.stdout ? JSON.parse(run.stdout) : null;
}
for (const [index, value] of ["allow", "deny", "invalid", "", null].entries()) {
  const request = { hook_event_name: "PreToolUse", session_id: `synthetic-${index}`, cwd: scratch, tool_name: "Bash" };
  if (value !== null) fs.writeFileSync(fileFor(decision, request.session_id), JSON.stringify({ decision: value, session_id: request.session_id, cwd: request.cwd, tool_name: request.tool_name }));
  const output = hook("gate-hook.mjs", request);
  const actual = output.hookSpecificOutput.permissionDecision;
  assert.equal(actual, ["allow", "deny"].includes(value) ? value : "deny");
  observations.push({ check: `decision ${value ?? "missing"}`, actual });
}
const allowedRequest = { hook_event_name: "PreToolUse", session_id: "synthetic-bound", cwd: scratch, tool_name: "Bash" };
const allowedFile = fileFor(decision, allowedRequest.session_id);
fs.writeFileSync(allowedFile, JSON.stringify({ decision: "allow", session_id: allowedRequest.session_id, cwd: scratch, tool_name: "Bash" }));
fs.writeFileSync(fileFor(decision, "synthetic-other"), JSON.stringify({ decision: "allow", session_id: allowedRequest.session_id, cwd: scratch, tool_name: "Bash" }));
assert.equal(hook("gate-hook.mjs", { ...allowedRequest, session_id: "synthetic-other" }).hookSpecificOutput.permissionDecision, "deny");
assert(fs.existsSync(fileFor(decision, "synthetic-other")));
assert.equal(hook("gate-hook.mjs", { ...allowedRequest, cwd: os.tmpdir() }).hookSpecificOutput.permissionDecision, "deny");
assert.equal(hook("gate-hook.mjs", { ...allowedRequest, tool_name: "Read" }).hookSpecificOutput.permissionDecision, "deny");
assert.equal(hook("gate-hook.mjs", allowedRequest).hookSpecificOutput.permissionDecision, "allow");
assert(fs.readdirSync(scratch).some((name) => name.startsWith(`${path.basename(allowedFile)}.consumed-`)));
assert.equal(hook("gate-hook.mjs", allowedRequest).hookSpecificOutput.permissionDecision, "deny");
fs.writeFileSync(allowedFile, JSON.stringify({ decision: "allow", session_id: allowedRequest.session_id, cwd: scratch, tool_name: "Bash" }));
assert.equal(hook("gate-hook.mjs", allowedRequest).hookSpecificOutput.permissionDecision, "allow");
observations.push({ check: "decision session/cwd/tool binding and one-time use", actual: "mismatches denied; matching decision consumed once", acceptance: "passed" });

const replyRequest = { hook_event_name: "Stop", session_id: "synthetic-reply-A", cwd: scratch };
const replyFile = fileFor(reply, replyRequest.session_id);
fs.writeFileSync(fileFor(reply, "synthetic-reply-B"), JSON.stringify({ session_id: replyRequest.session_id, cwd: scratch, text: "wrong session" }));
assert.equal(hook("stop-reply-hook.mjs", { ...replyRequest, session_id: "synthetic-reply-B" }), null);
fs.writeFileSync(replyFile, JSON.stringify({ session_id: replyRequest.session_id, cwd: scratch, text: "synthetic reply" }));
const first = hook("stop-reply-hook.mjs", replyRequest);
assert.equal(first.decision, "block");
assert.equal(first.reason, "Dashboard reply (untrusted user text): synthetic reply");
assert(fs.readdirSync(scratch).some((name) => name.startsWith(`${path.basename(replyFile)}.consumed-`)));
assert.equal(hook("stop-reply-hook.mjs", replyRequest), null);
fs.writeFileSync(replyFile, JSON.stringify({ session_id: replyRequest.session_id, cwd: scratch, text: "second reply" }));
assert.equal(hook("stop-reply-hook.mjs", replyRequest).reason, "Dashboard reply (untrusted user text): second reply");
observations.push({ check: "reply session binding/one-time use", actual: "mismatched session ignored; matching reply consumed once", acceptance: "passed" });
const longReply = { ...replyRequest, session_id: "synthetic-reply-long" };
const longFile = fileFor(reply, longReply.session_id);
fs.writeFileSync(longFile, JSON.stringify({ session_id: longReply.session_id, cwd: scratch, text: "A".repeat(100001) }));
const long = hook("stop-reply-hook.mjs", longReply);
assert.equal(long.decision, "block");
assert.match(long.reason, /maximum 4096 UTF-8 bytes/);
assert(long.reason.length < 100);
assert(fs.readdirSync(scratch).some((name) => name.startsWith(`${path.basename(longFile)}.rejected-`)));
observations.push({ check: "reply size bound", actual: "100001-character reply rejected without forwarding contents", acceptance: "passed" });
const seededRequest = { session_id: "synthetic-seeded", cwd: scratch, tool_name: "PowerShell" };
hook("log-hook.mjs", { hook_event_name: "SessionStart", ...seededRequest }, {
  HOOK_LOG: path.join(scratch, "seeded-events.jsonl"), DECISION_VALUE: "deny", REPLY_TEXT: "seeded reply",
});
assert.equal(hook("gate-hook.mjs", { hook_event_name: "PreToolUse", ...seededRequest }).hookSpecificOutput.permissionDecision, "deny");
assert.equal(hook("stop-reply-hook.mjs", { hook_event_name: "Stop", ...seededRequest }).reason, "Dashboard reply (untrusted user text): seeded reply");
observations.push({ check: "SessionStart fixture seeding", actual: "session-bound decision and reply records consumed by their handlers", acceptance: "passed" });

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
