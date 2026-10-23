import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../skills/ticket/scripts/report.mjs", import.meta.url));
const findings = { question: "Can SSE work?", answer: "Yes <script>alert(1)</script>", evidence: "Measured 100 connections.", options: "SSE: simple; polling: more requests.", recommendation: "Use SSE.", followups: "Add heartbeat. AC: reconnect after disconnect." };

test("report CLI writes standalone escaped HTML or the same findings as Markdown", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "koutei-report-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { input: JSON.stringify(findings), encoding: "utf8", env: { ...process.env, KOUTEI_HOME: home } });
  const html = run("ARCH-31");
  assert.equal(html.status, 0, html.stderr);
  assert.equal(JSON.parse(html.stdout).link, "/reports/ARCH-31.html");
  const body = fs.readFileSync(path.join(home, "reports/ARCH-31.html"), "utf8");
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(home, "reports/ARCH-31.html")).mode & 0o777, 0o600);
  assert.match(body, /<!doctype html>/i);
  assert.match(body, /&lt;script&gt;/);
  assert.doesNotMatch(body, /<script|<link|<img|https?:\/\//i);
  const md = run("ARCH-31", "--markdown");
  assert.equal(md.status, 0, md.stderr);
  const markdown = fs.readFileSync(path.join(home, "reports/ARCH-31.md"), "utf8");
  for (const value of Object.values(findings)) assert.ok(markdown.includes(value));
  assert.equal(JSON.parse(md.stdout).link, "/reports/ARCH-31.md");
  assert.notEqual(run("../../escape").status, 0);
  assert.notEqual(run("ARCH-31", "--pdf").status, 0);
  const invalid = spawnSync(process.execPath, [cli, "ARCH-31"], { input: "{}", encoding: "utf8", env: { ...process.env, KOUTEI_HOME: home } });
  assert.notEqual(invalid.status, 0);
  assert.equal(fs.readFileSync(path.join(home, "reports/ARCH-31.html"), "utf8"), body);
});

test("dashboard serves only report files inside the reports folder", { timeout: 15000 }, async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "koutei-report-http-"));
  const reports = path.join(home, "reports");
  fs.mkdirSync(reports);
  fs.writeFileSync(path.join(reports, "ARCH-31.html"), "<h1>Findings</h1>");
  fs.writeFileSync(path.join(reports, "ARCH-31.md"), "# Findings");
  fs.writeFileSync(path.join(home, "secret.html"), "private");
  let symlink = false;
  try { fs.symlinkSync(path.join(home, "secret.html"), path.join(reports, "escape.html")); symlink = true; } catch {}
  const server = spawn(process.execPath, [fileURLToPath(new URL("../dashboard/server.mjs", import.meta.url)), "--port", "0"], { env: { ...process.env, KOUTEI_HOME: home, HOST: "127.0.0.1" }, stdio: ["ignore", "pipe", "pipe"] });
  t.after(async () => {
    const stopped = new Promise((resolve) => server.once("exit", resolve));
    server.kill();
    await stopped;
    fs.rmSync(home, { recursive: true, force: true });
  });
  const url = await new Promise((resolve, reject) => {
    let output = "";
    server.stdout.on("data", (data) => { output += data; const match = output.match(/http:\/\/127\.0\.0\.1:\d+/); if (match) resolve(match[0]); });
    server.on("error", reject);
    server.on("exit", (code) => reject(new Error(`server exited ${code}`)));
  });
  const html = await fetch(`${url}/reports/ARCH-31.html`);
  assert.equal(html.status, 200);
  assert.match(html.headers.get("content-type"), /text\/html/);
  assert.match(html.headers.get("content-security-policy"), /sandbox/);
  assert.equal(await html.text(), "<h1>Findings</h1>");
  const md = await fetch(`${url}/reports/ARCH-31.md`);
  assert.match(md.headers.get("content-type"), /text\/plain/);
  assert.equal(await md.text(), "# Findings");
  const head = await fetch(`${url}/reports/ARCH-31.html`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  for (const route of ["missing.html", "..%2Fsecret.html", "%2e%2e%5csecret.html", "ARCH-31.json", ...(symlink ? ["escape.html"] : [])]) {
    assert.equal((await fetch(`${url}/reports/${route}`)).status, 404, route);
  }
});
