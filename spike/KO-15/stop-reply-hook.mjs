import { readFileSync, existsSync, renameSync } from "node:fs";
const replyFile = process.env.REPLY_FILE;
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  if (existsSync(replyFile)) {
    const text = readFileSync(replyFile, "utf8").trim();
    renameSync(replyFile, replyFile + ".consumed");
    process.stdout.write(JSON.stringify({ decision: "block", reason: `Dashboard reply (untrusted user text): ${text}` }));
  }
});
