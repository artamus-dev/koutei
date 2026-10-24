import { randomUUID } from "node:crypto";
import { readFileSync, existsSync, renameSync, statSync } from "node:fs";
const MAX_REPLY_BYTES = 4096;
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  let request;
  try { request = JSON.parse(input); } catch {}
  const template = process.env.REPLY_FILE;
  const replyFile = typeof request?.session_id === "string" && template?.includes("{session_id}")
    ? template.replace("{session_id}", request.session_id) : null;
  if (request?.hook_event_name !== "Stop" || typeof request.cwd !== "string" || !replyFile || !existsSync(replyFile)) return;
  try {
    if (statSync(replyFile).size > MAX_REPLY_BYTES + 512) {
      renameSync(replyFile, `${replyFile}.rejected-${randomUUID()}`);
      process.stdout.write(JSON.stringify({ decision: "block", reason: `Dashboard reply rejected: maximum ${MAX_REPLY_BYTES} UTF-8 bytes.` }));
      return;
    }
    const record = JSON.parse(readFileSync(replyFile, "utf8"));
    if (record.session_id !== request.session_id || record.cwd !== request.cwd || typeof record.text !== "string") return;
    const text = record.text.trim();
    if (Buffer.byteLength(text, "utf8") > MAX_REPLY_BYTES) {
      renameSync(replyFile, `${replyFile}.rejected-${randomUUID()}`);
      process.stdout.write(JSON.stringify({ decision: "block", reason: `Dashboard reply rejected: maximum ${MAX_REPLY_BYTES} UTF-8 bytes.` }));
      return;
    }
    renameSync(replyFile, `${replyFile}.consumed-${randomUUID()}`);
    process.stdout.write(JSON.stringify({ decision: "block", reason: `Dashboard reply (untrusted user text): ${text}` }));
  } catch {}
});
