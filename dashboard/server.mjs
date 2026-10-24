#!/usr/bin/env node
// Local dashboard server. Usage: node dashboard/server.mjs [--demo] [--port N] [--page FILE]
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { fold, summarize } from "./fold.js";
import { demoEvents, nextDemoEvent } from "./demo.mjs";

const args = process.argv.slice(2);
const demo = args.includes("--demo");
const portIdx = args.findIndex((a) => a === "--port" || a.startsWith("--port="));
const portArg = portIdx < 0 ? process.env.PORT || "4477" : args[portIdx].includes("=") ? args[portIdx].split("=")[1] : args[portIdx + 1];
const port = Number(portArg);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`koutei dashboard: invalid port "${portArg}"`);
  process.exit(2);
}
const host = process.env.HOST || "127.0.0.1";

const dashDir = path.dirname(fileURLToPath(import.meta.url));
const pageIdx = args.findIndex((a) => a === "--page" || a.startsWith("--page="));
const page = pageIdx < 0 ? "index.html" : args[pageIdx].includes("=") ? args[pageIdx].split("=")[1] : args[pageIdx + 1];
if (!/^[\w.-]+\.html$/.test(page) || !fs.existsSync(path.join(dashDir, page))) {
  console.error(`koutei dashboard: invalid page "${page}"`);
  process.exit(2);
}
const home = process.env.KOUTEI_HOME || path.join(os.homedir(), ".koutei");
const eventsDir = path.join(home, "events");
const archivesDir = path.join(home, "archives");
if (!demo) fs.mkdirSync(eventsDir, { recursive: true });

const HTML = "text/html; charset=utf-8";
const JS = "text/javascript; charset=utf-8";
const STATIC = {
  "/": [page, HTML],
  "/index.html": [page, HTML],
  "/app.js": ["app.js", JS],
  "/fold.js": ["fold.js", JS],
};

const demoState = demo ? { events: demoEvents(), step: 0 } : null;
const demoArchives = new Map();
const archiveId = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z_[a-f0-9-]{36}$/;

function eventFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).filter(f => f.isFile() && f.name.endsWith(".jsonl")).map(f => f.name);
}

function readEvents(dir = eventsDir) {
  if (demo && dir === eventsDir) return demoState.events;
  const out = [];
  let files = [];
  try { files = eventFiles(dir); } catch {}
  for (const f of files) {
    let text;
    try { text = fs.readFileSync(path.join(dir, f), "utf8"); } catch { continue; }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try { out.push(JSON.parse(line)); } catch {}
    }
  }
  return out;
}

function archiveEvents(id) {
  if (!archiveId.test(id)) return null;
  if (demo) return demoArchives.get(id) || null;
  const dir = path.join(archivesDir, id);
  try { if (!fs.lstatSync(dir).isDirectory()) return null; } catch { return null; }
  return readEvents(dir);
}

function listArchives() {
  let ids;
  if (demo) ids = [...demoArchives.keys()];
  else {
    try { ids = fs.readdirSync(archivesDir); } catch (err) { if (err.code === "ENOENT") return []; throw err; }
  }
  return ids.filter(id => archiveId.test(id)).sort().reverse().flatMap(id => {
    const events = archiveEvents(id);
    return events ? [{ id, date: id.split("_")[0].replace(/T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/, "T$1:$2:$3.$4Z"), summary: summarize(fold(events)), tickets: [...new Set(events.map(e => e.ticket).filter(Boolean))] }] : [];
  });
}

function clearEvents() {
  const id = `${new Date().toISOString().replace(/[:.]/g, "-")}_${randomUUID()}`;
  if (demo) {
    if (!demoState.events.length) return null;
    demoArchives.set(id, demoState.events);
    demoState.events = [];
    demoState.step = 0;
  } else {
    const files = eventFiles(eventsDir);
    if (!files.length) return null;
    const locks = [];
    try {
      // Serialize archive requests for each event file.
      for (const file of files) {
        const lock = path.join(eventsDir, `${file}.event-lock`);
        try { fs.mkdirSync(lock); }
        catch (err) { if (err.code === "EEXIST") err.code = "EBUSY"; throw err; }
        locks.push(lock);
      }
      const dir = path.join(archivesDir, id);
      fs.mkdirSync(dir, { recursive: true });
      for (const file of files) fs.renameSync(path.join(eventsDir, file), path.join(dir, file));
    } finally { for (const lock of locks) fs.rmdirSync(lock); }
  }
  broadcast();
  return id;
}

function signature() {
  try {
    return fs.readdirSync(eventsDir).filter((f) => f.endsWith(".jsonl")).sort().map((f) => {
      try { const s = fs.statSync(path.join(eventsDir, f)); return `${f}:${s.size}:${s.mtimeMs}`; } catch { return f; }
    }).join("|");
  } catch { return ""; }
}

const clients = new Set();
let debounce = null;
function broadcast() {
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    for (const res of clients) res.write("event: change\ndata: {}\n\n");
  }, 150);
}

const server = http.createServer((req, res) => {
  res.setHeader("Cache-Control", "no-store");
  let pathname;
  try { pathname = new URL(req.url, "http://localhost").pathname; } catch { res.writeHead(400).end(); return; }
  if (pathname === "/api/clear" && req.method === "POST") {
    const address = server.address();
    const localHost = address.family === "IPv6" ? `[${address.address}]` : address.address;
    const authority = `${localHost}:${address.port}`;
    const loopback = ["127.0.0.1", "::1"].includes(address.address);
    const allowedHosts = [authority, `localhost:${address.port}`];
    if (!loopback || !allowedHosts.includes(req.headers.host) || req.headers.origin !== `http://${req.headers.host}` || (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin")) {
      res.writeHead(403).end("Clear requires a same-origin request to the local server");
      return;
    }
    try {
      const id = clearEvents();
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ id }));
    } catch (err) {
      console.error(`koutei clear: ${err.message}`);
      broadcast();
      res.writeHead(err.code === "EBUSY" ? 409 : 500).end(err.code === "EBUSY" ? "A ticket is syncing. Wait for it to finish, then try Clear again." : "Could not finish archiving. Check the live board and archives before retrying.");
    }
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }

  if (pathname === "/api/archives" || pathname.startsWith("/api/archives/")) {
    try {
      const data = pathname === "/api/archives" ? { archives: listArchives() } : { events: archiveEvents(pathname.slice("/api/archives/".length)) };
      if (data.events === null) { res.writeHead(404).end(); return; }
      res.writeHead(200, { "Content-Type": "application/json" }).end(req.method === "HEAD" ? undefined : JSON.stringify(data));
    } catch { res.writeHead(500).end("Could not read archives"); }
    return;
  }

  if (pathname === "/api/events") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ demo, home: demo ? "(demo data)" : eventsDir, events: readEvents(), summary: summarize([...fold(readEvents()), ...listArchives().flatMap(a => fold(archiveEvents(a.id)))]) }));
    return;
  }
  if (pathname === "/api/stream") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.write("retry: 3000\n\nevent: hello\ndata: {}\n\n");
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }
  if (!demo && /^\/reports\/[A-Za-z0-9][A-Za-z0-9_-]*\.(html|md)$/.test(pathname)) {
    try {
      const reports = fs.realpathSync(path.join(home, "reports"));
      const file = fs.realpathSync(path.join(reports, pathname.slice("/reports/".length)));
      if (path.dirname(file) !== reports || !fs.statSync(file).isFile()) throw new Error("Outside reports");
      const body = fs.readFileSync(file);
      res.writeHead(200, {
        "Content-Type": pathname.endsWith(".html") ? HTML : "text/plain; charset=utf-8",
        "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch { res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found"); }
    return;
  }
  const hit = Object.hasOwn(STATIC, pathname) ? STATIC[pathname] : null;
  if (!hit) { res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found"); return; }
  fs.readFile(path.join(dashDir, hit[0]), (err, body) => {
    if (err) { res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found"); return; }
    res.writeHead(200, { "Content-Type": hit[1] });
    res.end(req.method === "HEAD" ? undefined : body);
  });
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") console.error(`koutei dashboard: port ${port} is already in use on ${host}. Pick another with --port N or PORT=N.`);
  else console.error(`koutei dashboard: ${err.message}`);
  process.exit(1);
});

const timers = [setInterval(() => { for (const res of clients) res.write(": ping\n\n"); }, 25000)];
if (demo) {
  timers.push(setInterval(() => { nextDemoEvent(demoState); broadcast(); }, 12000));
} else {
  try { fs.watch(eventsDir, broadcast).on("error", () => {}); } catch {}
  // fs.watch misses changes on bind mounts and network drives
  let last = signature();
  timers.push(setInterval(() => {
    const now = signature();
    if (now !== last) { last = now; broadcast(); }
  }, 2000));
}

server.listen(port, host, () => {
  const { port: actual } = server.address();
  console.log(`koutei dashboard: http://${host}:${actual} (${demo ? "demo data" : `events: ${eventsDir}`})${page === "index.html" ? "" : ` page: ${page}`}`);
});

function shutdown() {
  timers.forEach(clearInterval);
  for (const res of clients) res.end();
  server.close(() => process.exit(0));
  server.closeAllConnections?.();
  setTimeout(() => process.exit(0), 1000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
