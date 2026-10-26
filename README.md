# koutei

Paste a ticket into Claude Code (or Codex) and get from implementation to a merged PR and a "ready to test in staging" ping, with Codex as an independent reviewer. A second command cuts a GitHub pre-release with a changelog.

The ticket workflow works with CI providers such as Jenkins through the GitHub Checks they publish. This repository uses GitHub Actions for its own tests and manual pre-releases. Everything else is `git`, `gh`, and small bash and Node scripts that run on Linux, on macOS's stock bash 3.2, and on Windows through Git Bash.

It also works the other side of review: **review duty** watches for PRs you are asked to review, reviews them for you, and reports back in Slack. It approves only trivial, clean PRs.

![The koutei dashboard: the Needs you strip and a rail of tickets by stage](docs/images/dashboard-rail.png)

## Quick start

1. Install the tools and log in to each one. On Linux, replace `brew` with your package manager ([Setup on Linux](docs/setup.md#linux)).

   ```sh
   brew install gh node git jq
   npm i -g @openai/codex @anthropic-ai/claude-code @alibaba-group/open-code-review @playwright/cli
   curl -fsSL https://cli.coderabbit.ai/install.sh | sh
   ```

   ```sh
   gh auth login
   codex login
   claude auth login
   coderabbit auth login
   ```

2. Clone this repo and run setup.

   ```sh
   gh repo clone kryoware/koutei ~/projects/koutei
   bash ~/projects/koutei/install.sh
   ```

3. Check setup. Prefix `SKIP_CODERABBIT=1` if you skip CodeRabbit.

   ```sh
   cd ~/projects/koutei && npm run doctor
   ```

4. See the dashboard with fake data, then open http://127.0.0.1:4477.

   ```sh
   npm run demo
   ```

5. Paste a ticket into Claude Code or Codex, starting with `/ticket`. Give a GitHub issue number or URL, or the ticket text.

   ```text
   /ticket 412
   ```

Full setup, including chat, Jenkins checks, Linux and Windows: [Setup](docs/setup.md). To add Koutei's PR template, conventions check and agent notes to another repository, run `koutei init` there ([details](docs/setup.md#add-koutei-to-a-repository)).

## Documentation

- [How it works](docs/how-it-works.md): the stages, gates and review flow from ticket to staging.
- [Setup](docs/setup.md): tools, logins, installer, chat, Jenkins checks, Linux, Windows and `koutei init`.
- [Usage](docs/usage.md): running tickets, pre-releases and the scripts by hand.
- [Examples](docs/examples.md): features, bugfixes, spikes and investigations.
- [Dashboard](docs/dashboard.md): the rail, list, releases, receipts, archives and alerts.
- [Review duty](docs/review-duty.md): reviewing PRs others request, and when it approves.
- [Chat: Slack, Teams](docs/chat.md): connectors, webhooks and the `chat.mjs` providers.
- [Configuration](docs/configuration.md): repository policy and environment variables.
- [Scripts](docs/scripts.md): exit codes and output of each script.
- [Troubleshooting](docs/troubleshooting.md): common failures and their fixes.
- [FAQ](docs/faq.md): short answers to recurring questions.
- [Contributing](docs/contributing.md): conventions, tests, CI/CD.

To browse them as a site, run `npx -y serve docs` from the repo root and open the printed URL; see [Documentation site](docs/contributing.md#documentation-site).
