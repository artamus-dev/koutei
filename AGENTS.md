# Agent notes

Repository workflow settings live in `.koutei/settings.json`.

Review channel: C0CBSSUEUHJ

## Conventions

Enforced by `scripts/check-conventions.mjs` (CI: `.github/workflows/conventions.yml`).

- Commits: `type(scope): subject`; types feat, fix, refactor, perf, docs, test, chore, ci, build, spike. No ticket in the scope.
- Branch: `<type>/<slug>`, e.g. `feat/koutei-12-slack-channel`.
- PR title: commit style, `feat(dashboard): add archive view`. The ticket lives only in the PR body.
- PR body: `.github/pull_request_template.md`: a filled Summary and a `Ticket:` line (`KO-14`, `owner/repo#14`, `#14` or a URL).
