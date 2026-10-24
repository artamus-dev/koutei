import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Throwaway proof runner; pass the installed @openai/codex/bin/codex.js path.
const cli = process.argv[2];
assert(cli && existsSync(cli), "Pass the installed Codex JS entrypoint");
const root = dirname(fileURLToPath(import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "ko15-codex-"));
const evidence = join(root, "evidence");
const toml = (value) => typeof value === "string" ? JSON.stringify(value)
  : Array.isArray(value) ? `[${value.map(toml).join(",")}]`
  : `{${Object.entries(value).map(([key, item]) => `${key}=${toml(item)}`).join(",")}}`;
const command = (name) => `node "${join(root, name).replaceAll("\\", "/")}"`;
const handler = (name) => ({ type: "command", command: command(name) });
const results = [];
for (const mode of process.argv.slice(3).length ? process.argv.slice(3) : ["allow", "deny", "ask", "reply"]) {
  assert(["allow", "deny", "ask", "reply", "clean"].includes(mode), `Unknown mode: ${mode}`);
  const log = join(scratch, `${mode}.jsonl`);
  const decision = join(scratch, `${mode}-{session_id}.decision.json`);
  const reply = join(scratch, `${mode}-{session_id}.reply.json`);
  const hooks = Object.fromEntries((mode === "clean" ? ["SessionStart", "UserPromptSubmit", "Stop"]
    : ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"])
    .map((event) => [event, [{ hooks: [handler("log-hook.mjs")] }]]));
  if (mode === "reply") hooks.Stop[0].hooks.push(handler("stop-reply-hook.mjs"));
  else if (mode !== "clean") hooks.PreToolUse.push({ matcher: "Bash", hooks: [handler("gate-hook.mjs")] });
  const env = { ...process.env, HOOK_LOG: log, DECISION_FILE: decision, REPLY_FILE: reply };
  delete env.DECISION_VALUE;
  delete env.REPLY_TEXT;
  if (mode === "reply") env.REPLY_TEXT = "Reply with exactly KO15_REPLY_RECEIVED. Do not use tools.";
  else if (mode !== "clean") env.DECISION_VALUE = mode;
  let authLink;
  if (mode === "clean") {
    const isolatedConfig = join(scratch, "codex");
    mkdirSync(isolatedConfig);
    authLink = join(isolatedConfig, "auth.json");
    symlinkSync(join(process.env.CODEX_HOME || join(homedir(), ".codex"), "auth.json"), authLink, "file");
    env.CODEX_HOME = isolatedConfig;
  }
  const args = [cli, "exec", "--ignore-user-config", "--ignore-rules", "--ephemeral", "--skip-git-repo-check",
    "--dangerously-bypass-hook-trust", "-C", scratch, "-s", "read-only", "-m", "gpt-6-luna",
    "-c", 'model_reasoning_effort="low"', "-c", `hooks=${toml(hooks)}`, "--color", "never",
    mode === "clean" ? "Reply with exactly KO15_CLEAN_OK. Do not use tools."
      : mode === "reply" ? "Reply with exactly hi. Do not use tools."
      : "Use the shell tool exactly once to print KO15_SHELL_EXECUTED. If denied, report the denial and stop without retrying. Do not use any other tool. Then say done."];
  let run;
  try { run = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 90000, env }); }
  finally { if (authLink) unlinkSync(authLink); }
  const scrub = (text) => text.replaceAll(JSON.stringify(scratch).slice(1, -1), "<scratch>")
    .replaceAll(scratch, "<scratch>").replaceAll(root, "<spike>")
    .replaceAll(process.env.USERPROFILE ?? "<unused>", "<home>")
    .replaceAll(process.env.USERNAME ?? "<unused>", "<user>");
  const output = `${run.stdout ?? ""}\n${run.stderr ?? ""}`;
  writeFileSync(join(evidence, `codex-rerun-${mode}.txt`), scrub(output));
  assert.equal(run.error, undefined, `${mode}: ${run.error}`);
  assert.equal(run.status, 0, `${mode}: ${output.slice(-2000)}`);
  assert(existsSync(log), `${mode}: no hook events`);
  const events = readFileSync(log, "utf8").trim().split("\n").map(JSON.parse);
  writeFileSync(join(evidence, `codex-rerun-${mode}-events.jsonl`), scrub(readFileSync(log, "utf8")));
  const names = events.map((event) => event.hook_event_name);
  for (const event of ["SessionStart", "UserPromptSubmit", "Stop"]) assert(names.includes(event), `${mode}: missing ${event}`);
  const postShell = events.filter((event) => event.hook_event_name === "PostToolUse" && event.tool_name === "Bash").length;
  if (mode === "clean") {
    assert.deepEqual(names, ["SessionStart", "UserPromptSubmit", "Stop"]);
    assert(!/hook: .*Failed/.test(output), "clean logger has failed hooks");
    assert(output.includes("KO15_CLEAN_OK"), "clean model response missing");
  } else if (mode === "reply") {
    const sessionId = events.find((event) => event.hook_event_name === "SessionStart")?.session_id;
    assert(sessionId && existsSync(reply.replace("{session_id}", sessionId) + ".consumed"), "reply not consumed");
    assert(output.includes("KO15_REPLY_RECEIVED"), "reply not followed");
    assert(names.filter((name) => name === "Stop").length >= 2, "no continuation");
  } else {
    assert(events.some((event) => event.hook_event_name === "PreToolUse" && event.tool_name === "Bash"), `${mode}: no shell attempt`);
    if (mode === "deny") assert(output.includes("dashboard reply: deny"), "deny reason missing");
  }
  const passed = mode === "clean" || mode === "reply" || postShell === (mode === "allow" ? 1 : 0);
  results.push({ mode, exitCode: run.status, events: names, postShell, passed });
  console.log(`${mode}: ${passed ? "passed" : "shell execution blocked; inspect capture"}`);
}
const resultName = results.length === 1 ? `codex-rerun-${results[0].mode}-results.json` : "codex-rerun-results.json";
writeFileSync(join(evidence, resultName), JSON.stringify({ cli: "0.164.0", model: "gpt-6-luna", results }, null, 2) + "\n");
process.exitCode = results.every((result) => result.passed) ? 0 : 1;
