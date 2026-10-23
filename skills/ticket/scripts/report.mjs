#!/usr/bin/env node
// Usage: report.mjs <ticket> [--markdown] < findings.json
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

try {
  const [ticket, format, ...extra] = process.argv.slice(2);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(ticket || "") || (format && format !== "--markdown") || extra.length) {
    throw new Error("Usage: report.mjs <ticket> [--markdown] < findings.json");
  }
  const findings = JSON.parse(fs.readFileSync(0, "utf8"));
  const sections = { question: "Question", answer: "Answer", evidence: "Evidence", options: "Options and tradeoffs", recommendation: "Recommendation", followups: "Follow-up tickets" };
  for (const key of Object.keys(sections)) {
    if (typeof findings?.[key] !== "string" || !findings[key].trim()) throw new Error(`Missing nonempty text: ${key}`);
  }
  const escape = (text) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const markdown = format === "--markdown";
  const body = markdown
    ? `# ${ticket} — Spike findings\n\n` + Object.entries(sections).map(([key, title]) => `## ${title}\n\n${findings[key]}\n`).join("\n")
    : `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escape(ticket)} — Spike findings</title>
<style>body{max-width:52rem;margin:3rem auto;padding:0 1.5rem;background:#faf9f6;color:#252523;font:18px/1.6 system-ui,sans-serif}h1{line-height:1.2}h2{font-size:1.2rem;margin-top:2.5rem}p{white-space:pre-wrap;overflow-wrap:anywhere}</style>
<h1>${escape(ticket)} — Spike findings</h1>
${Object.entries(sections).map(([key, title]) => `<section><h2>${title}</h2><p>${escape(findings[key])}</p></section>`).join("\n")}
</html>\n`;
  const dir = path.resolve(process.env.KOUTEI_HOME || path.join(os.homedir(), ".koutei"), "reports");
  fs.mkdirSync(dir, { recursive: true });
  const name = `${ticket}.${markdown ? "md" : "html"}`;
  const file = path.join(dir, name);
  // Publish only a complete report; an interrupted write keeps the previous report.
  const temporary = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(temporary, body, { flag: "wx", mode: 0o600 }); fs.renameSync(temporary, file); }
  finally { fs.rmSync(temporary, { force: true }); }
  console.log(JSON.stringify({ path: file, link: `/reports/${name}` }));
} catch (error) {
  console.error(`report.mjs: ${error.message}`);
  process.exitCode = 1;
}
