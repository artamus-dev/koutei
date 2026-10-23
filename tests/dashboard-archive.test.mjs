import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

async function dashboard(t, demo = false) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "koutei-archive-"));
  fs.mkdirSync(path.join(home, "events"));
  const event = { ticket: "TEST-1", title: "Fake ticket", stage: "implement", status: "start", ts: "2026-01-01T10:00:00Z" };
  const file = path.join(home, "events", "TEST-1.jsonl");
  fs.writeFileSync(file, JSON.stringify(event) + "\n");
  const child = spawn(process.execPath, ["dashboard/server.mjs", "--port", "0", ...(demo ? ["--demo"] : [])], { env: { ...process.env, KOUTEI_HOME: home, HOST: "127.0.0.1" }, stdio: ["ignore", "pipe", "pipe"] });
  t.after(async () => { child.kill(); await new Promise(resolve => child.exitCode !== null ? resolve() : child.once("exit", resolve)); fs.rmSync(home, { recursive: true, force: true }); });
  const origin = await new Promise((resolve, reject) => {
    let output = "";
    child.stdout.on("data", chunk => { output += chunk; const match = output.match(/http:\/\/127\.0\.0\.1:\d+/); if (match) resolve(match[0]); });
    child.once("error", reject);
    child.once("exit", code => reject(new Error(`server exited ${code}`)));
  });
  const get = async route => (await fetch(origin + route)).json();
  const clear = headers => fetch(origin + "/api/clear", { method: "POST", headers: { Origin: origin, ...headers } });
  return { home, file, event, origin, get, clear };
}

test("clear archives exact history and permits a fresh history for the same ticket", async t => {
  const d = await dashboard(t);
  const response = await d.clear();
  assert.equal(response.status, 200);
  assert.deepEqual((await d.get("/api/events")).events, []);
  const { archives } = await d.get("/api/archives");
  assert.equal(archives.length, 1);
  assert.deepEqual(archives[0].tickets, ["TEST-1"]);
  assert.ok(Number.isFinite(Date.parse(archives[0].date)));
  assert.deepEqual((await d.get(`/api/archives/${archives[0].id}`)).events, [d.event]);
  fs.writeFileSync(d.file, JSON.stringify({ ...d.event, detail: "Fresh run" }) + "\n");
  assert.equal((await d.get("/api/events")).events[0].detail, "Fresh run");
  assert.deepEqual((await d.get(`/api/archives/${archives[0].id}`)).events, [d.event]);
});

test("clear refuses cross-site, absent-origin and rebinding requests without changing history", async t => {
  const d = await dashboard(t);
  for (const headers of [{ Origin: "https://attacker.test" }, { Origin: "null" }, { Origin: "" }, { "Sec-Fetch-Site": "cross-site" }, { Host: "attacker.test", Origin: "http://attacker.test" }]) {
    assert.equal((await d.clear(headers)).status, 403);
  }
  assert.deepEqual((await d.get("/api/events")).events, [d.event]);
  assert.deepEqual((await d.get("/api/archives")).archives, []);
  for (const route of ["/api/archives/..%2Fevents", "/api/archives/%2e%2e%2f", "/..%2Fpackage.json"]) assert.equal((await fetch(d.origin + route)).status, 404);
});

test("demo clear archives only in memory and repeated clears preserve separate archives", async t => {
  const d = await dashboard(t, true);
  const before = (await d.get("/api/events")).events;
  assert.equal((await d.clear()).status, 200);
  const { archives } = await d.get("/api/archives");
  assert.deepEqual((await d.get(`/api/archives/${archives[0].id}`)).events, before);
  assert.deepEqual((await d.get("/api/events")).events, []);
  assert.equal((await d.clear()).status, 200);
  assert.equal((await d.get("/api/archives")).archives.length, 1);
  assert.equal(fs.existsSync(path.join(d.home, "archives")), false);
  assert.equal(JSON.parse(fs.readFileSync(d.file, "utf8")).title, "Fake ticket");
});

test("clear refuses active workflow locks without moving history, then retains separate archives", async t => {
  const d = await dashboard(t);
  fs.mkdirSync(path.join(d.home, "events", "TEST-1.jsonl.event-lock"));
  assert.equal((await d.clear()).status, 409);
  assert.deepEqual((await d.get("/api/events")).events, [d.event]);
  assert.deepEqual((await d.get("/api/archives")).archives, []);
  fs.rmdirSync(path.join(d.home, "events", "TEST-1.jsonl.event-lock"));
  await d.clear();
  fs.writeFileSync(d.file, JSON.stringify({ ...d.event, detail: "Second run" }));
  await d.clear();
  assert.equal((await d.get("/api/archives")).archives.length, 2);
  assert.equal(fs.readdirSync(path.join(d.home, "events")).some(file => file.endsWith(".event-lock")), false);
});
