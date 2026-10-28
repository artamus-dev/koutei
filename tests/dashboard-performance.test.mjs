import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fold } from "../dashboard/fold.js";

const ts = "2026-01-01T00:00:00Z";
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const jsonl = events => events.map(e => JSON.stringify(e)).join("\n") + "\n";

function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "koutei-perf-"));
  fs.mkdirSync(path.join(home, "events"));
  let child;
  t.after(async () => {
    if (child) { child.kill(); await new Promise(resolve => child.exitCode !== null ? resolve() : child.once("exit", resolve)); }
    fs.rmSync(home, { recursive: true, force: true });
  });
  const archive = (name, files) => {
    const dir = path.join(home, "archives", name);
    fs.mkdirSync(dir, { recursive: true });
    for (const [file, events] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), jsonl(events));
    return dir;
  };
  const start = async (extraEnv = {}) => {
    child = spawn(process.execPath, ["dashboard/server.mjs", "--port", "0"], { env: { ...process.env, KOUTEI_HOME: home, HOST: "127.0.0.1", ...extraEnv }, stdio: ["ignore", "pipe", "pipe"] });
    return new Promise((resolve, reject) => {
      let output = "";
      child.stdout.on("data", chunk => { output += chunk; const match = output.match(/http:\/\/127\.0\.0\.1:\d+/); if (match) resolve(match[0]); });
      child.once("error", reject);
      child.once("exit", code => reject(new Error(`server exited ${code}`)));
    });
  };
  return { home, live: path.join(home, "events"), archive, start };
}

const stage = (ticket, name, status, at, extra = {}) => ({ ticket, stage: name, status, ts: at, ...extra });

test("event response compacts heartbeat history and archive index exposes compact search records", async t => {
  const { live, archive, start } = setup(t);
  const history = [
    { ticket: "T-1", title: "Title", repo: "acme/app", stage: "implement", status: "start", ts },
    { ticket: "T-1", stage: "heartbeat", status: "start", sessionId: "s1", ts: "2026-01-01T00:01:00Z" },
    { ticket: "T-1", stage: "heartbeat", status: "ok", sessionId: "s1", ts: "2026-01-01T00:02:00Z" },
    { ticket: "T-1", stage: "review", status: "start", ts: "2026-01-01T00:03:00Z" },
  ];
  fs.writeFileSync(path.join(live, "T-1.jsonl"), jsonl(history));
  const origin = await start();
  let body = await (await fetch(`${origin}/api/events`)).json();
  assert.deepEqual(body.events.map(e => e.stage), ["implement", "heartbeat", "review"]);
  assert.equal(body.events[1].status, "ok");

  const id = `${new Date().toISOString().replace(/[:.]/g, "-")}_${uuid(1)}`;
  const archiveDir = archive(id, { "T-1.jsonl": history.slice(0, 1) });
  archive(`2025-01-01T00-00-00-000Z_${uuid(2)}`, { "T-2.jsonl": [stage("T-2", "review", "start", ts), stage("T-2", "review", "ok", "2026-01-01T00:02:00Z")] });
  archive(`2025-01-01T00-00-00-000Z_${uuid(3)}`, { "T-3.jsonl": [stage("T-3", "review", "start", ts), stage("T-3", "review", "ok", "2026-01-01T00:01:00Z")] });
  const index = await (await fetch(`${origin}/api/archives`)).json();
  assert.deepEqual(index.archives[0].tickets, ["T-1"]);
  assert.deepEqual(index.archives[0].records[0], {
    id: "T-1", title: "Title", repo: "acme/app", detail: "", needsDetail: "", branch: "", pr: "", url: "", status: "start", type: "feature", stage: "implement", done: false, needsYou: false, created: ts,
  });
  assert.equal(Object.hasOwn(index.archives[0].records[0], "events"), false);

  body = await (await fetch(`${origin}/api/events`)).json();
  assert.equal(body.summary.tickets, 4);
  assert.deepEqual(body.summary.stages.find(s => s.key === "review"), { key: "review", count: 2, median: 90000, p90: 120000 });
  fs.writeFileSync(path.join(archiveDir, "T-1.jsonl"), JSON.stringify({ ...history[0], title: "Updated" }) + "\n");
  const changed = await (await fetch(`${origin}/api/archives`)).json();
  assert.equal(changed.archives[0].records[0].title, "Updated", "archive modification invalidates cached index record");
});

test("events answers 500 and stays healthy when the archives directory cannot be read", async t => {
  const { home, start } = setup(t);
  const preload = path.join(home, "deny-archives.cjs");
  fs.writeFileSync(preload, `const fs = require("fs"); const read = fs.readdirSync; fs.readdirSync = (dir, ...rest) => { if (String(dir).endsWith("archives")) throw Object.assign(new Error("denied"), { code: "EACCES" }); return read(dir, ...rest); };`);
  const origin = await start({ NODE_OPTIONS: `--require ${preload}` });
  for (let i = 0; i < 2; i++) {
    const res = await fetch(`${origin}/api/events`);
    assert.equal(res.status, 500);
    assert.equal(await res.text(), "Could not read events");
  }
  assert.equal((await fetch(`${origin}/`)).status, 200);
});

test("summary pools raw durations and usage across live and archived tickets, and tracks archive creation and deletion", async t => {
  const { live, archive, start } = setup(t);
  const sec = n => new Date(Date.parse(ts) + n * 1000).toISOString();
  const run = (ticket, seconds) => [stage(ticket, "review", "start", sec(0)), stage(ticket, "review", "ok", sec(seconds))];
  archive(`2025-01-01T00-00-00-000Z_${uuid(1)}`, {
    "A-1.jsonl": [...run("A-1", 10), stage("A-1", "implement", "start", sec(0), { sessionId: "s1", usage: { input: 10, output: 5, cached: 0, cacheWrite: 0, total: 15 } }), stage("A-1", "implement", "start", sec(1), { sessionId: "s2", usage: { input: 1, output: 1, cached: 0, cacheWrite: 0, total: 2 } })],
    "A-2.jsonl": run("A-2", 10),
    "A-3.jsonl": run("A-3", 10),
  });
  fs.writeFileSync(path.join(live, "L-1.jsonl"), jsonl(run("L-1", 1000)));
  const origin = await start();
  const reviewStage = summary => summary.stages.find(s => s.key === "review");
  let { summary } = await (await fetch(`${origin}/api/events`)).json();
  // Averaging the per-source medians (10s and 1000s) would give 505s.
  assert.deepEqual(reviewStage(summary), { key: "review", count: 4, median: 10000, p90: 1000000 });
  assert.equal(summary.tickets, 4);
  assert.equal(summary.reported, 1);
  assert.equal(summary.tokens, 17);

  const second = archive(`2025-02-01T00-00-00-000Z_${uuid(2)}`, { "B-1.jsonl": run("B-1", 2000) });
  ({ summary } = await (await fetch(`${origin}/api/events`)).json());
  assert.deepEqual(reviewStage(summary), { key: "review", count: 5, median: 10000, p90: 2000000 });

  fs.rmSync(second, { recursive: true });
  ({ summary } = await (await fetch(`${origin}/api/events`)).json());
  assert.equal(reviewStage(summary).count, 4);
  assert.equal((await (await fetch(`${origin}/api/archives`)).json()).archives.length, 1);

  fs.appendFileSync(path.join(live, "L-1.jsonl"), jsonl(run("L-2", 5)));
  ({ summary } = await (await fetch(`${origin}/api/events`)).json());
  assert.equal(reviewStage(summary).count, 5, "direct /api/events sees fresh live state");
});

test("compacted heartbeats fold identically to the raw history for any file order and session switch", async t => {
  const { live, start } = setup(t);
  const beat = (n, status, sessionId, ticket = "T-1") => ({ ticket, stage: "heartbeat", status, sessionId, ts: new Date(Date.parse(ts) + n * 1000).toISOString() });
  const a = [
    stage("T-1", "implement", "start", ts, { sessionId: "s1" }),
    beat(1, "start", "s1"), beat(5, "start", "s1"), beat(3, "start", "s1"), beat(2, "start", "s2"),
    stage("T-1", "review", "start", new Date(Date.parse(ts) + 6000).toISOString(), { sessionId: "s2" }),
    beat(7, "start", "s2"), beat(8, "ok", "s2"), beat(9, "start", "s1"),
    { ticket: "T-1", stage: "heartbeat", status: "start", sessionId: "s2", ts: "bad" },
    { ticket: "T-1", stage: "heartbeat", status: "wait", sessionId: "s2", ts: new Date(Date.parse(ts) + 10000).toISOString() },
  ];
  // Split across files so later heartbeats appear before earlier ones in read order.
  fs.writeFileSync(path.join(live, "a.jsonl"), jsonl(a.slice(6)));
  fs.writeFileSync(path.join(live, "b.jsonl"), jsonl(a.slice(0, 6)));
  fs.writeFileSync(path.join(live, "c.jsonl"), jsonl([stage("T-2", "implement", "start", ts, { sessionId: "x" }), beat(1, "start", "x", "T-2"), beat(2, "start", "x", "T-2")]));
  const origin = await start();
  const { events } = await (await fetch(`${origin}/api/events`)).json();
  const raw = ["a", "b", "c"].flatMap(f => fs.readFileSync(path.join(live, `${f}.jsonl`), "utf8").trim().split("\n").map(l => JSON.parse(l)));
  assert.ok(events.length < raw.length);
  assert.deepEqual(JSON.parse(JSON.stringify(fold(events))), JSON.parse(JSON.stringify(fold(raw))));
  const t1 = fold(events).find(t => t.id === "T-1");
  assert.deepEqual(t1.heartbeat, { ts: beat(8, "ok", "s2").ts, status: "ok" });
});

test("fold sums each session once for the final ticket, including __proto__ ids and overflow", () => {
  const usage = (input, output) => ({ input, output, cached: 0, cacheWrite: 0, total: input + output });
  const ev = (n, sessionId, u) => stage("T-1", "implement", "start", new Date(Date.parse(ts) + n * 1000).toISOString(), { sessionId, usage: u });
  const [ticket] = fold([ev(0, "__proto__", usage(1, 1)), ev(1, "s1", usage(2, 2)), ev(2, "s1", usage(4, 4)), ev(3, "__proto__", usage(10, 0))]);
  assert.deepEqual(ticket.usage, usage(14, 4));
  assert.equal(Object.hasOwn(ticket, "usageBySession"), false);
  const big = Number.MAX_SAFE_INTEGER - 1;
  const [overflow] = fold([ev(0, "a", usage(big, 0)), ev(1, "b", usage(big, 0))]);
  assert.equal(overflow.usage, undefined);
});

test("event stream notifies on relevant changes only and reports stream or reject without reading bodies for HEAD", async t => {
  const { home, live, start } = setup(t);
  fs.mkdirSync(path.join(home, "reports"));
  fs.writeFileSync(path.join(home, "reports", "r1.md"), "# report\n");
  fs.writeFileSync(path.join(live, "T-1.jsonl"), jsonl([stage("T-1", "implement", "start", ts)]));
  const origin = await start();

  const get = await fetch(`${origin}/reports/r1.md`);
  assert.equal(get.status, 200);
  assert.equal(await get.text(), "# report\n");
  const head = await fetch(`${origin}/reports/r1.md`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  assert.equal((await fetch(`${origin}/reports/missing.md`)).status, 404);
  assert.equal((await fetch(`${origin}/reports/..%2Fevents%2FT-1.jsonl`)).status, 404);

  const controller = new AbortController();
  t.after(() => controller.abort());
  const stream = await fetch(`${origin}/api/stream`, { signal: controller.signal });
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let received = "";
  let pending;
  const next = async ms => {
    const timer = new Promise(resolve => setTimeout(() => resolve(null), ms));
    pending ||= reader.read();
    const chunk = await Promise.race([pending, timer]);
    if (chunk) pending = null;
    if (chunk?.value) received += decoder.decode(chunk.value);
    return chunk !== null;
  };
  while (!received.includes("event: hello")) assert.ok(await next(3000), "hello arrives");

  fs.mkdirSync(path.join(live, "T-1.jsonl.event-lock"));
  assert.equal(await next(600), false, "lock directories do not trigger a change");
  fs.rmdirSync(path.join(live, "T-1.jsonl.event-lock"));
  assert.equal(received.includes("event: change"), false);

  fs.appendFileSync(path.join(live, "T-1.jsonl"), jsonl([stage("T-1", "review", "start", "2026-01-01T00:01:00Z")]));
  for (let i = 0; i < 10 && !received.includes("event: change"); i++) await next(1000);
  assert.ok(received.includes("event: change"));
});

test("event stream drops a viewer whose write hits backpressure and a reconnect receives hello", async t => {
  const { home, live, start } = setup(t);
  const flag = path.join(home, "backpressure");
  const preload = path.join(home, "preload.mjs");
  fs.writeFileSync(preload, `import fs from "node:fs"; import http from "node:http";
const write = http.ServerResponse.prototype.write;
http.ServerResponse.prototype.write = function (...args) {
  const ok = write.apply(this, args);
  return this.req.url === "/api/stream" && fs.existsSync(${JSON.stringify(flag)}) ? false : ok;
};`);
  fs.writeFileSync(path.join(live, "T-1.jsonl"), jsonl([stage("T-1", "implement", "start", ts)]));
  const origin = await start({ NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` });
  const controller = new AbortController();
  t.after(() => controller.abort());
  const open = async () => {
    const reader = (await fetch(`${origin}/api/stream`, { signal: controller.signal })).body.getReader();
    const first = await reader.read();
    assert.match(new TextDecoder().decode(first.value), /event: hello/);
    return reader;
  };
  const stalled = await open();
  fs.writeFileSync(flag, "");
  fs.appendFileSync(path.join(live, "T-1.jsonl"), jsonl([stage("T-1", "review", "start", "2026-01-01T00:01:00Z")]));
  const closed = async () => { for (;;) { const chunk = await stalled.read().catch(() => ({ done: true })); if (chunk.done) return true; } };
  assert.equal(await Promise.race([closed(), new Promise(resolve => setTimeout(() => resolve(false), 5000))]), true, "backpressured connection is closed");
  fs.rmSync(flag);
  await open();
});
