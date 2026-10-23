#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const timeout = 10000;
const env = process.env;
const home = env.HOME || os.homedir();
const setup = "bash <koutei>/install.sh";
let failed = false;
function report(name, status, fix, required = true) {
  console.log(`${status} [${required ? "required" : "optional"}] ${name}${status === "ok" ? "" : ` — ${fix}`}`);
  if (required && status !== "ok") failed = true;
}
function command(cmd, args) {
  return spawnSync(cmd, args, { encoding: "utf8", timeout, maxBuffer: 1024 * 1024, windowsHide: true, shell: process.platform === "win32" });
}
function json(text) { try { return JSON.parse(text); } catch { return null; } }

const initialize = { jsonrpc: "2.0", id: 1, method: "initialize", params: {
  protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "koutei-doctor", version: "1" },
} };
const initialized = message => message?.id === 1 && message.result?.serverInfo && message.result?.protocolVersion;
async function reachable(transport) {
  if (transport.type === "stdio") {
    return new Promise(resolve => {
      let output = "";
      const child = spawn(transport.command, transport.args || [], {
        env: { ...env, ...transport.env }, cwd: transport.cwd || process.cwd(),
        stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
        shell: process.platform === "win32",
      });
      const timer = setTimeout(() => finish(false), timeout);
      function finish(ok) { clearTimeout(timer); child.stdin.end(); child.kill(); resolve(ok); }
      child.on("error", () => finish(false));
      child.on("exit", () => finish(false));
      child.stdin.on("error", () => finish(false));
      child.stdout.on("data", data => {
        output += data;
        if (output.length > 1024 * 1024) return finish(false);
        const lines = output.split("\n");
        output = lines.pop();
        if (lines.some(line => initialized(json(line)))) finish(true);
      });
      child.stdin.write(JSON.stringify(initialize) + "\n");
    }).catch(() => false);
  }
  if (transport.type === "streamable_http") {
    try {
      const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...transport.http_headers };
      for (const [key, variable] of Object.entries(transport.env_http_headers || {})) headers[key] = env[variable] || "";
      if (transport.bearer_token_env_var) headers.Authorization = `Bearer ${env[transport.bearer_token_env_var] || ""}`;
      const response = await fetch(transport.url, { method: "POST", headers, body: JSON.stringify(initialize), signal: AbortSignal.timeout(timeout) });
      if (!response.ok) { await response.body?.cancel(); return false; }
      const reader = response.body.getReader();
      let output = "";
      try {
        while (output.length < 1024 * 1024) {
          const { value, done } = await reader.read();
          if (done) break;
          output += new TextDecoder().decode(value);
          if (initialized(json(output)) || output.split("\n").some(line => line.startsWith("data:") && initialized(json(line.slice(5))))) return true;
        }
      } finally { await reader.cancel(); }
    } catch { /* A failed handshake is reported without exposing server credentials. */ }
  }
  return false;
}

const rabbitRequired = env.SKIP_CODERABBIT !== "1";
for (const cmd of ["git", "gh", "node", "jq", "ocr", "codex", "coderabbit"]) {
  const result = command(cmd, ["--version"]);
  report(`CLI ${cmd}`, result.status === 0 ? "ok" : "missing", `Install ${cmd}; see ${setup} and README.md#setup-macos`, cmd !== "coderabbit" || rabbitRequired);
}
for (const [cmd, args, fix] of [["gh", ["auth", "status"], "gh auth login"], ["codex", ["login", "status"], "codex login"], ["coderabbit", ["auth", "status"], "coderabbit auth login"]]) {
  report(`Authentication ${cmd}`, command(cmd, args).status === 0 ? "ok" : "not authenticated", `Run ${fix}`, cmd !== "coderabbit" || rabbitRequired);
}
for (const [agent, dir] of [["Claude Code", env.CLAUDE_CONFIG_DIR || path.join(home, ".claude")], ["Codex", env.CODEX_HOME || path.join(home, ".codex")]]) {
  for (const skill of ["pr", "tdd", "playwright-cli", "impeccable", "ticket", "prerelease"]) {
    const candidates = [path.join(dir, "skills", skill, "SKILL.md")];
    if (agent === "Codex") candidates.push(path.join(home, ".agents", "skills", skill, "SKILL.md"));
    const installed = candidates.some(existsSync);
    report(`${agent} skill ${skill}`, installed ? "ok" : "missing", `Run ${setup}; inspect its skip reasons if still missing`);
  }
}

function readJson(file) { try { return json(readFileSync(file, "utf8")); } catch { return null; } }
const claudeConfig = readJson(env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, ".claude.json") : path.join(home, ".claude.json"));
const claudeServers = {
  ...claudeConfig?.mcpServers,
  ...claudeConfig?.projects?.[process.cwd().replaceAll("\\", "/")]?.mcpServers,
  ...claudeConfig?.projects?.[process.cwd()]?.mcpServers,
  ...readJson(path.join(process.cwd(), ".mcp.json"))?.mcpServers,
};
const health = [];
// Target relevant servers: `mcp list` would start unrelated configured servers too.
for (const [name, config] of Object.entries(claudeServers)) {
  if (!/atlassian|jira|slack/i.test(`${name} ${config?.url || ""} ${config?.args || ""}`)) continue;
  const result = command("claude", ["mcp", "get", name]);
  if (result.status === 0 && /(?:✓|✔).*Connected\b/i.test(result.stdout)) health.push(name);
}
report("Claude Code Atlassian MCP", health.some(name => /atlassian|jira/i.test(name) || /atlassian|jira/i.test(JSON.stringify(claudeServers[name]))) ? "ok" : "missing", "Configure Atlassian with claude mcp add, then run claude mcp login <name>; verify with claude mcp get <name>");
const codex = command("codex", ["mcp", "list", "--json"]);
const servers = codex.status === 0 ? json(codex.stdout) : null;
const atlassian = Array.isArray(servers) ? servers.filter(server => server.enabled !== false && /atlassian|jira/i.test(server.name)) : [];
let codexHealthy = false;
for (const server of atlassian) {
  // Codex owns OAuth credentials; a standalone HTTP probe cannot use them.
  if (server.auth_status === "o_auth" || await reachable(server.transport || {})) { codexHealthy = true; break; }
}
report("Codex Atlassian MCP", codexHealthy ? "ok" : "missing", "Configure Atlassian with codex mcp add, authenticate with codex mcp login <name>, and check the server transport/credentials");
let slack = Boolean(env.SLACK_WEBHOOK_URL?.trim()) || health.some(name => /slack/i.test(name) || /slack/i.test(JSON.stringify(claudeServers[name])));
if (!slack && Array.isArray(servers)) {
  for (const server of servers.filter(server => server.enabled !== false && /slack/i.test(server.name))) {
    if (await reachable(server.transport || {})) { slack = true; break; }
  }
}
// App-owned connectors are visible to the host agent, not this terminal process.
report("Slack connector or webhook", slack ? "ok" : "missing", "Verify your agent's Slack app connector, or set SLACK_WEBHOOK_URL (see README.md#chat-slack-teams)", false);
process.exitCode = failed ? 1 : 0;
