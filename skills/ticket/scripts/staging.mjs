import { runGh } from './gh.mjs';
import { pathToFileURL } from 'node:url';

export function checkState(checks, pattern) {
  const matching = checks.filter(c => pattern.test(c.name));
  if (!matching.length) return { status: 'missing', url: '-' };
  const failed = matching.find(c => c.status === 'completed' && ['failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure'].includes(c.conclusion));
  return { status: failed ? 'failed' : matching.every(c => c.status === 'completed' && c.conclusion === 'success') ? 'deployed' : 'pending', url: (failed || matching[0]).details_url || '-' };
}

export function staging(repo, sha, pattern, api) {
  const own = checkState(api(`repos/${repo}/commits/${sha}/check-runs?per_page=100`).check_runs, pattern);
  if (own.status === 'deployed') return own;
  const branch = api(`repos/${repo}`).default_branch;
  const head = api(`repos/${repo}/commits/${encodeURIComponent(branch)}`).sha;
  const comparison = api(`repos/${repo}/compare/${sha}...${head}?per_page=100`, true);
  const pages = Array.isArray(comparison) ? comparison : [comparison];
  if (!pages.every(p => ['ahead', 'identical'].includes(p.status))) return own;
  const commits = [...new Set(pages.flatMap(p => p.commits.map(c => c.sha)))].reverse();
  for (const commit of commits) {
    const result = checkState(api(`repos/${repo}/commits/${commit}/check-runs?per_page=100`).check_runs, pattern);
    if (result.status !== 'missing') {
      // Compare can include commits from sibling branches merged into the head.
      const ancestry = api(`repos/${repo}/compare/${sha}...${commit}`);
      if (['ahead', 'identical'].includes(ancestry.status)) return result;
    }
  }
  return own;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [repo, sha, regex] = process.argv.slice(2);
    const api = (endpoint, pages = false) => JSON.parse(runGh(['api', endpoint, ...(pages ? ['--paginate', '--slurp'] : [])], { encoding: 'utf8', windowsHide: true }));
    const result = staging(repo, sha, new RegExp(regex, 'i'), api);
    console.log(`${result.status} ${result.url}`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
