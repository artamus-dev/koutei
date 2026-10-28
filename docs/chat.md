# Chat: Slack, Teams

Agents use a chat **connector tool** when they have one. Scripts use `chat.mjs`, so the provider is one environment variable:

| Route | Who uses it | Post | Reply in a thread / find a PR's thread |
|---|---|---|---|
| Slack connector in Claude (claude.ai connector or Slack MCP plugin) | Agent in a Claude session | yes | yes |
| Slack app in Codex (`apps` connectors) | Agent in a Codex session | yes | yes, if the app exposes search |
| `CHAT_PROVIDER=slack`: Slack Web API with `SLACK_BOT_TOKEN`, `SLACK_CHANNEL_ID` | Scripts, launchd, systemd, any agent | yes | yes (`conversations.history` + `chat.postMessage`) |
| `CHAT_PROVIDER=slack-webhook`: `SLACK_WEBHOOK_URL` | Scripts | yes | no |
| `CHAT_PROVIDER=teams`: `TEAMS_WEBHOOK_URL` (Teams **Workflows** webhook, Adaptive Card) | Scripts | yes | no: threads need the Microsoft Graph API |
| `CHAT_PROVIDER=stdout` | An agent that will post the text with its own connector | prints | the agent does it |

Unset `CHAT_PROVIDER` picks the first one configured, in the order of the table. To swap Slack for Teams, set `CHAT_PROVIDER=teams` and `TEAMS_WEBHOOK_URL`. In Teams, create the webhook with the *Post to a channel when a webhook request is received* workflow; the old Office 365 connector webhooks are retired. Review-duty replies in Teams are new channel posts, not thread replies.

```sh
node skills/ticket/scripts/chat.mjs provider                       # which provider is active
node skills/ticket/scripts/chat.mjs notify "Ready to test in staging: PAY-412"
node skills/ticket/scripts/chat.mjs reply <pr-url> "Status update"    # threads on Slack
```

## Get a Slack bot token

Only needed for headless runs (review duty, launchd, systemd, scripts) and thread replies outside an agent session. Agent sessions can use their Slack connector instead.

1. Open <https://api.slack.com/apps>, **Create New App**, **From scratch**, pick the workspace.
2. **OAuth & Permissions**, **Bot Token Scopes**: add `chat:write` and `channels:history` (`groups:history` for a private channel).
3. **Install to Workspace**, then copy the **Bot User OAuth Token** (`xoxb-...`).
4. In the review channel run `/invite @your-app`.
5. Get the channel ID: channel name, **View channel details**, bottom of the **About** tab. It is also the last URL segment, e.g. `C0CBSSUEUHJ` in `.../archives/C0CBSSUEUHJ`.
6. Keep the token in the environment of whatever runs the scripts (shell profile, the launchd plist, or a mode-600 systemd `EnvironmentFile`), never in the repo or a file. Put the non-secret settings in `~/.koutei/.env` (`$KOUTEI_HOME/.env`; start from [`.env.example`](../.env.example)). `chat.mjs` and review duty load it; real environment variables win:

```sh
# ~/.koutei/.env
SLACK_CHANNEL_ID=C0CBSSUEUHJ
SLACK_USER_ID=U0123ABCD
```

```sh
export SLACK_BOT_TOKEN=xoxb-...
node skills/ticket/scripts/chat.mjs provider   # prints: slack
```

`SLACK_USER_ID` is your member ID (profile, **...**, **Copy member ID**); review duty needs it.
