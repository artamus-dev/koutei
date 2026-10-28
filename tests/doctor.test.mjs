import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "doctor-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const bin = path.join(home, "bin");
  fs.mkdirSync(bin);
  for (const agent of [".claude", ".codex"]) for (const skill of ["pr", "tdd", "playwright-cli", "impeccable", "ticket", "prerelease"]) {
    const dir = path.join(home, agent, "skills", skill);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), "---\nname: fake\n---\n");
  }
  const fake = path.join(home, "fake.cjs");
  fs.writeFileSync(path.join(home, ".claude", ".claude.json"), JSON.stringify({ mcpServers: { unrelated: { command: "fake" } } }));
  fs.writeFileSync(fake, `
const [cmd, ...args] = process.argv.slice(2);
if (process.env.FAIL_AUTH === cmd && args.includes('status')) process.exit(1);
if (cmd === 'claude') console.log(process.env.MISSING_MCP ? '' : 'unrelated: fake - ✓ Connected');
else if (cmd === 'codex' && args[0] === 'mcp') console.log(JSON.stringify(process.env.MISSING_MCP ? [] : [{name:process.env.PROBE_TREE ? 'slack' : 'unrelated',enabled:true,auth_status:process.env.OAUTH ? 'o_auth' : 'unsupported',transport:{type:'stdio',command:process.execPath,args:[__filename,'server']}}]));
else if (cmd === 'server') {
  if (process.env.BROKEN_MCP) process.exit(1);
  if (process.env.PROBE_TREE) {
    const child = require('node:child_process').spawn(process.execPath, ['-e', 'process.on("SIGTERM",()=>{});setInterval(()=>{},1000)'], {stdio:'ignore',windowsHide:true});
    require('node:fs').writeFileSync(process.env.PROBE_TREE, String(child.pid));
  }
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', data => { for (const line of data.trim().split('\\n')) {
    const request = JSON.parse(line);
    if (request.method === 'initialize') console.log(JSON.stringify({jsonrpc:'2.0',id:request.id,result:{protocolVersion:'2025-03-26',capabilities:{},serverInfo:{name:'fake',version:'1'}}}));
  }});
} else console.log('ok');
`);
  for (const cmd of ["git", "gh", "node", "jq", "ocr", "codex", "coderabbit", "claude"]) {
    // The fake gets its command explicitly so Unix and Windows exercise the same behavior.
    fs.writeFileSync(path.join(bin, cmd), `#!${process.execPath.replaceAll("\\", "/")}\nprocess.argv.splice(2, 0, ${JSON.stringify(cmd)}); require(${JSON.stringify(fake)});\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, `${cmd}.cmd`), `@"${process.execPath}" "${fake}" ${cmd} %*\r\n`);
  }
  return { home, bin, run(extra = {}) {
    return spawnSync(process.execPath, [path.join(root, "scripts", "doctor.mjs")], {
      cwd: home, encoding: "utf8", timeout: 15000,
      env: { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, ".codex"), CLAUDE_CONFIG_DIR: path.join(home, ".claude"), PATH: bin, SLACK_WEBHOOK_URL: "https://hooks.slack.test/fake", SKIP_CODERABBIT: "1", ...extra },
    });
  }};
}

test("doctor reports all required dependencies healthy without changing home", t => {
  const f = fixture(t);
  const before = fs.readdirSync(f.home, { recursive: true });
  const result = f.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);

  assert.deepEqual(fs.readdirSync(f.home, { recursive: true }), before);
});

test("doctor fails for a missing required CLI and points to setup", t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.bin, "jq"));
  fs.unlinkSync(path.join(f.bin, "jq.cmd"));
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stdout, /missing \[required\] CLI jq.*install.sh/);
});

test("doctor fails for an unauthenticated required CLI with a login fix", t => {
  const result = fixture(t).run({ FAIL_AUTH: "gh" });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /not authenticated \[required\] Authentication gh.*gh auth login/);
});

test("doctor fails for a missing skill in either agent", t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.home, ".claude", "skills", "tdd", "SKILL.md"));
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stdout, /missing \[required\] Claude Code skill tdd.*install.sh/);
  assert.match(result.stdout, /ok \[required\] Codex skill tdd/);
});

test("missing impeccable is required for complete setup", t => {
  const f = fixture(t);
  for (const agent of [".claude", ".codex"]) {
    fs.unlinkSync(path.join(f.home, agent, "skills", "impeccable", "SKILL.md"));
  }
  const result = f.run();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /missing \[required\] Claude Code skill impeccable.*install.sh/);
  assert.match(result.stdout, /missing \[required\] Codex skill impeccable.*install.sh/);
});


test("optional CodeRabbit authentication does not fail doctor unless enabled", t => {
  const f = fixture(t);
  const optional = f.run({ FAIL_AUTH: "coderabbit", SKIP_CODERABBIT: "1" });
  assert.equal(optional.status, 0, optional.stdout + optional.stderr);
  assert.match(optional.stdout, /not authenticated \[optional\] Authentication coderabbit/);
  assert.equal(f.run({ FAIL_AUTH: "coderabbit", SKIP_CODERABBIT: "0" }).status, 1);
  assert.equal(f.run({ FAIL_AUTH: "coderabbit", SKIP_CODERABBIT: undefined }).status, 1);
});



test("an undetected Slack connector is optional because app connectors are host-owned", t => {
  const result = fixture(t).run({ SLACK_WEBHOOK_URL: "" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /missing \[optional\] Slack connector or webhook.*Slack app connector/);
});

test("doctor stops the MCP probe's descendants before returning", t => {
  const f = fixture(t);
  const pidFile = path.join(f.home, 'probe-pid');
  let pid;
  try {
    const result = f.run({ SLACK_WEBHOOK_URL: '', PROBE_TREE: pidFile });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /ok \[optional\] Slack connector/);
    pid = Number(fs.readFileSync(pidFile, 'utf8'));
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  } finally {
    if (!pid && fs.existsSync(pidFile)) pid = Number(fs.readFileSync(pidFile, 'utf8'));
    if (pid) { try { process.kill(pid, 'SIGKILL'); } catch {} }
  }
});
