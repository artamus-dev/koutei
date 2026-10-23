#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const home = process.env.HOME || os.homedir();
const claude = process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
const codex = process.env.CODEX_HOME || path.join(home, ".codex");
const endpoint = "https://mcp.atlassian.com/v2/mcp";
const occupied = file => { try { fs.lstatSync(file); return true; } catch (err) { if (err.code === "ENOENT") return false; throw err; } };
function attempt(label, action) {
  try { action(); } catch (err) { console.error(`skip ${label}: ${err.message}`); process.exitCode = 1; }
}
function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: 120000, windowsHide: true, shell: process.platform === "win32" });
  if (result.status !== 0) throw new Error(`${command} failed; check installation/network and rerun setup`);
  return result.stdout;
}
const sources = [
  ["mattpocock/skills", "skills/engineering/pr", "pr"],
  ["mattpocock/skills", "skills/engineering/tdd", "tdd"],
  ["microsoft/playwright-cli", "skills/playwright-cli", "playwright-cli"],
  ["pbakaus/impeccable", ".claude/skills/impeccable", "impeccable"],
];
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "koutei-setup-"));
try {
  const clones = new Map();
  for (const [repo, source, name] of sources) {
    for (const dir of [claude, codex]) attempt(`${dir}/skills/${name}`, () => {
      const target = path.join(dir, "skills", name);
      if (occupied(target)) { console.log(`skip ${target}: existing skill or link preserved`); return; }
      if (!clones.has(repo)) {
        const clone = path.join(temp, repo.replaceAll("/", "-"));
        run("git", ["clone", "--depth", "1", `https://github.com/${repo}.git`, clone]);
        clones.set(repo, clone);
      }
      const skill = path.join(clones.get(repo), source);
      if (!fs.existsSync(path.join(skill, "SKILL.md"))) throw new Error(`upstream ${repo}/${source}/SKILL.md missing`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.cpSync(skill, target, { recursive: true, errorOnExist: true, force: false });
      console.log(`installed ${target} from ${repo}/${source}`);
    });
  }
} finally { fs.rmSync(temp, { recursive: true, force: true }); }

attempt("Claude Code Atlassian MCP", () => {
  const file = process.env.CLAUDE_CONFIG_DIR ? path.join(claude, ".claude.json") : path.join(home, ".claude.json");
  const config = occupied(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("invalid configuration; preserved");
  const project = config.projects?.[process.cwd().replaceAll("\\", "/")] || config.projects?.[process.cwd()];
  const localFile = path.join(process.cwd(), ".mcp.json");
  const local = occupied(localFile) ? JSON.parse(fs.readFileSync(localFile, "utf8")) : {};
  const servers = { ...config.mcpServers, ...project?.mcpServers, ...local.mcpServers };
  if (Object.entries(servers).some(([name, value]) => /atlassian|jira/i.test(`${name} ${JSON.stringify(value)}`))) {
    console.log("skip Claude Code Atlassian MCP: existing Jira entry preserved; authorize it with /mcp"); return;
  }
  if (config.mcpServers != null && (typeof config.mcpServers !== "object" || Array.isArray(config.mcpServers))) throw new Error("invalid mcpServers; preserved");
  config.mcpServers = { ...config.mcpServers, atlassian: { type: "http", url: endpoint } };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + "\n");
  console.log(`registered Claude Code Atlassian MCP in ${file}`);
});
attempt("Codex Atlassian MCP", () => {
  const file = path.join(codex, "config.toml");
  const text = occupied(file) ? fs.readFileSync(file, "utf8") : "";
  // Let Codex parse its own TOML; never append to a configuration we cannot inspect.
  const servers = JSON.parse(run("codex", ["mcp", "list", "--json"]));
  if (!Array.isArray(servers)) throw new Error("unexpected codex mcp list output; preserved");
  if (servers.some(server => /atlassian|jira/i.test(`${server.name} ${JSON.stringify(server.transport)}`))) {
    console.log("skip Codex Atlassian MCP: existing Jira entry preserved; run codex mcp login <name>"); return;
  }
  fs.mkdirSync(codex, { recursive: true });
  fs.writeFileSync(file, text + `\n[mcp_servers.atlassian]\nurl = "${endpoint}"\n`);
  console.log(`registered Codex Atlassian MCP in ${file}`);
});
console.log(`Manual CLI installation (macOS):
  brew install git gh node jq
  npm install -g @openai/codex @anthropic-ai/claude-code @alibaba-group/open-code-review @playwright/cli
  curl -fsSL https://cli.coderabbit.ai/install.sh | sh
Manual logins:
  gh auth login
  codex login
  claude auth login
  coderabbit auth login
MCP authorization:
  claude   # run /mcp, select Atlassian, and authorize
  codex mcp login atlassian   # use the existing server name if setup preserved one
Then rerun bash install.sh if anything was skipped, and run SKIP_CODERABBIT=1 node scripts/doctor.mjs.
Chat is optional: authorize your agent's Slack connector or configure SLACK_WEBHOOK_URL.`);
