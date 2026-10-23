# Examples

Each example shows what you paste, what the agent does, where it stops for you, and the final report. Tickets, names and data are made up.

- [Feature (UI)](#feature-ui)
- [Feature (backend only)](#feature-backend-only)
- [Bugfix](#bugfix)
- [Spike](#spike)
- [Investigation](#investigation)
- [Pre-release](#pre-release)
- [Review duty (someone else's PR)](#review-duty-someone-elses-pr)
- [Resuming and steering](#resuming-and-steering)

## Feature (UI)

You paste:

```text
/ticket
PAY-412 Show pending transfers on the dashboard
Type: Story
Users can't tell whether a transfer went through until it settles.
Acceptance criteria:
1. Pending transfers appear above settled ones with a "Pending" chip
2. Tapping a pending transfer opens its detail screen
3. Empty state "No pending transfers" when there are none
```

What happens:

1. **Classify**: feature. `UI work: yes — adds a Pending chip, transfer detail screen and empty-state copy`. The agent restates the three criteria as a checklist and records that detail in `classify ok`, with `data={"ui":true,"uiReason":"Adds a Pending chip, transfer detail screen and empty-state copy"}`. The dashboard shows the classification detail.
2. **Workspace**: `git worktree add ../app-PAY-412 -b feat/PAY-412-pending-transfers origin/master`.
3. **Implement**: invoke `impeccable` before building the interface; tests first for the sorting and the empty state (`tdd` skill), then the UI. If impeccable is unavailable, tell the user to run `bash <kit>/install.sh` and install the external skill if still missing, record the fallback, and continue without it. Typecheck and focused tests along the way, the full suite at the end. Commits such as `feat(dashboard): show pending transfers first`.
4. **Cross-review**: `crossreview.sh master`. Round 1 returns:

   ```json
   {"verdict":"fix","findings":[{"severity":"P2","path":"src/dashboard/sort.ts","line":18,
     "source":"coderabbit","problem":"Transfers with a null settledAt fall into the wrong group",
     "fix":"Treat null settledAt as pending"}],"notes":""}
   ```

   The agent fixes it, adds a test for null `settledAt`, commits, and reruns. Round 2 passes.
5. **Evidence**: `docker compose up -d --wait`, seeds fake transfers, uses `playwright-cli` to capture one screenshot per criterion plus a short video of criterion 2, then opens each image to confirm it shows the criterion.
6. **PR**: a draft with the `pr` template. The Summary is a component diff (`<Dashboard>` gains `<PendingSection>`), Evidence holds before/after screenshots, Merge Danger is two-way door / layout. Footer:

   ```text
   Ticket: PAY-412 https://jira.example.com/browse/PAY-412
   Media: required
   Cross-review: pass after 2 rounds, 1 P2 fixed
   UI work: yes — adds a Pending chip, transfer detail screen and empty-state copy
   UI guidance: impeccable guided the UI
   ```

   For the unavailable-skill fallback, use `UI guidance: impeccable unavailable; continued without it` instead.

7. **Stops for you**: "Attach `.git/worktrees/app-PAY-412/evidence/pending-1.png`, `pending-2.mp4` and `empty.png` to PR #418, then say 'attached'." You drag them in and reply.
8. **Ready + Slack**: `gh pr ready`, then posts to `#code-review`:

   ```text
   Review please: feat(dashboard): show pending transfers first
   https://github.com/acme/app/pull/418 · PAY-412
   Pending transfers sorted above settled with a chip; empty state added. · Media: required · Merge danger: two-way/layout
   ```

9. **Merge**: `wait-pr.sh .../418 --merge --timeout 110` runs in the background (restarted if it times out). Jenkins checks go green; a teammate approves; the script squash-merges, deletes the branch and prints the merge SHA.
10. **Staging**: `wait-staging.sh <sha>` waits for Jenkins's `deploy-staging` check, then Slack: `Ready to test in staging: feat(dashboard): show pending transfers first https://jenkins.example.com/job/app/job/master/231/`. The worktree is removed.

Final report:

```text
feature · PR #418 merged (squash 3f2a9c1) · cross-review pass (2 rounds) · media attached
staging: https://jenkins.example.com/job/app/job/master/231/ · skipped gates: none
```

## Feature (backend only)

```text
/ticket
API-77 Add rate limiting to POST /v1/exports
Limit to 10 requests/minute per API key, return 429 with Retry-After.
```

Same flow as above, with these differences:

- Classification: `UI work: no — changes API rate limits and response headers only`. Record it as the `classify ok` detail with `data={"ui":false,"uiReason":"Changes API rate limits and response headers only"}`. Never invoke impeccable; implementation follows the existing backend flow. The PR repeats the UI decision and reason without a UI guidance line.
- Evidence is test output, not screenshots: the new integration test's run showing 10 accepted, the 11th rejected with `429` and a `Retry-After` header. The PR says `Media: not required`, so it is marked ready straight away with no stop for attachments.
- The Merge Danger section calls out blast radius `api-consumers`: clients that exceed the limit start receiving 429s.
- Services such as Redis come from the repo's `docker compose` file during tests and are stopped afterwards.

## Bugfix

```text
/ticket bug:
SUP-1093 Monthly total is off by a cent for some users
Reported for accounts with exactly 3 transactions of 33.33. Shows 99.98 instead of 99.99.
```

What changes compared with a feature:

1. **Reproduce first**: the agent writes a failing test that encodes the report, before touching any code:

   ```text
   monthlyTotal([33.33, 33.33, 33.33]) == 99.99   FAILS (got 99.98)
   ```

2. **Root cause, not symptom**: it finds the rounding in the shared `sumAmounts()` helper (float accumulation, then truncation) and greps every caller. The fix goes into the helper once, so the export and widget totals that call it are fixed too, and the PR lists those callers.
3. **Evidence**: the same test failing on `master` and passing on the branch. If the bug was visible in the UI, it also captures before/after screenshots of the total.
4. **Branch and title**: `fix/SUP-1093-cent-rounding`, `fix(totals): sum amounts in minor units`.
5. Cross-review, PR, Slack, merge and staging run as for a feature. The staging message tells you what to check: "Ready to test in staging: open an account with 3 × 33.33, expect 99.99".

Urgent hotfix: say so in the message (`/ticket bug: hotfix, ...`). The flow is the same; tell the agent if a specific reviewer should get a direct Slack ping as well as the channel.

## Spike

```text
/ticket spike:
ARCH-31 Can we replace polling with server-sent events for live balances?
Time-box: half a day. Need: feasibility, rough effort, risks.
```

What happens:

1. **Branch**: `spike/ARCH-31-sse-balances` in its own worktree.
2. **Throwaway prototype**: a minimal SSE endpoint and client subscription, enough to measure reconnect behavior and how many connections one instance holds. No polish, no coverage target, no cross-review.
3. **Report** at `~/.koutei/reports/ARCH-31.html`, generated with `report.mjs ARCH-31 < findings.json`. The JSON has six text fields (`question`, `answer`, `evidence`, `options`, `recommendation`, `followups`). The standalone HTML opens offline; ask for Markdown to get `ARCH-31.md` with the same findings. The report includes:

   ```markdown
   ## Question
   Can SSE replace balance polling?

   ## Answer
   Feasible. Main risk is the load balancer's 60s idle timeout.

   ## Evidence
   Local prototype held 100 fake connections and reconnected after interruption.

   ## Options
   | Option | Effort | Tradeoff |
   |---|---|---|
   | SSE + 30s heartbeat | ~3 days | Simple; needs sticky sessions |
   | WebSockets | ~5 days | Bidirectional; more infrastructure |
   | Keep polling, 15s | 0.5 day | No infrastructure change; 4x request volume |

   ## Recommendation
   SSE with heartbeat.

   ## Follow-up tickets
   - Add SSE balance stream behind a feature flag (acceptance criteria: ...)
   - Raise LB idle timeout to 120s (acceptance criteria: ...)
   ```

4. **Deliver**: open the report offline, check all six sections, and give the user its absolute path. Record `event.sh ARCH-31 done ok "Spike report delivered" link=/reports/ARCH-31.html`; the dashboard receipt links the report and tracker sync marks Done. Stop prototype services, return to the original checkout, and remove the verified throwaway worktree and local branch. Nothing is pushed; no PR, review request, merge, or staging step runs. Report any tracker or cleanup failure. Paste a follow-up ticket back into `/ticket` to build it for real.

## Investigation

```text
/ticket investigate:
OPS-58 Why did checkout latency double since Tuesday?
```

What happens: no branch, no worktree, no edits, no PR. The agent reads the code, `git log --since`, recent merged PRs (`gh pr list --state merged`), and any logs or dashboards you give it access to. Then it replies:

```text
Question: why did checkout p95 go from ~300ms to ~600ms after Tuesday?
Answer: PR #402 added a per-item inventory lookup inside the cart loop (N+1).
Evidence:
- src/checkout/cart.ts:88  inventory.get(item.id) inside for-loop (added in #402, merged Tue 14:10)
- Jenkins perf job #512 vs #509: checkout p95 310ms -> 640ms
Options:
- Batch the lookup with inventory.getMany(ids) (small, low risk)  <- recommended
- Cache inventory for 30s (bigger change, stale-stock risk)
Follow-ups:
- PERF: batch inventory lookup in checkout (AC: one inventory call per cart; p95 back under 350ms)
```

Paste the follow-up into `/ticket bug:` to fix it. Ask "post this to Slack" if the team should see it.

## Pre-release

```text
/prerelease
```

The agent runs the dry run and shows:

```text
repo:     acme/app
target:   master@5d1936cb319c2ef1c077511310e91b49e94d6a7e
previous: v0.11.3
tag:      v0.12.0-rc.1 (minor)
--- release notes ---
## What's Changed
### Features
* feat(dashboard): show pending transfers first by @dev in #418
### Fixes
* fix(totals): sum amounts in minor units by @dev in #421
**Full Changelog**: https://github.com/acme/app/compare/v0.11.3...v0.12.0-rc.1
```

It asks "Create v0.12.0-rc.1?". After your yes it runs `prerelease.sh --yes` and posts the release URL to Slack. A second run before the stable release produces `v0.12.0-rc.2`. Override the bump with `/prerelease --bump patch`.

It refuses when the default branch head has failed checks, or when nothing was merged since the last stable tag.

## Review duty (someone else's PR)

Alice opens `acme/app#431` and asks you for a review on GitHub, and also posts in `#code-review`:

```text
Review please: fix(totals): round refunds per line  https://github.com/acme/app/pull/431 · PAY-430
```

On its next pass (launchd, every 5 minutes) review duty finds the request, reviews the head commit read-only, and finds one P2 and one P3. The PR is 38 lines in 2 files and CI is green, but the P2 blocks auto-approval. GitHub gets a COMMENT review:

```markdown
> [!NOTE]
> **AI-generated review.** Posted automatically on behalf of @you by an LLM (`gpt-6-luna`, with OpenCodeReview and CodeRabbit). It can be wrong.
> This is not an approval. @you gives the final approval.

**Reviewed commit:** `4e1c2d9` · **CI:** green · **Findings:** P1 0 · P2 1 · P3 1

| # | Severity | Location | Issue |
|---|---|---|---|
| 1 | P2 | `src/refunds.ts:57` | Rounds each line but the order total still sums unrounded amounts |
| 2 | P3 | `src/refunds.test.ts:12` | No test for a zero-amount line |
```

The Slack thread under Alice's message gets:

```text
[AI review] fix(totals): round refunds per line (#431) by alice · commit 4e1c2d9
Automated review by an LLM (gpt-6-luna, with OpenCodeReview and CodeRabbit) on behalf of @you. Not a human review; it can be wrong.
Status: CI green · P1 0 · P2 1 · P3 1
Not approved. Final approval: please check with @you. Auto-approval blocked by: 1 P1/P2 finding(s).
What to look at, by priority:
1. P2 src/refunds.ts:57 Rounds each line but the order total still sums unrounded amounts
2. P3 src/refunds.test.ts:12 No test for a zero-amount line
```

You read the two items, check the P2 yourself, and approve or request changes. A one-line typo fix with green CI and no findings would instead get "Approved automatically" in both places.

Try it without posting anything: `node skills/review-duty/scripts/review-duty.mjs --pr https://github.com/acme/app/pull/431 --dry-run`.

## Resuming and steering

- **Interrupted mid-flow**: run `/ticket PAY-412 resume`. The agent finds the worktree `../<repo>-PAY-412`, the branch and any open PR (`gh pr list --head <branch>`), and continues from the first unfinished stage.
- **New commits after approval**: an approval only counts for the commit it was given on. After a fix is pushed, `wait-pr.sh` shows `review=stale` and waits for a fresh approval and fresh green checks. `--match-head-commit` also refuses the merge if someone pushes between the last poll and the merge call.
- **You want to merge yourself**: say "stop before merge". The agent runs `wait-pr.sh` without `--merge` and reports when the PR is ready.
- **Skip a gate**: say so explicitly, for example "merge on green CI, no approval needed". The agent records every skipped gate in the final report.
