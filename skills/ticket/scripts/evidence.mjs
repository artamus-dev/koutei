#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { runGh } from './gh.mjs';
import { pathToFileURL } from 'node:url';

export function upload(files, run = (args, options = {}) => runGh(args, { encoding: 'utf8', windowsHide: true, ...options })) {
  if (process.env.KOUTEI_EVIDENCE_UPLOAD !== '1') throw new Error('Opt in with KOUTEI_EVIDENCE_UPLOAD=1; uploaded evidence remains in repository history');
  if (!files.length) throw new Error('Supply sanitized evidence files');
  const repo = JSON.parse(run(['repo', 'view', '--json', 'nameWithOwner,isPrivate']));
  if (!repo.isPrivate && process.env.KOUTEI_PUBLIC_EVIDENCE !== '1') throw new Error('Public repository: explicit KOUTEI_PUBLIC_EVIDENCE=1 is required');
  // Validate everything before making a remote write.
  const assets = files.map(file => {
    if (!/\.(png|jpe?g|gif|webp|mp4|webm)$/i.test(file)) throw new Error(`Unsupported evidence: ${file}`);
    const { size } = fs.statSync(file);
    if (!size || size > 20 * 1024 * 1024) throw new Error('Evidence must be between 1 byte and 20 MiB');
    const bytes = fs.readFileSync(file);
    if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error('Evidence must be between 1 byte and 20 MiB');
    return { bytes, name: path.basename(file) };
  });
  if (new Set(assets.map(a => a.name)).size !== assets.length) throw new Error('Evidence filenames must be unique');
  const api = (endpoint, body) => JSON.parse(run(['api', `repos/${repo.nameWithOwner}/${endpoint}`, ...(body ? ['--method', 'POST', '--input', '-'] : [])], body ? { input: JSON.stringify(body) } : {}));
  let branch;
  try { branch = api('git/ref/heads/koutei-evidence'); }
  catch (error) { if (!/404/.test(String(error.stderr || error.message))) throw error; }
  const prefix = `${Date.now()}-${crypto.randomUUID()}`;
  const tree = api('git/trees', { ...(branch ? { base_tree: api(`git/commits/${branch.object.sha}`).tree.sha } : {}), tree: assets.map(a => {
    const sha = api('git/blobs', { content: a.bytes.toString('base64'), encoding: 'base64' }).sha;
    a.bytes = null;
    return { path: `${prefix}/${a.name}`, mode: '100644', type: 'blob', sha };
  }) });
  const commit = api('git/commits', { message: 'docs: add sanitized ticket evidence', tree: tree.sha, parents: branch ? [branch.object.sha] : [] });
  if (branch) run(['api', `repos/${repo.nameWithOwner}/git/refs/heads/koutei-evidence`, '--method', 'PATCH', '--input', '-'], { input: JSON.stringify({ sha: commit.sha, force: false }) });
  else api('git/refs', { ref: 'refs/heads/koutei-evidence', sha: commit.sha });
  return assets.map(a => `https://github.com/${repo.nameWithOwner}/blob/${commit.sha}/${prefix}/${encodeURIComponent(a.name)}?raw=true`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(upload(process.argv.slice(2)).map(url => `![Evidence](${url})`).join('\n')); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
