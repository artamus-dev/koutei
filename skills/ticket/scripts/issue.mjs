#!/usr/bin/env node
import { dependencyRefs } from "./dependencies.mjs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function normalize(raw) {
  const match = /^https:\/\/[^/]+\/([^/]+\/[^/]+)\/issues\/([1-9]\d*)$/.exec(raw.url || "");
  if (!match || !raw.title || !["OPEN", "CLOSED"].includes(raw.state)) throw new Error("Invalid GitHub issue response");
  const labels = (raw.labels || []).map(label => label.name);
  const kinds = labels.map(label => label.toLowerCase());
  const type = kinds.includes("spike") ? "spike" : kinds.some(label => ["investigate", "investigation"].includes(label)) ? "investigate" : kinds.includes("bug") ? "bug" : "feature";
  const description = raw.body || "";
  const acceptance = [];
  let inAcceptance = false;
  for (const line of description.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(line)) inAcceptance = /^#{1,6}\s+acceptance criteria\s*:?[ \t]*$/i.test(line);
    else if (/^acceptance criteria\s*:?[ \t]*$/i.test(line)) inAcceptance = true;
    else if (inAcceptance) {
      const item = /^\s*(?:[-*+] |\d+\. )(?:\[[ xX]\] )?(.+)/.exec(line);
      if (item) acceptance.push(item[1].trim());
    }
  }
  const dependencies = dependencyRefs(description, match[1]);
  return { ...(dependencies.length ? { dependencies } : {}), id: `${match[1]}#${match[2]}`, title: raw.title, type, url: raw.url, status: raw.state, labels, description, acceptance, source: "github" };
}

export function issue(ref, close = false, run = args => execFileSync("gh", args, { encoding: "utf8", timeout: 15000, windowsHide: true })) {
  if (!/^[1-9]\d*$/.test(ref || "") && !/^https:\/\/[^/]+\/[^/]+\/[^/]+\/issues\/[1-9]\d*$/.test(ref || "")) throw new Error("Expected a GitHub issue number or URL");
  const read = () => normalize(JSON.parse(run(["issue", "view", ref, "--json", "number,title,body,labels,state,url"])));
  let result = read();
  if (close && result.status !== "CLOSED") {
    run(["issue", "close", result.url, "--reason", "completed"]);
    result = read();
    if (result.status !== "CLOSED") throw new Error(`Issue closure not verified: ${result.url}`);
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [ref, flag, ...rest] = process.argv.slice(2);
    if (rest.length || (flag && flag !== "--close")) throw new Error("Usage: issue.mjs <number-or-url> [--close]");
    console.log(JSON.stringify(issue(ref, flag === "--close"), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
