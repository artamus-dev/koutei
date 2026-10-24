# Agent notes

Completion: merge

Review channel: C0CBSSUEUHJ

## Conventions

Enforced by `scripts/check-conventions.mjs` (CI: `.github/workflows/conventions.yml`).

- Commits: `type(scope): subject`; types feat, fix, refactor, perf, docs, test, chore, ci, build, spike. No ticket in the scope.
- Branch: `<type>/<slug>`, e.g. `feat/koutei-12-slack-channel`.
- PR title: commit style with the ticket last: `feat(dashboard): add archive view (KO-14)`.
- PR body: `.github/pull_request_template.md` (needs a filled Summary and a `Ticket: KO-14` line).
