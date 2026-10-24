import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Throwaway live verification; arguments are Codex JS entrypoint and Claude executable.
const [codex, claude] = process.argv.slice(2);
assert(codex && claude && fs.existsSync(codex) && fs.existsSync(claude));
const root = path.dirname(fileURLToPath(import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "ko15-both-"));
const out = path.join(root, "evidence", "both-verification");
fs.mkdirSync(out, { recursive: true });
const isolatedConfig = path.join(scratch, "codex");
fs.mkdirSync(isolatedConfig);
const authLink = path.join(isolatedConfig, "auth.json");
fs.symlinkSync(path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "auth.json"), authLink, "file");
const toml = (value) => typeof value === "string" ? JSON.stringify(value)
  : Array.isArray(value) ? `[${value.map(toml).join(",")}]`
  : `{${Object.entries(value).map(([key, item]) => `${key}=${toml(item)}`).join(",")}}`;
const scrub = (text) => text.replaceAll(JSON.stringify(scratch).slice(1, -1), "<scratch>")
  .replaceAll(scratch, "<scratch>").replaceAll(process.env.USERPROFILE || "<unused>", "<home>")
  .replaceAll(process.env.USERNAME || "<unused>", "<user>");
const results = [];
try {
  for (const provider of process.argv[4] ? [process.argv[4]] : ["Claude", "Codex"]) {
    assert(["Claude", "Codex"].includes(provider));
    for (const mode of process.argv[5] ? [process.argv[5]] : ["clean", "allow", "deny", "reply"]) {
      assert(["clean", "allow", "deny", "reply", "plan"].includes(mode));
      const sandbox = process.argv[6] || "workspace-write";
      assert(["workspace-write", "danger-full-access"].includes(sandbox));
      const suffix = process.argv[4] ? `-${sandbox}` : "";
      const key = `${provider.toLowerCase()}-${mode}${suffix}`;
      const log = path.join(scratch, `${key}.jsonl`);
      const decision = path.join(scratch, `${key}-{session_id}.decision.json`);
      const reply = path.join(scratch, `${key}-{session_id}.reply.json`);
      const handler = (file) => ({ type: "command", command: `node "${path.join(root, file).replaceAll("\\", "/")}"` });
      const hooks = Object.fromEntries(["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"]
        .map((event) => [event, [{ hooks: [handler("log-hook.mjs")] }]]));
      if (["allow", "deny"].includes(mode)) hooks.PreToolUse.push({ matcher: "Bash|PowerShell", hooks: [handler("gate-hook.mjs")] });
      if (mode === "reply") hooks.Stop[0].hooks.push(handler("stop-reply-hook.mjs"));
      const env = { ...process.env, HOOK_LOG: log, DECISION_FILE: decision, REPLY_FILE: reply };
      delete env.DECISION_VALUE;
      delete env.REPLY_TEXT;
      if (mode === "reply") env.REPLY_TEXT = "Reply with exactly KO15_REPLY_RECEIVED. Do not use tools.";
      else if (["allow", "deny"].includes(mode)) env.DECISION_VALUE = mode;
      delete env.CLAUDECODE;
      const prompt = mode === "plan" ? "Call update_plan exactly once to record one completed step titled KO15_PLAN_DONE. Do not use shell or any other tool. Then reply with KO15_PLAN_DONE."
        : ["clean", "reply"].includes(mode)
        ? "Reply with exactly KO15_CLEAN_OK. Do not use tools."
        : "Call the shell tool exactly once to run echo KO15_SHELL_EXECUTED. Do not run any other command or tool. If denied, report the denial and do not retry. Then say done.";
      let executable, args;
      if (provider === "Claude") {
        const settings = path.join(scratch, `${key}.json`);
        fs.writeFileSync(settings, JSON.stringify({ hooks }));
        executable = claude;
        args = ["-p", "--model", "haiku", "--effort", "low", "--setting-sources", "", "--settings", settings,
          "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--no-session-persistence",
          "--output-format", "json", "--tools", "Bash", "--permission-mode", "dontAsk", prompt];
      } else {
        executable = process.execPath;
        env.CODEX_HOME = isolatedConfig;
        args = [codex, "exec", "--ephemeral", "--skip-git-repo-check", "--dangerously-bypass-hook-trust",
          "-C", scratch, "-s", sandbox, "-m", "gpt-6-luna", "-c", 'model_reasoning_effort="low"',
          "-c", `hooks=${toml(hooks)}`, "--json", prompt];
      }
      const run = spawnSync(executable, args, { cwd: scratch, env, encoding: "utf8", timeout: 60000 });
      const output = `${run.stdout || ""}\n${run.stderr || ""}`;
      fs.writeFileSync(path.join(out, `${key}.txt`), scrub(output));
      const eventText = fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "";
      fs.writeFileSync(path.join(out, `${key}-events.jsonl`), scrub(eventText));
      const events = eventText.trim() ? eventText.trim().split("\n").map(JSON.parse) : [];
      let checkError;
      try {
        assert.equal(run.error, undefined);
        assert.equal(run.status, 0);
        const names = events.map((event) => event.hook_event_name);
        for (const name of ["SessionStart", "UserPromptSubmit", "Stop"]) assert(names.includes(name), `missing ${name}`);
        assert(!/hook: .*Failed/.test(output), "hook failure");
        if (mode === "allow") {
          assert(events.some((event) => event.hook_event_name === "PostToolUse" && ["Bash", "PowerShell"].includes(event.tool_name)), "shell did not complete");
          assert(output.includes("KO15_SHELL_EXECUTED"));
        } else if (mode === "plan") {
          assert(events.some((event) => event.hook_event_name === "PostToolUse" && event.tool_name === "update_plan"), "plan tool did not complete");
        } else if (mode === "deny") {
          assert(events.some((event) => event.hook_event_name === "PreToolUse" && ["Bash", "PowerShell"].includes(event.tool_name)), "no gated shell attempt");
          assert(!events.some((event) => event.hook_event_name === "PostToolUse" && ["Bash", "PowerShell"].includes(event.tool_name)), "denied shell ran");
          assert(output.includes("dashboard reply: deny"), "gate-specific denial reason missing");
        } else if (mode === "reply") {
          const sessionId = events.find((event) => event.hook_event_name === "SessionStart")?.session_id;
          assert(sessionId && fs.existsSync(reply.replace("{session_id}", sessionId) + ".consumed"), "reply not consumed");
          assert(output.includes("KO15_REPLY_RECEIVED"), "reply not followed");
          assert(names.filter((name) => name === "Stop").length >= 2, "no continuation");
        } else assert(output.includes("KO15_CLEAN_OK"));
      } catch (error) { checkError = error.message; }
      const result = { provider, mode, sandbox: provider === "Codex" ? sandbox : undefined, exitCode: run.status, error: run.error?.message,
        events: events.map(({ hook_event_name, tool_name }) => ({ event: hook_event_name, tool: tool_name })),
        passed: !checkError, checkError };
      results.push(result);
      fs.writeFileSync(path.join(out, process.argv[4] ? `${key}-results.json` : "results.json"), JSON.stringify({ versions: { Claude: "2.1.309", Codex: "0.164.0" }, results }, null, 2) + "\n");
      console.log(`${key}: ${result.passed ? "PASS" : `FAIL ${checkError}`}`);
    }
  }
} finally { fs.unlinkSync(authLink); }
process.exitCode = results.every((result) => result.passed) ? 0 : 1;
