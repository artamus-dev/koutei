import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bash = [process.env.E2E_BASH, "bash", "C:/Program Files/Git/bin/bash.exe", "C:/Program Files/Git/usr/bin/bash.exe"].filter(Boolean).find(command => {
  const result = spawnSync(command, ["-c", "uname -s"], { encoding: "utf8" });
  return result.status === 0 && (process.platform !== "win32" || /MSYS|MINGW|CYGWIN/.test(result.stdout));
});

test("event.sh waits through an archive rename and appends only to the new live log", { skip: !bash, timeout: 10000 }, async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "koutei-event-lock-"));
  const events = path.join(home, "events");
  const archives = path.join(home, "archives");
  fs.mkdirSync(events);
  fs.mkdirSync(archives);
  const file = path.join(events, "TEST-LOCK.jsonl");
  const original = JSON.stringify({ ticket: "TEST-LOCK", stage: "implement", status: "start" }) + "\n";
  fs.writeFileSync(file, original);

  const lock = file + ".event-lock";
  const holder = spawn(process.execPath, ["-e", `const fs=require('fs'); fs.mkdirSync(${JSON.stringify(lock)}); process.stdout.write('locked\\n'); process.stdin.once('data',()=>fs.rmdirSync(${JSON.stringify(lock)}));`], { stdio: ["pipe", "pipe", "inherit"] });
  const holderDone = new Promise((resolve, reject) => holder.once("exit", code => code === 0 ? resolve() : reject(new Error(`lock holder exited ${code}`))));
  let writer;
  let writerDone;
  t.after(async () => {
    if (holder.exitCode === null && holder.signalCode === null) holder.stdin.end("release");
    await holderDone.catch(() => {});
    if (writer) {
      if (writer.exitCode === null && writer.signalCode === null) setTimeout(() => writer.kill(), 2000).unref();
      await writerDone.catch(() => {});
    }
    fs.rmSync(home, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => {
    holder.stdout.once("data", resolve);
    holder.once("error", reject);
  });
  const eventScript = path.join(root, "skills/ticket/scripts/event.sh").replace(/\\/g, "/");
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^path$/i.test(key)));
  env.KOUTEI_HOME = home;
  env.PATH = `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? process.env.Path ?? ""}`;
  writer = spawn(bash, [eventScript, "TEST-LOCK", "evidence", "ok", "concurrent writer"], { env, cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  writerDone = new Promise((resolve, reject) => {
    writer.once("exit", code => code === 0 ? resolve(code) : reject(new Error(`event.sh exited ${code}`)));
    writer.once("error", reject);
  });
  let stderr = "";
  writer.stderr.on("data", chunk => { stderr += chunk; });
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(fs.readFileSync(file, "utf8"), original, "writer must wait while the lock is held");

  const archivedFile = path.join(archives, "fake-clear", path.basename(file));
  fs.mkdirSync(path.dirname(archivedFile));
  fs.renameSync(file, archivedFile);
  holder.stdin.end("release");
  const result = await writerDone.catch(error => { throw new Error(`${error.message}: ${stderr}`); });
  await holderDone;
  assert.equal(result, 0);
  assert.equal(fs.readFileSync(archivedFile, "utf8"), original, "archived history must remain unchanged");
  assert.match(fs.readFileSync(file, "utf8"), /concurrent writer/, "waiting progress must create the new live log");
});
