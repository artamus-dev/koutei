#!/usr/bin/env node
// Stand-in for crossreview.sh: `reviewer.mjs <base> <outdir>`. Writes $FAKE_REVIEW as review.json,
// a codex.log naming the model, and the commit it was run on; exits with $FAKE_REVIEW_EXIT.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const [base, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
fs.writeFileSync(path.join(out, "reviewed.json"), JSON.stringify({ base, head, p3: process.env.CROSSREVIEW_P3 }));
fs.writeFileSync(path.join(out, "codex.log"), "OpenAI Codex\n--------\nmodel: fake-model-1\nsandbox: read-only\n--------\n");
const code = Number(process.env.FAKE_REVIEW_EXIT || 0);
if (code !== 2) fs.writeFileSync(path.join(out, "review.json"), process.env.FAKE_REVIEW || '{"verdict":"pass","findings":[],"notes":""}');
process.exit(code);
