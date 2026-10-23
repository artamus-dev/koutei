import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fold, PATHS, STAGES, stageLabel } from "../dashboard/fold.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fwd = (p) => p.replace(/\\/g, "/");
const FAKES = path.join(ROOT, "tests", "fakes");
const SCRIPTS = fwd(path.join(ROOT, "skills", "ticket", "scripts"));
const EVENT = `${SCRIPTS}/event.sh`;
const WAIT_PR = `${SCRIPTS}/wait-pr.sh`;
const WAIT_STAGING = `${SCRIPTS}/wait-staging.sh`;
const NOTIFY = `${SCRIPTS}/notify.sh`;
const JIRA = path.join(ROOT, "skills", "ticket", "scripts", "jira.mjs");
const PRERELEASE = fwd(path.join(ROOT, "skills", "prerelease", "scripts", "prerelease.sh"));
const SERVER = path.join(ROOT, "dashboard", "server.mjs");
const FIXTURES = path.join(ROOT, "tests", "fixtures", "jira", "issues.json");

function findBash() {
  const candidates = [process.env.E2E_BASH, "bash", "C:/Program Files/Git/bin/bash.exe", "C:/Program Files/Git/usr/bin/bash.exe"].filter(Boolean);
  for (const c of candidates) {
    const r = spawnSync(c, ["-c", "uname -s"], { encoding: "utf8" });
    if (r.status === 0 && (process.platform !== "win32" || /MSYS|MINGW|CYGWIN/.test(r.stdout))) return c;
  }
}
const BASH = findBash();
const HAS_JQ = spawnSync("jq", ["--version"]).status === 0;
const SKIP = !BASH ? "bash not found (set E2E_BASH)" : !HAS_JQ ? "jq not found: the fake gh needs it for --jq" : false;
try { fs.chmodSync(path.join(FAKES, "gh"), 0o755); } catch {}

const T = (name, opts, fn) => (fn ? test(name, { skip: SKIP, ...opts }, fn) : test(name, { skip: SKIP }, opts));

// Shared fixtures. Shas are fake except where a test creates real commits.
const REPO = "acme/app";
const PR_URL = `https://github.com/${REPO}/pull/418`;
const HEAD_A = "a".repeat(40);
const HEAD_B = "b".repeat(40);
const OLD = "9".repeat(40);
const MERGE_SHA = "c0ffee".padEnd(40, "0");
const REPO_INFO = { nameWithOwner: REPO, defaultBranchRef: { name: "main" } };

const check = (name, status, conclusion = "") => ({ __typename: "CheckRun", name, status, conclusion });
const GREEN = [check("build", "COMPLETED", "SUCCESS"), check("lint", "COMPLETED", "SUCCESS")];
const snap = (o = {}) => ({ url: PR_URL, state: "OPEN", isDraft: false, mergeable: "MERGEABLE", headRefOid: HEAD_A, statusCheckRollup: GREEN, mergeCommit: null, reviews: [], ...o });
const review = (login, state, commit_id, submitted_at = "2026-01-01T10:00:00Z") => ({ user: { login }, state, commit_id, submitted_at });
const run = (name, status, conclusion, details_url = `https://ci.test/${name}`) => ({ name, status, conclusion, details_url });

function mkCtx(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tts-e2e-"));
  if (!process.env.KEEP_E2E) t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  else t.diagnostic(`kept ${dir}`);
  const gitconfig = path.join(dir, "gitconfig");
  fs.writeFileSync(gitconfig, '[user]\n\tname = E2E\n\temail = e2e@example.test\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n[core]\n\tautocrlf = false\n[protocol "file"]\n\tallow = always\n');
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(path|node_test_context|jira_.*|slack_webhook_url|ticket|staging_check|poll_seconds|review_slack_channel|host|port)$/i.test(k)) continue;
    env[k] = v;
  }
  Object.assign(env, {
    PATH: FAKES + path.delimiter + (process.env.PATH ?? process.env.Path ?? ""),
    POLL_SECONDS: "0",
    TICKET_TO_SHIP_HOME: fwd(path.join(dir, "home")),
    FAKE_GH_STATE: fwd(path.join(dir, "gh-state.json")),
    GIT_CONFIG_GLOBAL: fwd(gitconfig),
    GIT_CONFIG_NOSYSTEM: "1",
  });
  return { dir, home: path.join(dir, "home"), statePath: path.join(dir, "gh-state.json"), env };
}

const writeState = (ctx, s) => fs.writeFileSync(ctx.statePath, JSON.stringify(s));
const readState = (ctx) => JSON.parse(fs.readFileSync(ctx.statePath, "utf8"));
const patchState = (ctx, p) => writeState(ctx, { ...(fs.existsSync(ctx.statePath) ? readState(ctx) : {}), ...p });

function sh(ctx, script, args = [], { env = {}, cwd = ctx.dir, input, timeout = 30000 } = {}) {
  const r = spawnSync(BASH, [script, ...args], { env: { ...ctx.env, ...env }, cwd, encoding: "utf8", input, timeout });
  if (r.error) throw new Error(`${path.basename(script)} did not finish: ${r.error.message}\n${r.stderr}`);
  if (fs.existsSync(ctx.statePath)) {
    const gaps = readState(ctx).unsupported || [];
    assert.deepEqual(gaps, [], `fake gh does not support: ${JSON.stringify(gaps)}`);
  }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, lines: r.stdout.split(/\r?\n/).filter(Boolean) };
}

function gh(ctx, args, opts = {}) {
  const r = spawnSync(BASH, ["-c", 'gh "$@"', "gh", ...args], { env: ctx.env, cwd: opts.cwd || ctx.dir, encoding: "utf8", timeout: 30000 });
  return { code: r.status, stdout: r.stdout.trim(), stderr: r.stderr };
}

function git(ctx, cwd, ...args) {
  const r = spawnSync("git", args, { cwd, env: ctx.env, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

let counter = 0;
function commit(ctx, cwd, file, msg) {
  fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  fs.appendFileSync(path.join(cwd, file), `${msg} ${counter++}\n`);
  git(ctx, cwd, "add", file);
  git(ctx, cwd, "commit", "-q", "-m", msg);
  return git(ctx, cwd, "rev-parse", "HEAD");
}

function makeRepo(ctx, name = "app") {
  const origin = path.join(ctx.dir, `${name}.git`);
  const clone = path.join(ctx.dir, name);
  git(ctx, ctx.dir, "init", "-q", "--bare", "-b", "main", fwd(origin));
  git(ctx, ctx.dir, "clone", "-q", fwd(origin), fwd(clone));
  const base = commit(ctx, clone, "README.md", "chore: init");
  git(ctx, clone, "push", "-q", "-u", "origin", "main");
  return { origin, clone, base };
}

function readEvents(ctx, ticket) {
  const f = path.join(ctx.home, "events", `${ticket}.jsonl`);
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function record(ctx, ticket, stage, status, ...rest) {
  const r = sh(ctx, EVENT, [ticket, stage, status, ...rest]);
  assert.equal(r.code, 0, r.stderr);
}

function flow(ctx, ticket, meta, steps) {
  steps.forEach(([stage, status, detail], i) => {
    const extra = i === 0 ? Object.entries(meta).map(([k, v]) => `${k}=${v}`) : [];
    record(ctx, ticket, stage, status, ...(detail ? [detail] : []), ...extra);
  });
}

const jira = (args, env = {}, input) =>
  spawnSync(process.execPath, [JIRA, ...args], {
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("JIRA_"))), ...env },
    encoding: "utf8",
    input,
  });


T("cross-review can skip CodeRabbit while retaining OCR and Codex gates", (t) => {
  const ctx = mkCtx(t);
  const bin = path.join(ctx.dir, "review-bin");
  fs.mkdirSync(bin);
  function fake(name, body) {
    const file = path.join(bin, name);
    fs.writeFileSync(file, "#!/usr/bin/env bash\n" + body + "\n", { mode: 0o755 });
  }
  fake("git", 'case "$1 $2" in "rev-parse --show-toplevel") echo "$REVIEW_ROOT";; "rev-parse --absolute-git-dir") echo "$REVIEW_ROOT/meta";; "merge-base "*) echo abc;; "diff --name-only") echo changed.js;; esac');
  fake("ocr", 'echo ocr >> "$REVIEW_ROOT/calls"; echo \'{"reviewable_files":[]}\'');
  fake("coderabbit", 'echo coderabbit >> "$REVIEW_ROOT/calls"; exit 1');
  fake("codex", 'echo codex >> "$REVIEW_ROOT/calls"; while [ "$#" -gt 0 ]; do if [ "$1" = -o ]; then shift; out=$1; fi; shift; done; cat > "$REVIEW_ROOT/prompt"; [ "${FAIL_CODEX:-0}" = 1 ] && exit 1; echo \'{"verdict":"pass","findings":[],"notes":""}\' > "$out"');
  const script = fwd(path.join(ROOT, "skills/ticket/scripts/crossreview.sh"));
  const bashEnv = path.join(ctx.dir, "bash-env");
  fs.writeFileSync(bashEnv, 'export PATH="$(cd "$REVIEW_BIN" && pwd):$PATH"\n');
  const env = { BASH_ENV: fwd(bashEnv), REVIEW_BIN: fwd(bin), REVIEW_ROOT: fwd(ctx.dir), SKIP_CODERABBIT: "1" };
  fs.mkdirSync(path.join(ctx.dir, "meta/crossreview"), { recursive: true });
  fs.writeFileSync(path.join(ctx.dir, "meta/crossreview/coderabbit-findings.jsonl"), "stale findings");
  const skipped = sh(ctx, script, ["main"], { env });
  assert.equal(skipped.code, 0, skipped.stderr);
  assert.match(skipped.stderr, /CodeRabbit skipped/);
  assert.deepEqual(fs.readFileSync(path.join(ctx.dir, "calls"), "utf8").trim().split(/\r?\n/), ["ocr", "ocr", "codex"]);
  assert.equal(fs.readFileSync(path.join(ctx.dir, "meta/crossreview/coderabbit-findings.jsonl"), "utf8"), "");
  assert.equal(sh(ctx, script, ["main"], { env: { ...env, FAIL_CODEX: "1" } }).code, 2, "Codex failure still blocks");
  assert.equal(sh(ctx, script, ["main"], { env: { ...env, SKIP_CODERABBIT: "0" } }).code, 2, "CodeRabbit failure blocks when enabled");
});

const last = (r) => r.lines[r.lines.length - 1];
T("Jira checkpoints resolve supported transitions and repeated events do not transition twice", async (t) => {
  const ctx = mkCtx(t);
  let status = "To Do";
  let failure = 0;
  let available = true;
  const applied = [];
  const server = http.createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (failure) { res.writeHead(failure).end("{}"); return; }
    if (req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const id = JSON.parse(body).transition.id;
      status = { todo: "To Do", working: "In Progress", review: "In Review", done: "Done" }[id];
      applied.push(status);
      res.writeHead(204).end();
    } else if (req.url.includes("/transitions")) {
      res.end(JSON.stringify({ transitions: available ? Object.entries({ todo: "To Do", working: "In Progress", review: "In Review", done: "Done" }).map(([id, name]) => ({ id, to: { name } })) : [] }));
    } else res.end(JSON.stringify({ key: "KO-1", fields: { status: { name: status } } }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  Object.assign(ctx.env, { JIRA_PROVIDER: "rest", JIRA_BASE_URL: `http://127.0.0.1:${server.address().port}`, JIRA_EMAIL: "test@example.test", JIRA_API_TOKEN: "fake" });
  async function event(stage, state, ...extra) {
    return await new Promise((resolve, reject) => {
      const child = spawn(BASH, [EVENT, "KO-1", stage, state, ...extra], { env: ctx.env });
      let stderr = "";
      child.stderr.on("data", (chunk) => stderr += chunk);
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stderr }));
    });
  }
  await event("classify", "start", "type=feature");
  await event("classify", "start", "type=feature");
  assert.deepEqual(applied, ["In Progress"]);
  await event("ask", "ok");
  await event("ask", "ok");
  assert.equal(status, "In Review");
  await event("staging", "fail");
  await event("done", "ok");
  assert.equal(status, "In Review", "failed staging and feature completion cannot mark Done");
  await event("staging", "ok");
  await event("staging", "ok");
  assert.deepEqual(applied, ["In Progress", "In Review", "Done"]);
  await event("classify", "wait");
  assert.equal(status, "To Do");
  for (const type of ["spike", "investigate"]) {
    await event("classify", "start", `type=${type}`);
    await event("done", "ok");
    await event("done", "ok");
    assert.equal(status, "Done");
  }
  failure = 403;
  const denied = await event("implement", "start");
  assert.equal(denied.code, 0, "Jira outage must preserve local workflow recording");
  assert.match(denied.stderr, /KO-1.*HTTP 403.*credentials.*Retry/);
  assert.equal(readEvents(ctx, "KO-1").at(-1).stage, "implement");
  failure = 0;
  available = false;
  assert.match((await event("implement", "start")).stderr, /No supported transition.*Done to In Progress.*workflow/);
  available = true;
  const before = applied.length;
  await Promise.all([event("implement", "start"), event("implement", "start")]);
  assert.equal(status, "In Progress", "failed sync can be retried");
  assert.equal(applied.length, before + 1, "concurrent repeated events transition once");
  const lock = path.join(ctx.home, "events/KO-1.jsonl.jira-lock");
  fs.mkdirSync(lock);
  const logged = readEvents(ctx, "KO-1").length;
  const pending = [event("classify", "wait"), event("implement", "start")];
  let whileLocked;
  try {
    await new Promise((resolve) => setTimeout(resolve, 500));
    whileLocked = readEvents(ctx, "KO-1").length;
  } finally { fs.rmdirSync(lock); }
  await Promise.all(pending);
  assert.equal(whileLocked, logged, "recording and Jira sync share the same lock");
  const latest = readEvents(ctx, "KO-1").at(-1);
  assert.equal(status, latest.stage === "classify" ? "To Do" : "In Progress");
  delete ctx.env.JIRA_BASE_URL;
  assert.match((await event("ask", "ok")).stderr, /Missing env: JIRA_BASE_URL/);
});
const statuses = (events, stage) => events.filter((e) => e.stage === stage).map((e) => e.status);

function gate(t, seq, args = ["--merge", "--timeout", "1"], env = {}) {
  const ctx = mkCtx(t);
  writeState(ctx, { prSequence: seq, mergeSha: MERGE_SHA });
  const r = sh(ctx, WAIT_PR, [PR_URL, ...args], { env: { TICKET: "PAY-412", ...env } });
  return { r, state: readState(ctx), events: readEvents(ctx, "PAY-412"), ctx };
}

function staging(t, checkRuns, args = ["--timeout", "0"], env = {}) {
  const ctx = mkCtx(t);
  writeState(ctx, { repo: REPO_INFO, checkRunsSequence: checkRuns });
  const r = sh(ctx, WAIT_STAGING, [MERGE_SHA, ...args], { env: { TICKET: "PAY-412", ...env } });
  return { r, events: readEvents(ctx, "PAY-412"), state: readState(ctx) };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const attempt = (n) => {
      const port = 40000 + Math.floor(Math.random() * 10000);
      const s = net.createServer();
      s.once("error", () => (n > 20 ? reject(new Error("no free port")) : attempt(n + 1)));
      s.listen(port, "127.0.0.1", () => s.close(() => resolve(port)));
    };
    attempt(0);
  });
}

async function startServer(ctx, args = []) {
  const port = await freePort();
  const proc = spawn(process.execPath, [SERVER, ...args, "--port", String(port)], { env: ctx.env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  proc.stderr.on("data", (d) => (log += d));
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`dashboard did not start:\n${log}`)), 10000);
    proc.stdout.on("data", (d) => {
      log += d;
      const m = /http:\/\/[^\s)]+/.exec(log);
      if (m) { clearTimeout(timer); resolve(m[0]); }
    });
    proc.once("exit", (c) => { clearTimeout(timer); reject(new Error(`dashboard exited ${c}:\n${log}`)); });
  });
  const stop = async () => {
    if (proc.exitCode !== null) return;
    const exited = new Promise((r) => proc.once("exit", r));
    proc.kill();
    const killer = setTimeout(() => proc.kill("SIGKILL"), 3000);
    await exited;
    clearTimeout(killer);
  };
  return { url, port, log: () => log, stop };
}

const get = (port, p) =>
  new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: p, agent: false }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on("error", reject);
  });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------

T("the fake gh shadows the real gh on PATH", () => {
  const dummy = { dir: os.tmpdir(), env: { ...process.env, PATH: FAKES + path.delimiter + process.env.PATH } };
  const r = spawnSync(BASH, ["-c", "command -v gh"], { env: dummy.env, encoding: "utf8" });
  assert.match(fwd(r.stdout).toLowerCase(), /tests\/fakes\/gh/);
});

T("event.sh records key=value fields, attached data and sanitized ticket file names", (t) => {
  const ctx = mkCtx(t);
  fs.writeFileSync(path.join(ctx.dir, "d.json"), '{"verdict":"fix","findings":[{"severity":"P2"}]}');
  record(ctx, "A/B 1", "review", "fail", "1 finding", "title=Odd name", `data=@${fwd(path.join(ctx.dir, "d.json"))}`);
  const [e] = readEvents(ctx, "A_B_1");
  assert.equal(e.ticket, "A/B 1");
  assert.equal(e.detail, "1 finding");
  assert.equal(e.title, "Odd name");
  assert.equal(e.data.findings[0].severity, "P2");
  assert.ok(!Number.isNaN(Date.parse(e.ts)));
  assert.equal(sh(ctx, EVENT, ["X", "classify"]).code, 64);
});

// 1. Jira source
T("event.sh carries harness session metadata through the dashboard API", async (t) => {
  const ctx = mkCtx(t);
  Object.assign(ctx.env, { CODEX_SESSION_ID: "session-from-harness", TICKET_AGENT_MODEL: "example-model", TICKET_AGENT_HARNESS: "Codex" });
  record(ctx, "DEMO-SESSION", "classify", "start");
  const srv = await startServer(ctx);
  try {
    const body = JSON.parse((await get(srv.port, "/api/events")).body);
    const [ticket] = fold(body.events);
    assert.equal(ticket.sessionId, "session-from-harness");
    assert.equal(ticket.model, "example-model");
    assert.equal(ticket.harness, "Codex");
  } finally { await srv.stop(); }
});

T("jira mock provider normalizes tickets for every work type", () => {
  const feat = JSON.parse(jira(["PAY-412"]).stdout);
  assert.equal(feat.id, "PAY-412");
  assert.equal(feat.type, "feature");
  assert.equal(feat.acceptance.length, 3);
  assert.ok(feat.url.endsWith("/browse/PAY-412"));
  for (const [key, type] of [["SUP-1093", "bug"], ["ARCH-31", "spike"], ["OPS-58", "investigate"]]) {
    assert.equal(JSON.parse(jira([key]).stdout).type, type, key);
  }
});

T("jira rejects unknown keys and a rest provider without credentials", () => {
  const unknown = jira(["NOPE-1"]);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /Unknown issue/);
  const rest = jira(["PAY-412"], { JIRA_PROVIDER: "rest" });
  assert.equal(rest.status, 1);
  for (const v of ["JIRA_BASE_URL", "JIRA_EMAIL", "JIRA_API_TOKEN"]) assert.match(rest.stderr, new RegExp(v));
  assert.equal(jira(["PAY-412"], { JIRA_PROVIDER: "nope" }).status, 1);
});

T("jira --normalize reads a raw issue from stdin", () => {
  const raw = JSON.parse(fs.readFileSync(FIXTURES, "utf8"))["SUP-1093"];
  const out = JSON.parse(jira(["--normalize"], { JIRA_BASE_URL: "https://jira.example.test/" }, JSON.stringify(raw)).stdout);
  assert.equal(out.id, "SUP-1093");
  assert.equal(out.type, "bug");
  assert.equal(out.source, "jira-stdin");
  assert.equal(out.url, "https://jira.example.test/browse/SUP-1093");
});

T("jira fixtures can be swapped through JIRA_FIXTURES, which proves the provider seam", (t) => {
  const ctx = mkCtx(t);
  const f = path.join(ctx.dir, "issues.json");
  const issue = { key: "ZZ-1", fields: { summary: "Custom", issuetype: { name: "Bug" }, labels: [], description: "Intro\nAcceptance criteria\n- first\n- second" } };
  fs.writeFileSync(f, JSON.stringify({ "ZZ-1": issue }));
  const r = jira(["ZZ-1"], { JIRA_FIXTURES: f, JIRA_BASE_URL: "https://jira.example.test" });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual([out.title, out.type, out.source], ["Custom", "bug", "jira-mock"]);
  assert.deepEqual(out.acceptance, ["first", "second"]);
  assert.equal(jira(["PAY-412"], { JIRA_FIXTURES: f }).status, 1);
});

T("jira does not resolve inherited object keys as issues", () => {
  const r = jira(["constructor"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Unknown issue/);
});

// 2. Feature happy path
T("feature ticket goes from Jira to staging", { timeout: 120000 }, (t) => {
  const ctx = mkCtx(t);
  const TICKET = "PAY-412";
  const BRANCH = "feat/PAY-412-pending-transfers";

  const j = jira([TICKET]);
  assert.equal(j.status, 0, j.stderr);
  const issue = JSON.parse(j.stdout);
  record(ctx, TICKET, "classify", "start", "Reading the ticket", `title=${issue.title}`, `type=${issue.type}`, `repo=${REPO}`, `url=${issue.url}`);
  record(ctx, TICKET, "classify", "ok", "Typed as feature, 3 acceptance criteria");

  const { clone, origin, base } = makeRepo(ctx);
  record(ctx, TICKET, "workspace", "start", "Creating worktree");
  git(ctx, clone, "fetch", "-q", "origin", "main");
  const wt = path.join(ctx.dir, "app-PAY-412");
  git(ctx, clone, "worktree", "add", "-q", fwd(wt), "-b", BRANCH, "origin/main");
  record(ctx, TICKET, "workspace", "ok", "Worktree ready", `branch=${BRANCH}`);

  record(ctx, TICKET, "implement", "start", "Building the pending transfers card");
  const head = commit(ctx, wt, "src/pending.js", "feat(PAY-412): show pending transfers");
  git(ctx, wt, "push", "-q", "-u", "origin", BRANCH);
  assert.equal(git(ctx, clone, "ls-remote", fwd(origin), `refs/heads/${BRANCH}`).split(/\s+/)[0], head);
  record(ctx, TICKET, "implement", "ok", "Card and tests done");
  record(ctx, TICKET, "review", "skip", "Codex review disabled in e2e");
  record(ctx, TICKET, "evidence", "needs", "Attach screenshots to the PR");
  record(ctx, TICKET, "evidence", "ok", "Screenshots attached");

  writeState(ctx, { repo: REPO_INFO });
  fs.writeFileSync(path.join(ctx.dir, "body.md"), "Ticket: PAY-412\nMedia: required\n");
  const created = gh(ctx, ["pr", "create", "--draft", "--base", "main", "--title", "feat(PAY-412): pending transfers", "--body-file", fwd(path.join(ctx.dir, "body.md"))]);
  assert.equal(created.code, 0, created.stderr);
  assert.match(created.stdout, /^https:\/\/github\.com\/acme\/app\/pull\/\d+$/);
  const prUrl = created.stdout;
  assert.ok(readState(ctx).created[0].argv.includes("--draft"));
  record(ctx, TICKET, "pr", "ok", "Draft PR opened", `pr=${prUrl}`);
  record(ctx, TICKET, "ask", "ok", "Review requested");

  patchState(ctx, {
    mergeSha: MERGE_SHA,
    prSequence: [
      snap({ url: prUrl, headRefOid: head, statusCheckRollup: [check("build", "IN_PROGRESS")] }),
      snap({ url: prUrl, headRefOid: head, reviews: [review("alice", "APPROVED", base)] }),
      snap({ url: prUrl, headRefOid: head, reviews: [review("alice", "APPROVED", base, "2026-01-01T10:00:00Z"), review("alice", "APPROVED", head, "2026-01-01T11:00:00Z")] }),
    ],
  });
  const merged = sh(ctx, WAIT_PR, [prUrl, "--merge", "--timeout", "1"], { env: { TICKET } });
  assert.equal(merged.code, 0, merged.stderr);
  assert.equal(last(merged), MERGE_SHA);
  const m = readState(ctx).merged.argv;
  for (const flag of ["--squash", "--delete-branch"]) assert.ok(m.includes(flag), flag);
  assert.equal(m[m.indexOf("--match-head-commit") + 1], head);
  assert.equal(m[m.indexOf("-R") + 1], REPO);
  const mergeEvents = readEvents(ctx, TICKET).filter((e) => e.stage === "merge");
  const ms = mergeEvents.map((e) => e.status);
  assert.deepEqual([ms[0], ms[1], ms.at(-1)], ["wait", "needs", "ok"], ms.join(","));
  assert.match(mergeEvents[1].detail, /stale/i);
  assert.equal(mergeEvents.at(-1).pr, prUrl);

  patchState(ctx, {
    checkRunsSequence: [[], [run("deploy-staging", "in_progress", null)], [run("deploy-staging", "completed", "success", "https://jenkins.acme.test/job/app/42/")]],
  });
  const st = sh(ctx, WAIT_STAGING, [MERGE_SHA, "--timeout", "1"], { env: { TICKET } });
  assert.equal(st.code, 0, st.stderr);
  assert.equal(last(st), "https://jenkins.acme.test/job/app/42/");
  const stagingEvents = readEvents(ctx, TICKET).filter((e) => e.stage === "staging");
  assert.deepEqual(stagingEvents.map((e) => e.status), ["needs", "wait", "wait", "ok"]);
  assert.match(stagingEvents[2].detail, /Staging deploy pending/);
  assert.ok(stagingEvents[2].detail.includes(MERGE_SHA.slice(0, 7)));
  assert.equal(stagingEvents[2].link, "https://ci.test/deploy-staging");
  assert.equal(stagingEvents.at(-1).link, "https://jenkins.acme.test/job/app/42/");

  record(ctx, TICKET, "done", "ok", "Ready to test in staging");

  const [ticket] = fold(readEvents(ctx, TICKET));
  assert.equal(ticket.id, TICKET);
  assert.equal(ticket.title, issue.title);
  assert.equal(ticket.type, "feature");
  assert.equal(ticket.done, true);
  assert.equal(ticket.needsYou, false);
  assert.equal(ticket.stage, "done");
  assert.equal(ticket.stagingUrl, "https://jenkins.acme.test/job/app/42/");
  assert.equal(ticket.pr, prUrl);
  for (const s of PATHS.feature) assert.ok(ticket.stages[s], `stage ${s} missing from fold`);
});

// 3. Merge gate
T("merge stops when a required check fails", (t) => {
  const { r, state, events } = gate(t, [snap({ statusCheckRollup: [check("build", "COMPLETED", "FAILURE"), check("lint", "COMPLETED", "SUCCESS")], reviews: [review("a", "APPROVED", HEAD_A)] })]);
  assert.equal(r.code, 1);
  assert.equal(state.merged, undefined);
  assert.equal(events.at(-1).status, "fail");
  assert.ok(state.calls.some((c) => c.argv[0] === "pr" && c.argv[1] === "checks"));
});

T("merge stops on a conflict with the base branch", (t) => {
  const { r, state, events } = gate(t, [snap({ mergeable: "CONFLICTING", reviews: [review("a", "APPROVED", HEAD_A)] })]);
  assert.equal(r.code, 1);
  assert.equal(state.merged, undefined);
  assert.match(events.at(-1).detail, /conflict/i);
});

T("merge stops when a reviewer requests changes", (t) => {
  const { r, state, events } = gate(t, [snap({ reviews: [review("a", "APPROVED", HEAD_A, "2026-01-01T09:00:00Z"), review("b", "CHANGES_REQUESTED", HEAD_A)] })]);
  assert.equal(r.code, 1);
  assert.equal(state.merged, undefined);
  assert.equal(events.at(-1).status, "fail");
});

T("a closed PR is reported as needing work", (t) => {
  const { r, events } = gate(t, [snap({ state: "CLOSED" })]);
  assert.equal(r.code, 1);
  assert.equal(events.at(-1).status, "needs");
});

T("a draft PR with green checks is never merged and asks for the PR to be readied", (t) => {
  const { r, state, events } = gate(t, [snap({ isDraft: true, reviews: [review("a", "APPROVED", HEAD_A)] })], ["--merge", "--timeout", "0"]);
  assert.equal(r.code, 2);
  assert.equal(state.merged, undefined);
  assert.ok(events.some((e) => e.status === "needs" && /draft/i.test(e.detail)));
});

T("merge waits for a fresh approval when only an old commit was approved", (t) => {
  const { r, state, events } = gate(t, [snap({ reviews: [review("a", "APPROVED", OLD)] })], ["--merge", "--timeout", "0"]);
  assert.equal(r.code, 2);
  assert.equal(state.merged, undefined);
  assert.ok(events.some((e) => e.status === "needs" && /stale/i.test(e.detail)));
  assert.match(r.stderr, /review=stale/);
});

T("an empty check rollup is never treated as green", (t) => {
  const { r, state } = gate(t, [snap({ statusCheckRollup: [], reviews: [review("a", "APPROVED", HEAD_A)] })], ["--merge", "--timeout", "0"]);
  assert.equal(r.code, 2);
  assert.equal(state.merged, undefined);
  assert.match(r.stderr, /ci=pending/);
});

T("merge is refused when the head changes between the poll and the merge", (t) => {
  const approved = (h) => snap({ headRefOid: h, reviews: [review("a", "APPROVED", HEAD_A)] });
  const { r, state, events } = gate(t, [approved(HEAD_A), approved(HEAD_B)]);
  assert.notEqual(r.code, 0);
  assert.equal(r.stdout.trim(), "");
  assert.equal(state.merged, undefined);
  assert.ok(state.calls.some((c) => c.argv[1] === "merge"));
  assert.ok(!events.some((e) => e.status === "ok"));
});

T("a refused merge is recorded for the dashboard", (t) => {
  const approved = (h) => snap({ headRefOid: h, reviews: [review("a", "APPROVED", HEAD_A)] });
  const { events } = gate(t, [approved(HEAD_A), approved(HEAD_B)]);
  assert.equal(events.at(-1).status, "fail");
});

T("merge without --merge stops at ready and hands the merge to the user", (t) => {
  const { r, state, events } = gate(t, [snap({ reviews: [review("a", "APPROVED", HEAD_A)] })], ["--timeout", "1"]);
  assert.equal(r.code, 0);
  assert.equal(state.merged, undefined);
  assert.match(events.at(-1).detail, /you merge this one/);
});

T("--no-approval merges on green checks alone", (t) => {
  const { r, state } = gate(t, [snap()], ["--merge", "--no-approval", "--timeout", "1"]);
  assert.equal(r.code, 0);
  assert.equal(last(r), MERGE_SHA);
  assert.ok(state.merged);
});

// 4. Staging
T("a merged PR hands the card to staging verification with a resume command", (t) => {
  for (const sequence of [[snap({ reviews: [review("a", "APPROVED", HEAD_A)] })], [snap({ state: "MERGED", mergeCommit: { oid: MERGE_SHA } })]]) {
    const { r, events } = gate(t, sequence);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(last(r), MERGE_SHA);
    const [ticket] = fold(events);
    assert.equal(ticket.stage, "staging");
    assert.equal(ticket.status, "needs");
    assert.match(ticket.detail, /Start staging verification/);
    assert.ok(ticket.detail.includes(`TICKET=${ticket.id}`));
    assert.match(ticket.detail, /wait-staging\.sh' /);
    assert.ok(ticket.detail.includes(MERGE_SHA));
  }
});

T("staging reports a failed deploy with its link", (t) => {
  const { r, events } = staging(t, [[run("deploy-staging", "completed", "failure", "https://jenkins.acme.test/job/app/43/")]]);
  assert.equal(r.code, 1);
  assert.equal(last(r), "https://jenkins.acme.test/job/app/43/");
  assert.equal(events.at(-1).status, "fail");
  assert.equal(events.at(-1).link, "https://jenkins.acme.test/job/app/43/");
  assert.match(events.at(-1).detail, /Inspect the deploy logs.*retry/i);
});

T("staging link points at the failing run when several checks match", (t) => {
  const { r } = staging(t, [[run("deploy-staging", "completed", "success", "https://ci.test/ok"), run("deploy-smoke", "completed", "failure", "https://ci.test/bad")]]);
  assert.equal(r.code, 1);
  assert.equal(last(r), "https://ci.test/bad");
});

T("staging times out and asks for help when no deploy check appears", (t) => {
  const { r, events } = staging(t, [[run("build", "completed", "success")]]);
  assert.equal(r.code, 2);
  assert.equal(events.at(-1).status, "needs");
  assert.match(events.at(-1).detail, /No deploy check/);
  assert.match(events.at(-1).detail, /STAGING_CHECK.*restart/i);
  assert.match(r.stderr, /STAGING_CHECK/);
});

T("a pending staging deploy times out with its logs and a restart action", (t) => {
  const { r, events } = staging(t, [[run("deploy-staging", "in_progress", null, "https://ci.test/running")]]);
  assert.equal(r.code, 2);
  const [ticket] = fold(events);
  assert.equal(ticket.stage, "staging");
  assert.equal(ticket.status, "needs");
  assert.match(ticket.detail, /Deploy check still pending.*Inspect the deploy logs.*restart/i);
  assert.equal(ticket.stages.staging.link, "https://ci.test/running");
  assert.equal(ticket.stagingUrl, "");
});

T("STAGING_CHECK matches a custom deploy check name", (t) => {
  const runs = [[run("release-to-uat", "completed", "success", "https://ci.test/uat")]];
  const custom = staging(t, runs, ["--timeout", "0"], { STAGING_CHECK: "uat" });
  assert.equal(custom.r.code, 0);
  assert.equal(last(custom.r), "https://ci.test/uat");
  assert.equal(staging(t, runs).r.code, 2);
});

// 5. Spike and investigation
T("spike ticket ends at a draft PR and review request", (t) => {
  const ctx = mkCtx(t);
  const jr = JSON.parse(jira(["ARCH-31"]).stdout);
  flow(ctx, "ARCH-31", { title: jr.title, type: jr.type, repo: REPO, url: jr.url }, [
    ["classify", "start", "Reading the ticket"], ["classify", "ok", "Typed as spike"],
    ["workspace", "start"], ["workspace", "ok", "Throwaway branch"],
    ["implement", "start"], ["implement", "ok", "Prototype answers the question"],
    ["pr", "start"], ["pr", "ok", "Draft PR with findings"],
    ["ask", "ok", "Review requested"],
    ["done", "ok", "Findings delivered"],
  ]);
  const [tk] = fold(readEvents(ctx, "ARCH-31"));
  assert.equal(tk.type, "spike");
  assert.deepEqual(tk.path, PATHS.spike);
  assert.deepEqual(Object.keys(tk.stages), PATHS.spike);
  assert.equal(tk.done, true);
  assert.equal(tk.stagingUrl, "");
});

T("investigation ticket skips workspace and PR and ends with a report", (t) => {
  const ctx = mkCtx(t);
  const jr = JSON.parse(jira(["OPS-58"]).stdout);
  flow(ctx, "OPS-58", { title: jr.title, type: jr.type, repo: REPO, url: jr.url }, [
    ["classify", "start"], ["classify", "ok", "Typed as investigation"],
    ["implement", "start", "Reading logs"], ["implement", "ok", "Root cause found"],
    ["done", "ok", "Report delivered"],
  ]);
  const [tk] = fold(readEvents(ctx, "OPS-58"));
  assert.equal(tk.type, "investigate");
  assert.deepEqual(tk.path, PATHS.investigate);
  assert.deepEqual(Object.keys(tk.stages), PATHS.investigate);
  assert.equal(tk.done, true);
  assert.equal(stageLabel("implement", "investigate"), "Investigate");
  assert.notEqual(stageLabel("implement", "feature"), "Investigate");
});

// 6 and 7. Dashboard
const SERVER_SKIP = SKIP || (fs.existsSync(SERVER) ? false : "dashboard/server.mjs does not exist");
const DT = (name, fn) => test(name, { skip: SERVER_SKIP, timeout: 45000 }, fn);

DT("dashboard serves recorded events, static files, and live changes", async (t) => {
  const ctx = mkCtx(t);
  flow(ctx, "PAY-412", { title: "Show pending transfers on the dashboard", type: "feature", repo: REPO }, [
    ["classify", "start", "Reading the ticket"], ["classify", "ok", "Typed as feature"], ["implement", "start", "Building"],
  ]);
  const srv = await startServer(ctx);
  let stream;
  try {
    const api = await get(srv.port, "/api/events");
    assert.equal(api.status, 200);
    const body = JSON.parse(api.body);
    assert.equal(body.demo, false);
    assert.equal(body.events.filter((e) => e.ticket === "PAY-412").length, 3);

    const index = await get(srv.port, "/");
    assert.equal(index.status, 200);
    if (fs.statSync(path.join(ROOT, "dashboard", "index.html")).size > 0) assert.match(index.body, /app\.js/);
    else t.diagnostic("index.html is still empty; skipped the app.js reference check");

    const foldJs = await get(srv.port, "/fold.js");
    assert.equal(foldJs.status, 200);
    assert.match(foldJs.body, /export function fold/);
    for (const p of ["/..%2Fpackage.json", "/package.json", "/../package.json", "/dashboard/server.mjs", "/nope"]) {
      assert.equal((await get(srv.port, p)).status, 404, p);
    }

    let data = "";
    stream = http.get({ host: "127.0.0.1", port: srv.port, path: "/api/stream", agent: false });
    stream.on("response", (res) => res.on("data", (d) => (data += d)));
    const waitFor = async (needle, ms) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (data.includes(needle)) return;
      assert.fail(`no "${needle}" within ${ms}ms; got ${JSON.stringify(data)}`);
    };
    await waitFor("event: hello", 3000);
    record(ctx, "PAY-412", "implement", "ok", "Built");
    await waitFor("event: change", 6000);
    const again = JSON.parse((await get(srv.port, "/api/events")).body);
    assert.equal(again.events.filter((e) => e.ticket === "PAY-412").length, 4);
  } finally {
    stream?.destroy();
    await srv.stop();
  }
});

DT("dashboard demo mode serves a believable board", async (t) => {
  const ctx = mkCtx(t);
  const srv = await startServer(ctx, ["--demo"]);
  try {
    const body = JSON.parse((await get(srv.port, "/api/events")).body);
    assert.equal(body.demo, true);
    const tickets = fold(body.events);
    assert.ok(tickets.length >= 10, `only ${tickets.length} tickets`);
    assert.ok(tickets.some((x) => x.needsYou), "no ticket needs you");
    assert.ok(tickets.some((x) => x.done), "no done ticket");
    assert.ok(tickets.some((x) => x.type === "spike"), "no spike");
    assert.ok(tickets.some((x) => x.type === "investigate"), "no investigation");
    assert.ok(tickets.some((x) => x.findings.length > 0), "no ticket with review findings");
    assert.ok(tickets.some((x) => x.id === "PAY-412"));
  } finally {
    await srv.stop();
  }
});

// 8. Prerelease
function releaseRepo(t, { tag = "v1.2.3", commits = ["feat: add widget", "fix: handle null"], checks = [[run("build", "completed", "success")]], stale = false } = {}) {
  const ctx = mkCtx(t);
  const { clone } = makeRepo(ctx);
  git(ctx, clone, "tag", tag);
  git(ctx, clone, "push", "-q", "--tags", "origin");
  commits.forEach((msg, i) => commit(ctx, clone, `src/f${i}.txt`, msg));
  git(ctx, clone, "push", "-q", "origin", "main");
  writeState(ctx, { repo: REPO_INFO, branchSha: git(ctx, clone, "rev-parse", "HEAD"), checkRunsSequence: checks });
  return { ctx, clone };
}

T("prerelease dry run prints the plan and notes without creating a release", (t) => {
  const { ctx, clone } = releaseRepo(t);
  const r = sh(ctx, PRERELEASE, [], { cwd: clone });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.stdout.includes("tag:      v1.3.0-rc.1 (minor)"), r.stdout);
  assert.match(r.stdout, /previous: v1\.2\.3/);
  assert.match(r.stdout, /What's Changed/);
  assert.match(r.stdout, /dry run/);
  assert.equal(readState(ctx).releases, undefined);
});

T("prerelease --yes creates a pre-release from the checked head", (t) => {
  const { ctx, clone } = releaseRepo(t);
  const r = sh(ctx, PRERELEASE, ["--yes"], { cwd: clone });
  assert.equal(r.code, 0, r.stderr);
  const state = readState(ctx);
  assert.equal(state.releases.length, 1);
  const [rel] = state.releases;
  assert.equal(rel.tag, "v1.3.0-rc.1");
  assert.equal(rel.prerelease, true);
  assert.equal(rel.target, state.branchSha);
  assert.equal(rel.notesStartTag, "v1.2.3");
  assert.equal(rel.repo, REPO);
  assert.match(last(r), /releases\/tag\/v1\.3\.0-rc\.1$/);
});

T("prerelease numbers the next candidate and bumps patch for fixes only", (t) => {
  const { ctx, clone } = releaseRepo(t, { commits: ["fix: handle null"] });
  git(ctx, clone, "tag", "v1.2.4-rc.1");
  const r = sh(ctx, PRERELEASE, [], { cwd: clone });
  assert.ok(r.stdout.includes("tag:      v1.2.4-rc.2 (patch)"), r.stdout);
});

T("prerelease picks the next candidate number after the highest existing one", (t) => {
  const { ctx, clone } = releaseRepo(t, { commits: ["fix: handle null"] });
  git(ctx, clone, "tag", "v1.2.4-rc.2");
  const r = sh(ctx, PRERELEASE, [], { cwd: clone });
  assert.ok(r.stdout.includes("tag:      v1.2.4-rc.3 (patch)"), r.stdout);
});

T("prerelease refuses when a check failed on the default branch", (t) => {
  const { ctx, clone } = releaseRepo(t, { checks: [[run("build", "completed", "success"), run("e2e", "completed", "failure")]] });
  const r = sh(ctx, PRERELEASE, ["--yes"], { cwd: clone });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Refusing: failed checks on main@\w+: e2e/);
  assert.equal(readState(ctx).releases, undefined);
});

T("prerelease stops when nothing is new since the last tag", (t) => {
  const { ctx, clone } = releaseRepo(t, { commits: [] });
  const r = sh(ctx, PRERELEASE, ["--yes"], { cwd: clone });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Nothing to release/);
});

T("a breaking change on a 0.x tag bumps minor, and on 1.x bumps major", (t) => {
  const zero = releaseRepo(t, { tag: "v0.4.0", commits: ["feat!: drop the legacy api"] });
  assert.ok(sh(zero.ctx, PRERELEASE, [], { cwd: zero.clone }).stdout.includes("tag:      v0.5.0-rc.1 (minor)"));
  const one = releaseRepo(t, { commits: ["fix(api)!: rename field"] });
  assert.ok(sh(one.ctx, PRERELEASE, [], { cwd: one.clone }).stdout.includes("tag:      v2.0.0-rc.1 (major)"));
});

// 9. Notify
function stubs(ctx) {
  const bin = path.join(ctx.dir, "bin");
  fs.mkdirSync(bin);
  const out = fwd(path.join(ctx.dir, "stub.out"));
  for (const [name, body] of [["osascript", `echo "$@" > "${out}.osa"`], ["curl", `cat > "${out}.curl"; echo "$@" > "${out}.curlargs"`]]) {
    fs.writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  }
  return { bin: bin + path.delimiter, out };
}

T("notify shows a desktop notification and echoes the message when there is no webhook", (t) => {
  const ctx = mkCtx(t);
  const s = stubs(ctx);
  const r = sh(ctx, NOTIFY, ["Ready to test in staging: PAY-412"], { env: { PATH: s.bin + ctx.env.PATH } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), "Ready to test in staging: PAY-412");
  assert.match(fs.readFileSync(`${s.out}.osa`, "utf8"), /Ready to test in staging/);
});

T("notify posts JSON to the Slack webhook when configured", (t) => {
  const ctx = mkCtx(t);
  const s = stubs(ctx);
  const msg = 'Review please: "quoted" PAY-412';
  const r = sh(ctx, NOTIFY, [msg], { env: { PATH: s.bin + ctx.env.PATH, SLACK_WEBHOOK_URL: "https://hooks.example.test/T/B/x" } });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(`${s.out}.curl`, "utf8")), { text: msg });
  assert.match(fs.readFileSync(`${s.out}.curlargs`, "utf8"), /hooks\.example\.test/);
  assert.equal(fs.existsSync(`${s.out}.osa`), false);
});

T("notify just echoes the message where no notifier exists", (t) => {
  const ctx = mkCtx(t);
  const probe = spawnSync(BASH, ["-c", "command -v osascript"], { env: ctx.env });
  if (probe.status === 0) return t.skip("osascript exists on this machine; covered by the stubbed test");
  const r = sh(ctx, NOTIFY, ["hello"]);
  assert.equal(r.code, 0);
  assert.equal(r.stdout.trim(), "hello");
});

// 10. UI smoke
const hasContent = (f) => fs.existsSync(f) && fs.statSync(f).size > 0;
const UI_SKIP =
  SERVER_SKIP ||
  (!hasContent(path.join(ROOT, "dashboard", "index.html")) || !hasContent(path.join(ROOT, "dashboard", "app.js"))
    ? "dashboard/index.html or app.js is empty"
    : spawnSync(BASH, ["-c", "command -v playwright-cli"]).status !== 0
      ? "playwright-cli not available"
      : false);

test("dashboard renders and sidebar backdrop preserves dismissal and focus", { skip: UI_SKIP, timeout: 60000 }, async (t) => {
  const ctx = mkCtx(t);
  const srv = await startServer(ctx, ["--demo"]);
  const session = `-s=tts-e2e-${process.pid}`;
  const pw = (...args) => spawnSync(BASH, ["-c", 'playwright-cli "$@"', "playwright-cli", session, ...args], { env: ctx.env, cwd: ctx.dir, encoding: "utf8", timeout: 40000 });
  try {
    const opened = pw("open", srv.url);
    assert.equal(opened.status, 0, opened.stdout + opened.stderr);
    let text = "";
    for (const end = Date.now() + 10000; Date.now() < end && !text.includes("PAY-412"); await sleep(300)) text = pw("--raw", "eval", "document.body.innerText").stdout;
    assert.match(text, /PAY-412/);
    const sidebar = pw("run-code", `--filename=${fwd(path.join(ROOT, "tests", "sidebar.browser.js"))}`);
    assert.equal(sidebar.status, 0, sidebar.stdout + sidebar.stderr);
    assert.match(sidebar.stdout, /PASS: dark backdrop/);
    const consoleOut = pw("console", "error").stdout;
    assert.match(consoleOut, /Errors: 0/, consoleOut);
    const sessionDetails = pw("run-code", "--filename", fwd(path.join(ROOT, "tests", "session-ui.js")));
    assert.equal(sessionDetails.status, 0, sessionDetails.stdout + sessionDetails.stderr);
    assert.match(sessionDetails.stdout, /legacy records passed/);
  } finally {
    pw("close");
    await srv.stop();
  }
});
