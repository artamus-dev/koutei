# Setup

1. Install the tools. On macOS (on Linux, see [Linux](#linux) for the first line):

   ```sh
   brew install gh node git jq
   npm i -g @openai/codex @anthropic-ai/claude-code @alibaba-group/open-code-review @playwright/cli
   curl -fsSL https://cli.coderabbit.ai/install.sh | sh
   ```

2. Log in to each one:

   ```sh
   gh auth login
   codex login
   claude auth login
   coderabbit auth login
   ```

3. Clone this repo and run setup:

   ```sh
   gh repo clone kryoware/koutei ~/projects/koutei
   bash ~/projects/koutei/install.sh
   ```

   Setup creates agent skill directories, links Koutei's `ticket`, `prerelease` and `review-duty` into the shared `~/.agents/skills` directory and into Claude Code's (`$CLAUDE_CONFIG_DIR/skills`, default `~/.claude/skills`) and Codex's (`$CODEX_HOME/skills`, default `~/.codex/skills`) skills directories, and installs missing `pr`, `tdd`, `playwright-cli` and `impeccable` skills for both agents. It downloads complete skill folders from `mattpocock/skills`, `microsoft/playwright-cli` and `pbakaus/impeccable` using Git. Existing skills and links are preserved, including broken links (repair those manually using the reported path).

   Setup preserves existing agent configuration. `CLAUDE_CONFIG_DIR` and `CODEX_HOME` override agent homes. Issue access uses your existing `gh auth login` credentials. If an older `~/.ticket-to-ship` home exists and `~/.koutei` does not, install.sh moves it to `~/.koutei`.

4. Verify setup:

   ```sh
   SKIP_CODERABBIT=1 node ~/projects/koutei/scripts/doctor.mjs
   ```

5. Connect chat (see [Chat](chat.md)). In Claude, authorize the Slack connector (`/mcp`, or claude.ai connector settings). In Codex, enable the Slack app under connectors. Invite it to `#code-review`. For headless runs (review duty, launchd or systemd), also create a Slack app with a bot token, or a Teams Workflows webhook.

6. Make Jenkins report to GitHub. Install the Jenkins *GitHub Checks* plugin so PR builds show up in `gh pr checks`. Then publish a dedicated check after the staging deploy, on the commit that was deployed:

   ```groovy
   stage('Deploy staging') {
     when { branch 'master' }
     steps {
       sh './deploy-staging.sh'
       publishChecks name: 'deploy-staging', title: 'Staging deploy',
                     summary: "Deployed ${env.GIT_COMMIT}", detailsURL: env.STAGING_URL
     }
     post {
       failure { publishChecks name: 'deploy-staging', conclusion: 'FAILURE', title: 'Staging deploy failed' }
     }
   }
   ```

   The name only has to match `STAGING_CHECK` (default regex `staging|deploy`).

7. GitHub repo settings: allow squash merging. Turning on "Automatically delete head branches" is optional; `wait-pr.sh` deletes the branch either way.

## Linux

Install `git`, `jq`, Node.js 18+ and [`gh`](https://github.com/cli/cli/blob/trunk/docs/install_linux.md) with your package manager. For example on Debian or Ubuntu (older releases need GitHub's apt repository for `gh`, and NodeSource or `nvm` when the distro's Node.js is older than 18):

```sh
sudo apt install git jq nodejs npm gh
```

Then install the npm CLIs and CodeRabbit as in step 1. If global npm installs need root, use `nvm` or `npm config set prefix ~/.local`. Desktop notifications use `notify-send` when present. Schedule review duty and background waiters with the systemd user timers in [`skills/review-duty/SKILL.md`](../skills/review-duty/SKILL.md) and [`skills/ticket/background.md`](../skills/ticket/background.md).

## Windows

Run `bash install.sh` from Git Bash, and install the same tools from step 1 (`gh`, `node`, `git`, `jq` and the npm CLIs) with your usual Windows package manager. On Windows the installer links skills as directory junctions (`mklink /J`) because native Windows agents cannot follow MSYS symlinks. Background waiters run Git Bash from `C:/Program Files/Git/bin/bash.exe`; set `KOUTEI_BASH` to use another bash.

## Add Koutei to a repository

`koutei init` brings Koutei's conventions into another repository. Link the command once with `npm link` from this repo or `ln -s ~/projects/koutei/bin/koutei.mjs ~/.local/bin/koutei`, or call `node ~/projects/koutei/bin/koutei.mjs init`:

```sh
cd ~/projects/acme-app
koutei init --channel '#code-review'
```

It adds `.github/pull_request_template.md`, `scripts/check-conventions.mjs`, `.github/workflows/conventions.yml` (on `ubuntu-latest`, skipping bot PRs), a sample `.koutei/settings.json`, an `AGENTS.md` with the review channel and conventions, and a `CLAUDE.md` that imports it with `@AGENTS.md`. Existing files are kept: an existing `AGENTS.md` gets the Conventions section appended once, and an existing `CLAUDE.md` gets the import line if it does not mention `AGENTS.md`. Rerunning is safe.
