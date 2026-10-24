#!/usr/bin/env node
import { runGh } from './gh.mjs';
import { pathToFileURL } from 'node:url';

export function dependencyRefs(body, repo) {
  const refs = [];
  for (const line of body.split(/\r?\n/)) {
    if (!/^\s*(?:[-*]\s*)?Depends on\b/i.test(line)) continue;
    for (const match of line.matchAll(/(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/|(?:([\w.-]+\/[\w.-]+))?#)([1-9]\d*)/g)) {
      refs.push(`https://github.com/${match[1] || match[2] || repo}/issues/${match[3]}`);
    }
  }
  return [...new Set(refs)];
}

export function dependencies(ticket, run = runGh) {
  const read = args => JSON.parse(run(args));
  const issue = read(['issue', 'view', ticket, '--json', 'url,body']);
  const repo = new URL(issue.url).pathname.split('/').slice(1, 3).join('/');
  const refs = dependencyRefs(issue.body || '', repo);
  if (refs.includes(issue.url)) throw new Error('An issue cannot depend on itself');
  const items = refs.map(url => {
    const depRepo = new URL(url).pathname.split('/').slice(1, 3).join('/');
    const number = Number(url.split('/').at(-1));
    const searches = [`${url} in:body`, `#${number} in:body`];
    const prs = [...new Map(searches.flatMap(search => read(['pr', 'list', '-R', depRepo, '--state', 'all', '--search', search, '--limit', '100', '--json', 'url,state,headRefName,headRepositoryOwner,closingIssuesReferences,body'])).map(pr => [pr.url, pr])).values()];
    const linked = prs.filter(pr => pr.closingIssuesReferences?.some(i => i.url === url) || new RegExp(`(?:Refs|Closes|Fixes|Resolves)\\s+(?:${url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|#${number}(?!\\d))`, 'i').test(pr.body || ''));
    const merged = linked.find(p => p.state === 'MERGED');
    const open = linked.filter(p => p.state === 'OPEN');
    return { url, merged: !!merged, pr: merged?.url || open[0]?.url || null, branch: !merged && open.length === 1 && depRepo === repo && open[0].headRepositoryOwner?.login === repo.split('/')[0] ? open[0].headRefName : null };
  });
  const blocked = items.filter(d => !d.merged);
  return { dependencies: items, blocked: blocked.length > 0, base: blocked.length === 1 ? blocked[0].branch : null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(dependencies(process.argv[2]))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
