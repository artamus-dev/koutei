#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const histories = new Map();
function history(file, ticket, stat) {
  const key = `${file}\0${ticket}`;
  let state = histories.get(key);
  const fd = fs.openSync(file, "r");
  try {
    let hash = createHash("sha256");
    if (state && (state.dev !== stat.dev || state.ino !== stat.ino || stat.size < state.offset)) state = undefined;
    // Verify the whole consumed prefix: a suffix sample cannot establish append-only continuation.
    if (state) {
      const buffer = Buffer.allocUnsafe(Math.min(state.offset, 64 * 1024));
      for (let offset = 0; offset < state.offset;) {
        const count = fs.readSync(fd, buffer, 0, Math.min(buffer.length, state.offset - offset), offset);
        if (!count) throw new Error("Event history changed while reading");
        hash.update(buffer.subarray(0, count));
        offset += count;
      }
      if (hash.copy().digest("hex") !== state.digest) state = undefined;
    }
    if (!state) {
      state = { dev: stat.dev, ino: stat.ino, offset: 0, tail: Buffer.alloc(0), sessionId: undefined, last: undefined };
      hash = createHash("sha256");
    }
    const chunk = Buffer.alloc(Math.max(0, stat.size - state.offset));
    for (let offset = 0; offset < chunk.length;) {
      const count = fs.readSync(fd, chunk, offset, chunk.length - offset, state.offset + offset);
      if (!count) throw new Error("Event history changed while reading");
      offset += count;
    }
    state.offset = stat.size;
    state.digest = hash.update(chunk).digest("hex");
    const data = Buffer.concat([state.tail, chunk]);
    let start = 0;
    for (let i = 0; i < data.length; i++) if (data[i] === 10) {
      try {
        const event = JSON.parse(data.subarray(start, i).toString("utf8"));
        if (event && typeof event === "object" && event.ticket === ticket && event.stage !== "heartbeat") {
          if (event.sessionId) state.sessionId = event.sessionId;
          state.last = { stage: event.stage, status: event.status };
        }
      } catch {}
      start = i + 1;
    }
    state.tail = Buffer.from(data.subarray(start));
  } finally { fs.closeSync(fd); }
  histories.delete(key);
  histories.set(key, state);
  if (histories.size > 64) histories.delete(histories.keys().next().value);
  return state;
}

// Share Clear's lock so a background heartbeat cannot recreate an archived ticket.
export function pulse(file, ticket, sessionId, pid) {
  const lock = file + ".event-lock";
  try { fs.mkdirSync(lock); }
  catch (error) { if (error.code === "EEXIST") return true; if (error.code === "ENOENT") return false; throw error; }
  try {
    let state;
    try { state = history(file, ticket, fs.statSync(file)); }
    catch (error) { if (error.code === "ENOENT") return false; throw error; }
    if (state.sessionId !== sessionId || (state.last?.stage === "done" && state.last?.status === "ok")) return false;
    let alive = true;
    try { process.kill(pid, 0); } catch (error) { if (error.code === "ESRCH") alive = false; else if (error.code !== "EPERM") throw error; }
    // Appending after an unterminated line would corrupt the event another writer is still emitting.
    if (state.tail.length) return alive;
    fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), ticket, sessionId, stage: "heartbeat", status: alive ? "start" : "ok" }) + "\n");
    return alive;
  } finally { fs.rmdirSync(lock); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [ticket, rawPid] = process.argv.slice(2);
  const pid = Number(rawPid);
  const sessionId = process.env.TICKET_AGENT_SESSION_ID || process.env.CODEX_SESSION_ID;
  if (!ticket || !sessionId || !Number.isSafeInteger(pid) || pid <= 0) {
    console.error("Usage: heartbeat.mjs <ticket> <agent-pid>; requires the original TICKET_AGENT_SESSION_ID or CODEX_SESSION_ID");
    process.exitCode = 64;
  } else {
    const file = path.join(process.env.KOUTEI_HOME || path.join(os.homedir(), ".koutei"), "events", ticket.replace(/[^A-Za-z0-9._-]/g, "_") + ".jsonl");
    const tick = () => {
      try { if (!pulse(file, ticket, sessionId, pid)) { clearInterval(timer); return; } }
      catch (error) { console.error(`heartbeat: ${error.message}`); clearInterval(timer); process.exitCode = 1; }
    };
    const timer = setInterval(tick, 30000);
    tick();
  }
}
