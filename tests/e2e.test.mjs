import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromiumUnavailable } from "../scripts/playwright.mjs";
import { fold, PATHS, STAGES, stageLabel, repeatedFailures } from "../dashboard/fold.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fwd = (p) => p.replace(/\\/g, "/");
const FAKES = path.join(ROOT, "tests", "fakes");
const SCRIPTS = fwd(path.join(ROOT, "skills", "ticket", "scripts"));
const EVENT = `${SCRIPTS}/event.sh`;
const WAIT_PR = `${SCRIPTS}/wait-pr.sh`;
const WAIT_STAGING = `${SCRIPTS}/wait-staging.sh`;
const NOTIFY = `${SCRIPTS}/notify.sh`;
const PRERELEASE = fwd(path.join(ROOT, "skills", "prerelease", "scripts", "prerelease.sh"));
const SERVER = path.join(ROOT, "dashboard", "server.mjs");
const FIXTURES = path.join(ROOT, "tests", "fixtures", "issues.json");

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
    if (/^(path|node_test_context|slack_.*|teams_.*|chat_provider|review_.*|auto_approve|trivial_.*|sensitive_paths|tts_gh|crossreview_p3|ticket|ticket_agent_.*|claude_effort|claude_code_effort_level|codex_session_id|staging_check|poll_seconds|review_slack_channel|host|port)$/i.test(k)) continue;
    env[k] = v;
  }
  Object.assign(env, {
    PATH: FAKES + path.delimiter + (process.env.PATH ?? process.env.Path ?? ""),
    POLL_SECONDS: "0",
    KOUTEI_NO_BROWSER: "1",
    KOUTEI_HOME: fwd(path.join(dir, "home")),
    FAKE_GH_STATE: fwd(path.join(dir, "gh-state.json")),
    TTS_GH: JSON.stringify([process.execPath, path.join(FAKES, "gh.mjs")]),
    GIT_CONFIG_GLOBAL: fwd(gitconfig),
    GIT_CONFIG_NOSYSTEM: "1",
  });
  return { dir, home: path.join(dir, "home"), statePath: path.join(dir, "gh-state.json"), env };
}

const writeState = (ctx, s) => fs.writeFileSync(ctx.statePath, JSON.stringify(s));
const readState = (ctx) => JSON.parse(fs.readFileSync(ctx.statePath, "utf8"));
const patchState = (ctx, p) => writeState(ctx, { ...(fs.existsSync(ctx.statePath) ? readState(ctx) : {}), ...p });

T('detached waiter survives its launching process and persists completion', async t => {
  const ctx = mkCtx(t);
  writeState(ctx, { repo: REPO_INFO, prSequence: [snap({ reviews: [review('reviewer', 'APPROVED', HEAD_A)] })] });
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'waiters.mjs'), 'start', 'DETACHED-1', 'pr', PR_URL], { cwd: ctx.dir, env: { ...ctx.env, E2E_BASH: BASH, CHAT_PROVIDER: 'stdout' }, encoding: 'utf8', timeout: 10000 });
  assert.equal(r.status, 0, r.stderr);
  const file = r.stdout.trim();
  let job;
  for (let n = 0; n < 150; n++) {
    const status = spawnSync(process.execPath, [path.join(SCRIPTS, 'waiters.mjs'), 'status', 'DETACHED-1'], { cwd: ctx.dir, env: ctx.env, encoding: 'utf8', timeout: 10000 });
    assert.equal(status.status, 0, status.stderr);
    job = status.stdout.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)).at(-1);
    if (job && job.state !== 'pending' && !fs.existsSync(`${file}.lock`)) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(job.state, 'complete', fs.readFileSync(file.replace(/\.json$/, '.log'), 'utf8'));
  assert.equal(readState(ctx).merged, undefined);
});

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

const issueFixture = (key) => ({ stdout: JSON.stringify(JSON.parse(fs.readFileSync(FIXTURES, "utf8"))[key]), status: 0 });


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
  assert.deepEqual(fs.readFileSync(path.join(ctx.dir, "calls"), "utf8").trim().split(/\r?\n/), ["ocr", "codex"]);
  assert.equal(fs.readFileSync(path.join(ctx.dir, "meta/crossreview/coderabbit-findings.jsonl"), "utf8"), "");
  assert.equal(sh(ctx, script, ["main"], { env: { ...env, FAIL_CODEX: "1" } }).code, 2, "Codex failure still blocks");
  assert.equal(sh(ctx, script, ["main"], { env: { ...env, SKIP_CODERABBIT: "0" } }).code, 2, "CodeRabbit failure blocks when enabled");
});

const last = (r) => r.lines[r.lines.length - 1];
const statuses = (events, stage) => events.filter((e) => e.stage === stage).map((e) => e.status);

function gate(t, seq, args = ["--merge", "--timeout", "1"], env = {}, settings) {
  const ctx = mkCtx(t);
  if (settings !== undefined) {
    fs.mkdirSync(path.join(ctx.dir, ".koutei"));
    fs.writeFileSync(path.join(ctx.dir, ".koutei", "settings.json"), JSON.stringify(settings));
    if (settings?.requireApproval === false) {
      git(ctx, ctx.dir, "init");
      git(ctx, ctx.dir, "add", "-f", ".koutei/settings.json");
      git(ctx, ctx.dir, "commit", "-m", "existing solo policy");
      const baseRefOid = git(ctx, ctx.dir, "rev-parse", "HEAD");
      seq = seq.map(s => ({ ...s, baseRefOid }));
    }
  }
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

// 1. GitHub Issues source
T("event.sh carries harness session metadata through the dashboard API", async (t) => {
  const ctx = mkCtx(t);
  Object.assign(ctx.env, { CODEX_SESSION_ID: "session-from-harness", TICKET_AGENT_MODEL: "example-model", TICKET_AGENT_HARNESS: "Codex", TICKET_AGENT_REASONING: "high", TICKET_AGENT_USAGE: JSON.stringify({ input_tokens: 100, cached_input_tokens: 40, output_tokens: 20 }) });
  record(ctx, "DEMO-SESSION", "classify", "start");
  const srv = await startServer(ctx);
  try {
    const body = JSON.parse((await get(srv.port, "/api/events")).body);
    const [ticket] = fold(body.events);
    assert.equal(ticket.sessionId, "session-from-harness");
    assert.equal(ticket.model, "example-model");
    assert.equal(ticket.harness, "Codex");
    assert.equal(ticket.reasoning, "high");
    assert.equal(ticket.usage.total, 120);
  } finally { await srv.stop(); }
});

T("event.sh normalizes Claude usage and effort without blocking invalid snapshots", t => {
  const ctx = mkCtx(t);
  Object.assign(ctx.env, { TICKET_AGENT_SESSION_ID: "claude-session", TICKET_AGENT_HARNESS: "Claude Code", CLAUDE_EFFORT: "max", TICKET_AGENT_USAGE: JSON.stringify({ input_tokens: 10, cache_read_input_tokens: 40, cache_creation_input_tokens: 50, output_tokens: 20 }) });
  record(ctx, "DEMO-CLAUDE", "classify", "start");
  const [event] = readEvents(ctx, "DEMO-CLAUDE");
  assert.equal(event.reasoning, "max");
  assert.equal(event.usage.total, 120);
  assert.equal(event.usage.input, 100);
  ctx.env.TICKET_AGENT_USAGE = "invalid";
  const result = sh(ctx, EVENT, ["DEMO-CLAUDE", "implement", "start"]);
  assert.equal(result.code, 0);
  assert.match(result.stderr, /usage unavailable/);
  assert.equal(readEvents(ctx, "DEMO-CLAUDE").at(-1).usage, undefined);
});

// 2. Feature happy path
T("feature ticket goes from GitHub Issues to staging", { timeout: 120000 }, (t) => {
  const ctx = mkCtx(t);
  const TICKET = "PAY-412";
  const BRANCH = "feat/PAY-412-pending-transfers";

  const j = issueFixture(TICKET);
  assert.equal(j.status, 0, j.stderr);
  const issue = JSON.parse(j.stdout);
  assert.equal(issue.acceptance.length, 3);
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

T("merge failure fingerprints identify checks across heads without counting repeated polls", (t) => {
  const ctx = mkCtx(t);
  const name = 'build "unit" $(touch HACKED)\nnext';
  const failures = [check(name, "COMPLETED", "FAILURE"), check("lint", "COMPLETED", "ERROR")];
  const snapshots = [
    snap({ headRefOid: HEAD_A, statusCheckRollup: failures }),
    snap({ headRefOid: HEAD_A, statusCheckRollup: [...failures].reverse() }),
    snap({ headRefOid: HEAD_B, statusCheckRollup: failures }),
    snap({ headRefOid: HEAD_B, statusCheckRollup: [check("unit", "COMPLETED", "FAILURE")] }),
  ];
  for (const snapshot of snapshots) {
    writeState(ctx, { prSequence: [snapshot] });
    const r = sh(ctx, WAIT_PR, [PR_URL, "--merge", "--timeout", "0"], { env: { TICKET: "PAY-412" } });
    assert.equal(r.code, 1, r.stderr);
    assert.equal(readState(ctx).merged, undefined);
  }
  const events = readEvents(ctx, "PAY-412");
  assert.deepEqual(events.map(e => e.status), ["fail", "fail", "fail", "fail"]);
  assert.deepEqual(events.map(e => e.data.head), [HEAD_A, HEAD_A, HEAD_B, HEAD_B]);
  assert.equal(events[0].data.fingerprint, events[1].data.fingerprint, "rollup order is irrelevant");
  assert.equal(events[0].data.fingerprint, events[2].data.fingerprint, "the same failure survives a new commit");
  assert.notEqual(events[2].data.fingerprint, events[3].data.fingerprint, "different checks have different fingerprints");
  assert.deepEqual(JSON.parse(events[0].data.fingerprint), [[name, "FAILURE"], ["lint", "ERROR"]]);
  assert.ok(events[0].data.summary.includes(name));
  assert.ok(events[0].data.summary.includes("lint"));
  assert.equal(fs.existsSync(path.join(ctx.dir, "HACKED")), false, "check names are never evaluated as shell code");
  const groups = repeatedFailures(fold(events)[0]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].attempts.map(a => a.head), [HEAD_A, HEAD_B]);
});

T("merge failure summary stays generic when a failed check has no identity", (t) => {
  const { r, events } = gate(t, [snap({ statusCheckRollup: [{ conclusion: "FAILURE" }] })]);
  assert.equal(r.code, 1, r.stderr);
  assert.equal(events.at(-1).data.summary, "Failed checks: Unknown check");
  assert.deepEqual(JSON.parse(events.at(-1).data.fingerprint), [["", "FAILURE"]]);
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

T("browser opening is cross-platform, optional, and best effort", (t) => {
  for (const [platform, opener, args] of [
    ["Darwin", "open", [PR_URL]],
    ["Linux", "xdg-open", [PR_URL]],
    ["MINGW64_NT-10.0", "cmd.exe", ["/c", "start", "", PR_URL]],
  ]) {
    const ctx = mkCtx(t);
    const bin = path.join(ctx.dir, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "uname"), `#!/usr/bin/env bash\necho '${platform}'\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, opener), '#!/usr/bin/env bash\nprintf "%s\\n" "$@" > "$OPENER_LOG"\necho unwanted-output\necho unwanted-error >&2\nexit "${OPENER_EXIT:-0}"\n', { mode: 0o755 });
    const log = path.join(ctx.dir, "opened");
    const bashEnv = path.join(ctx.dir, "bash-env");
    fs.writeFileSync(bashEnv, 'export PATH="$(cd "$FAKE_OPENER_BIN" && pwd):$PATH"\n');
    for (const mode of ["opened", "disabled", "failure", "merge"]) {
      fs.rmSync(log, { force: true });
      writeState(ctx, { prSequence: [snap({ reviews: [review("a", "APPROVED", HEAD_A)] })], mergeSha: MERGE_SHA });
      const r = sh(ctx, WAIT_PR, [PR_URL, ...(mode === "merge" ? ["--merge"] : [])], { env: {
        KOUTEI_NO_BROWSER: mode === "disabled" ? "1" : "0", OPENER_EXIT: mode === "failure" ? "1" : "0",
        BASH_ENV: fwd(bashEnv), FAKE_OPENER_BIN: fwd(bin), OPENER_LOG: fwd(log),
      } });
      assert.equal(r.code, 0, `${platform}/${mode}: ${r.stderr}`);
      assert.equal(r.stdout, mode === "merge" ? `Squashed and merged pull request\n${MERGE_SHA}\n` : "");
      assert.doesNotMatch(r.stderr, /unwanted-output|unwanted-error/);
      if (mode === "opened" || mode === "failure") {
        assert.ok(fs.existsSync(log), `${platform}/${mode}: ${r.stderr}`);
        assert.deepEqual(fs.readFileSync(log, "utf8").split("\n").slice(0, -1), args);
      } else assert.equal(fs.existsSync(log), false);
      if (mode !== "merge") {
        const lines = r.stderr.trim().split(/\r?\n/);
        assert.equal(lines[1], `Ready to merge: ${PR_URL}`);
        assert.equal(lines.length, mode === "failure" ? 3 : 2);
        if (mode === "failure") assert.equal(lines[2], "Browser opener unavailable or failed; open the PR URL above.");
      }
    }
  }
});

T("--no-approval merges on green checks alone", (t) => {
  const { r, state } = gate(t, [snap()], ["--merge", "--no-approval", "--timeout", "1"]);
  assert.equal(r.code, 0);
  assert.equal(last(r), MERGE_SHA);
  assert.ok(state.merged);
});

T("solo repository merges without approval and completes at merge from shared settings", (t) => {
  const { r, state, events } = gate(t, [snap()], ["--merge", "--timeout", "0"], {}, { requireApproval: false, completion: "merge" });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(state.merged);
  assert.equal(events.at(-1).completion, "merge");
  assert.ok(!events.some(e => /Waiting for an approving review|Approval is stale/.test(e.detail)));
});

T("a PR cannot waive its own approval by changing repository settings", (t) => {
  const ctx = mkCtx(t);
  git(ctx, ctx.dir, "init");
  git(ctx, ctx.dir, "commit", "--allow-empty", "-m", "default approval policy");
  const baseRefOid = git(ctx, ctx.dir, "rev-parse", "HEAD");
  fs.mkdirSync(path.join(ctx.dir, ".koutei"));
  fs.writeFileSync(path.join(ctx.dir, ".koutei", "settings.json"), JSON.stringify({ requireApproval: false }));
  writeState(ctx, { prSequence: [snap({ baseRefOid })], mergeSha: MERGE_SHA });
  const r = sh(ctx, WAIT_PR, [PR_URL, "--merge", "--timeout", "0"], { env: { TICKET: "PAY-412" } });
  assert.equal(r.code, 2, r.stderr);
  assert.equal(readState(ctx).merged, undefined);
  assert.ok(readEvents(ctx, "PAY-412").some(e => /Waiting for an approving review/.test(e.detail)));
});

T("invalid repository settings stop before reading or merging a PR", (t) => {
  for (const settings of [null, [], { requireApproval: "false" }, { completion: "later" }]) {
    const { r, state } = gate(t, [snap({ reviews: [review("a", "APPROVED", HEAD_A)] })], ["--merge", "--timeout", "0"], {}, settings);
    assert.equal(r.code, 64, r.stderr);
    assert.equal(state.calls, undefined);
    assert.equal(state.merged, undefined);
  }
});

T("solo dashboard events never ask for approval, even when an old head was approved", (t) => {
  for (const reviews of [[], [review("a", "APPROVED", OLD)]]) {
    const { r, state, events } = gate(t, [snap({ reviews, statusCheckRollup: [] })], ["--merge", "--timeout", "0"], {}, { requireApproval: false });
    assert.equal(r.code, 2, r.stderr);
    assert.equal(state.merged, undefined);
    const [ticket] = fold(events);
    assert.equal(ticket.stages.merge.data.review, "not_required");
    assert.ok(!events.some(e => /Waiting for an approving review|Approval is stale/.test(e.detail)));
  }
});

T("solo repositories preserve every other merge gate", (t) => {
  for (const [sequence, code, detail] of [
    [[snap({ reviews: [review("a", "APPROVED", OLD), review("b", "CHANGES_REQUESTED", HEAD_A)] })], 1, /requested changes/],
    [[snap({ isDraft: true })], 2, /draft/],
    [[snap({ mergeable: "CONFLICTING" })], 1, /conflict/],
    [[snap({ statusCheckRollup: [check("build", "COMPLETED", "FAILURE")] })], 1, /check failed/],
    [[snap({ statusCheckRollup: [] })], 2, /timed out/],
    [[snap(), snap({ headRefOid: HEAD_B })], 1, /head changed/],
  ]) {
    const { r, state, events } = gate(t, sequence, ["--merge", "--timeout", "0"], {}, { requireApproval: false });
    assert.equal(r.code, code, r.stderr);
    assert.equal(state.merged, undefined);
    assert.ok(events.some(e => detail.test(e.detail)), JSON.stringify(events));
    if (code === 1 && /requested changes/.test(events.at(-1).detail)) assert.equal(events.at(-1).data.review, "changes");
  }
});

T("default repositories still require approval with no settings or an explicit true", (t) => {
  for (const settings of [undefined, {}, { requireApproval: true }]) {
    const { r, state, events } = gate(t, [snap()], ["--merge", "--timeout", "0"], {}, settings);
    assert.equal(r.code, 2, r.stderr);
    assert.equal(state.merged, undefined);
    assert.ok(events.some(e => /Waiting for an approving review/.test(e.detail)));
  }
  const { r, state } = gate(t, [snap()], ["--merge", "--no-approval", "--timeout", "0"], {}, { requireApproval: true });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(state.merged);
});

T("completion settings resolve from the repo root with legacy fallback and an environment override", (t) => {
  const ctx = mkCtx(t);
  git(ctx, ctx.dir, "init");
  const nested = path.join(ctx.dir, "nested");
  fs.mkdirSync(nested);
  fs.writeFileSync(path.join(ctx.dir, "AGENTS.md"), "Completion: merge\n");
  const completion = (env = {}) => sh(ctx, `${SCRIPTS}/completion.sh`, [], { cwd: nested, env });
  assert.equal(completion().stdout.trim(), "merge");
  fs.mkdirSync(path.join(ctx.dir, ".koutei"));
  const file = path.join(ctx.dir, ".koutei", "settings.json");
  fs.writeFileSync(file, JSON.stringify({ completion: "staging", requireApproval: false }));
  assert.equal(completion().stdout.trim(), "staging");
  assert.equal(completion({ COMPLETION: "merge" }).stdout.trim(), "merge");
  assert.equal(completion({ COMPLETION: "later" }).code, 64);
  fs.writeFileSync(file, "{broken");
  assert.equal(completion().code, 64);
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

T("merge completion finishes the ticket at merge with no staging gate", (t) => {
  const { r, events } = gate(t, [snap({ state: "MERGED", mergeCommit: { oid: MERGE_SHA } })], undefined, { COMPLETION: "merge" });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(last(r), MERGE_SHA);
  assert.deepEqual(statuses(events, "staging"), []);
  const [ticket] = fold(events);
  assert.equal(ticket.done, true);
  assert.equal(ticket.events.at(-1).completion, "merge");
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
T("spike ticket ends with a linked report and skips PR and review request", (t) => {
  const ctx = mkCtx(t);
  const jr = JSON.parse(issueFixture("ARCH-31").stdout);
  flow(ctx, "ARCH-31", { title: jr.title, type: jr.type, repo: REPO, url: jr.url }, [
    ["classify", "start", "Reading the ticket"], ["classify", "ok", "Typed as spike"],
    ["workspace", "start"], ["workspace", "ok", "Throwaway branch"],
    ["implement", "start"], ["implement", "ok", "Prototype answers the question"],
  ]);
  record(ctx, "ARCH-31", "done", "ok", "Findings delivered", "link=/reports/ARCH-31.html");
  const [tk] = fold(readEvents(ctx, "ARCH-31"));
  assert.equal(tk.type, "spike");
  assert.deepEqual(tk.path, PATHS.spike);
  assert.deepEqual(Object.keys(tk.stages), PATHS.spike);
  assert.equal(tk.done, true);
  assert.equal(tk.stagingUrl, "");
  assert.equal(tk.stages.done.link, "/reports/ARCH-31.html");
  assert.equal(tk.pr, "");
});

T("investigation ticket skips workspace and PR and ends with a report", (t) => {
  const ctx = mkCtx(t);
  const jr = JSON.parse(issueFixture("OPS-58").stdout);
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

T("prerelease --expected-sha releases only the tested default branch head", (t) => {
  const { ctx, clone } = releaseRepo(t);
  const testedSha = readState(ctx).branchSha;
  const r = sh(ctx, PRERELEASE, ["--yes", "--expected-sha", testedSha], { cwd: clone });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readState(ctx).releases[0].target, testedSha);
});

T("prerelease refuses when the default branch moves after CI", (t) => {
  const { ctx, clone } = releaseRepo(t);
  const testedSha = readState(ctx).branchSha;
  const nextSha = commit(ctx, clone, "next.txt", "fix: landed after CI");
  git(ctx, clone, "push", "-q", "origin", "main");
  patchState(ctx, { branchSha: nextSha });
  const r = sh(ctx, PRERELEASE, ["--yes", "--expected-sha", testedSha], { cwd: clone });
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /Refusing: main moved from tested commit .*; rerun CI/);
  assert.equal(readState(ctx).releases, undefined);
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

T("prerelease refuses when a check requires action on the default branch", (t) => {
  const { ctx, clone } = releaseRepo(t, { checks: [[run("deploy", "completed", "action_required")]] });
  const r = sh(ctx, PRERELEASE, ["--yes"], { cwd: clone });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Refusing: failed checks on main@\w+: deploy/);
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

function notifySendStub(ctx) {
  const bin = path.join(ctx.dir, "nsbin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "notify-send"), '#!/usr/bin/env bash\necho "$@" > "$OUT"\n', { mode: 0o755 });
  // Keep osascript out of PATH so the Linux branch runs on macOS too.
  const PATH = [bin, ...ctx.env.PATH.split(path.delimiter).filter(d => !fs.existsSync(path.join(d, "osascript")))].join(path.delimiter);
  return { PATH, out: fwd(path.join(ctx.dir, "notify-send.out")) };
}

T("notify uses notify-send on Linux and survives its failure without a desktop session", (t) => {
  const ctx = mkCtx(t);
  const ok = notifySendStub(ctx);
  const r = sh(ctx, NOTIFY, ["hello linux"], { env: { PATH: ok.PATH, OUT: ok.out } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), "hello linux");
  assert.equal(fs.readFileSync(ok.out, "utf8").trim(), "koutei hello linux");
  fs.writeFileSync(path.join(ctx.dir, "nsbin", "notify-send"), "#!/usr/bin/env bash\nexit 1\n", { mode: 0o755 });
  const failed = sh(ctx, NOTIFY, ["still here"], { env: { PATH: ok.PATH } });
  assert.equal(failed.code, 0, failed.stderr);
  assert.equal(failed.stdout.trim(), "still here");
});

T("notify shows a desktop notification and echoes the message when there is no webhook", (t) => {
  const ctx = mkCtx(t);
  const s = stubs(ctx);
  const r = sh(ctx, NOTIFY, ["Ready to test in staging: PAY-412"], { env: { PATH: s.bin + ctx.env.PATH } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), "Ready to test in staging: PAY-412");
  assert.match(fs.readFileSync(`${s.out}.osa`, "utf8"), /Ready to test in staging/);
});

// Chat endpoints (Slack Web API + webhooks) served in-process; scripts must be spawned async to reach it.
async function fakeChat(t, { history = [] } = {}) {
  const port = await freePort();
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d)).on("end", () => {
      const u = new URL(req.url, "http://x");
      seen.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
      res.setHeader("content-type", "application/json");
      if (u.pathname === "/api/conversations.history") return res.end(JSON.stringify({ ok: true, messages: history, has_more: false }));
      if (u.pathname === "/api/chat.postMessage") return res.end(JSON.stringify({ ok: true, ts: "1800000000.000001" }));
      res.end("{}");
    });
  });
  await new Promise((r) => srv.listen(port, "127.0.0.1", r));
  t.after(() => srv.close());
  const url = `http://127.0.0.1:${port}`;
  return { url, seen, slackEnv: { SLACK_API_URL: `${url}/api`, SLACK_BOT_TOKEN: "xoxb-test", SLACK_CHANNEL_ID: "C0REVIEW" } };
}

function runAsync(cmd, args, { env, cwd }) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env, cwd });
    let stdout = "", stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    p.on("error", reject).on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

T("notify posts JSON to the Slack webhook when configured", async (t) => {
  const ctx = mkCtx(t);
  const s = stubs(ctx);
  const chat = await fakeChat(t);
  const msg = 'Review please: "quoted" PAY-412';
  const r = await runAsync(BASH, [NOTIFY, msg], { env: { ...ctx.env, PATH: s.bin + ctx.env.PATH, SLACK_WEBHOOK_URL: `${chat.url}/hooks/T/B/x` }, cwd: ctx.dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), msg);
  assert.deepEqual(chat.seen.map((x) => [x.path, x.body]), [["/hooks/T/B/x", { text: msg }]]);
  assert.equal(fs.existsSync(`${s.out}.osa`), false);
});

T("notify posts an Adaptive Card to a Teams Workflows webhook", async (t) => {
  const ctx = mkCtx(t);
  const s = stubs(ctx);
  const chat = await fakeChat(t);
  const r = await runAsync(BASH, [NOTIFY, "Ready to test in staging: PAY-412"], { env: { ...ctx.env, PATH: s.bin + ctx.env.PATH, TEAMS_WEBHOOK_URL: `${chat.url}/teams` }, cwd: ctx.dir });
  assert.equal(r.code, 0, r.stderr);
  const card = chat.seen[0].body.attachments[0];
  assert.equal(card.contentType, "application/vnd.microsoft.card.adaptive");
  assert.equal(card.content.body[0].text, "Ready to test in staging: PAY-412");
  assert.equal(fs.existsSync(`${s.out}.osa`), false);
});

T("notify falls back to the desktop when the chat provider fails", async (t) => {
  const ctx = mkCtx(t);
  const s = stubs(ctx);
  const r = await runAsync(BASH, [NOTIFY, "hello"], { env: { ...ctx.env, PATH: s.bin + ctx.env.PATH, SLACK_WEBHOOK_URL: "http://127.0.0.1:9/down" }, cwd: ctx.dir });
  assert.equal(r.code, 0, r.stderr);
  assert.match(fs.readFileSync(`${s.out}.osa`, "utf8"), /hello/);
});

T("notify just echoes the message where no notifier exists", (t) => {
  const ctx = mkCtx(t);
  const probe = spawnSync(BASH, ["-c", "command -v osascript || command -v notify-send"], { env: ctx.env });
  if (probe.status === 0) return t.skip("a desktop notifier exists on this machine; covered by the stubbed tests");
  const r = sh(ctx, NOTIFY, ["hello"]);
  assert.equal(r.code, 0);
  assert.equal(r.stdout.trim(), "hello");
});

// 10. UI smoke
// Delegates to the canonical browser runner; the dedicated browser CI lane fails when Chromium is missing, this only skips.
const hasContent = (f) => fs.existsSync(f) && fs.statSync(f).size > 0;
const browserMissing = await chromiumUnavailable();
const UI_SKIP =
  SERVER_SKIP ||
  (!hasContent(path.join(ROOT, "dashboard", "index.html")) || !hasContent(path.join(ROOT, "dashboard", "app.js"))
    ? "dashboard/index.html or app.js is empty"
    : browserMissing || false);

test("dashboard renders and sidebar backdrop preserves dismissal and focus", { skip: UI_SKIP, timeout: 120000 }, async () => {
  const r = await runAsync(process.execPath, [path.join(ROOT, "scripts", "test-browser.mjs"), "ui"], { cwd: ROOT });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok ui\/sidebar\.browser\.js: PASS: dark backdrop/);
  assert.match(r.stdout, /ok ui\/session-ui\.js: .*legacy records passed/);
});

// 11. Review duty
const DUTY = path.join(ROOT, "skills", "review-duty", "scripts", "review-duty.mjs");
const SLACK_ME = "U0ME";
const PATCH = "@@ -1,2 +1,3 @@\n a\n+b\n c";
const finding = (severity, line, problem = `${severity} problem`, p = "src/util.js") => ({ severity, path: p, line, source: "codex", problem, fix: `fix ${severity}` });
const CLEAN = JSON.stringify({ verdict: "pass", notes: "", findings: [] });

// One origin with a refs/pull/<n>/head commit per PR, and fake gh state describing those PRs.
function prRepo(ctx, prs) {
  const { origin, clone } = makeRepo(ctx);
  const state = { me: "kryoware", cloneUrl: fwd(origin), cloneDir: clone, searchItems: [], prs: {} };
  for (const p of prs) {
    const file = p.file || "src/util.js";
    git(ctx, clone, "checkout", "-q", "-b", `pr${p.n}`, "main");
    const head = commit(ctx, clone, file, `feat: change ${p.n}`);
    git(ctx, clone, "push", "-q", "origin", `HEAD:refs/pull/${p.n}/head`);
    const url = `https://github.com/${REPO}/pull/${p.n}`;
    state.prs[p.n] = {
      number: p.n, title: `Change ${p.n}`, url, state: "OPEN", isDraft: false, author: { login: "alice" }, headRefOid: head,
      baseRefName: "main", additions: 3, deletions: 1, changedFiles: 1, statusCheckRollup: GREEN, files: [{ filename: file, patch: PATCH }], ...p.pr,
    };
    if (p.requested !== false) state.searchItems.push(url);
  }
  git(ctx, clone, "checkout", "-q", "main");
  writeState(ctx, state);
  return state;
}

function duty(ctx, env = {}, args = []) {
  return runAsync(process.execPath, [DUTY, ...args], {
    cwd: ctx.dir,
    env: {
      ...ctx.env,
      TTS_GH: JSON.stringify([process.execPath, path.join(FAKES, "gh.mjs")]),
      REVIEW_CMD: JSON.stringify([process.execPath, path.join(FAKES, "reviewer.mjs")]),
      TTS_BASH: BASH,
      CHAT_PROVIDER: "none",
      ...env,
    },
  });
}
const dutyState = (ctx) => JSON.parse(fs.readFileSync(path.join(ctx.home, "review-duty", "state.json"), "utf8"));
const RT = (name, fn) => test(name, { skip: SKIP, timeout: 60000 }, fn);

RT("review duty posts an AI-labelled comment review and replies in the PR Slack thread", async (t) => {
  const ctx = mkCtx(t);
  const st = prRepo(ctx, [{ n: 7, pr: { additions: 120, deletions: 30, changedFiles: 4 } }]);
  const url = st.prs[7].url;
  const chat = await fakeChat(t, { history: [
    { ts: "1700000000.000200", text: "lunch?" },
    { ts: "1700000000.000100", text: `Review please: Change 7\n<${url}|${url}> · PAY-412` },
  ] });
  const review = { verdict: "fix", notes: "", findings: [finding("P3", 40, "minor: ping @everyone <!channel>"), finding("P2", 2, "null deref when list is empty")] };
  const env = { ...chat.slackEnv, CHAT_PROVIDER: "", SLACK_USER_ID: SLACK_ME, FAKE_REVIEW: JSON.stringify(review) };
  const r = await duty(ctx, env);
  assert.equal(r.code, 0, r.stderr);

  const head = st.prs[7].headRefOid;
  const reviewed = JSON.parse(fs.readFileSync(path.join(ctx.home, "review-duty", "runs", `acme__app-7-${head.slice(0, 7)}`, "reviewed.json"), "utf8"));
  assert.deepEqual([reviewed.head, reviewed.base, reviewed.p3], [head, "main", "1"], "reviewer ran on the PR head with P3 enabled");

  const s = readState(ctx);
  assert.equal(s.postedReviews.length, 1);
  const posted = s.postedReviews[0];
  assert.equal(posted.event, "COMMENT");
  assert.equal(posted.commit_id, head);
  assert.match(posted.body, /^> \[!NOTE\]\n> \*\*AI-generated review\.\*\* Posted automatically on behalf of @kryoware by an LLM \(`fake-model-1`/);
  assert.match(posted.body, /This is not an approval\. @kryoware gives the final approval\./);
  assert.ok(posted.body.indexOf("| 1 | P2 |") < posted.body.indexOf("| 2 | P3 |"), "findings sorted by priority");
  assert.match(posted.body, /outside the diff[\s\S]*#### P3 `src\/util\.js:40`/);
  assert.ok(posted.body.includes("@​everyone") && !/@everyone/.test(posted.body), "LLM text cannot @-mention");
  assert.match(posted.body, /150 changed lines \(trivial limit 50\)/);
  assert.deepEqual(posted.comments.map((c) => [c.path, c.line, c.side]), [["src/util.js", 2, "RIGHT"]]);
  assert.match(posted.comments[0].body, /^\*\*\[P2\]\*\* null deref[\s\S]*AI-generated comment \(`fake-model-1`\) posted on behalf of @kryoware/);

  const msg = chat.seen.find((x) => x.path === "/api/chat.postMessage");
  assert.equal(msg.auth, "Bearer xoxb-test");
  assert.equal(msg.body.channel, "C0REVIEW");
  assert.equal(msg.body.thread_ts, "1700000000.000100", "replied in the thread that linked the PR");
  assert.match(msg.body.text, /^\*\[AI review\]\* <https:\/\/github\.com\/acme\/app\/pull\/7\|Change 7 \(#7\)>/);
  assert.match(msg.body.text, /Not a human review/);
  assert.match(msg.body.text, /Not approved\. Final approval: please check with <@U0ME>\./);
  assert.ok(msg.body.text.indexOf("*P2*") < msg.body.text.indexOf("*P3*"));
  assert.ok(msg.body.text.includes("&lt;!channel&gt;") && !msg.body.text.includes("<!channel>"), "Slack text is escaped");
  assert.equal(dutyState(ctx).prs["acme/app#7"].status, "posted");
  assert.equal(dutyState(ctx).prs["acme/app#7"].review, null, "terminal findings are released");
  assert.deepEqual(dutyState(ctx).prs["acme/app#7"].files, [], "terminal patches are released");
  const stateFile = path.join(ctx.home, "review-duty", "state.json");
  const savedAt = fs.statSync(stateFile).mtimeMs;

  const again = await duty(ctx, env);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(readState(ctx).postedReviews.length, 1, "same head is never reviewed twice");
  assert.equal(fs.statSync(stateFile).mtimeMs, savedAt, "an unchanged pass does not rewrite review state");
});

RT("review duty clones without checkout and reads the model from a large codex log", async (t) => {
  const ctx = mkCtx(t);
  prRepo(ctx, [{ n: 9 }]);
  const ghLog = path.join(ctx.dir, "gh-args.log");
  const ghWrap = path.join(ctx.dir, "gh-wrap.mjs");
  fs.writeFileSync(ghWrap, [
    `import fs from "node:fs";`,
    `import { spawnSync } from "node:child_process";`,
    `const a = process.argv.slice(2);`,
    `if (a[0] === "repo" && a[1] === "clone") fs.appendFileSync(${JSON.stringify(ghLog)}, JSON.stringify(a) + "\\n");`,
    `process.exit(spawnSync(process.execPath, [${JSON.stringify(path.join(FAKES, "gh.mjs"))}, ...a], { stdio: "inherit" }).status);`,
  ].join("\n"));
  const bigReviewer = path.join(ctx.dir, "big-reviewer.mjs");
  fs.writeFileSync(bigReviewer, [
    `import fs from "node:fs";`,
    `import path from "node:path";`,
    `import { spawnSync } from "node:child_process";`,
    `const r = spawnSync(process.execPath, [${JSON.stringify(path.join(FAKES, "reviewer.mjs"))}, ...process.argv.slice(2)], { stdio: "inherit" });`,
    `const pad = "noise line that is not the header\\n".repeat(3000);`,
    `fs.writeFileSync(path.join(process.argv[3], "codex.log"), pad + "model: big-model-9\\nsandbox: read-only\\n" + "model: late-model\\n".repeat(500000));`,
    `process.exit(r.status);`,
  ].join("\n"));
  const r = await duty(ctx, {
    TTS_GH: JSON.stringify([process.execPath, ghWrap]),
    REVIEW_CMD: JSON.stringify([process.execPath, bigReviewer]),
    REVIEW_MODEL: "env-model",
  });
  assert.equal(r.code, 0, r.stderr);
  const clones = fs.readFileSync(ghLog, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(clones.length, 1);
  assert.deepEqual(clones[0].slice(-3), ["--", "-q", "--no-checkout"]);
  const [posted] = readState(ctx).postedReviews;
  assert.match(posted.body, /LLM \(`big-model-9`/, "first model header wins in a multi-MB log");
});

RT("review duty falls back to REVIEW_MODEL when the codex log has no model header", async (t) => {
  const ctx = mkCtx(t);
  prRepo(ctx, [{ n: 9 }]);
  const noModel = path.join(ctx.dir, "no-model-reviewer.mjs");
  fs.writeFileSync(noModel, [
    `import fs from "node:fs";`,
    `import path from "node:path";`,
    `import { spawnSync } from "node:child_process";`,
    `const r = spawnSync(process.execPath, [${JSON.stringify(path.join(FAKES, "reviewer.mjs"))}, ...process.argv.slice(2)], { stdio: "inherit" });`,
    `fs.writeFileSync(path.join(process.argv[3], "codex.log"), "no header here\\n".repeat(5000));`,
    `process.exit(r.status);`,
  ].join("\n"));
  const r = await duty(ctx, { REVIEW_CMD: JSON.stringify([process.execPath, noModel]), REVIEW_MODEL: "env-model" });
  assert.equal(r.code, 0, r.stderr);
  assert.match(readState(ctx).postedReviews[0].body, /LLM \(`env-model`/);
});

RT("review duty stops before any write when stopped while the model log is read", async (t) => {
  const ctx = mkCtx(t);
  const st = prRepo(ctx, [{ n: 7 }]);
  const dir = path.join(ctx.home, "review-duty");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify({ prs: { "acme/app#7": { url: st.prs[7].url, status: "approved", sha: "0".repeat(40), reviewId: 55 } } }));
  const stopAtLog = path.join(ctx.dir, "stop-at-log.mjs");
  fs.writeFileSync(stopAtLog, [
    `import fs from "node:fs";`,
    `const open = fs.createReadStream;`,
    `fs.createReadStream = (file, ...rest) => { if (String(file).endsWith("codex.log")) process.emit("SIGTERM"); return open(file, ...rest); };`,
  ].join("\n"));
  const chat = await fakeChat(t);
  const env = { ...chat.slackEnv, CHAT_PROVIDER: "slack", SLACK_USER_ID: SLACK_ME, FAKE_REVIEW: JSON.stringify({ verdict: "fix", notes: "", findings: [finding("P2", 2)] }) };

  const stopped = await duty(ctx, { ...env, NODE_OPTIONS: `--import=${pathToFileURL(stopAtLog).href}` });
  assert.equal(stopped.code, 1, stopped.stderr);
  assert.match(stopped.stderr, /Review duty stopped: SIGTERM/);
  const s = readState(ctx);
  assert.equal(s.postedReviews, undefined, "no GitHub review");
  assert.equal(s.dismissed, undefined, "earlier approval not dismissed");
  assert.equal(chat.seen.some((x) => x.path === "/api/chat.postMessage"), false, "no chat report");
  assert.equal(fs.existsSync(path.join(dir, "lock")), false, "lock released");
  const pending = dutyState(ctx).prs["acme/app#7"];
  assert.deepEqual([pending.status, pending.sha, pending.review, pending.supersededApproval, pending.attempts], ["queued", st.prs[7].headRefOid, null, 55, 0], "stop is not a failed attempt");

  const again = await duty(ctx, env);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(readState(ctx).postedReviews.length, 1, "next pass reviews normally");
  assert.deepEqual(readState(ctx).dismissed.map((x) => x.review), [55]);
  assert.ok(chat.seen.some((x) => x.path === "/api/chat.postMessage"));
});

RT("review duty auto-approves a trivial clean PR with green CI, bound to the reviewed commit", async (t) => {
  const ctx = mkCtx(t);
  const st = prRepo(ctx, [{ n: 8 }]);
  const r = await duty(ctx, { FAKE_REVIEW: JSON.stringify({ verdict: "pass", notes: "", findings: [finding("P3", 2, "consider a test")] }) });
  assert.equal(r.code, 0, r.stderr);
  const [posted] = readState(ctx).postedReviews;
  assert.equal(posted.event, "APPROVE");
  assert.equal(posted.commit_id, st.prs[8].headRefOid);
  assert.match(posted.body, /AI-generated review[\s\S]*Approved automatically: the change is trivial, no blockers were found and CI is green\./);
  assert.equal(posted.comments.length, 1, "P3 notes still ride along");
  assert.equal(dutyState(ctx).prs["acme/app#8"].status, "approved");
});

RT("review duty never approves with P1/P2 findings, sensitive paths, failing CI or auto-approve off", async (t) => {
  const ctx = mkCtx(t);
  prRepo(ctx, [{ n: 11 }, { n: 12, file: ".github/workflows/ci.yml" }, { n: 13, pr: { statusCheckRollup: [check("build", "COMPLETED", "FAILURE")] } },
    ...[".koutei/settings.json", "pyproject.toml", "requirements.txt", "Cargo.toml", "build.gradle.kts"].map((file, i) => ({ n: 30 + i, file }))]);
  // The fake reviewer returns one review per run, so PR 11 (with a P2) runs on its own first.
  let r = await duty(ctx, { FAKE_REVIEW: JSON.stringify({ verdict: "fix", notes: "", findings: [finding("P2", 2)] }) }, ["--pr", `https://github.com/${REPO}/pull/11`]);
  assert.equal(r.code, 0, r.stderr);
  r = await duty(ctx, { FAKE_REVIEW: CLEAN });
  assert.equal(r.code, 0, r.stderr);
  const byPr = Object.fromEntries(readState(ctx).postedReviews.map((x) => [x.pr, x]));
  assert.deepEqual([byPr[11].event, byPr[12].event, byPr[13].event], ["COMMENT", "COMMENT", "COMMENT"]);
  assert.match(byPr[11].body, /1 P1\/P2 finding\(s\)/);
  assert.match(byPr[12].body, /touches sensitive paths: \.github\/workflows\/ci\.yml/);
  assert.match(byPr[13].body, /CI is failing/);
  for (const n of [30, 31, 32, 33, 34]) {
    assert.equal(byPr[n].event, "COMMENT", `${n} changes configuration and must not be auto-approved`);
    assert.match(byPr[n].body, /touches sensitive paths/);
  }

  const off = mkCtx(t);
  prRepo(off, [{ n: 14 }]);
  r = await duty(off, { FAKE_REVIEW: CLEAN, AUTO_APPROVE: "0" });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readState(off).postedReviews[0].event, "COMMENT");
});

RT("review duty waits for pending CI on a trivial PR, then approves once it is green", async (t) => {
  const ctx = mkCtx(t);
  prRepo(ctx, [{ n: 9, pr: { statusCheckRollup: [check("build", "IN_PROGRESS")] } }]);
  let r = await duty(ctx, { FAKE_REVIEW: CLEAN });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readState(ctx).postedReviews, undefined, "nothing posted while CI runs");
  assert.equal(dutyState(ctx).prs["acme/app#9"].status, "await-ci");

  const s = readState(ctx);
  s.prs[9].statusCheckRollup = GREEN;
  s.searchItems = [];
  writeState(ctx, s);
  // A failing reviewer proves the stored review is reused rather than re-run.
  r = await duty(ctx, { FAKE_REVIEW_EXIT: "2" });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(readState(ctx).postedReviews.map((x) => x.event), ["APPROVE"]);
});

RT("review duty does not approve on an all-skipped or all-neutral CI rollup", async (t) => {
  const ctx = mkCtx(t);
  prRepo(ctx, [{ n: 26, pr: { statusCheckRollup: [check("build", "COMPLETED", "SKIPPED")] } },
    { n: 27, pr: { statusCheckRollup: [check("lint", "COMPLETED", "NEUTRAL")] } }]);
  const r = await duty(ctx, { FAKE_REVIEW: CLEAN, REVIEW_CI_WAIT_MIN: "0" });
  assert.equal(r.code, 0, r.stderr);
  const posted = Object.fromEntries(readState(ctx).postedReviews.map((x) => [x.pr, x]));
  assert.equal(posted[26].event, "COMMENT");
  assert.equal(posted[27].event, "COMMENT");
});

RT("review duty does not approve when the head moves after the review", async (t) => {
  const ctx = mkCtx(t);
  const st = prRepo(ctx, [{ n: 10 }]);
  Object.assign(st.prs[10], { movedHead: "f".repeat(40), movesAfterViews: 1 });
  writeState(ctx, st);
  const r = await duty(ctx, { FAKE_REVIEW: CLEAN });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readState(ctx).postedReviews, undefined);
  assert.equal(dutyState(ctx).prs["acme/app#10"].review, null, "stale review dropped for a fresh one");
});

RT("review duty posts nothing when a reviewer fails, and gives up after three attempts", async (t) => {
  const ctx = mkCtx(t);
  const s = stubs(ctx);
  prRepo(ctx, [{ n: 15 }]);
  for (let i = 1; i <= 3; i++) {
    const r = await duty(ctx, { FAKE_REVIEW_EXIT: "2", PATH: s.bin + ctx.env.PATH });
    assert.equal(r.code, 1);
    assert.match(r.stderr, new RegExp(`review incomplete \\(exit 2\\).*attempt ${i}/3`));
  }
  assert.equal(readState(ctx).postedReviews, undefined);
  assert.equal(dutyState(ctx).prs["acme/app#15"].status, "failed");
  assert.match(fs.readFileSync(`${s.out}.osa`, "utf8"), /Review duty gave up on https:\/\/github\.com\/acme\/app\/pull\/15/);
});

RT("review duty removes cached reviewer output before a rerun", async (t) => {
  const ctx = mkCtx(t);
  const st = prRepo(ctx, [{ n: 28 }]);
  const url = st.prs[28].url;
  let r = await duty(ctx, { FAKE_REVIEW: CLEAN });
  assert.equal(r.code, 0, r.stderr);
  const state = dutyState(ctx);
  const entry = state.prs["acme/app#28"];
  entry.review = null;
  entry.status = "queued";
  fs.writeFileSync(path.join(ctx.home, "review-duty", "state.json"), JSON.stringify(state));

  r = await duty(ctx, { FAKE_REVIEW_EXIT: "2" }, ["--pr", url]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /review incomplete \(exit 2\)/);
  assert.equal(readState(ctx).postedReviews.length, 1, "failed rerun cannot post the cached approval");
  assert.equal(dutyState(ctx).prs["acme/app#28"].review, null);
});

RT("review duty treats a Slack message that tags me as a review request", async (t) => {
  const ctx = mkCtx(t);
  const st = prRepo(ctx, [{ n: 16, requested: false, pr: { additions: 200 } }]);
  const chat = await fakeChat(t, { history: [{ ts: "1700000000.000300", text: `<@${SLACK_ME}> can you look at <${st.prs[16].url}>?` }] });
  const r = await duty(ctx, { ...chat.slackEnv, SLACK_USER_ID: SLACK_ME, CHAT_PROVIDER: "slack", FAKE_REVIEW: CLEAN });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readState(ctx).postedReviews[0].pr, 16);
  assert.equal(chat.seen.find((x) => x.path === "/api/chat.postMessage").body.thread_ts, "1700000000.000300");
  assert.equal(dutyState(ctx).slackOldest, "1700000000.000300");
});

RT("review duty moves inline comments into the body when GitHub rejects them", async (t) => {
  const ctx = mkCtx(t);
  const st = prRepo(ctx, [{ n: 17, pr: { additions: 99 } }]);
  st.reject422 = true;
  writeState(ctx, st);
  const r = await duty(ctx, { FAKE_REVIEW: JSON.stringify({ verdict: "fix", notes: "", findings: [finding("P1", 2, "SQL injection")] }) });
  assert.equal(r.code, 0, r.stderr);
  const [posted] = readState(ctx).postedReviews;
  assert.deepEqual(posted.comments, []);
  assert.match(posted.body, /#### P1 `src\/util\.js:2`\nSQL injection/);
});

RT("review duty skips drafts and my own PRs, and --dry-run posts nothing", async (t) => {
  const ctx = mkCtx(t);
  prRepo(ctx, [{ n: 18, pr: { isDraft: true } }, { n: 19, pr: { author: { login: "kryoware" } } }, { n: 20 }]);
  const r = await duty(ctx, { FAKE_REVIEW: CLEAN }, ["--dry-run"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readState(ctx).postedReviews, undefined);
  assert.match(r.stdout, /GitHub review for https:\/\/github\.com\/acme\/app\/pull\/20[\s\S]*"event": "APPROVE"/);
  assert.doesNotMatch(r.stdout, /pull\/1[89]/);
  assert.equal(fs.existsSync(path.join(ctx.home, "review-duty", "state.json")), false);
});

RT("review duty treats renames out of sensitive paths as sensitive", async (t) => {
  const ctx = mkCtx(t);
  const st = prRepo(ctx, [{ n: 21, file: "docs/notes.txt", pr: { additions: 0, deletions: 0 } }]);
  st.prs[21].files = [{ filename: "docs/notes.txt", previous_filename: ".github/workflows/deploy.yml", status: "renamed" }];
  writeState(ctx, st);
  const r = await duty(ctx, { FAKE_REVIEW: CLEAN });
  assert.equal(r.code, 0, r.stderr);
  const [posted] = readState(ctx).postedReviews;
  assert.equal(posted.event, "COMMENT");
  assert.match(posted.body, /touches sensitive paths: \.github\/workflows\/deploy\.yml/);
});

RT("review duty withdraws its auto-approval when a new head is not trivial", async (t) => {
  const ctx = mkCtx(t);
  const st = prRepo(ctx, [{ n: 22 }]);
  let r = await duty(ctx, { FAKE_REVIEW: CLEAN });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readState(ctx).postedReviews[0].event, "APPROVE");

  git(ctx, st.cloneDir, "checkout", "-q", "pr22");
  const head = commit(ctx, st.cloneDir, "src/big.js", "feat: much bigger");
  git(ctx, st.cloneDir, "push", "-q", "origin", "HEAD:refs/pull/22/head");
  const s = readState(ctx);
  Object.assign(s.prs[22], { headRefOid: head, additions: 400 });
  writeState(ctx, s);
  r = await duty(ctx, { FAKE_REVIEW: CLEAN });
  assert.equal(r.code, 0, r.stderr);
  const after = readState(ctx);
  assert.deepEqual(after.postedReviews.map((x) => [x.event, x.commit_id]), [["APPROVE", st.prs[22].headRefOid], ["COMMENT", head]]);
  assert.equal(after.dismissed.length, 1);
  assert.equal(after.dismissed[0].review, 1, "the earlier approval is dismissed");
  assert.match(after.dismissed[0].fields.message, /AI auto-approval withdrawn/);
});

RT("review duty retries a failed review on a new head without using cached verdict or files", async (t) => {
  const ctx = mkCtx(t);
  const st = prRepo(ctx, [{ n: 24 }]);
  const oldHead = st.prs[24].headRefOid;
  let r = await duty(ctx, { FAKE_REVIEW: JSON.stringify({ verdict: "fix", notes: "old", findings: [finding("P2", 2, "old finding")] }) });
  assert.equal(r.code, 0, r.stderr);

  git(ctx, st.cloneDir, "checkout", "-q", "pr24");
  const head = commit(ctx, st.cloneDir, "src/big.js", "feat: much bigger");
  git(ctx, st.cloneDir, "push", "-q", "origin", "HEAD:refs/pull/24/head");
  const s = readState(ctx);
  Object.assign(s.prs[24], { headRefOid: head, additions: 400 });
  writeState(ctx, s);
  r = await duty(ctx, { FAKE_REVIEW_EXIT: "2" });
  assert.equal(r.code, 1);
  assert.equal(dutyState(ctx).prs["acme/app#24"].review, null);
  assert.deepEqual(dutyState(ctx).prs["acme/app#24"].files, []);

  r = await duty(ctx, { FAKE_REVIEW: CLEAN });
  assert.equal(r.code, 0, r.stderr);
  const after = readState(ctx);
  assert.deepEqual(after.postedReviews.map((x) => [x.event, x.commit_id]), [["COMMENT", oldHead], ["COMMENT", head]]);
  assert.doesNotMatch(after.postedReviews[1].body, /old finding|old/);
  assert.ok(fs.existsSync(path.join(ctx.home, "review-duty", "runs", `acme__app-24-${head.slice(0, 7)}`, "reviewed.json")), "reviewer reran on the new head");
});

RT("review duty polls saved autoapprovals after they leave search results", async (t) => {
  const ctx = mkCtx(t);
  const st = prRepo(ctx, [{ n: 25 }]);
  let r = await duty(ctx, { FAKE_REVIEW: CLEAN });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readState(ctx).postedReviews[0].event, "APPROVE");

  git(ctx, st.cloneDir, "checkout", "-q", "pr25");
  const head = commit(ctx, st.cloneDir, "src/big.js", "feat: much bigger");
  git(ctx, st.cloneDir, "push", "-q", "origin", "HEAD:refs/pull/25/head");
  const s = readState(ctx);
  Object.assign(s.prs[25], { headRefOid: head, additions: 400 });
  s.searchItems = [];
  writeState(ctx, s);
  r = await duty(ctx, { FAKE_REVIEW: CLEAN });
  assert.equal(r.code, 0, r.stderr);
  const after = readState(ctx);
  assert.deepEqual(after.postedReviews.map((x) => [x.event, x.commit_id]), [["APPROVE", st.prs[25].headRefOid], ["COMMENT", head]]);
  assert.equal(after.dismissed.length, 1);
  assert.equal(after.dismissed[0].review, 1);
});

RT("review duty ignores Slack links to other hosts or non-PR urls without losing the rest", async (t) => {
  const ctx = mkCtx(t);
  const st = prRepo(ctx, [{ n: 23, requested: false, pr: { additions: 200 } }]);
  const chat = await fakeChat(t, { history: [
    { ts: "1700000000.000500", text: `<@${SLACK_ME}> please <${st.prs[23].url}>` },
    { ts: "1700000000.000400", text: `<@${SLACK_ME}> https://evil.example/acme/app/pull/5 and https://x.com/pull/5` },
  ] });
  const r = await duty(ctx, { ...chat.slackEnv, SLACK_USER_ID: SLACK_ME, CHAT_PROVIDER: "slack", FAKE_REVIEW: CLEAN });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /ignoring Slack request for https:\/\/evil\.example/);
  assert.deepEqual(readState(ctx).postedReviews.map((x) => x.pr), [23]);
  assert.equal(dutyState(ctx).slackOldest, "1700000000.000500");
});

RT("review duty keeps a corrupt state file and releases its lock", async (t) => {
  const ctx = mkCtx(t);
  prRepo(ctx, [{ n: 24 }]);
  const dir = path.join(ctx.home, "review-duty");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "state.json"), "{ not json");
  const r = await duty(ctx, { FAKE_REVIEW: CLEAN });
  assert.equal(r.code, 1);
  assert.equal(fs.readFileSync(path.join(dir, "state.json"), "utf8"), "{ not json", "not overwritten");
  assert.equal(fs.existsSync(path.join(dir, "lock")), false, "lock released");
  assert.equal(readState(ctx).postedReviews, undefined);
});
