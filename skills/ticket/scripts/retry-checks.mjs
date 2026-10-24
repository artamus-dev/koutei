import { runGh } from './gh.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export function retryChecks(repo, head, api, dir) {
  const checks = api(`repos/${repo}/commits/${head}/check-runs?per_page=100`).check_runs;
  const failures = checks.filter(c => ['failure', 'timed_out', 'startup_failure'].includes(c.conclusion));
  if (!failures.length || failures.some(c => !/jenkins/i.test(c.app?.slug || '') || !Number.isSafeInteger(c.id))) return false;
  fs.mkdirSync(dir, { recursive: true });
  const key = createHash('sha256').update(`${repo}:${head}`).digest('hex');
  const fingerprint = JSON.stringify(failures.map(c => [c.id, c.completed_at]));
  let fd;
  try { fd = fs.openSync(path.join(dir, key), 'wx'); } catch (error) { if (error.code === 'EEXIST') return fs.readFileSync(path.join(dir, key), 'utf8') === fingerprint ? 'waiting' : false; throw error; }
  fs.writeFileSync(fd, 'attempted');
  fs.closeSync(fd);
  // Consume the attempt before the API call so interrupted sessions cannot retry twice.
  for (const check of failures) api(`repos/${repo}/check-runs/${check.id}/rerequest`, 'POST');
  fs.writeFileSync(path.join(dir, key), fingerprint);
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const api = (endpoint, method) => {
      const out = runGh(['api', endpoint, ...(method ? ['--method', method] : [])], { encoding: 'utf8', windowsHide: true });
      return out.trim() ? JSON.parse(out) : null;
    };
    const result = retryChecks(...process.argv.slice(2), api, path.join(process.env.KOUTEI_HOME || path.join(os.homedir(), '.koutei'), 'check-retries'));
    process.exitCode = result === 'waiting' ? 3 : result ? 0 : 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
