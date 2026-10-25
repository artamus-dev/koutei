// Fake sample data for previews and screenshots. No real companies, people or URLs.
// demoEvents(now) -> events with timestamps relative to now. nextDemoEvent(state, now) -> next scripted DATA-12 event;
// state is { events: demoEvents(now), step: 0 } and is mutated: the event is appended, and the ticket is reset after "done".

const MIN = 60000;
const ISSUES = "https://github.com/acme/app/issues/";
const PR = (repo, n) => `https://github.acme.test/${repo}/pull/${n}`;
const JENKINS = (job, n) => `https://jenkins.acme.test/job/${job}/job/master/${n}/`;

// steps: [minutes before now, stage, status, detail, extra fields]
function ticket(key, meta, steps, now) {
  return steps.map(([ago, stage, status, detail, extra], i) => ({
    ts: new Date(now - ago * MIN).toISOString(),
    ticket: key,
    stage,
    status,
    ...(detail ? { detail } : {}),
    ...(i === 0 ? { title: meta.title, type: meta.type, repo: meta.repo, url: ISSUES + key.replace(/\D/g, "") } : {}),
    ...(i === 0 && DELIVERY_META[key] ? { data: DELIVERY_META[key] } : {}),
    ...extra,
  }));
}

const classify = (ago) => [
  [ago, "classify", "start", "Reading the ticket"],
  [ago - 2, "classify", "ok", "Typed and acceptance criteria restated"],
];
const workspace = (ago, branch) => [
  [ago, "workspace", "start", "Creating worktree"],
  [ago - 2, "workspace", "ok", "Worktree ready", { branch }],
];

const REVIEW_PASS = { verdict: "pass", findings: [], notes: "" };

const DELIVERY_META = {
  "PAY-412": {
    release: "v1.4.0-rc.1", tokenBudget: { limit: 12000, warningPercent: 80 },
    acceptance: [
      { id: "AC-1", text: "The empty state appears after loading finishes", status: "pending", evidence: [] },
      { id: "AC-2", text: "The empty state works at mobile and desktop widths", status: "pending", evidence: [] },
    ],
  },
  "PAY-377": {
    release: "v1.4.0-rc.1",
    acceptance: [{ id: "AC-1", text: "The round-up preference survives a reload", status: "pending", evidence: [] }],
  },
  "API-77": { release: "v2.1.0-rc.1", tokenBudget: { limit: 8000, warningPercent: 80 } },
  "PAY-398": { release: "v2.1.0-rc.1" },
  "SUP-1093": { release: "v2.1.0-rc.1" },
};

export function demoEvents(now = Date.now()) {
  const app = "acme/app", api = "acme/api", web = "acme/web";
  const ev = [];

  ev.push(...ticket("PAY-412", { title: "Show pending transfers on the dashboard", type: "feature", repo: app }, [
    ...classify(200),
    ...workspace(197, "pay-412-pending-transfers"),
    [194, "implement", "start", "Building the pending transfers card"],
    [150, "implement", "ok", "Card, API call and tests done"],
    [149, "review", "start", "Cross-review round 1"],
    [140, "review", "fail", "1 finding(s) to fix", { data: { verdict: "fix", findings: [{ severity: "P2", path: "src/dashboard/PendingCard.tsx", line: 58, source: "codex", problem: "Empty state renders a spinner forever when the list is empty", fix: "Render the empty message once the request settles" }], notes: "" } }],
    [139, "implement", "start", "Fixing the review finding"],
    [120, "implement", "ok", "Finding fixed"],
    [119, "review", "start", "Cross-review round 2"],
    [110, "review", "ok", "Review passed", { data: REVIEW_PASS }],
    [42, "evidence", "start", "Capturing screenshots", { pr: PR(app, 418) }],
    [40, "evidence", "needs", "Attach 3 screenshots to PR #418, then mark it ready", {
      sessionId: "demo-pay-412", usage: { input: 8000, output: 2400, cached: 2000, cacheWrite: 0, total: 10400 },
      data: { acceptance: [
        { id: "AC-1", text: "The empty state appears after loading finishes", status: "passed", evidence: [{ label: "Fake empty-state regression: 4 assertions passed", url: JENKINS("app", 241) }] },
        { id: "AC-2", text: "The empty state works at mobile and desktop widths", status: "pending", evidence: [] },
      ] },
    }],
  ], now));

  ev.push(...ticket("SUP-1093", { title: "Monthly total off by a cent", type: "bug", repo: api }, [
    ...classify(300),
    ...workspace(297, "sup-1093-monthly-total-rounding"),
    [294, "implement", "start", "Writing a failing regression test first", { data: { blocked: true, dependencies: [{ url: ISSUES + "398", merged: false }] } }],
    [250, "implement", "ok", "Regression test passes after rounding fix"],
    [249, "review", "start", "Cross-review round 1"],
    [240, "review", "ok", "Review passed", { data: REVIEW_PASS }],
    [239, "evidence", "skip", "Nothing user-visible changed"],
    [238, "pr", "start", "Opening draft PR"],
    [235, "pr", "ok", "PR #1207 ready for review", { pr: PR(api, 1207) }],
    [30, "merge", "wait", "Waiting for checks", { data: { ci: "pending", review: "none", mergeable: "MERGEABLE", draft: "false" } }],
  ], now));

  ev.push(...ticket("API-77", { title: "Rate-limit POST /v1/exports", type: "feature", repo: api }, [
    ...classify(180),
    ...workspace(177, "api-77-export-rate-limit"),
    [174, "implement", "start", "Adding a token bucket limiter", { data: { blocked: true, dependencies: [{ url: ISSUES + "398", merged: false }] } }],
    [60, "implement", "ok", "Limiter and tests done"],
    [50, "review", "start", "Cross-review round 1"],
    [40, "review", "fail", "Limiter still shares quota across API keys", { data: { head: "demo-head-1", verdict: "fix", findings: [
      { severity: "P1", path: "src/exports/limit.ts", line: 42, source: "codex", problem: "Limiter keyed by IP instead of API key, so keys behind one NAT share a quota", fix: "Key the bucket by apiKey.id" },
    ] } }],
    [38, "implement", "start", "Updating the key lookup"],
    [24, "implement", "ok", "Key lookup changed; retrying review"],
    [22, "review", "start", "Cross-review round 2"],
    [12, "review", "fail", "2 finding(s) to fix", { sessionId: "demo-api-77", usage: { input: 7000, output: 2000, cached: 1000, cacheWrite: 0, total: 9000 }, data: { head: "demo-head-2", verdict: "fix", findings: [
      { severity: "P1", path: "src/exports/limit.ts", line: 42, source: "coderabbit", problem: "Limiter keyed by IP instead of API key, so keys behind one NAT share a quota", fix: "Key the bucket by apiKey.id" },
      { severity: "P2", path: "src/exports/limit.ts", line: 77, source: "codex", problem: "Retry-After is sent in milliseconds", fix: "Send whole seconds" },
    ], notes: "" } }],
  ], now));

  ev.push(...ticket("ARCH-31", { title: "Replace balance polling with server-sent events?", type: "spike", repo: app }, [
    ...classify(500),
    ...workspace(497, "arch-31-sse-spike"),
    [494, "implement", "start", "Prototyping an SSE endpoint"],
    [420, "implement", "ok", "Prototype and load numbers collected"],
    [300, "done", "ok", "Offline HTML report delivered; throwaway worktree removed"],
  ], now));

  ev.push(...ticket("OPS-58", { title: "Why did checkout latency double since Tuesday?", type: "investigate", repo: web }, [
    ...classify(50),
    [48, "implement", "start", "Comparing Jenkins perf runs #509 and #512", { link: JENKINS("web", 512) }],
  ], now));

  ev.push(...ticket("PAY-398", { title: "Export statements as CSV", type: "feature", repo: api }, [
    ...classify(640),
    ...workspace(637, "pay-398-statement-csv"),
    [634, "implement", "start", "Streaming CSV export endpoint"],
    [560, "implement", "ok", "Export and tests done"],
    [559, "review", "start", "Cross-review round 1"],
    [550, "review", "ok", "Review passed", { data: REVIEW_PASS }],
    [549, "evidence", "ok", "Screenshots attached"],
    [548, "pr", "ok", "PR #1198 ready for review", { pr: PR(api, 1198) }],
    [547, "ask", "ok", "Review request posted to #code-review"],
    [155, "merge", "wait", "Waiting for checks", { data: { ci: "pending", review: "approved", mergeable: "MERGEABLE", draft: "false" } }],
    [150, "merge", "needs", "Approval is stale: re-approve the current head", { data: { ci: "green", review: "stale", mergeable: "MERGEABLE", draft: "false" } }],
  ], now));

  ev.push(...ticket("WEB-210", { title: "Date picker skips the 31st", type: "bug", repo: web }, [
    ...classify(260),
    ...workspace(257, "web-210-date-picker-31st"),
    [254, "implement", "start", "Writing a failing regression test first"],
    [220, "implement", "ok", "Month length bug fixed"],
    [219, "review", "ok", "Review passed", { data: REVIEW_PASS }],
    [218, "evidence", "ok", "Before and after screenshots attached"],
    [217, "pr", "ok", "PR #305 ready for review", { pr: PR(web, 305) }],
    [216, "ask", "ok", "Review request posted to #code-review"],
    [10, "merge", "ok", "Squash-merged 3f2a9c1, branch deleted"],
    [9, "staging", "wait", "Waiting for a check matching /staging|deploy/i on 3f2a9c1"],
  ], now));

  ev.push(...ticket("PAY-377", { title: "Round-up savings toggle", type: "feature", repo: app }, [
    ...classify(1500),
    ...workspace(1497, "pay-377-round-up-toggle"),
    [1494, "implement", "start", "Adding the toggle and settings API"],
    [1400, "implement", "ok", "Toggle and tests done"],
    [1399, "review", "ok", "Review passed", { data: REVIEW_PASS }],
    [1380, "evidence", "ok", "Screenshots and a short clip attached", { data: { acceptance: [
      { id: "AC-1", text: "The round-up preference survives a reload", status: "passed", evidence: [{ label: "Fake preference persistence test passed; capture attached", url: JENKINS("app", 230) }] },
    ] } }],
    [1378, "pr", "ok", "PR #409 ready for review", { pr: PR(app, 409) }],
    [1377, "ask", "ok", "Review request posted to #code-review"],
    [1300, "merge", "ok", "Squash-merged 9b1d7e4, branch deleted"],
    [1299, "staging", "wait", "Waiting for a check matching /staging|deploy/i on 9b1d7e4"],
    [1285, "staging", "ok", "Deployed to staging", { link: JENKINS("app", 231) }],
    [1284, "done", "ok", "Shipped to staging"],
  ], now));

  ev.push(...ticket("SUP-1101", { title: "Push notification opens the wrong account", type: "bug", repo: app }, [
    ...classify(130),
    ...workspace(127, "sup-1101-push-deeplink"),
    [124, "implement", "start", "Writing a failing regression test first"],
    [40, "implement", "ok", "Deep link now carries the account id"],
    [20, "review", "start", "Cross-review round 1"],
    [18, "review", "needs", "Codex review failed: usage limit, resets 16:34"],
  ], now));

  ev.push(...ticket("WEB-205", { title: "Dark mode for the settings page", type: "feature", repo: web }, [
    ...classify(40),
    ...workspace(37, "web-205-settings-dark-mode"),
    [12, "implement", "start", "Adding theme tokens to the settings page"],
  ], now));

  ev.push(...ticket("DATA-12", { title: "Nightly ledger reconciliation report", type: "feature", repo: api }, [
    [0.3, "classify", "start", "Reading the ticket"],
  ], now));

  ev.push(...ticket("API-71", { title: "Webhook retries duplicate events", type: "bug", repo: api }, [
    ...classify(4400),
    ...workspace(4397, "api-71-webhook-dedupe"),
    [4394, "implement", "start", "Writing a failing regression test first"],
    [4300, "implement", "ok", "Idempotency key added to retries"],
    [4299, "review", "ok", "Review passed", { data: REVIEW_PASS }],
    [4290, "evidence", "skip", "Nothing user-visible changed"],
    [4289, "pr", "ok", "PR #1170 ready for review", { pr: PR(api, 1170) }],
    [4288, "ask", "ok", "Review request posted to #code-review"],
    [4200, "merge", "ok", "Squash-merged c4e08aa, branch deleted"],
    [4199, "staging", "wait", "Waiting for a check matching /staging|deploy/i on c4e08aa"],
    [4190, "staging", "ok", "Deployed to staging", { link: JENKINS("api", 88) }],
    [4189, "done", "ok", "Shipped to staging"],
  ], now));

  return ev.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
}

const D = (stage, status, detail, extra) => ({ stage, status, detail, ...extra });
const DATA12_SCRIPT = [
  D("classify", "ok", "Typed and acceptance criteria restated"),
  D("workspace", "start", "Creating worktree"),
  D("workspace", "ok", "Worktree ready", { branch: "data-12-ledger-report" }),
  D("implement", "start", "Building the reconciliation job"),
  D("implement", "ok", "Job, report and tests done"),
  D("review", "start", "Cross-review round 1"),
  D("review", "ok", "Review passed", { data: REVIEW_PASS }),
  D("evidence", "start", "Capturing a sample report"),
  D("evidence", "ok", "Sample report attached"),
  D("pr", "ok", "PR #1215 ready for review", { pr: PR("acme/api", 1215) }),
  D("ask", "ok", "Review request posted to #code-review"),
  D("merge", "wait", "Waiting for checks", { data: { ci: "pending", review: "approved", mergeable: "MERGEABLE", draft: "false" } }),
  D("merge", "ok", "Squash-merged 5d77b20, branch deleted"),
  D("staging", "wait", "Waiting for a check matching /staging|deploy/i on 5d77b20"),
  D("staging", "ok", "Deployed to staging", { link: JENKINS("api", 91) }),
  D("done", "ok", "Shipped to staging"),
];

export function nextDemoEvent(state, now = Date.now()) {
  const ts = new Date(now).toISOString();
  if (state.step >= DATA12_SCRIPT.length) {
    state.step = 0;
    state.events = state.events.filter((e) => e.ticket !== "DATA-12");
    const first = { ts, ...ticket("DATA-12", { title: "Nightly ledger reconciliation report", type: "feature", repo: "acme/api" }, [[0, "classify", "start", "Reading the ticket"]], now)[0] };
    state.events.push(first);
    return first;
  }
  const e = { ts, ticket: "DATA-12", ...DATA12_SCRIPT[state.step++] };
  state.events.push(e);
  return e;
}
