#!/usr/bin/env node
import { runGh } from './gh.mjs';
import { pathToFileURL } from 'node:url';

export function revert(pr, run = runGh) {
  const original = JSON.parse(run(['pr', 'view', pr, '--json', 'state,mergeCommit,baseRefName,url']));
  if (original.state !== 'MERGED' || !/^[a-f0-9]{40}$/.test(original.mergeCommit?.oid || '')) throw new Error('Revert requires a verified merged PR');
  // GitHub creates a draft revert PR without touching the active checkout.
  const url = run(['pr', 'revert', original.url, '--draft', '--title', `revert: ${original.url}`, '--body-file', '-'], { input: `Reverts ${original.url} after staging failure.\n\nValidation and cross-review pending; follow the ticket workflow before marking ready.` }).trim();
  return { url, base: original.baseRefName, reverted: original.mergeCommit.oid };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(revert(process.argv[2]))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
