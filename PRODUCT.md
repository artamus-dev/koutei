# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Zero-dependency: one static page (vanilla HTML, CSS, JS) served by a small Node standard-library server with live updates over Server-Sent Events. Nothing to `npm install`.

## Users

One developer running koutei on their own Mac. They paste tickets into Claude Code or Codex and let the agent take each one from implementation to merge and staging. The dashboard sits in a browser tab beside the agent so they can see, at a glance, where every ticket is and whether anything is waiting on them.

## Product Purpose

koutei is a set of agent skills and bash scripts that turn a pasted ticket into a merged, staging-deployed change: worktree, implementation, Codex cross-review (OCR + CodeRabbit), evidence capture, PR written with the `pr` skill, Slack review request, gated squash-merge, staging check, and GitHub pre-releases. The dashboard shows the roadmap of stages and each ticket's position on it, with the detail behind each stage.

Success: the user never has to ask the agent "where is PAY-412?" and immediately spots tickets blocked on them (media to attach, approval needed, failed check, reviewer unavailable).

## Positioning

Built around this exact pipeline. It knows the stages, gates and exit codes of the kit's own scripts, so it can say *why* a ticket is stuck (Codex usage limit, stale approval, missing deploy check), not just that it is.

## Operating Context

- Runs on macOS with Docker available; served on localhost only, no auth, no hosting.
- Tickets come from GitHub Issues and are pasted into the agent.
- Four work types with different paths: feature and bug (full pipeline), spike (local prototype then standalone HTML or Markdown report), investigation (read-only report, no branch).
- CI is self-hosted Jenkins reporting through GitHub Checks; no GitHub Actions.
- Agent-agnostic: Claude Code or Codex, no dependency on T3 Code.

## Capabilities and Constraints

- Data source: the workflow appends JSON-line events (ticket, stage, status, detail, links) to `~/.koutei/events/`. The dashboard reads only those; it does not call git or GitHub.
- Delivery metadata is event-sourced: full acceptance snapshots require explicit proof labels for passes; optional token budgets and release targets are validated when recorded. Invalid optional metadata is diagnosed and ignored. Local live-ticket budget overrides are preferences, not archived history. Readiness, repeated failures, release grouping and downstream impact stay conservative when history is incomplete; polling is not a new attempt, and completing a dependency does not guarantee every downstream ticket unblocks. No dashboard operation contacts GitHub or performs remote changes.
- Stages: classify, workspace, implement, cross-review, evidence, PR, review request, merge, staging. Spikes go from implement to Done with a report link; investigations go classify then report.
- Script outcomes to surface: crossreview pass/fix/incomplete with P1/P2 findings, wait-pr ready/needs-work/timeout with ci, review (approved, stale, changes, none) and mergeable state, wait-staging deployed/failed/missing.
- Clear archives current event files by date under `~/.koutei/archives/` after confirming the ticket count, then refreshes the live board. New events start fresh histories, including for archived ticket IDs.
- Archives list dated ticket histories and reuse the full ticket receipt, read-only. Demo Clear and archives stay in memory only.
- Clear is the dashboard's only write action: it requires a same-origin request to the loopback server. The dashboard never triggers actions on PRs, merges or releases.

## Evidence on Hand

No real ticket history yet. Any sample data must be clearly fake.

## Product Principles

1. Show what needs the human first; everything else is ambient.
2. Every status explains itself: the reason, the timestamp, and the link to the PR, Jenkins build or review artifact.
3. Lightweight beats complete: no build step, no dependencies, instant load.
4. The pipeline's real stages and gates are the vocabulary; no generic project-management abstractions.
