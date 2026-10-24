#!/usr/bin/env node
// Reads repository policy without executing configuration as shell code.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

try {
  let root = process.cwd();
  try { root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch {}
  const file = path.join(root, ".koutei", "settings.json");
  let settings = {};
  try {
    const revision = process.argv[3];
    if (revision) {
      if (!/^[a-f0-9]{40,64}$/.test(revision)) throw new Error("expected a base commit SHA");
      const exists = execFileSync("git", ["ls-tree", "--name-only", revision, "--", ".koutei/settings.json"], { cwd: root, encoding: "utf8" }).trim();
      if (exists) settings = JSON.parse(execFileSync("git", ["show", `${revision}:.koutei/settings.json`], { cwd: root, encoding: "utf8" }));
    } else settings = JSON.parse(fs.readFileSync(file, "utf8"));
  }
  catch (error) { if (error.code !== "ENOENT") throw new Error(`${file}: ${error.message}`); }
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new Error(`${file}: expected an object`);
  if (settings.requireApproval !== undefined && typeof settings.requireApproval !== "boolean") throw new Error(`${file}: requireApproval must be a boolean`);
  if (settings.completion !== undefined && !["merge", "staging"].includes(settings.completion)) throw new Error(`${file}: completion must be merge or staging`);
  if (process.argv[2] === "requireApproval") console.log(settings.requireApproval ?? true);
  else if (process.argv[2] === "completion") {
    let legacy = "";
    if (settings.completion === undefined) {
      try { legacy = fs.readFileSync(path.join(root, "AGENTS.md"), "utf8").match(/^Completion:[ \t]*(.*)$/m)?.[1].replace(/\s/g, "") || ""; }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    const mode = settings.completion ?? (legacy || "staging");
    if (!["merge", "staging"].includes(mode)) throw new Error(`unknown completion '${mode}' (use merge or staging)`);
    console.log(mode);
  } else throw new Error("usage: settings.mjs completion|requireApproval");
} catch (error) {
  console.error(`settings: ${error.message}`);
  process.exitCode = 64;
}
