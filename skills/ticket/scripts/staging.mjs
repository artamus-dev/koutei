import { runGh } from './gh.mjs';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export function checkState(checks, pattern) {
  const matching = checks.filter(c => pattern.test(c.name));
  if (!matching.length) return { status: 'missing', url: '-' };
  const failed = matching.find(c => c.status === 'completed' && ['failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure'].includes(c.conclusion));
  return { status: failed ? 'failed' : matching.every(c => c.status === 'completed' && c.conclusion === 'success') ? 'deployed' : 'pending', url: (failed || matching[0]).details_url || '-' };
}

// tojson keeps each projected page on one line however gh or jq formats output.
const RUNS = '{check_runs:[.check_runs[]|{name,status,conclusion,details_url}]}|tojson';
const STATUS = '{status:.status}|tojson';
const COMPARE = '(if type=="array" then .[] else . end)|{status:.status,commits:[.commits[].sha]}|tojson';

// `cache` (optional, plain object) keeps the head comparison and ancestry verdicts across polls; check runs are always fetched fresh.
export function staging(repo, sha, pattern, api, cache = {}) {
  const own = checkState(api(`repos/${repo}/commits/${sha}/check-runs?per_page=100`, false, RUNS).check_runs, pattern);
  if (own.status === 'deployed') return own;
  const branch = api(`repos/${repo}`, false, '{default_branch:.default_branch}|tojson').default_branch;
  const head = api(`repos/${repo}/commits/${encodeURIComponent(branch)}`, false, '{sha:.sha}|tojson').sha;
  if (cache.repo !== repo || cache.sha !== sha) Object.keys(cache).forEach(k => delete cache[k]), Object.assign(cache, { repo, sha });
  if (cache.head !== head) {
    const comparison = api(`repos/${repo}/compare/${sha}...${head}?per_page=100`, true, COMPARE);
    const pages = Array.isArray(comparison) ? comparison : [comparison];
    Object.assign(cache, { head, eligible: pages.every(p => ['ahead', 'identical'].includes(p.status)), commits: [...new Set(pages.flatMap(p => (p.commits || []).map(c => c.sha ?? c)))].reverse(), ancestry: {} });
  }
  if (!cache.eligible) return own;
  for (const commit of cache.commits) {
    const result = checkState(api(`repos/${repo}/commits/${commit}/check-runs?per_page=100`, false, RUNS).check_runs, pattern);
    if (result.status !== 'missing') {
      // Compare can include commits from sibling branches merged into the head.
      cache.ancestry[commit] ??= ['ahead', 'identical'].includes(api(`repos/${repo}/compare/${sha}...${commit}`, false, STATUS).status);
      if (cache.ancestry[commit]) return result;
    }
  }
  return own;
}

// gh --paginate --jq prints one value per page, so accept a single JSON document or one document per line.
const parse = out => { try { return JSON.parse(out); } catch { return out.split('\n').map(line => line.trim()).filter(Boolean).map(line => JSON.parse(line)); } };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [repo, sha, regex] = process.argv.slice(2);
    const api = (endpoint, pages = false, jq) => parse(runGh(['api', endpoint, ...(pages ? ['--paginate'] : []), ...(jq ? ['--jq', jq] : [])], { encoding: 'utf8', windowsHide: true }));
    const file = process.env.STAGING_CACHE;
    let cache = {};
    if (file) try { cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    const result = staging(repo, sha, new RegExp(regex, 'i'), api, cache);
    if (file) try { fs.writeFileSync(file, JSON.stringify(cache)); } catch {}
    console.log(`${result.status} ${result.url}`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
