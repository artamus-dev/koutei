#!/usr/bin/env node
// Review duty: find PRs that want my review (a GitHub review request, or a Slack message in the review
// channel that tags me), review them with crossreview.sh, post an AI-labelled GitHub review, and report
// back in the PR's Slack thread. Approves only when a deterministic gate (size, paths, CI, reviewed head)
// also passes. The LLM verdict is one input to that gate and is not injection-proof: a PR could steer the
// model to report nothing, so the gate caps what such a PR can be (small, no sensitive or agent-rule files).
// Usage: review-duty.mjs [--pr <url>] [--dry-run]     (one pass; schedule it with launchd or cron)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as chat from "../../ticket/scripts/chat.mjs";
import { runChild } from "../../ticket/scripts/process.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const DIR = path.join(env.KOUTEI_HOME || path.join(os.homedir(), ".koutei"), "review-duty");
const GH = env.TTS_GH ? JSON.parse(env.TTS_GH) : ["gh"];
const BASH = env.TTS_BASH || "bash";
const num = (k, d) => (env[k] ? Number(env[k]) : d);
const CFG = {
  query: env.REVIEW_QUERY || "is:pr is:open archived:false user-review-requested:@me",
  autoApprove: env.AUTO_APPROVE !== "0",
  maxLines: num("TRIVIAL_MAX_LINES", 50),
  maxFiles: num("TRIVIAL_MAX_FILES", 5),
  sensitive: new RegExp(
    env.SENSITIVE_PATHS ||
      // Agent/reviewer rule files are here because the reviewers read them from the PR checkout.
      String.raw`(^|/)(\.github/|\.circleci/|Jenkinsfile|Dockerfile|docker-compose|CODEOWNERS|\.env|\.npmrc|\.gitmodules|Makefile|package\.json$|pyproject\.toml$|requirements\.txt$|Cargo\.toml$|build\.gradle\.kts$|\.koutei/settings\.json$|scripts/|AGENTS\.md$|CLAUDE\.md$|\.coderabbit|\.ocr|\.claude/|\.codex/)|\.(lock|lockb|sql|tf|pem|key|sh)$|package-lock\.json$|pnpm-lock\.yaml$|go\.(mod|sum)$|migrations?/|auth|security|secret|crypto|permission|payment|billing`,
    "i",
  ),
  ciWaitMin: num("REVIEW_CI_WAIT_MIN", 120),
  // Slack mentions may only point at these hosts (and repos, when REVIEW_REPOS is set).
  hosts: (env.REVIEW_HOSTS || "github.com").split(",").map((h) => h.trim().toLowerCase()),
  repos: env.REVIEW_REPOS ? new RegExp(env.REVIEW_REPOS, "i") : null,
  maxAttempts: 3,
};
const DONE = new Set(["posted", "approved", "failed", "closed", "own"]);
const RANK = { P1: 0, P2: 1, P3: 2 };
const controller = new AbortController();

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 << 20, ...opts });
  if (r.error) throw r.error;
  return r;
}
function gh(args, input) {
  const r = run(GH[0], [...GH.slice(1), ...args], { input });
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 2).join(" ")}: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout;
}
const ghLines = (args) => gh(args).split(/\r?\n/).filter(Boolean);
function git(cwd, ...args) {
  const r = run("git", ["-C", cwd, ...args]);
  if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr.trim()}`);
  return r.stdout.trim();
}
const log = (...a) => console.error("[review-duty]", ...a);

function parseUrl(url) {
  const m = String(url).match(/^https:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/(\d+)/);
  if (!m) throw new Error(`not a PR url: ${url}`);
  return { repo: m[1], n: Number(m[2]), url: m[0] };
}

const FIELDS = "number,title,url,state,isDraft,author,headRefOid,baseRefName,additions,deletions,changedFiles,statusCheckRollup";
const prView = (url) => JSON.parse(gh(["pr", "view", url, "--json", FIELDS]));

export function ciState(rollup) {
  if (!rollup?.length) return "none";
  const v = rollup.map((c) => String(c.conclusion || c.state || c.status || "").toUpperCase());
  if (v.some((x) => /FAILURE|ERROR|CANCELLED|TIMED_OUT|ACTION_REQUIRED|STARTUP_FAILURE/.test(x))) return "failed";
  return v.some((x) => /SUCCESS/.test(x)) && v.every((x) => /SUCCESS|NEUTRAL|SKIPPED/.test(x)) ? "green" : "pending";
}

// Right-side line numbers a review comment may target: added and context lines of each hunk.
export function rightLines(patch = "") {
  const lines = new Set();
  let n = 0;
  for (const l of patch.split("\n")) {
    const m = l.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
    if (m) n = Number(m[1]);
    else if (n && !l.startsWith("-") && !l.startsWith("\\")) lines.add(n++);
  }
  return lines;
}

// Every reason this PR is not trivially safe. Empty means it may be auto-approved once CI is green.
export function blockersFor(pr, review, files, cfg = CFG) {
  const out = [];
  const lines = pr.additions + pr.deletions;
  if (lines > cfg.maxLines) out.push(`${lines} changed lines (trivial limit ${cfg.maxLines})`);
  if (pr.changedFiles > cfg.maxFiles) out.push(`${pr.changedFiles} files (trivial limit ${cfg.maxFiles})`);
  // A rename counts under both names, so moving a workflow file out of .github/ is still sensitive.
  const hot = [...new Set(files.flatMap((f) => [f.filename, f.previous_filename]).filter((p) => p && cfg.sensitive.test(p)))];
  if (hot.length) out.push(`touches sensitive paths: ${hot.join(", ")}`);
  const serious = review.findings.filter((f) => f.severity !== "P3").length;
  if (serious) out.push(`${serious} P1/P2 finding(s)`);
  else if (review.verdict !== "pass") out.push("review verdict is not pass");
  return out;
}

const counts = (findings) => ["P1", "P2", "P3"].map((s) => `${s} ${findings.filter((f) => f.severity === s).length}`).join(" · ");
const sorted = (findings) => [...findings].sort((a, b) => (RANK[a.severity] ?? 0) - (RANK[b.severity] ?? 0));
// LLM text is untrusted: stop it from @-mentioning people or breaking table cells.
const scrub = (s) => String(s ?? "").replace(/@(?=[\w-])/g, "@​").replace(/\r/g, "");
const cell = (s) => scrub(s).replace(/\|/g, "\\|").replace(/\n+/g, " ");
const short = (sha) => sha.slice(0, 7);

function reviewBody({ me, model, sha, review, event, blockers, inline, ci }) {
  const approve = event === "APPROVE";
  const out = [
    "> [!NOTE]",
    `> **AI-generated review.** Posted automatically on behalf of @${me} by an LLM (\`${model}\`, with OpenCodeReview and CodeRabbit). It can be wrong.`,
    approve
      ? `> Approved automatically: the change is trivial, no blockers were found and CI is green. @${me} may still follow up.`
      : `> This is not an approval. @${me} gives the final approval.`,
    "",
    `**Reviewed commit:** \`${short(sha)}\` · **CI:** ${ci} · **Findings:** ${counts(review.findings)}`,
  ];
  const all = sorted(review.findings);
  if (all.length) {
    out.push("", "### Findings by priority", "", "| # | Severity | Location | Issue |", "|---|---|---|---|");
    all.forEach((f, i) => out.push(`| ${i + 1} | ${f.severity} | \`${cell(f.path)}:${f.line}\` | ${cell(f.problem)} |`));
    const rest = all.filter((f) => !inline.includes(f));
    if (rest.length) {
      out.push("", "These lines are outside the diff, so they have no inline comment:");
      for (const f of rest) out.push("", `#### ${f.severity} \`${scrub(f.path)}:${f.line}\``, scrub(f.problem), "", `**Suggested fix:** ${scrub(f.fix)}`);
    }
  } else out.push("", "No findings.");
  if (!approve && blockers.length) {
    out.push("", "<details><summary>Why this was not auto-approved</summary>", "", ...blockers.map((b) => `- ${scrub(b)}`), "", "</details>");
  }
  if (review.notes) out.push("", "<details><summary>Reviewer notes</summary>", "", scrub(review.notes), "", "</details>");
  out.push("", `<sub>Generated by koutei review-duty · model: \`${model}\`</sub>`);
  return out.join("\n");
}

const inlineBody = (f, me, model) =>
  `**[${f.severity}]** ${scrub(f.problem)}\n\n**Suggested fix:** ${scrub(f.fix)}\n\n<sub>AI-generated comment (\`${model}\`) posted on behalf of @${me}; not a human review.</sub>`;

function postReview(repo, n, payload) {
  const send = (p) => JSON.parse(gh(["api", `repos/${repo}/pulls/${n}/reviews`, "--method", "POST", "--input", "-"], JSON.stringify(p)));
  return send(payload);
}

const FMT = {
  slack: { b: (s) => `*${s}*`, code: (s) => `\`${chat.slackEscape(s)}\``, link: chat.slackLink, esc: chat.slackEscape },
  md: { b: (s) => `**${s}**`, code: (s) => `\`${String(s).replace(/`/g, "")}\``, link: (u, l) => `[${String(l).replace(/[[\]]/g, "")}](${u})`, esc: (s) => String(s).replace(/[[\]<>*_`]/g, "\\$&") },
};

export function chatText({ f, pr, me, model, sha, review, event, blockers, ci, reviewUrl }) {
  const lines = [
    `${f.b("[AI review]")} ${f.link(pr.url, `${pr.title} (#${pr.number})`)} by ${f.esc(pr.author?.login || "unknown")} · commit ${f.code(short(sha))}`,
    `Automated review by an LLM (${f.code(model)}, with OpenCodeReview and CodeRabbit) on behalf of ${me}. Not a human review; it can be wrong.`,
    `Status: CI ${ci} · ${counts(review.findings)}`,
    event === "APPROVE"
      ? `Approved automatically: trivial change (${pr.additions + pr.deletions} lines, ${pr.changedFiles} file(s)), no blockers, CI green.`
      : `Not approved. Final approval: please check with ${me}.${blockers.length ? ` Auto-approval blocked by: ${f.esc(blockers.join("; "))}.` : ""}`,
  ];
  const all = sorted(review.findings);
  if (all.length) {
    lines.push(f.b("What to look at, by priority:"));
    all.slice(0, 8).forEach((x, i) => lines.push(`${i + 1}. ${f.b(x.severity)} ${f.code(`${x.path}:${x.line}`)} ${f.esc(x.problem)}`));
    if (all.length > 8) lines.push(`…and ${all.length - 8} more in the GitHub review.`);
  }
  if (reviewUrl) lines.push(`GitHub review: ${f.link(reviewUrl, "open")}`);
  return lines.join("\n");
}

function checkout(repo, n, sha, base) {
  const slug = repo.replace("/", "__");
  const clone = path.join(DIR, "repos", slug);
  if (!fs.existsSync(path.join(clone, ".git"))) gh(["repo", "clone", repo, clone, "--", "-q", "--no-checkout"]);
  git(clone, "fetch", "-q", "origin", `+refs/pull/${n}/head:refs/review/${n}`, base);
  if (git(clone, "rev-parse", `refs/review/${n}`) !== sha) throw new Error("PR head moved while fetching; retrying next pass");
  const wt = path.join(DIR, "worktrees", `${slug}-${n}`);
  if (fs.existsSync(wt)) git(clone, "worktree", "remove", "--force", wt);
  git(clone, "worktree", "prune");
  git(clone, "worktree", "add", "-q", "--detach", wt, sha);
  return { clone, wt };
}

// The model header sits at the top of a log that can be huge: stream it and stop at the first match.
async function logModel(file) {
  const re = /^model:\s*(\S+)/m;
  let tail = "";
  try {
    for await (const chunk of fs.createReadStream(file, { encoding: "utf8", highWaterMark: 16384 })) {
      tail += chunk;
      const m = tail.match(/^model:\s*(\S+)\s/m);
      if (m) return m[1];
      tail = tail.slice(tail.lastIndexOf("\n") + 1).slice(-1024);
    }
  } catch {
    return undefined;
  }
  return tail.match(re)?.[1];
}

// Read-only review of the PR head. Never builds, installs or runs the PR's code.
async function review(repo, n, sha, base) {
  const out = path.join(DIR, "runs", `${repo.replace("/", "__")}-${n}-${short(sha)}`);
  fs.mkdirSync(out, { recursive: true });
  const { clone, wt } = checkout(repo, n, sha, base);
  try {
    const file = path.join(out, "review.json");
    fs.rmSync(file, { force: true });
    const cmd = env.REVIEW_CMD?.trim().startsWith("[") ? JSON.parse(env.REVIEW_CMD) : [BASH, env.REVIEW_CMD || path.join(HERE, "../../ticket/scripts/crossreview.sh")];
    const r = await runChild(cmd[0], [...cmd.slice(1), base, out], { cwd: wt, env: { ...env, CROSSREVIEW_P3: "1", TICKET: "" }, timeout: 45 * 60e3, signal: controller.signal });
    if (![0, 1].includes(r.status) || !fs.existsSync(file)) throw new Error(`review incomplete (exit ${r.status}); logs in ${out}`);
    let result;
    try {
      result = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      throw new Error(`review incomplete (invalid JSON, exit ${r.status}); logs in ${out}`);
    }
    if (!result || !["pass", "fix"].includes(result.verdict) || typeof result.notes !== "string" || !Array.isArray(result.findings) ||
        result.findings.some((f) => !f || !["P1", "P2", "P3"].includes(f.severity) || typeof f.path !== "string" || !Number.isInteger(f.line) ||
          !["ocr", "coderabbit", "codex"].includes(f.source) || typeof f.problem !== "string" || typeof f.fix !== "string")) {
      throw new Error(`review incomplete (invalid output, exit ${r.status}); logs in ${out}`);
    }
    const model = (await logModel(path.join(out, "codex.log"))) || env.REVIEW_MODEL || "unknown model";
    return { result, model };
  } finally {
    try { git(clone, "worktree", "remove", "--force", wt); } catch {}
  }
}

async function report(pr, e, text, dryRun) {
  if (dryRun) return console.log(`--- chat (${chat.provider(env)}) ---\n${text}`);
  if (chat.provider(env) === "none") return;
  try {
    if (e.threadTs && chat.provider(env) === "slack") await chat.post(text, { env, threadTs: e.threadTs });
    else await chat.reply(pr.url, text, env);
  } catch (err) {
    log(`chat reply failed for ${pr.url}: ${err.message}`);
  }
}

async function handle(url, st, me, dryRun) {
  const { repo } = parseUrl(url);
  let pr = prView(url);
  const key = `${repo}#${pr.number}`;
  const e = (st.prs[key] ||= { url: pr.url, status: "queued" });
  if (pr.state !== "OPEN") return void (e.status = "closed");
  if (e.status === "closed") e.status = "queued";
  if (pr.author?.login === me) return void (e.status = "own");
  if (pr.isDraft) return log(`${key} is a draft; waiting`);
  if (e.sha === pr.headRefOid && DONE.has(e.status)) return;

  if (e.sha !== pr.headRefOid || !e.review) {
    if (e.sha !== pr.headRefOid) {
      e.attempts = 0;
      if (e.status === "approved") e.supersededApproval = e.reviewId;
      e.review = null;
      e.files = [];
    }
    e.sha = pr.headRefOid;
    e.status = "queued";
    log(`reviewing ${key} at ${short(e.sha)}`);
    const files = gh(["api", `repos/${repo}/pulls/${pr.number}/files`, "--paginate", "--jq", ".[] | tojson"]).split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    const r = await review(repo, pr.number, e.sha, pr.baseRefName);
    controller.signal.throwIfAborted();
    Object.assign(e, {
      review: r.result, model: r.model, reviewedAt: Date.now(), status: "reviewed",
      files: files.map((x) => ({ filename: x.filename, previous_filename: x.previous_filename, patch: x.patch || "" })),
    });
    // The review can take many minutes; decide on the PR as it is now.
    pr = prView(url);
    if (pr.state !== "OPEN" || pr.isDraft) return log(`${key} closed or went draft during review`);
    if (pr.headRefOid !== e.sha) {
      e.review = null;
      return log(`${key} head moved during review; re-reviewing next pass`);
    }
  }

  const blockers = blockersFor(pr, e.review, e.files);
  const ci = ciState(pr.statusCheckRollup);
  let event = "COMMENT";
  if (!blockers.length && CFG.autoApprove) {
    if (ci === "green") event = "APPROVE";
    else if (ci === "pending" && Date.now() - e.reviewedAt < CFG.ciWaitMin * 60e3) {
      e.status = "await-ci";
      return log(`${key} looks trivial; waiting for CI before deciding`);
    } else blockers.push(ci === "failed" ? "CI is failing" : ci === "none" ? "no CI checks reported" : `CI still pending after ${CFG.ciWaitMin} min`);
  }
  // An approval must cover exactly the reviewed commit.
  if (event === "APPROVE" && prView(url).headRefOid !== e.sha) {
    e.review = null;
    return log(`${key} head moved before approval; re-reviewing next pass`);
  }

  const lineMap = new Map(e.files.map((x) => [x.filename, rightLines(x.patch)]));
  const inline = e.review.findings.filter((f) => lineMap.get(f.path)?.has(f.line));
  const args = { me, model: e.model, sha: e.sha, review: e.review, event, blockers, ci };
  const payload = {
    commit_id: e.sha,
    event,
    body: reviewBody({ ...args, inline }),
    comments: sorted(inline).map((f) => ({ path: f.path, line: f.line, side: "RIGHT", body: inlineBody(f, me, e.model) })),
  };
  let reviewUrl;
  if (dryRun) console.log(`--- GitHub review for ${pr.url} ---\n${JSON.stringify(payload, null, 2)}`);
  else {
    let posted;
    try {
      posted = postReview(repo, pr.number, payload);
    } catch (err) {
      if (!payload.comments.length || !/422|Unprocessable|pull_request_review_thread/i.test(err.message)) throw err;
      log(`inline comments rejected (${err.message}); moving them into the review body`);
      posted = postReview(repo, pr.number, { ...payload, comments: [], body: reviewBody({ ...args, inline: [] }) });
    }
    reviewUrl = posted.html_url;
    e.status = event === "APPROVE" ? "approved" : "posted";
    e.reviewId = posted.id;
    // An earlier auto-approval must not carry over to new code it did not cover.
    if (e.supersededApproval && event !== "APPROVE") {
      try {
        gh(["api", `repos/${repo}/pulls/${pr.number}/reviews/${e.supersededApproval}/dismissals`, "--method", "PUT",
          "-f", `message=AI auto-approval withdrawn: new commit ${short(e.sha)} is not trivial or not clean. Waiting for @${me}.`, "-f", "event=DISMISS"]);
      } catch (err) {
        log(`${key}: could not dismiss the earlier AI approval (${err.message}); dismiss it by hand`);
      }
    }
    delete e.supersededApproval;
  }
  const meChat = chat.provider(env) === "slack" && env.SLACK_USER_ID ? `<@${env.SLACK_USER_ID}>` : `@${me}`;
  const f = chat.provider(env).startsWith("slack") ? FMT.slack : FMT.md;
  await report(pr, e, chatText({ f, pr, ...args, me: meChat, reviewUrl }), dryRun);
}

// Slack messages in the review channel that tag me and link a PR become review requests.
async function slackRequests(st) {
  if (chat.provider(env) !== "slack" || !env.SLACK_USER_ID) return [];
  const msgs = await chat.history(env, st.slackOldest || Date.now() / 1000 - 86400);
  const tag = `<@${env.SLACK_USER_ID}>`;
  const out = [];
  let newest = st.slackOldest;
  for (const m of msgs) {
    if (Number(m.ts) > Number(newest || 0)) newest = m.ts;
    if (!(m.text || "").includes(tag)) continue;
    for (const u of m.text.match(/https:\/\/[^\s|<>]+\/pull\/\d+/g) || []) {
      const p = tryParse(u);
      if (!p || !CFG.hosts.includes(new URL(p.url).host.toLowerCase()) || (CFG.repos && !CFG.repos.test(p.repo))) {
        log(`ignoring Slack request for ${u}: host or repo not allowed (REVIEW_HOSTS, REVIEW_REPOS)`);
        continue;
      }
      out.push({ url: p.url, threadTs: m.ts });
    }
  }
  // Only move the cursor past messages we actually read; a truncated history is re-read next pass.
  if (msgs.complete !== false) st.slackOldest = newest;
  return out;
}

const tryParse = (url) => {
  try {
    return parseUrl(url);
  } catch {
    return null;
  }
};

// The lock holds a token so a pass never deletes a lock another pass took over. It is touched after
// every PR; a lock untouched for longer than one review can take is treated as abandoned.
const LOCK_STALE_MS = 2 * 3600e3;
function lock() {
  fs.mkdirSync(DIR, { recursive: true });
  const l = path.join(DIR, "lock");
  const owner = path.join(l, "owner");
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    fs.mkdirSync(l);
  } catch {
    if (Date.now() - fs.statSync(l).mtimeMs < LOCK_STALE_MS) return null;
    fs.rmSync(l, { recursive: true, force: true });
    fs.mkdirSync(l);
  }
  fs.writeFileSync(owner, token);
  const mine = () => {
    try {
      return fs.readFileSync(owner, "utf8") === token;
    } catch {
      return false;
    }
  };
  return {
    touch: () => mine() && fs.utimesSync(l, new Date(), new Date()),
    release: () => mine() && fs.rmSync(l, { recursive: true, force: true }),
  };
}

async function main(argv) {
  const only = argv.includes("--pr") ? argv[argv.indexOf("--pr") + 1] : null;
  const dryRun = argv.includes("--dry-run");
  const held = lock();
  if (!held) return log("another pass is running");
  const stateFile = path.join(DIR, "state.json");
  let st = { prs: {} };
  let loaded = false;
  let dirty = false;
  const compact = e => {
    if (DONE.has(e.status) && (e.review || e.files?.length)) {
      e.review = null;
      e.files = [];
      dirty = true;
    }
  };
  const save = () => {
    if (dryRun || !loaded || !dirty) return;
    fs.writeFileSync(`${stateFile}.tmp`, JSON.stringify(st, null, 2));
    fs.renameSync(`${stateFile}.tmp`, stateFile);
    dirty = false;
  };
  try {
    if (fs.existsSync(stateFile)) st = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    else dirty = true;
    loaded = true;
    for (const entry of Object.values(st.prs)) compact(entry);
    const me = gh(["api", "user", "--jq", ".login"]).trim();
    const queue = new Map();
    const add = (url, threadTs) => {
      const p = tryParse(url);
      if (!p) return log(`ignoring ${url}: not a PR url`);
      const key = `${p.repo}#${p.n}`;
      if (threadTs && !st.prs[key]?.threadTs) {
        (st.prs[key] ||= { url: p.url, status: "queued" }).threadTs = threadTs;
        dirty = true;
      }
      queue.set(key, p.url);
    };
    if (only) add(only);
    else {
      for (const u of ghLines(["api", `search/issues?q=${encodeURIComponent(CFG.query)}&per_page=50`, "--jq", ".items[].html_url"])) add(u);
      const oldest = st.slackOldest;
      for (const r of await slackRequests(st)) add(r.url, r.threadTs);
      if (st.slackOldest !== oldest) dirty = true;
      for (const e of Object.values(st.prs)) if (!DONE.has(e.status) || e.status === "approved") add(e.url);
    }
    for (const [key, url] of queue) {
      controller.signal.throwIfAborted();
      const before = JSON.stringify(st.prs[key]);
      try {
        await handle(url, st, me, dryRun);
      } catch (err) {
        if (controller.signal.aborted) throw err;
        const e = (st.prs[key] ||= { url, status: "queued" });
        e.attempts = (e.attempts || 0) + 1;
        log(`${key}: ${err.message} (attempt ${e.attempts}/${CFG.maxAttempts})`);
        if (e.attempts >= CFG.maxAttempts && !DONE.has(e.status)) {
          e.status = "failed";
          // Private to me: a failed review is not news for the review channel.
          try {
            run(BASH, [path.join(HERE, "../../ticket/scripts/notify.sh"), `Review duty gave up on ${url}: ${err.message}`], { env: { ...env, CHAT_PROVIDER: "none" } });
          } catch {}
        }
        process.exitCode = 1;
      } finally {
        if (st.prs[key]) compact(st.prs[key]);
        if (JSON.stringify(st.prs[key]) !== before) dirty = true;
      }
      save();
      held.touch();
    }
  } finally {
    save();
    held.release();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => controller.abort(new Error(`Review duty stopped: ${signal}`)));
  main(process.argv.slice(2)).catch((err) => {
    log(err.message);
    process.exitCode = 1;
  });
}
