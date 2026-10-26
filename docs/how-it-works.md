# How it works

```mermaid
flowchart TD
    T[Paste ticket] --> C{Classify}
    C -->|investigate| I[Read-only report:<br/>answer, evidence, follow-up tickets]
    C -->|spike| S[Local throwaway worktree] --> SP[Offline HTML or Markdown report] --> SD[Done and clean up]
    C -->|feature / bug| W[git worktree on new branch]
    W --> IM[Implement<br/>bug: failing test first]
    IM --> R[crossreview.sh<br/>OCR + CodeRabbit on host<br/>Codex reviews read-only]
    R -->|fix findings, max 3 rounds| IM
    R -->|pass| E[Evidence: screenshots/video<br/>skipped when not user-visible]
    E --> PR[Draft PR, body from pr skill]
    PR --> RD[Ready for review] --> SL2[Slack: review request]
    SL2 --> WP[wait-pr.sh --merge<br/>checks green + approved]
    WP -->|failed check / changes requested| IM
    WP -->|squash merge, delete branch| WS[wait-staging.sh<br/>Jenkins deploy check on merge SHA]
    WS --> N[Slack: ready to test in staging]
```

| Stage | What runs | Gate |
|---|---|---|
| Classify | `ticket` skill reads the ticket and picks feature, bug, spike or investigate | Asks one question only when the acceptance criteria are too vague to act on |
| Workspace | `git worktree add ../<repo>-<id> -b <branch> origin/<base>` | Your main checkout is never touched |
| Implement | The agent, with the `tdd` skill when available | Tests and typecheck pass locally |
| Cross-review | `crossreview.sh`: OCR picks files and rules, CodeRabbit reviews, then `codex exec -s read-only` verifies both and adds its own findings | Codex verdict `pass`. Any reviewer failure stops the run; it never falls back to a different reviewer |
| Evidence | `playwright-cli` (web) or `adb` (Android), fake data, saved in `<git-dir>/evidence/` | Skipped for backend-only changes |
| PR | `pr` skill, else the repo's own PR template, else the bundled [`pull_request_template.md`](../skills/ticket/templates/pull_request_template.md); plus ticket, media and review lines | Stays draft until media is attached |
| Review request | The agent's chat connector (Slack in Claude or Codex, or Teams) posts to `#code-review` | Falls back to `chat.mjs`, then `notify.sh` ([Chat](chat.md)) |
| Merge | `wait-pr.sh --merge` polls `gh pr view` | Every check green, not draft, no conflict, current head commit approved, no changes requested, head unchanged since the checks were read |
| Staging | `wait-staging.sh` polls check runs on the merge commit | A check named like `staging` or `deploy` completes successfully |
| Pre-release | `prerelease` skill + `prerelease.sh` | No failed checks on the remote default branch head; you confirm before anything is created |

Why the review is split like that: Codex's read-only sandbox blocks the network calls and cache writes that OCR and CodeRabbit need. So the script runs those two on the host, writes their output to files, and Codex reads the files while reviewing the diff itself. Codex never edits code; the implementing agent fixes the findings.
