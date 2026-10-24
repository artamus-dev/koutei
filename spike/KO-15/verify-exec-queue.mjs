import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cli = process.argv[2];
assert(cli && fs.existsSync(cli));
const root = path.dirname(fileURLToPath(import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "ko15-exec-queue-"));
const isolatedConfig = path.join(scratch, "codex");
fs.mkdirSync(isolatedConfig);
const authLink = path.join(isolatedConfig, "auth.json");
fs.symlinkSync(path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "auth.json"), authLink, "file");
const log = path.join(scratch, "events.jsonl");
const handler = { type: "command", command: `node "${path.join(root, "log-hook.mjs").replaceAll("\\", "/")}"` };
fs.writeFileSync(path.join(isolatedConfig, "hooks.json"), JSON.stringify({ hooks: Object.fromEntries(
  ["SessionStart", "UserPromptSubmit", "Stop"].map((name) => [name, [{ hooks: [handler] }]])) }));
const env = { ...process.env, CODEX_HOME: isolatedConfig, HOOK_LOG: log };
let stdout = "", stderr = "", queued, queueDone = Promise.resolve();
const child = spawn(process.execPath, [cli, "exec", "--skip-git-repo-check", "--dangerously-bypass-hook-trust",
  "-C", scratch, "-s", "read-only", "-m", "gpt-6-luna", "-c", 'model_reasoning_effort="low"', "--json",
  "Write a detailed 900-word explanation of binary search. Do not use any tools."], { env, stdio: ["ignore", "pipe", "pipe"] });
child.stdout.on("data", (chunk) => { stdout += chunk; });
child.stderr.on("data", (chunk) => { stderr += chunk; });
const timer = setTimeout(() => child.kill(), 60000);
const poll = setInterval(() => {
  if (queued || !fs.existsSync(log)) return;
  let events;
  try { events = fs.readFileSync(log, "utf8").trim().split("\n").map(JSON.parse); } catch { return; }
  if (!events.some((event) => event.hook_event_name === "UserPromptSubmit")) return;
  if (events.some((event) => event.hook_event_name === "Stop")) return;
  const threadId = events[0].session_id;
  // Wait for thread persistence rather than queueing on thread.started alone.
  const sessions = path.join(isolatedConfig, "sessions");
  if (!fs.existsSync(sessions) || !fs.readdirSync(sessions, { recursive: true }).some((file) => file.includes(threadId))) return;
  queued = { threadId, sentAt: new Date().toISOString(), accepted: false };
  clearInterval(poll);
  let queueStdout = "", queueStderr = "", acceptanceRecorded = false;
  queueDone = new Promise((resolve) => {
    const queue = spawn(process.execPath, [cli, "queue", "--thread", threadId, "--message", "Reply with exactly KO15_EXEC_QUEUE_RECEIVED.",
      "-m", "gpt-6-luna"], { env, stdio: ["ignore", "pipe", "pipe"] });
    const queueTimer = setTimeout(() => queue.kill(), 15000);
    const finish = () => { clearTimeout(queueTimer); resolve(); };
    const recordAcceptance = () => {
      if (acceptanceRecorded || !queueStdout.includes(`for thread ${threadId}.`)) return;
      let currentEvents;
      try { currentEvents = fs.readFileSync(log, "utf8").trim().split("\n").map(JSON.parse); } catch { return; }
      acceptanceRecorded = true;
      queued.acceptedAt = new Date().toISOString();
      queued.beforeFirstStop = !currentEvents.some((event) => event.hook_event_name === "Stop");
      queued.childRunning = child.exitCode === null;
    };
    queue.stdout.on("data", (chunk) => { queueStdout += chunk; recordAcceptance(); });
    queue.stderr.on("data", (chunk) => { queueStderr += chunk; });
    queue.once("error", (error) => {
      Object.assign(queued, { error: error.message, stdout: queueStdout, stderr: queueStderr });
      finish();
    });
    queue.once("close", (exitCode) => {
      recordAcceptance();
      Object.assign(queued, { exitCode, accepted: exitCode === 0 && acceptanceRecorded, stdout: queueStdout, stderr: queueStderr });
      finish();
    });
  });
}, 100);
const exitCode = await new Promise((resolve, reject) => { child.on("close", resolve); child.on("error", reject); });
await queueDone;
clearTimeout(timer);
clearInterval(poll);
try {
  const rows = stdout.trim().split("\n").flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
  const responses = rows.filter((event) => event.type === "item.completed" && event.item?.type === "agent_message");
  const delivered = responses.some((event) => event.item.text === "KO15_EXEC_QUEUE_RECEIVED");
  const queuedWhileRunning = queued?.accepted === true && queued.beforeFirstStop && queued.childRunning;
  const result = { exitCode, queued, queueAccepted: queued?.accepted === true, queuedWhileRunning, delivered, lastAgentMessage: responses.at(-1)?.item.text?.slice(-120),
    events: fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map(JSON.parse).map(({ t, hook_event_name }) => ({ t, hook_event_name })) : [] };
  const scrub = (text) => text.replaceAll(process.env.USERNAME || "<unused>", "<user>");
  fs.writeFileSync(path.join(root, "evidence/both-verification/exec-queue.json"), scrub(JSON.stringify(result, null, 2)) + "\n");
  fs.writeFileSync(path.join(root, "evidence/both-verification/exec-queue.txt"), scrub(`${stdout}\n${stderr}`));
  console.log(JSON.stringify({ exitCode, queueAccepted: queued?.accepted === true, queuedWhileRunning, delivered }));
} finally { fs.unlinkSync(authLink); }
