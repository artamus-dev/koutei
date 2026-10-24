<!--
Title: "type(scope): subject", a conventional commit (feat, fix, refactor, perf, docs, test, chore, ci, build, spike) with no ticket. e.g. "feat(payments): retry failed card captures". The ticket goes on the Ticket line below.
Keep the PR to one logical change. Delete any section that truly does not apply, rather than leaving it empty.
-->

## Summary

<!-- What changes and why, in 1-3 sentences a reviewer can read without opening the ticket. -->

Ticket: <!-- KEY-123, owner/repo#123, #123 or a URL -->

UI work: <!-- yes | no — classification reason -->
<!-- For UI work: UI guidance: impeccable guided the UI
     Or: UI guidance: impeccable unavailable; continued without it -->

## Type of change

- [ ] Feature
- [ ] Bug fix
- [ ] Refactor (no behavior change)
- [ ] Performance
- [ ] Docs / tests / tooling
- [ ] Breaking change (API, schema, config or behavior that callers rely on)

## Changes

<!-- The notable changes, grouped by area. Point reviewers at the file or function where review should start. -->

-

## How it was tested

<!-- Commands run and their results, the new or updated tests, and manual steps with fake data. For a bug: the test that failed before the fix and passes after. -->

- [ ] Unit / integration tests added or updated
- [ ] Full test suite passes locally
- [ ] Manually verified (steps below)

## Evidence

<!-- Screenshots or a short video for anything user-visible (before/after for fixes), using fake data only. -->

Media: <!-- required | not required -->

## Risk and rollback

<!-- Blast radius if this is wrong, migrations or data changes, feature flags, and how to roll back (revert, flag off, re-run job). -->

- Risk:
- Rollback:

## Reviewer checklist

- [ ] Scope matches the ticket; no unrelated changes
- [ ] Errors, empty and edge inputs are handled
- [ ] No secrets, credentials or real customer data in code, logs, fixtures or screenshots
- [ ] Docs, changelog notes and config examples updated where behavior changed

Cross-review: <!-- verdict, rounds, findings fixed -->
