# Review duty

```mermaid
flowchart LR
    GH[GitHub review request] --> RV
    SL[Slack message that tags you<br/>and links a PR] --> RV
    RV[Read-only review:<br/>OCR + CodeRabbit + Codex] --> G{Small, no sensitive paths,<br/>no P1/P2, CI green,<br/>head unchanged?}
    G -->|yes| AP[Approve the reviewed commit]
    G -->|no| CM[Comment review;<br/>you give final approval]
    AP --> RP[Reply in the Slack thread]
    CM --> RP
```

`skills/review-duty/scripts/review-duty.mjs` covers the PRs other people ask you to review. Each pass:

1. Finds requests. On GitHub these are PRs with you as a requested reviewer. In Slack they are messages in the review channel that tag you and link a PR.
2. Reviews the PR head read-only with the same `crossreview.sh` (OCR + CodeRabbit + Codex, plus P3 "worth knowing" items). It never builds or runs the PR's code.
3. Posts **one GitHub review** that starts with a disclaimer:

   ```markdown
   > [!NOTE]
   > **AI-generated review.** Posted automatically on behalf of @you by an LLM (`gpt-6-luna`, with OpenCodeReview and CodeRabbit). It can be wrong.
   > This is not an approval. @you gives the final approval.
   ```

   The review also carries a findings table sorted P1 → P3, an inline comment on each diff line it flags, and the reasons it did not auto-approve. The model name comes from the actual Codex run.
4. **Replies in Slack**, in the request's thread. When the request came from GitHub, it replies in the channel thread that links the PR. The reply gives the PR's status, the findings by priority and either "Approved automatically" or "Final approval: please check with @you".

It **approves only when every condition below holds**:

- 50 lines or fewer, across 5 files or fewer.
- No sensitive paths, renames included: CI, Docker, build scripts, dependency manifests, lockfiles, migrations, agent and reviewer rule files, auth, payment and similar.
- All reviewers completed with zero P1/P2 findings.
- CI is green.
- The head is unchanged since the review. The approval is pinned to the reviewed commit.

The model's verdict is only one of these conditions. A PR that tricks the model into reporting nothing still has to be small, avoid sensitive paths (including `AGENTS.md`, `CLAUDE.md` and reviewer configs, which the reviewers read), and pass CI. If a later commit is not approvable, review duty dismisses its own earlier approval. Everything else gets a comment review and waits for you.

```sh
node skills/review-duty/scripts/review-duty.mjs --dry-run      # print what it would post
node skills/review-duty/scripts/review-duty.mjs --pr <url>     # one PR
```

Run it every 5 minutes with launchd (macOS) or a systemd user timer (Linux); both units and the Slack app scopes are in [`skills/review-duty/SKILL.md`](../skills/review-duty/SKILL.md). Thresholds and paths are configurable (see [Configuration](configuration.md)), and `AUTO_APPROVE=0` turns approvals off.
