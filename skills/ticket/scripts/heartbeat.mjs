#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Share Clear's lock so a background heartbeat cannot recreate an archived ticket.
export function pulse(file, ticket, sessionId, pid) {
  const lock = file + ".event-lock";
  try { fs.mkdirSync(lock); }
  catch (error) { if (error.code === "EEXIST") return true; if (error.code === "ENOENT") return false; throw error; }
  try {
    let events;
    try { events = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } }); }
    catch (error) { if (error.code === "ENOENT") return false; throw error; }
    events = events.filter(e => e && e.ticket === ticket && e.stage !== "heartbeat");
    if (events.filter(e => e.sessionId).at(-1)?.sessionId !== sessionId || (events.at(-1)?.stage === "done" && events.at(-1)?.status === "ok")) return false;
    let alive = true;
    try { process.kill(pid, 0); } catch (error) { if (error.code === "ESRCH") alive = false; else if (error.code !== "EPERM") throw error; }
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
