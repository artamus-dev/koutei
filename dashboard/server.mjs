#!/usr/bin/env node
// Local, read-only dashboard server. Usage: node dashboard/server.mjs [--demo] [--port N] [--page FILE]
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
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

function readEvents() {
  if (demo) return demoState.events;
  const out = [];
  let files = [];
  try { files = fs.readdirSync(eventsDir).filter((f) => f.endsWith(".jsonl")); } catch {}
  for (const f of files) {
    let text;
    try { text = fs.readFileSync(path.join(eventsDir, f), "utf8"); } catch { continue; }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try { out.push(JSON.parse(line)); } catch {}
    }
  }
  return out;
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
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  let pathname;
  try { pathname = new URL(req.url, "http://localhost").pathname; } catch { res.writeHead(400).end(); return; }

  if (pathname === "/api/events") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ demo, home: demo ? "(demo data)" : eventsDir, events: readEvents() }));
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
