# Background monitoring

From the target checkout, with `gh` authenticated and chat configured:

```sh
node <kit>/skills/ticket/scripts/waiters.mjs start <ticket> pr <pr-url> --merge
node <kit>/skills/ticket/scripts/waiters.mjs start <ticket> staging <merge-sha>
node <kit>/skills/ticket/scripts/waiters.mjs status
node <kit>/skills/ticket/scripts/waiters.mjs resume
```

Omit `--merge` for readiness monitoring. `--no-approval` requires explicit user authorization. Jobs save the checkout, target and flags under `$KOUTEI_HOME/waiters` (default `~/.koutei/waiters`). No credentials are saved. Logs sit beside job files. Keep the checkout until monitoring finishes. Failures stop with `needs`; fix them, then run `start` again. Timeouts retry after one minute. `resume` restarts pending jobs; a PID lock prevents duplicate workers.

Terminal closure leaves workers running. After reboot run `resume`, or use launchd on macOS or systemd on Linux (below). Save the following as `~/Library/LaunchAgents/com.koutei.waiters.plist`, replacing absolute paths with installed locations:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.koutei.waiters</string>
  <key>ProgramArguments</key><array>
    <string>/opt/homebrew/bin/node</string>
    <string>/Users/YOU/projects/koutei/skills/ticket/scripts/waiters.mjs</string>
    <string>resume</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>300</integer>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
    <key>KOUTEI_HOME</key><string>/Users/YOU/.koutei</string>
  </dict>
  <key>StandardOutPath</key><string>/Users/YOU/Library/Logs/koutei-waiters.log</string>
  <key>StandardErrorPath</key><string>/Users/YOU/Library/Logs/koutei-waiters-error.log</string>
</dict></plist>
```

Load with `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.koutei.waiters.plist`. Configure chat credentials in the launch environment using your existing secret management; launchd does not load shell startup files. Keep `KOUTEI_HOME` consistent. Windows uses Git Bash by default; `KOUTEI_BASH` overrides its path. On Linux, a systemd user timer runs `resume` at boot and every 5 minutes:

```ini
# ~/.config/systemd/user/koutei-waiters.service
[Unit]
Description=Resume koutei waiters

[Service]
Type=oneshot
# resume detaches workers; the default control-group kill would stop them when this unit exits.
KillMode=process
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin
Environment=KOUTEI_HOME=%h/.koutei
ExecStart=/usr/bin/env node %h/projects/koutei/skills/ticket/scripts/waiters.mjs resume
```

```ini
# ~/.config/systemd/user/koutei-waiters.timer
[Unit]
Description=Resume koutei waiters every 5 minutes

[Timer]
OnBootSec=1min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
```

Enable with `systemctl --user daemon-reload && systemctl --user enable --now koutei-waiters.timer`, and run `loginctl enable-linger "$USER"` so it runs while logged out. Put chat credentials in a mode-600 `EnvironmentFile=`; systemd does not load shell startup files either. Windows can run `resume` from Task Scheduler.

Workers preserve approval and CI gates, merge completion and saved staging skips. After merge they start staging unless skipped or completion is merge. Chat notifications are best effort; errors stay in logs. Resume the ticket in the agent to close issues, perform staging testing and clean up worktrees.

To stop, terminate the PID in the job's `.json.lock/pid` and its waiter child, then mark its job JSON `state` as `needs` before the next scheduled resume. Never remove a live lock. If a crash leaves a lock without a PID file, verify no worker runs before removing that specific lock and resuming.
