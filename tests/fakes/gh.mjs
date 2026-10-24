#!/usr/bin/env node
// Scripted stand-in for the GitHub CLI. State lives in the JSON file named by FAKE_GH_STATE.
// Snapshot rule: `pr view` polls (--json statusCheckRollup) serve prSequence[prIndex] and then advance prIndex.
// Every other read (reviews, checks, plain views) serves the snapshot last polled, so one loop iteration is coherent.
// `pr merge` compares --match-head-commit with prSequence[prIndex], the "latest" head, to model a push after the poll.
import fs from "node:fs";
import { spawnSync } from "node:child_process";

const file = process.env.FAKE_GH_STATE;
if (!file) {
  fs.writeSync(2, "fake gh: FAKE_GH_STATE is not set\n");
  process.exit(2);
}
const state = JSON.parse(fs.readFileSync(file, "utf8"));
const argv = process.argv.slice(2);
(state.calls ||= []).push({ argv });

const out = (s) => fs.writeSync(1, s);
const err = (s) => fs.writeSync(2, s);
const opt = (...names) => {
  for (const n of names) {
    const i = argv.indexOf(n);
    if (i >= 0 && i + 1 < argv.length) return argv[i + 1];
  }
  return undefined;
};
const fields = argv.flatMap((a, i) => (a === "-f" ? [argv[i + 1]] : [])).map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)]);
const jqExpr = opt("--jq", "-q");

function emit(obj) {
  if (jqExpr === undefined) return out(JSON.stringify(obj) + "\n");
  const r = spawnSync("jq", ["-r", jqExpr], { input: JSON.stringify(obj), encoding: "utf8" });
  if (r.error || r.status !== 0) {
    err(`fake gh: jq failed: ${r.error?.message || r.stderr}`);
    return (code = 1);
  }
  out(r.stdout.replace(/\r\n/g, "\n"));
}

const pick = (obj, names) => Object.fromEntries(names.map((n) => [n, obj[n] ?? null]));
const seq = () => state.prSequence || [];
const last = () => Math.max(0, seq().length - 1);
const polled = () => seq()[Math.min(state.polled ?? 0, last())];
const latest = () => seq()[Math.min(state.prIndex ?? 0, last())];
const repoOf = () => state.repo?.nameWithOwner || "acme/app";

let code = 0;
const [group, sub] = argv;

function unsupported() {
  (state.unsupported ||= []).push(argv);
  err(`fake gh: unsupported: ${argv.join(" ")}\n`);
  code = 2;
}

// review-duty mode: state.prs maps PR number -> PR object, so several PRs can coexist.
const prOf = (url) => state.prs?.[String(url || "").match(/\/pull\/(\d+)/)?.[1]];

function main() {
  if (group === "pr" && sub === "view" && state.prs) {
    const pr = prOf(argv[2]);
    if (!pr) return unsupported();
    pr.views = (pr.views || 0) + 1;
    const head = pr.movedHead && pr.views > pr.movesAfterViews ? pr.movedHead : pr.headRefOid;
    return emit(pick({ ...pr, headRefOid: head }, (opt("--json") || "").split(",").filter(Boolean)));
  }
  if (group === "repo" && sub === "clone") {
    const r = spawnSync("git", ["clone", "-q", state.cloneUrl, argv[3]], { encoding: "utf8" });
    if (r.status !== 0) err(r.stderr);
    return (code = r.status);
  }
  if (group === "pr" && sub === "view") {
    const names = (opt("--json") || "").split(",").filter(Boolean);
    let snap;
    if (names.includes("statusCheckRollup")) {
      const i = Math.min(state.prIndex ?? 0, last());
      snap = seq()[i];
      state.polled = i;
      state.prIndex = Math.min(i + 1, last());
    } else snap = polled();
    if (!snap) return unsupported();
    return emit(pick(snap, names));
  }
  if (group === "pr" && sub === "merge") {
    const want = opt("--match-head-commit");
    const cur = latest();
    if (want && cur && want !== cur.headRefOid) {
      err(`fake gh: head branch was modified (expected ${want}, now ${cur.headRefOid})\n`);
      return (code = 1);
    }
    for (const s of seq()) Object.assign(s, { state: "MERGED", mergeCommit: { oid: state.mergeSha } });
    state.merged = { argv };
    return out("Squashed and merged pull request\n");
  }
  if (group === "pr" && sub === "checks") {
    for (const c of polled()?.statusCheckRollup || []) out(`${c.name}\t${c.conclusion || c.status || c.state}\n`);
    return;
  }
  if (group === "pr" && sub === "create") {
    const number = state.nextPr ?? 418;
    state.nextPr = number + 1;
    const repo = opt("-R", "--repo") || repoOf();
    (state.created ||= []).push({ argv, number });
    return out(`https://github.com/${repo}/pull/${number}\n`);
  }
  if (group === "repo" && sub === "view") {
    const names = (opt("--json") || "").split(",").filter(Boolean);
    return emit(pick(state.repo || {}, names));
  }
  if (group === "release" && sub === "create") {
    const repo = opt("--repo", "-R") || repoOf();
    const tag = argv[2];
    (state.releases ||= []).push({ tag, repo, argv, target: opt("--target"), prerelease: argv.includes("--prerelease"), title: opt("--title"), notesStartTag: opt("--notes-start-tag") });
    return out(`https://github.com/${repo}/releases/tag/${tag}\n`);
  }
  if (group === "api") {
    const p = argv.find((arg) => /^repos\/|^search\/|^user$/.test(arg)) || "";
    let m;
    if (/^repos\/[^/]+\/[^/]+$/.test(p)) return emit({ default_branch: 'main' });
    if (p.includes('/compare/')) return emit([{ status: 'identical', commits: [] }]);
    if (p === "user") return emit({ login: state.me || "me" });
    if ((m = p.match(/^repos\/[^/]+\/[^/]+\/pulls\/(\d+)\/reviews\/(\d+)\/dismissals$/))) {
      (state.dismissed ||= []).push({ pr: Number(m[1]), review: Number(m[2]), fields: Object.fromEntries(fields) });
      return emit({ id: Number(m[2]), state: "DISMISSED" });
    }
    if (p.startsWith("search/issues")) return emit({ items: (state.searchItems || []).map((html_url) => ({ html_url })) });
    if ((m = p.match(/^repos\/[^/]+\/[^/]+\/pulls\/(\d+)\/files$/))) return emit(state.prs?.[m[1]]?.files || []);
    if ((m = p.match(/^repos\/[^/]+\/[^/]+\/pulls\/(\d+)\/reviews$/)) && opt("--method", "-X") === "POST") {
      const body = JSON.parse(fs.readFileSync(0, "utf8"));
      if (state.reject422 && body.comments?.length) {
        err("gh: Unprocessable Entity (HTTP 422): pull_request_review_thread.line must be part of the diff\n");
        return (code = 1);
      }
      (state.postedReviews ||= []).push({ pr: Number(m[1]), ...body });
      const id = state.postedReviews.length;
      return emit({ id, html_url: `https://github.com/${repoOf()}/pull/${m[1]}#pullrequestreview-${id}` });
    }
    if ((m = p.match(/^repos\/[^/]+\/[^/]+\/pulls\/\d+\/reviews/))) {
      const reviews = polled()?.reviews || [];
      if (argv.includes("--paginate") && argv.includes("--slurp")) {
        const pages = [];
        for (let i = 0; i < reviews.length || i === 0; i += 100) pages.push(reviews.slice(i, i + 100));
        return emit(pages);
      }
      return emit(reviews);
    }
    if ((m = p.match(/^repos\/[^/]+\/[^/]+\/commits\/[^/]+\/check-runs/))) {
      const runs = state.checkRunsSequence || [];
      const i = Math.min(state.checkRunsIndex ?? 0, Math.max(0, runs.length - 1));
      state.checkRunsIndex = Math.min(i + 1, Math.max(0, runs.length - 1));
      const entry = runs[i] ?? [];
      return emit(Array.isArray(entry) ? { check_runs: entry } : entry);
    }
    if ((m = p.match(/^repos\/[^/]+\/[^/]+\/releases\/generate-notes$/))) {
      const f = Object.fromEntries(fields);
      const range = f.previous_tag_name ? `${f.previous_tag_name}...${f.tag_name}` : f.tag_name;
      const repo = p.split("/").slice(1, 3).join("/");
      return emit({ name: f.tag_name, body: `## What's Changed\n* feat: scripted change by @dev\n**Full Changelog**: https://github.com/${repo}/compare/${range}` });
    }
    if ((m = p.match(/^repos\/[^/]+\/[^/]+\/commits\/(.+)$/))) return emit({ sha: state.branchSha });
  }
  unsupported();
}

main();
fs.writeFileSync(file, JSON.stringify(state, null, 2));
process.exitCode = code;
