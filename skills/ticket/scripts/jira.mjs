#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_BASE = "https://acme.atlassian.net";
const KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/;
const AC_RE = /acceptance criteria/i;
const FIELDS = "summary,description,issuetype,labels,priority,status,assignee,components";

function render(node) {
  if (!node || typeof node !== "object") return "";
  const kids = () => (node.content || []).map(render).join("");
  switch (node.type) {
    case "text": return node.text || "";
    case "hardBreak": return "\n";
    case "paragraph":
    case "heading":
    case "codeBlock": return kids() + "\n";
    case "listItem": return "- " + kids().trimEnd() + "\n";
    default: return kids();
  }
}

export function adfToText(adf) {
  if (adf == null) return "";
  if (typeof adf === "string") return adf;
  return render(adf).replace(/\n{3,}/g, "\n\n").trim();
}

function acceptanceFromAdf(adf) {
  const out = [];
  let inAc = false;
  for (const node of adf.content || []) {
    const text = adfToText({ type: "doc", content: [node] });
    if (node.type === "heading" || node.type === "paragraph") {
      if (AC_RE.test(text)) inAc = true;
      else if (node.type === "heading") inAc = false;
    } else if (inAc && (node.type === "bulletList" || node.type === "orderedList")) {
      for (const item of node.content || []) {
        const t = adfToText({ type: "doc", content: item.content || [] });
        if (t) out.push(t);
      }
    }
  }
  return out;
}

function acceptanceFromText(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => AC_RE.test(l));
  if (start < 0) return [];
  return lines
    .slice(start + 1)
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2).trim());
}

function mapType(fields) {
  const labels = (fields.labels || []).map((l) => String(l).toLowerCase());
  const kind = (fields.issuetype?.name || "").toLowerCase();
  if (labels.includes("spike")) return "spike";
  if (labels.includes("investigation") || labels.includes("investigate")) return "investigate";
  if (kind === "spike") return "spike";
  if (kind === "investigation" || kind === "research") return "investigate";
  if (kind === "bug") return "bug";
  return "feature";
}

export function normalize(raw, source, base = DEFAULT_BASE) {
  const f = raw.fields || {};
  const desc = f.description;
  const description = adfToText(desc);
  const acceptance =
    desc && typeof desc === "object" ? acceptanceFromAdf(desc) : [];
  return {
    id: raw.key,
    title: f.summary || "",
    type: mapType(f),
    url: `${base.replace(/\/+$/, "")}/browse/${raw.key}`,
    status: f.status?.name || "",
    priority: f.priority?.name || "",
    labels: f.labels || [],
    description,
    acceptance: acceptance.length ? acceptance : acceptanceFromText(description),
    source,
  };
}

async function request(key, suffix, env, body) {
  const missing = ["JIRA_BASE_URL", "JIRA_EMAIL", "JIRA_API_TOKEN"].filter((n) => !env[n]);
  if (missing.length) throw new Error(`Missing env: ${missing.join(", ")}`);
  if (!KEY_RE.test(key)) throw new Error(`Invalid issue key: ${key}`);
  const base = env.JIRA_BASE_URL.replace(/\/+$/, "");
  const auth = Buffer.from(`${env.JIRA_EMAIL}:${env.JIRA_API_TOKEN}`).toString("base64");
  const res = await fetch(`${base}/rest/api/3/issue/${key}${suffix}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Basic ${auth}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Jira request for ${key} failed: HTTP ${res.status}. Check credentials, issue access and transition permissions.`);
  return res;
}

export async function syncEvent(event, history, env = process.env) {
  if ((env.JIRA_PROVIDER || "mock") === "mock") return;
  if (env.JIRA_PROVIDER !== "rest") throw new Error(`Unknown JIRA_PROVIDER: ${env.JIRA_PROVIDER}`);
  let target;
  if (event.stage === "classify" && event.status === "wait") target = "To Do";
  if (["classify", "workspace", "implement"].includes(event.stage) && event.status === "start") target = "In Progress";
  if (event.stage === "ask" && event.status === "ok") target = "In Review";
  if (event.stage === "staging" && event.status === "ok") target = "Done";
  if (event.stage === "done" && event.status === "ok" && event.completion === "merge") target = "Done";
  const type = [...history, event].findLast((e) => e.type)?.type;
  if (event.stage === "done" && event.status === "ok" && ["spike", "investigate"].includes(type)) target = "Done";
  if (!target) return;
  const issue = await getIssue(event.ticket, env);
  if (issue.status.toLowerCase() === target.toLowerCase()) return;
  const { transitions } = await (await request(event.ticket, "/transitions", env)).json();
  const transition = transitions.find((t) => t.to?.name?.toLowerCase() === target.toLowerCase() && t.isAvailable !== false);
  if (!transition) throw new Error(`No supported transition for ${event.ticket} from ${issue.status} to ${target}. Check the Jira workflow and transition conditions.`);
  await request(event.ticket, "/transitions", env, { transition: { id: transition.id } });
}

export async function getIssue(key, env = process.env) {
  const provider = env.JIRA_PROVIDER || "mock";
  if (provider === "mock") {
    const path = env.JIRA_FIXTURES || fileURLToPath(new URL("../../../tests/fixtures/jira/issues.json", import.meta.url));
    const all = JSON.parse(readFileSync(path, "utf8"));
    const raw = Object.hasOwn(all, key) ? all[key] : undefined;
    if (!raw) throw new Error(`Unknown issue: ${key}`);
    return normalize(raw, "jira-mock", env.JIRA_BASE_URL || DEFAULT_BASE);
  }
  if (provider === "rest") {
    const res = await request(key, `?fields=${FIELDS}`, env);
    return normalize(await res.json(), "jira-rest", env.JIRA_BASE_URL);
  }
  throw new Error(`Unknown JIRA_PROVIDER: ${provider}`);
}

async function main(argv, env) {
  const arg = argv[0];
  if (!arg) throw new Error("Usage: jira.mjs <ISSUE-KEY> | --normalize < raw.json");
  const out =
    arg === "--normalize"
      ? normalize(JSON.parse(readFileSync(0, "utf8")), "jira-stdin", env.JIRA_BASE_URL || DEFAULT_BASE)
      : await getIssue(arg, env);
  console.log(JSON.stringify(out, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), process.env).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
