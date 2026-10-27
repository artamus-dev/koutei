#!/usr/bin/env node
// Chat adapter for headless scripts. Agents with a Slack/Teams connector tool use that tool instead.
// Provider: $CHAT_PROVIDER = slack | slack-webhook | teams | stdout | none; unset picks the first configured one:
//   slack          SLACK_BOT_TOKEN + SLACK_CHANNEL_ID (Web API: threads and channel history)
//   slack-webhook  SLACK_WEBHOOK_URL (post only)
//   teams          TEAMS_WEBHOOK_URL (Teams Workflows webhook, post only: no threads, no history)
// CLI:
//   chat.mjs notify "<text>"            exit 0 posted, 3 no provider configured
//   chat.mjs reply <pr-url> "<text>"    reply in the thread that mentions <pr-url>, else post top-level
//   chat.mjs provider                   print the resolved provider
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Non-secret settings (CHAT_PROVIDER, SLACK_CHANNEL_ID, SLACK_USER_ID, ...) may live in $KOUTEI_HOME/.env; real environment variables win.
const envFile = path.join(process.env.KOUTEI_HOME || path.join(os.homedir(), ".koutei"), ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const SLACK_API = (env) => (env.SLACK_API_URL || "https://slack.com/api").replace(/\/$/, "");
const CHAT_TIMEOUT_MS = 30_000;

export function provider(env = process.env) {
  if (env.CHAT_PROVIDER) return env.CHAT_PROVIDER;
  if (env.SLACK_BOT_TOKEN && env.SLACK_CHANNEL_ID) return "slack";
  if (env.SLACK_WEBHOOK_URL) return "slack-webhook";
  if (env.TEAMS_WEBHOOK_URL) return "teams";
  return "none";
}

// Slack treats <...> as links/mentions (<!channel>, <@U1>); escape untrusted text so it cannot ping anyone.
export const slackEscape = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const slackLink = (url, label) => `<${String(url).replace(/[<>|]/g, "")}|${slackEscape(label).replace(/\|/g, "/")}>`;

// One deadline covers connect and body; the signal aborts a stalled body read, and unread bodies are cancelled.
async function timedFetch(url, init, read) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(CHAT_TIMEOUT_MS) });
  try { return await read(res); }
  finally { await res.body?.cancel().catch(() => {}); }
}

// Read methods take query params (Slack rejects JSON bodies there); write methods take JSON.
async function slackApi(env, method, { query, body } = {}) {
  const qs = query ? "?" + new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined)) : "";
  return timedFetch(`${SLACK_API(env)}/${method}${qs}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${env.SLACK_BOT_TOKEN}`, ...(body && { "Content-Type": "application/json; charset=utf-8" }) },
    body: body && JSON.stringify(body),
  }, async (res) => {
    const json = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (!json.ok) throw new Error(`slack ${method}: ${json.error || res.status}`);
    return json;
  });
}

async function postJson(url, payload) {
  await timedFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }, async (res) => {
    if (!res.ok) throw new Error(`webhook HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  });
}

// Top-level channel messages since `oldest` (unix seconds), newest first.
export async function history(env = process.env, oldest = Date.now() / 1000 - 14 * 86400) {
  if (provider(env) !== "slack") return [];
  const out = [];
  let cursor;
  out.complete = false;
  for (let page = 0; page < 10; page++) {
    const r = await slackApi(env, "conversations.history", { query: { channel: env.SLACK_CHANNEL_ID, oldest: String(oldest), limit: 200, cursor } });
    out.push(...(r.messages || []).filter((m) => !m.thread_ts || m.thread_ts === m.ts));
    cursor = r.response_metadata?.next_cursor;
    if (!r.has_more || !cursor) {
      out.complete = true;
      break;
    }
  }
  return out;
}

// The newest top-level message that links the PR; Slack stores links as <url> or <url|label>.
export function findThread(messages, prUrl) {
  const want = prUrl.replace(/\/+$/, "");
  const hit = messages.find((m) => (m.text || "").split(/[<>|\s]/).some((part) => part.replace(/\/+$/, "") === want || part.startsWith(want + "/") || part.startsWith(want + "#")));
  return hit?.ts || null;
}

export async function post(text, { env = process.env, threadTs } = {}) {
  const p = provider(env);
  if (p === "slack") {
    const r = await slackApi(env, "chat.postMessage", { body: { channel: env.SLACK_CHANNEL_ID, text, thread_ts: threadTs, unfurl_links: false, unfurl_media: false } });
    return { provider: p, ts: r.ts, threaded: Boolean(threadTs) };
  }
  if (p === "slack-webhook") {
    await postJson(env.SLACK_WEBHOOK_URL, { text });
    return { provider: p, threaded: false };
  }
  if (p === "teams") {
    await postJson(env.TEAMS_WEBHOOK_URL, {
      type: "message",
      attachments: [{
        contentType: "application/vnd.microsoft.card.adaptive",
        content: { $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.4", body: [{ type: "TextBlock", text, wrap: true }] },
      }],
    });
    return { provider: p, threaded: false };
  }
  // stdout: an agent posts the printed text through its own Slack/Teams connector tool.
  if (p === "stdout") {
    process.stdout.write(`${text}\n`);
    return { provider: p, threaded: false };
  }
  if (p === "none") return { provider: p, threaded: false, skipped: true };
  throw new Error(`unknown CHAT_PROVIDER: ${p}`);
}

export async function reply(prUrl, text, env = process.env) {
  const threadTs = provider(env) === "slack" ? findThread(await history(env), prUrl) : null;
  return post(text, { env, threadTs: threadTs || undefined });
}

async function cli([cmd, ...args]) {
  if (cmd === "provider") return console.log(provider());
  if (cmd === "notify") {
    const r = await post(args[0] ?? "");
    process.exitCode = r.skipped ? 3 : 0;
    return;
  }
  if (cmd === "reply") {
    const r = await reply(args[0], args[1] ?? "");
    process.exitCode = r.skipped ? 3 : 0;
    return console.log(JSON.stringify(r));
  }
  console.error('usage: chat.mjs notify "<text>" | reply <pr-url> "<text>" | provider');
  process.exitCode = 64;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  cli(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
