# Setup

1. Install the tools:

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

5. Connect chat (see [Chat](chat.md)). In Claude, authorize the Slack connector (`/mcp`, or claude.ai connector settings). In Codex, enable the Slack app under connectors. Invite it to `#code-review`. For headless runs (review duty, launchd), also create a Slack app with a bot token, or a Teams Workflows webhook.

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

## Windows

Run `bash install.sh` from Git Bash, and install the same tools from step 1 (`gh`, `node`, `git`, `jq` and the npm CLIs) with your usual Windows package manager. On Windows the installer links skills as directory junctions (`mklink /J`) because native Windows agents cannot follow MSYS symlinks. Background waiters run Git Bash from `C:/Program Files/Git/bin/bash.exe`; set `KOUTEI_BASH` to use another bash.
