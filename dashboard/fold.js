// Folds the workflow's JSON-line events into per-ticket state. Pure: shared by the browser, server and tests.

export const STAGES = ["classify", "workspace", "implement", "review", "evidence", "pr", "ask", "merge", "staging", "done"];

export const STAGE_LABELS = {
  classify: "Classify",
  workspace: "Workspace",
  implement: "Implement",
  review: "Cross-review",
  evidence: "Evidence",
  pr: "Pull request",
  ask: "Review request",
  merge: "Merge",
  staging: "Staging",
  done: "Done",
};

export const STAGE_GATES = {
  classify: "GitHub issue read and typed as feature, bug, spike or investigation; acceptance criteria restated.",
  workspace: "New git worktree and branch from the base. Investigations stay read-only in the current checkout.",
  implement: "Code and tests. Bugs start with a failing regression test. Investigations gather evidence here.",
  review: "crossreview.sh: OCR and CodeRabbit on the host, Codex verifies read-only. Pass required, at most 3 rounds.",
  evidence: "Screenshots or video per acceptance criterion with fake data. Skipped when nothing user-visible changed.",
  pr: "Draft PR with the pr skill template. Stays draft until required media is attached.",
  ask: "Review request posted to Slack for features and bugs.",
  merge: "wait-pr.sh: all checks green, not draft, no conflict, current head approved. Then squash-merge and delete the branch.",
  staging: "wait-staging.sh: the Jenkins deploy check on the merge commit completes.",
  done: "Shipped to staging, spike findings delivered, or investigation report written.",
};

export const TYPES = ["feature", "bug", "spike", "investigate"];

export const PATHS = {
  feature: STAGES,
  bug: STAGES,
  spike: ["classify", "workspace", "implement", "done"],
  investigate: ["classify", "implement", "done"],
};

// start: agent working · wait: external system · needs: human · ok: passed · fail: failed, agent retrying · skip
export const STATUSES = ["start", "wait", "needs", "ok", "fail", "skip"];

export function stageLabel(stage, type) {
  return type === "investigate" && stage === "implement" ? "Investigate" : STAGE_LABELS[stage] || stage;
}

const META = ["title", "type", "repo", "url", "pr", "branch"];

export function fold(events) {
  const byTicket = new Map();
  const sorted = events
    .filter((e) => e && e.ticket && e.stage && e.status && !Number.isNaN(Date.parse(e.ts)))
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));

  for (const e of sorted) {
    if (e.stage === "request" && (
      typeof e.data?.id !== "string" || !e.data.id.trim() ||
      !["needs", "ok"].includes(e.status) ||
      (e.status === "needs" && (!["answer", "approval"].includes(e.data.kind) || typeof e.detail !== "string" || !e.detail.trim()))
    )) continue;
    let t = byTicket.get(e.ticket);
    if (!t && e.stage === "request" && e.status === "ok") continue;
    if (!t) {
      t = { id: e.ticket, title: "", type: "feature", repo: "", url: "", pr: "", branch: "", stages: {}, events: [], requests: new Map(), stage: "classify", status: "start", detail: "", created: e.ts };
      byTicket.set(e.ticket, t);
    }
    for (const k of META) if (e[k]) t[k] = e[k];
    if (Array.isArray(e.data?.dependencies) && typeof e.data.blocked === 'boolean') {
      t.dependencies = e.data.dependencies.filter(d => d && !d.merged && typeof d.url === 'string');
    }
    if (typeof e.sessionId === "string" && e.sessionId.trim() && e.sessionId !== t.sessionId) {
      delete t.model;
      delete t.harness;
      delete t.reasoning;
    }
    for (const k of ["sessionId", "model", "harness", "reasoning"]) {
      if (typeof e[k] === "string" && e[k].trim()) t[k] = e[k];
    }
    if (e.sessionId && e.usage && ["input", "output", "cached", "cacheWrite", "total"].every(k => Number.isSafeInteger(e.usage[k]) && e.usage[k] >= 0) && e.usage.total === e.usage.input + e.usage.output && e.usage.cached + e.usage.cacheWrite <= e.usage.input) {
      t.usageBySession ||= {};
      Object.defineProperty(t.usageBySession, e.sessionId, { value: e.usage, configurable: true, enumerable: true });
      t.usage = Object.values(t.usageBySession).reduce((sum, usage) => {
        for (const key of Object.keys(sum)) sum[key] += usage[key];
        return sum;
      }, { input: 0, output: 0, cached: 0, cacheWrite: 0, total: 0 });
    }
    t.events.push(e);
    t.updated = e.ts;

    if (e.stage === "request") {
      if (e.status === "needs") t.requests.set(e.data.id, { id: e.data.id, kind: e.data.kind, detail: e.detail });
      else t.requests.delete(e.data.id);
      continue;
    }

    // Starting a later stage closes every open earlier one.
    for (const s of Object.values(t.stages)) if (!s.end && s.key !== e.stage) s.end = e.ts;

    let s = t.stages[e.stage];
    if (!s) s = t.stages[e.stage] = { key: e.stage, start: e.ts, end: null, status: e.status, detail: "", link: "", data: null, events: [] };
    s.status = e.status;
    s.end = e.status === "ok" || e.status === "skip" ? e.ts : null;
    if (e.detail) s.detail = e.detail;
    if (e.link) s.link = e.link;
    if (e.data) s.data = e.data;
    s.events.push(e);

    t.stage = e.stage;
    t.status = e.status;
    t.detail = e.detail || "";
    t.updated = e.ts;
  }

  return [...byTicket.values()].map((t) => {
    if (!TYPES.includes(t.type)) t.type = "feature";
    const cur = t.stages[t.stage];
    const requests = [...t.requests.values()];
    const needsDetail = [
      ...(t.status === "needs" ? [t.detail || "Waiting on you"] : []),
      ...requests.map((r) => `${r.kind === "answer" ? "Answer" : "Approval"}: ${r.detail}`),
      ...(t.dependencies?.length ? [`Blocked: depends on ${t.dependencies.map(d => d.url).join(', ')}`] : []),
    ].join(" · ");
    return {
      ...t,
      requests,
      needsDetail,
      path: PATHS[t.type],
      stageStart: cur?.start || t.created,
      done: t.stage === "done" && t.status === "ok",
      needsYou: t.status === "needs" || requests.length > 0 || !!t.dependencies?.length,
      findings: t.stages.review?.data?.findings || [],
      prState: t.stages.merge?.data || null,
      stagingUrl: t.stages.staging?.status === "ok" ? t.stages.staging.link : "",
    };
  });
}

// How long the ticket has sat at its current stage, coloured like a kitchen display.
export function timerLevel(ticket, now = Date.now()) {
  if (ticket.done || ticket.status === "ok" || ticket.status === "skip") return "idle";
  const mins = (now - Date.parse(ticket.stageStart)) / 60000;
  const [fresh, aging] = ticket.status === "needs" ? [15, 60] : [30, 120];
  return mins < fresh ? "fresh" : mins < aging ? "aging" : "late";
}

export function elapsed(stage, now = Date.now()) {
  return (stage.end ? Date.parse(stage.end) : now) - Date.parse(stage.start);
}

export function leadTime(ticket, now = Date.now()) {
  return (ticket.done ? Date.parse(ticket.stages.done.end) : now) - Date.parse(ticket.created);
}

export function fmtDur(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

export function summarize(tickets) {
  const reported = tickets.filter(t => t.usage);
  return {
    tickets: tickets.length, reported: reported.length,
    tokens: reported.reduce((sum, t) => sum + t.usage.total, 0),
    stages: STAGES.filter(key => key !== 'done').map(key => {
      const values = tickets.flatMap(t => {
        const s = t.stages[key];
        return s?.end && s.status !== 'skip' ? [elapsed(s)] : [];
      }).filter(ms => Number.isFinite(ms) && ms >= 0).sort((a, b) => a - b);
      const middle = Math.floor(values.length / 2);
      return { key, count: values.length, median: values.length ? (values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2) : null, p90: values.length ? values[Math.ceil(values.length * .9) - 1] : null };
    }),
  };
}
