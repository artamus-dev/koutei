import { STAGES, STAGE_LABELS, STAGE_GATES, PATHS, TYPES, stageLabel, fold, timerLevel, elapsed, leadTime, fmtDur, agentHealth, resumePrompt, ticketMatches, notificationReason, timeBreakdown, acceptanceSummary, rankNeeds, repeatedFailures, budgetState, releaseGroups, releaseSummary } from "./fold.js";

const $ = (sel, root = document) => root.querySelector(sel);
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// Ticket titles and details are untrusted: every node is built with createElement/textContent, never innerHTML.
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) if (c != null && c !== false) el.append(c);
  return el;
}

/* Icons: 16px grid, 1.5 stroke, round caps */
const SVG_NS = "http://www.w3.org/2000/svg";
const circle = (cx, cy, r) => ["circle", { cx, cy, r }];
const path = (d) => ["path", { d }];
const ICONS = {
  check: [path("M3.5 8.5l3 3 6-7")],
  x: [path("M4 4l8 8M12 4l-8 8")],
  close: [path("M4 4l8 8M12 4l-8 8")],
  minus: [path("M4 8h8")],
  clock: [circle(8, 8, 6), path("M8 4.5V8l2.5 1.5")],
  alert: [path("M8 2.2l6.3 11.3H1.7z"), path("M8 6.5v3"), path("M8 11.6v.01")],
  "external-link": [path("M9 2.5h4.5V7"), path("M13.5 2.5L7.5 8.5"), path("M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3")],
  search: [circle(7, 7, 4.5), path("M10.4 10.4L14 14")],
  help: [circle(8, 8, 6), path("M6.2 6.4a1.9 1.9 0 1 1 2.7 1.7c-.6.3-.9.7-.9 1.3"), path("M8 11.6v.01")],
  "git-pull-request": [circle(4, 3.5, 1.5), circle(4, 12.5, 1.5), circle(12, 12.5, 1.5), path("M4 5v6"), path("M12 11V6.5a2 2 0 0 0-2-2H8.5"), path("M10 2.8L8.3 4.5 10 6.2")],
  branch: [circle(4, 3.5, 1.5), circle(4, 12.5, 1.5), circle(12, 5.5, 1.5), path("M4 5v6"), path("M12 7a3.5 3.5 0 0 1-3.5 3.5H8A4 4 0 0 0 4 11")],
  "arrow-down": [path("M8 3v10"), path("M4 9l4 4 4-4")],
  pending: [circle(8, 8, 2.5)],
};

function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}
function icon(name, cls = "") {
  const svg = svgEl("svg", {
    viewBox: "0 0 16 16", width: 16, height: 16, fill: "none", stroke: "currentColor", "stroke-width": 1.5,
    "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false", class: `icon ${cls}`.trim(),
  });
  for (const [tag, attrs] of ICONS[name]) svg.append(svgEl(tag, attrs));
  return svg;
}

/* Vocabulary */
const TYPE_NAME = { feature: "Feature", bug: "Bug", spike: "Spike", investigate: "Investigation" };
const STATUS_WORD = { start: "Working", wait: "Waiting", needs: "Needs you", ok: "Passed", fail: "Retrying", skip: "Skipped" };
const STATUS_RANK = { needs: 0, fail: 1, wait: 2, start: 3, ok: 4, skip: 5 };
const STATUS_ICON = { wait: "clock", needs: "alert", ok: "check", fail: "x", skip: "minus" };

const isDone = (t) => t.stage === "done" && t.status === "ok";
const statusWord = (t) => (t.needsYou ? "Needs you" : isDone(t) ? "Done" : STATUS_WORD[t.status] || t.status);
const stationOf = (t) => stageLabel(t.stage, t.type);

function statusIcon(status) {
  if (status === "start") return h("span", { class: "dot work", "aria-hidden": "true" });
  return icon(STATUS_ICON[status] || "minus", `ic-${status}`);
}

/* Safe links: http(s) and the dashboard's restricted report route. */
const SAFE_URL = /^(?:https?:\/\/|\/reports\/[A-Za-z0-9][A-Za-z0-9_-]*\.(?:html|md)$)/i;
function linkText(url) {
  if (url.startsWith("/reports/")) return `Report: ${url.slice("/reports/".length)}`;
  const pr = url.match(/github[^/]*\/([^/]+\/[^/]+)\/pull\/(\d+)/);
  if (pr) return `${pr[1]} #${pr[2]}`;
  const jk = url.match(/\/job\/([^/]+)\/(?:job\/[^/]+\/)?(\d+)\/?$/);
  if (jk) return `Jenkins ${jk[1]} #${jk[2]}`;
  try { return new URL(url).hostname; } catch { return url; }
}
function sourceName(url) {
  try {
    const host = new URL(url).hostname;
    if (/linear/i.test(host)) return "Linear";
    if (/github/i.test(host)) return "GitHub issue";
    return host;
  } catch { return "Ticket"; }
}
function extLink(href, text, iconName = "external-link") {
  const label = text || linkText(String(href));
  if (!SAFE_URL.test(String(href))) return h("span", { class: "mono" }, label);
  return h("a", { class: "ext", href, target: "_blank", rel: "noopener noreferrer" }, label, icon(iconName), h("span", { class: "sr-only" }, " (opens in a new tab)"));
}

/* Time */
const fmtOpened = (ts) => new Date(ts).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const fmtClock = (ts) => new Date(ts).toLocaleTimeString("en-GB", { hourCycle: "h23" });
const stageAge = (t, now) => now - Date.parse(t.stageStart);
function ago(t, now) {
  const ms = now - Date.parse(t.updated);
  return ms < 60000 ? "just now" : `${fmtDur(ms)} ago`;
}

// [text, level] for each live-updating element kind
function timerFor(kind, t, now, stageKey) {
  if (kind === "chip") return isDone(t) ? [fmtDur(leadTime(t, now)), "idle"] : [fmtDur(stageAge(t, now)), timerLevel(t, now)];
  if (kind === "station") return isDone(t) ? ["–", "idle"] : [fmtDur(stageAge(t, now)), timerLevel(t, now)];
  if (kind === "lead") return [fmtDur(leadTime(t, now)), "idle"];
  if (kind === "updated") return [ago(t, now), "idle"];
  const s = t.stages[stageKey];
  return [s ? fmtDur(elapsed(s, now)) : "", "idle"];
}
function timerEl(kind, t, { cls = "timer", stageKey, title, now = Date.now() } = {}) {
  const [text, level] = timerFor(kind, t, now, stageKey);
  return h("span", { class: cls, title, "data-level": level, dataset: { timer: kind, id: t.id, ...(stageKey ? { stage: stageKey } : {}) } }, text);
}
function refreshTimers() {
  const now = Date.now();
  for (const el of document.querySelectorAll("[data-agent-health]")) {
    const t = state.byId.get(el.dataset.agentHealth);
    if (t) el.textContent = agentHealth(t, now);
  }
  for (const el of document.querySelectorAll("[data-heartbeat-time]")) {
    const t = state.byId.get(el.dataset.heartbeatTime);
    if (t?.heartbeat) el.textContent = `Last heartbeat: ${new Date(t.heartbeat.ts).toLocaleString()}`;
  }
  const selected = state.archived ? state.archived.byId.get(state.selected) : state.byId.get(state.selected);
  if (selected) {
    const totals = timeBreakdown(selected, state.archived ? Date.parse(state.archived.date) : now);
    for (const el of document.querySelectorAll("[data-time-key]")) el.textContent = totals[el.dataset.timeKey] ? fmtDur(totals[el.dataset.timeKey]) : "0m";
  }
  for (const el of document.querySelectorAll("[data-timer]")) {
    const archived = state.archived && el.closest("#receipt");
    const t = archived ? state.archived.byId.get(el.dataset.id) : state.byId.get(el.dataset.id);
    if (!t) continue;
    const [text, level] = timerFor(el.dataset.timer, t, archived ? Date.parse(state.archived.date) : now, el.dataset.stage);
    if (el.textContent !== text) el.textContent = text;
    if (el.dataset.level !== undefined && el.dataset.level !== level) el.dataset.level = level;
  }
}

/* State */
const state = {
  loaded: false, error: false, demo: false, home: "", tickets: [], byId: new Map(), live: null,
  q: "", status: "all", type: "all", repo: "all", station: "", view: "rail",
  sort: { key: "", dir: "asc" }, selected: "", showAllDone: false, logOpen: false,
  archivesOpen: false, archives: [], archived: null, clearing: false,
};
let trigger = null; // { id, scope } of the element that opened the receipt
let receiptSig = "";
let archiveRequest = 0;
let receiptRequest = 0;
let rankedNeeds = [];
let workflowSig = new Map();

function historyStatus(text) {
  $("#archive-status").hidden = !text;
  $("#archive-status").textContent = text;
}

async function loadArchives() {
  const request = ++archiveRequest;
  try {
    const res = await fetch("/api/archives");
    if (!res.ok) throw new Error();
    const data = await res.json();
    if (request !== archiveRequest || !state.archivesOpen) return;
    state.archives = data.archives || [];
    render();
  } catch { if (request === archiveRequest && state.archivesOpen) historyStatus("Could not load archives. Close Archives and open it to retry."); }
}

function renderArchives() {
  $("#archives").replaceChildren(h("h2", { id: "archives-title" }, "Search current tickets and archives"),
    h("p", {}, "Search and filters above apply to every history. Archived receipts are read-only."),
    h("h3", {}, "Current tickets"),
    h("ul", {}, state.tickets.filter(t => matches(t)).map(t => h("li", {}, h("button", { type: "button", dataset: { ticket: t.id, scope: "archives" } }, `${t.id} · ${t.title || "Untitled ticket"}`)))),
    ...(!state.archives.length ? [h("p", {}, "No archives yet. Clear moves the current board here.")] : []),
    ...(!state.tickets.some(t => matches(t)) && !state.archives.some(a => a.records?.some(t => matches(t))) ? [h("p", {}, "No tickets match these filters.")] : []),
    ...state.archives.filter(archive => archive.records?.some(t => matches(t))).map(archive => h("section", {},
      h("h3", {}, new Date(archive.date).toLocaleString()),
      h("p", { class: "mono" }, usageSummary(archive.summary)),
      h("ul", {}, (archive.records || []).filter(t => matches(t)).map(t => h("li", {}, h("button", {
        type: "button", dataset: { archive: archive.id, archivedTicket: t.id },
        onclick: async (e) => {
          const button = e.currentTarget;
          const request = ++receiptRequest;
          button.disabled = true;
          try {
            const res = await fetch(`/api/archives/${encodeURIComponent(archive.id)}`);
            if (!res.ok) throw new Error();
            const tickets = fold((await res.json()).events);
            if (request !== receiptRequest || !state.archivesOpen) return;
            state.archived = { id: archive.id, date: archive.date, byId: new Map(tickets.map(t => [t.id, t])) };
            receiptSig = "";
            openTicket(t.id, button);
          } catch { if (request === receiptRequest) historyStatus("Could not open archived ticket. Try again."); }
          finally { button.disabled = false; }
        },
      }, `${t.id} · ${t.title || "Untitled ticket"}${t.pr ? ` · ${t.pr}` : ""}`)))))));
}

async function clearBoard() {
  if (state.clearing || !state.tickets.length) return;
  if (!confirm(`Archive all ${state.tickets.length} tickets and clear the board? History will remain available in Archives.`)) return;
  state.clearing = true;
  updateControls();
  historyStatus("");
  try {
    const res = await fetch("/api/clear", { method: "POST" });
    if (res.status === 409) {
      historyStatus("A ticket is syncing. Wait for it to finish, then try Clear again.");
      return;
    }
    if (!res.ok) throw new Error();
    closeReceipt();
    $("#updates-list").replaceChildren();
    $("#updates").hidden = true;
    await load();
    if (state.archivesOpen) await loadArchives();
    historyStatus("Board cleared. History is available in Archives.");
  } catch { historyStatus("Could not finish archiving. Check the board and Archives, then try again."); load(); }
  finally { state.clearing = false; updateControls(); }
}

function matches(t, skipStatus = false) {
  return ticketMatches(t, { ...state, status: skipStatus ? "all" : state.status });
}

/* Data */
let inflight = false;
let again = false;
async function load() {
  if (inflight) { again = true; return; }
  inflight = true;
  try {
    const res = await fetch("/api/events", { cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    renderStats(data.summary);
    state.demo = !!data.demo;
    state.home = String(data.home || "");
    ingest(Array.isArray(data.events) ? data.events : []);
  } catch {
    state.error = true;
    render();
  } finally {
    inflight = false;
    if (again) { again = false; load(); }
  }
}

/* Bell: synthesized with Web Audio, no audio files */
const alerts = { on: localStorage.getItem("tts.desktop") === "on", routine: localStorage.getItem("tts.routine") === "on" };
const bell = { on: localStorage.getItem("tts.bell") === "on", ctx: null, last: 0, seen: new Map() };

// Sound is optional: a blocked or missing AudioContext must never break rendering.
function ding() {
  try {
    playDing();
  } catch {}
}

function playDing() {
  bell.ctx ??= new AudioContext();
  const ctx = bell.ctx;
  ctx.resume().catch(() => {});
  const t = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.value = 0.25;
  master.connect(ctx.destination);
  for (const [ratio, peak, decay] of [[1, 1, 1.5], [2.76, 0.4, 1], [5.4, 0.2, 0.6]]) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.value = 1568 * ratio;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    osc.connect(g).connect(master);
    osc.start(t);
    osc.stop(t + decay + 0.05);
  }
}

// The first load only seeds; reloads after a reconnect ding for anything that moved while offline.
function dingOnChange(next) {
  const changed = state.loaded ? next.filter(t => bell.seen.get(t.id) !== `${t.stage}:${t.status}:${t.needsDetail}:${notificationReason(t)}`) : [];
  const actionable = state.loaded ? next.filter(t => notificationReason(t) && notificationReason(t) !== notificationReason(state.byId.get(t.id) || {})) : [];
  if (alerts.on && "Notification" in window && Notification.permission === "granted") {
    for (const t of actionable) {
      try {
        const notification = new Notification(`${t.id} · ${stationOf(t)}`, { body: notificationReason(t), tag: t.id });
        notification.onclick = () => { window.focus(); openTicket(t.id); notification.close(); };
      } catch {}
    }
  }
  const moved = alerts.routine ? changed.length : actionable.length;
  bell.seen = new Map(next.map((t) => [t.id, `${t.stage}:${t.status}:${t.needsDetail}:${notificationReason(t)}`]));
  if (!moved || !bell.on || Date.now() - bell.last < 1500) return;
  bell.last = Date.now();
  ding();
}

function paintBell() {
  const b = $("#bell");
  b.setAttribute("aria-pressed", String(bell.on));
  b.textContent = bell.on ? "Bell on" : "Bell off";
}

function ingest(events) {
  const folded = fold(events);
  const signatures = new Map(folded.map(t => [t.id, `${t.heartbeat ? "h" : ""}${JSON.stringify(t.events)}`]));
  const workflowChanged = !state.loaded || [...signatures].some(([id, sig]) => workflowSig.get(id) !== sig) || signatures.size !== workflowSig.size;
  if (state.loaded && !workflowChanged) {
    for (const t of folded) {
      const old = state.byId.get(t.id);
      if (old) old.heartbeat = t.heartbeat;
    }
    state.error = false;
    updateControls();
    refreshTimers();
    workflowSig = signatures;
    return;
  }
  const next = folded.map(withLocalBudget);
  workflowSig = signatures;
  dingOnChange(next);
  const prev = state.byId;
  const changed = new Set();
  const added = new Set();
  if (state.loaded) {
    for (const t of next) {
      const p = prev.get(t.id);
      if (!p) added.add(t.id);
      else if (p.stage !== t.stage || p.status !== t.status || p.updated !== t.updated) changed.add(t.id);
    }
  }
  const rects = state.view === "rail" ? captureRects() : null;
  state.tickets = next;
  state.byId = new Map(next.map((t) => [t.id, t]));
  rankedNeeds = rankNeeds(next);
  state.loaded = true;
  state.error = false;
  render();
  if (rects) flip(rects);
  if (!reducedMotion()) animateSlips(changed, added);
  const updates = next.filter((t) => changed.has(t.id) || added.has(t.id));
  if (updates.length) {
    $("#updates").hidden = false;
    const list = $("#updates-list");
    list.prepend(...updates.map((t) => h("li", {},
      h("button", { type: "button", dataset: { ticket: t.id, scope: "updates" } },
        h("span", { class: "slip-id" }, t.id),
        h("span", { class: "update-title" }, t.title || "Untitled ticket"),
        h("span", { class: "update-reason" }, `${stationOf(t)} · ${statusWord(t)}${t.needsDetail || t.detail ? `: ${t.needsDetail || t.detail}` : ""}`),
        h("time", { datetime: t.updated, class: "mono" }, fmtClock(t.updated)),
        h("span", { class: "update-open" }, "Open card")))));
    while (list.children.length > 100) list.lastElementChild.remove();
    $("#announcer").textContent = updates.map(ariaName).join(". ");
  }
}

/* Signature motion */
function captureRects() {
  const m = new Map();
  for (const el of document.querySelectorAll("#rail .slip[data-ticket]")) m.set(el.dataset.ticket, { rect: el.getBoundingClientRect(), dip: getComputedStyle(el).borderTopColor });
  return m;
}
// Slips slide to their new station, and the dip band at their top deepens to the new station's indigo.
function flip(rects) {
  if (reducedMotion()) return;
  for (const el of document.querySelectorAll("#rail .slip[data-ticket]")) {
    const old = rects.get(el.dataset.ticket);
    if (!old) continue;
    const now = el.getBoundingClientRect();
    const dip = getComputedStyle(el).borderTopColor;
    if (old.dip !== dip) el.animate([{ borderTopColor: old.dip }, { borderTopColor: dip }], { duration: 700, delay: 200, easing: "ease-in-out", fill: "backwards" });
    const dx = old.rect.left - now.left;
    const dy = old.rect.top - now.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    el.style.zIndex = "6";
    const anim = el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" });
    anim.finished.then(() => { el.style.zIndex = ""; }, () => { el.style.zIndex = ""; });
  }
}
function animateSlips(changed, added) {
  for (const el of document.querySelectorAll("#rail .slip[data-ticket]")) {
    const id = el.dataset.ticket;
    if (added.has(id)) el.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: 180, easing: "ease-out" });
    if (changed.has(id)) {
      el.classList.add("changed");
      setTimeout(() => el.classList.remove("changed"), 1250);
    }
  }
}

/* Slips */
function ariaName(t) {
  const budget = budgetState(t);
  return `${t.id}, ${t.title || "Untitled ticket"}, ${stationOf(t)}, ${statusWord(t).toLowerCase()}${t.needsDetail || t.detail ? `: ${t.needsDetail || t.detail}` : ""}${["warning", "exceeded"].includes(budget.level) ? `, token budget ${budget.level}` : ""}`;
}

function budgetBadge(t) {
  const budget = budgetState(t);
  return ["warning", "exceeded"].includes(budget.level) && h("span", { class: "pill warn" }, `Token budget ${budget.level}`);
}

function slipBase(t, scope, children) {
  return h("button", {
    class: `slip type-${t.type}${t.needsYou ? " needs" : ""}${state.selected === t.id ? " selected" : ""}`,
    type: "button", "aria-label": ariaName(t), "aria-current": state.selected === t.id ? "true" : null,
    dataset: { ticket: t.id, stage: t.stage, scope },
  }, children, budgetBadge(t));
}

const statusOf = (t) => (t.needsYou ? "needs" : t.status);

function stamp(t) {
  const status = statusOf(t);
  return h("span", { class: `stamp st-${status}` }, statusIcon(status), h("span", { class: "st-word" }, statusWord(t)));
}

function statusLine(t) {
  const detail = t.needsDetail || t.detail;
  return h("span", { class: `status-line st-${statusOf(t)}` }, stamp(t), detail && h("span", { class: "st-detail" }, detail));
}

function railSlip(t) {
  return slipBase(t, "rail", [
    h("span", { class: "slip-top" }, h("span", { class: "slip-id" }, t.id), timerEl("chip", t, { title: isDone(t) ? "Lead time" : "Time at this station" })),
    h("span", { class: "slip-title" }, t.title || "Untitled ticket"),
    t.heartbeat && h("span", { class: "slip-detail", dataset: { agentHealth: t.id } }, agentHealth(t)),
    statusLine(t),
    h("span", { class: "slip-foot" }, h("span", { class: "type-label" }, TYPE_NAME[t.type]), t.repo && h("span", { class: "slip-repo" }, t.repo)),
  ]);
}

function needsSlip(t) {
  return slipBase(t, "strip", [
    h("span", { class: "slip-top" }, h("span", { class: "slip-id" }, t.id), timerEl("chip", t, { title: "Waiting at this station" })),
    h("span", { class: "ask" }, t.needsDetail),
    h("span", { class: "stn" }, stationOf(t)),
    h("span", { class: "note" }, `Affects ${t.downstreamCount} downstream ${t.downstreamCount === 1 ? "ticket" : "tickets"}`),
  ]);
}

function skeletonSlip() {
  return h("div", { class: "slip skeleton type-feature", "aria-hidden": "true" },
    h("span", { class: "sk", style: "width:45%" }), h("span", { class: "sk" }), h("span", { class: "sk", style: "width:70%" }));
}

/* Needs-you strip */
function renderNeeds() {
  const list = state.loaded && state.status !== "done" ? rankedNeeds.filter((t) => matches(t, true)) : [];
  $("#needs").hidden = list.length === 0;
  $("#needs-count").textContent = String(list.length);
  $("#needs-row").replaceChildren(...list.map(needsSlip));
}

/* Rail */
function renderRail() {
  const loading = !state.loaded && !state.error;
  const list = state.loaded ? state.tickets.filter((t) => matches(t)) : [];
  const cols = STAGES.map((stage) => {
    const items = list.filter((t) => t.stage === stage);
    items.sort(stage === "done"
      ? (a, b) => Date.parse(b.updated) - Date.parse(a.updated)
      : (a, b) => Number(b.needsYou) - Number(a.needsYou) || Date.parse(a.stageStart) - Date.parse(b.stageStart));
    return { stage, items };
  });
  const full = cols.map((c, i) => c.items.length > 0 || (loading && i < 2));
  const tracks = full.map((f) => (f ? "minmax(var(--col), 1fr)" : "44px"));
  if (!full.some(Boolean)) tracks.push("minmax(0, 1fr)");
  const fullN = full.filter(Boolean).length;
  const rail = $("#rail");
  rail.style.gridTemplateColumns = tracks.join(" ");
  rail.style.minWidth = `calc(${fullN} * var(--col) + ${STAGES.length - fullN} * 44px)`;
  rail.setAttribute("aria-busy", String(loading));

  const parts = [h("div", { class: "rail-bar", "aria-hidden": "true" })];
  cols.forEach((c, i) => {
    parts.push(headEl(c, full[i], i + 1));
    parts.push(bodyEl(c, full[i], i + 1, loading && i < 2));
  });
  rail.replaceChildren(...parts);
}

function headEl({ stage, items }, isFull, col) {
  const label = STAGE_LABELS[stage];
  const popId = `gate-${stage}`;
  const canPopover = "popover" in HTMLElement.prototype;
  const pop = h("div", { class: "gate", id: popId, popover: "auto" }, h("strong", {}, label), h("p", {}, STAGE_GATES[stage]));
  const help = h("button", {
    class: "icon-btn", type: "button", popovertarget: popId, "aria-label": `What the ${label} station checks`, title: canPopover ? null : STAGE_GATES[stage],
  }, icon("help"));
  pop.addEventListener("beforetoggle", (e) => {
    if (e.newState !== "open") return;
    const r = help.getBoundingClientRect();
    pop.style.top = `${r.bottom + 6}px`;
    pop.style.left = `${Math.max(8, Math.min(r.right - 280, innerWidth - 288))}px`;
  });
  const labelBtn = h("button", {
    class: "station-label", type: "button", "aria-pressed": String(state.station === stage), title: `Show only ${label}`,
    onclick: () => toggleStation(stage),
  }, label);
  return h("div", { class: `head${isFull ? "" : " empty"}`, style: `grid-column:${col}`, dataset: { stage } },
    isFull ? [labelBtn, h("span", { class: "count" }, String(items.length)), help] : help, pop);
}

function bodyEl({ stage, items }, isFull, col, skeleton) {
  const style = `grid-column:${col}`;
  if (!isFull) {
    return h("div", { class: "body empty", style },
      h("span", { class: "count" }, "0"),
      h("button", { class: "vlabel", type: "button", "aria-pressed": String(state.station === stage), onclick: () => toggleStation(stage) }, STAGE_LABELS[stage]));
  }
  if (skeleton) return h("div", { class: "body", style }, skeletonSlip(), skeletonSlip(), skeletonSlip());
  const capped = stage === "done" && !state.showAllDone;
  const shown = capped ? items.slice(0, 6) : items;
  return h("div", { class: "body", style },
    shown.map(railSlip),
    capped && items.length > 6 && h("button", { class: "more", type: "button", onclick: () => { state.showAllDone = true; render(); $("#rail .more")?.focus(); } }, `+${items.length - 6} more`),
    !capped && stage === "done" && items.length > 6 && h("button", { class: "more", type: "button", onclick: () => { state.showAllDone = false; render(); $("#rail .more")?.focus(); } }, "Show fewer"));
}

function toggleStation(stage) {
  state.station = state.station === stage ? "" : stage;
  render();
}

/* List */
const COLS = [
  { key: "id", label: "Ticket", cmp: (a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }) },
  { key: "title", label: "Title", cmp: (a, b) => a.title.localeCompare(b.title) },
  { key: "type", label: "Type", cmp: (a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type) },
  { key: "stage", label: "Station", cmp: (a, b) => STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage) },
  { key: "status", label: "Status", cmp: (a, b) => STATUS_RANK[a.needsYou ? "needs" : a.status] - STATUS_RANK[b.needsYou ? "needs" : b.status] },
  { key: "at", label: "At station", desc: true, cmp: (a, b) => stageAge(a, Date.now()) - stageAge(b, Date.now()) },
  { key: "lead", label: "Lead time", desc: true, cmp: (a, b) => leadTime(a) - leadTime(b) },
  { key: "tokens", label: "Tokens", desc: true, cmp: (a, b) => (a.usage?.total ?? -1) - (b.usage?.total ?? -1) },
  { key: "pr", label: "PR" },
  { key: "updated", label: "Updated", desc: true, cmp: (a, b) => Date.parse(a.updated) - Date.parse(b.updated) },
];

function buildTable() {
  $("#thead-row").replaceChildren(...COLS.map((c) => h("th", { scope: "col", "aria-sort": c.cmp ? "none" : null, dataset: { key: c.key } },
    c.cmp ? h("button", { class: "sort", type: "button", onclick: () => setSort(c) }, c.label, icon("arrow-down")) : h("span", { class: "th-plain" }, c.label))));
}

function setSort(c) {
  const s = state.sort;
  state.sort = s.key === c.key ? { key: c.key, dir: s.dir === "asc" ? "desc" : "asc" } : { key: c.key, dir: c.desc ? "desc" : "asc" };
  render();
}

// One notch per stage on the ticket's path, dyed with that stage's dip; the current notch stands taller.
function notches(t) {
  const path = t.path || PATHS[t.type];
  const idx = Math.max(0, path.indexOf(t.stage));
  const done = isDone(t);
  const svg = svgEl("svg", { class: "notches", width: path.length * 9 - 2, height: 13, role: "img", "aria-label": `Station ${idx + 1} of ${path.length}` });
  path.forEach((stage, i) => {
    const cur = !done && i === idx;
    const kind = done || i < idx ? (t.stages[stage]?.status === "skip" ? "n-skip" : "n-done") : cur ? `n-cur st-${statusOf(t)}` : "n-future";
    svg.append(svgEl("rect", {
      x: i * 9 + 0.5, y: cur ? 0.5 : 3.5, width: 7, height: cur ? 12 : 9, rx: 1,
      class: kind, style: `--dip: var(--d${STAGES.indexOf(stage) + 1})`,
    }));
  });
  return svg;
}

function prCell(t) {
  if (!t.pr) return h("span", { class: "dim" }, "–");
  const n = String(t.pr).match(/\/pull\/(\d+)/);
  return extLink(t.pr, n ? `#${n[1]}` : undefined, "git-pull-request");
}

function listRow(t) {
  const sel = state.selected === t.id;
  return h("tr", { class: sel ? "selected" : "", dataset: { row: t.id } },
    h("td", {}, h("button", { class: "id-btn", type: "button", "aria-label": ariaName(t), "aria-current": sel ? "true" : null, dataset: { ticket: t.id, scope: "list" } }, t.id)),
    h("td", { class: "td-title", title: t.title }, t.title),
    h("td", {}, h("span", { class: `tag type-${t.type}` }, TYPE_NAME[t.type])),
    h("td", {}, h("div", { class: "stn-cell" }, h("span", {}, stationOf(t)), notches(t))),
    h("td", { class: "td-status" }, statusLine(t)),
    h("td", {}, timerEl("station", t, { cls: "mono plain" })),
    h("td", {}, timerEl("lead", t, { cls: "mono" })),
    h("td", { class: "mono" }, t.usage ? t.usage.total.toLocaleString() : "Unavailable", budgetBadge(t)),
    h("td", {}, prCell(t)),
    h("td", {}, timerEl("updated", t, { cls: "dim" })));
}

function renderList() {
  let rows = state.tickets.filter((t) => matches(t));
  const col = COLS.find((c) => c.key === state.sort.key);
  if (col) {
    const dir = state.sort.dir === "asc" ? 1 : -1;
    rows.sort((a, b) => col.cmp(a, b) * dir);
  } else {
    rows.sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || Date.parse(b.updated) - Date.parse(a.updated));
  }
  $("#tbody").replaceChildren(...rows.map(listRow));
  for (const th of $("#thead-row").children) {
    if (th.hasAttribute("aria-sort")) th.setAttribute("aria-sort", th.dataset.key === state.sort.key ? (state.sort.dir === "asc" ? "ascending" : "descending") : "none");
  }
}

/* Empty and no-match states */
function messageEl() {
  if (!state.loaded) return null;
  if (!state.tickets.length) {
    const events = /[\\/]events[\\/]?$/.test(state.home) ? state.home : `${state.home.replace(/[\\/]$/, "")}/events`;
    return h("div", { class: "msg" },
      h("h2", {}, "No tickets on the rail yet"),
      h("p", {}, "Paste a GitHub issue into Claude Code or Codex with ", h("code", {}, "/ticket"), `. Events land in ${events}.`),
      h("p", {}, "Preview with sample data: ", h("code", {}, "node dashboard/server.mjs --demo")));
  }
  if (!state.tickets.some((t) => matches(t))) {
    return h("div", { class: "msg", role: "status" },
      h("h2", {}, "No tickets match these filters"),
      h("button", { type: "button", onclick: clearFilters }, "Clear filters"));
  }
  return null;
}

function clearFilters() {
  Object.assign(state, { q: "", status: "all", type: "all", repo: "all", station: "" });
  $("#q").value = "";
  render();
}

/* Top bar */
function updateControls() {
  $("#clear").disabled = state.clearing || !state.loaded || state.error || !state.tickets.length;
  $("#clear").textContent = state.clearing ? "Archiving…" : "Clear";
  $("#archives-toggle").setAttribute("aria-expanded", String(state.archivesOpen));
  $("#archives").hidden = !state.archivesOpen;
  for (const b of document.querySelectorAll("[data-status]")) b.setAttribute("aria-pressed", String(b.dataset.status === state.status));
  $("#needs-tab-count").textContent = String(state.tickets.filter((t) => t.needsYou && matches(t, true)).length);
  $("#demo-badge").hidden = !state.demo;
  $("#banner").hidden = !state.error;

  const repos = [...new Set([...state.tickets, ...(state.archivesOpen ? state.archives.flatMap(a => a.records || []) : [])].map((t) => t.repo).filter(Boolean))].sort();
  const sel = $("#f-repo");
  const have = [...sel.options].slice(1).map((o) => o.value);
  if (have.join("|") !== repos.join("|")) {
    sel.replaceChildren(h("option", { value: "all" }, "All repos"), ...repos.map((r) => h("option", { value: r }, r)));
    if (state.repo !== "all" && !repos.includes(state.repo)) state.repo = "all";
  }
  sel.value = state.repo;
  $("#f-type").value = state.type;

  const chip = $("#station-chip");
  chip.hidden = !state.station;
  if (state.station) {
    chip.replaceChildren(`Station: ${STAGE_LABELS[state.station]}`, icon("close"));
    chip.setAttribute("aria-label", `Remove station filter: ${STAGE_LABELS[state.station]}`);
  }

  const live = $("#live");
  live.dataset.live = String(state.live);
  $("#live-text").textContent = state.live === null ? "Connecting…" : state.live ? "Live" : "Reconnecting…";

  for (const tab of document.querySelectorAll("[data-view]")) {
    const on = tab.dataset.view === state.view;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
  }
  $("#panel-rail").hidden = state.archivesOpen || state.view !== "rail";
  $("#panel-list").hidden = state.archivesOpen || state.view !== "list";
  $("#panel-release").hidden = state.archivesOpen || state.view !== "release";
}

function budgetKey(t) {
  return `koutei.budget:${encodeURIComponent(t.repo)}:${encodeURIComponent(t.id)}:${encodeURIComponent(t.created)}`;
}

function withLocalBudget(t) {
  try {
    const value = localStorage.getItem(budgetKey(t));
    if (value !== null) {
      const budget = JSON.parse(value);
      if (Number.isSafeInteger(budget.limit) && budget.limit > 0 && Number.isInteger(budget.warningPercent) && budget.warningPercent >= 1 && budget.warningPercent <= 99) return { ...t, tokenBudget: budget };
    }
  } catch {}
  return t;
}

function renderRelease() {
  const root = $("#panel-release");
  const groups = releaseGroups(state.tickets).map(g => ({ ...g, visible: g.tickets.filter(({ ticket }) => matches(ticket)) })).filter(g => g.visible.length);
  root.replaceChildren(h("h2", {}, "Release readiness"), h("p", { class: "note" }, "Based on recorded events. Missing proof and delivery checks remain blockers. Totals and copied summaries include all tickets in each matching release."),
    ...groups.map(g => {
      const copy = h("p", { class: "note", role: "status" });
      const summary = h("textarea", { class: "release-summary", readonly: true, "aria-label": `Summary for ${g.repo} ${g.release || "Unassigned"}`, hidden: true }, releaseSummary(g));
      return h("section", { class: "release-group" },
        h("h3", {}, `${g.repo || "Unknown repo"} · ${g.release || "Unassigned"}`),
        h("p", { class: "mono" }, `${g.ready}/${g.total} ready${g.visible.length < g.total ? ` · ${g.visible.length} matching` : ""}`),
        h("button", { type: "button", class: "session-copy", onclick: async () => {
          try { await navigator.clipboard.writeText(releaseSummary(g)); copy.textContent = "Summary copied"; summary.hidden = true; }
          catch { summary.hidden = false; summary.focus(); summary.select(); copy.textContent = "Select the summary below and copy it."; }
        } }, "Copy summary"), copy, summary,
        h("ul", {}, g.visible.map(({ ticket: t, ready, blockers }) => h("li", {},
          h("button", { type: "button", dataset: { ticket: t.id, scope: "release" } }, `${t.id} · ${t.title || "Untitled ticket"}`),
          h("span", { class: `pill ${ready ? "ok" : "warn"}` }, ready ? "Ready" : "Blocked"),
          t.pr && extLink(t.pr, "PR"),
          t.stagingUrl && extLink(t.stagingUrl, "Staging"),
          blockers.length > 0 && h("ul", { class: "release-blockers" }, blockers.map(b => h("li", {}, b)))))));
    }),
    ...(!groups.length ? [h("p", {}, "No feature or bug tickets match these filters.")] : []));
}

/* Receipt */
const FINDING_NOTE = "Codex verdict pass. No findings.";

function chip(kind, iconName, text) {
  return h("span", { class: `pill ${kind}` }, icon(iconName), text);
}

function prChips(p) {
  const out = [];
  const ci = String(p.ci ?? "").toLowerCase();
  if (ci) {
    if (/^(green|success|passing|pass|ok)$/.test(ci)) out.push(chip("ok", "check", "Checks green"));
    else if (/^(pending|running|queued)$/.test(ci)) out.push(chip("warn", "clock", "Checks pending"));
    else if (/^(fail|failed|failure|red)$/.test(ci)) out.push(chip("bad", "x", "Checks failed"));
    else out.push(chip("", "minus", `Checks ${ci}`));
  }
  const rv = String(p.review ?? "").toLowerCase();
  if (rv) {
    if (rv === "not_required") out.push(chip("", "minus", "Approval not required"));
    else if (rv === "approved") out.push(chip("ok", "check", "Approved"));
    else if (rv === "stale") out.push(chip("warn", "alert", "Approval is stale"));
    else if (rv === "changes") out.push(chip("bad", "x", "Changes requested"));
    else out.push(chip("", "minus", rv === "none" ? "No approval yet" : `Review ${rv}`));
  }
  const mg = String(p.mergeable ?? "").toUpperCase();
  if (mg) {
    if (mg === "MERGEABLE") out.push(chip("ok", "check", "Mergeable"));
    else if (mg === "CONFLICTING") out.push(chip("bad", "x", "Merge conflict"));
    else out.push(chip("", "minus", "Mergeable unknown"));
  }
  if (p.draft !== undefined && p.draft !== "") out.push(String(p.draft) === "true" ? chip("warn", "alert", "Draft") : chip("", "check", "Ready for review"));
  return out;
}

function stageLine(t, key, now) {
  const s = t.stages[key];
  const cur = t.stage === key;
  return h("li", { class: `r-stage${cur ? " cur" : ""}${s ? "" : " future"}${s?.status === "needs" ? " needs" : ""}` },
    h("div", { class: "r-line" },
      h("span", { class: "ico" }, s ? statusIcon(s.status) : icon("pending")),
      h("span", { class: "r-label" }, stageLabel(key, t.type)),
      s && h("span", { class: "sr-only" }, `, ${s.status === "ok" && key === "done" ? "done" : (STATUS_WORD[s.status] || s.status).toLowerCase()}`),
      h("span", { class: "leader", "aria-hidden": "true" }),
      h("span", { class: "r-time", dataset: { timer: "stage", id: t.id, stage: key } }, s ? fmtDur(elapsed(s, now)) : "")),
    s && (s.detail || s.link) && h("div", { class: "r-detail" }, s.detail && h("p", {}, s.detail), s.link && h("p", {}, extLink(s.link))));
}

function lazyDetails(summary, renderContent, { className = "r-log", open = false, onOpen } = {}) {
  const details = h("details", { class: className, open, ontoggle: (e) => {
    if (e.currentTarget.open) {
      if (!details.dataset.built) {
        details.append(renderContent());
        details.dataset.built = "true";
      }
      onOpen?.();
    } else {
      details.querySelector(":scope > :not(summary)")?.remove();
      details.dataset.built = "";
    }
  } }, h("summary", {}, summary));
  if (open) {
    details.append(renderContent());
    details.dataset.built = "true";
  }
  return details;
}

function receiptEl(t) {
  const now = state.archived ? Date.parse(state.archived.date) : Date.now();
  const keys = STAGES.filter((s) => t.path.includes(s) || t.stages[s]);
  const rv = t.stages.review;
  const hasStaging = t.path.includes("staging") || t.stages.staging;
  const copyStatus = h("p", { class: "note", role: "status", "aria-live": "polite" });
  const sessionCopyStatus = h("p", { class: "note", role: "status" });
  const acceptance = acceptanceSummary(t);
  const budget = budgetState(t);
  const failures = repeatedFailures(t);
  const copySession = async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    sessionCopyStatus.textContent = "";
    try {
      await navigator.clipboard.writeText(t.sessionId);
      sessionCopyStatus.textContent = "Session ID copied";
    } catch {
      sessionCopyStatus.textContent = "Could not copy session ID. Try again.";
    } finally { button.disabled = false; }
  };

  const findings = t.findings.length
    ? t.findings.map((f) => h("div", { class: "finding" },
        h("div", { class: "finding-head" },
          h("span", { class: `sev sev-${f.severity}` }, String(f.severity || "")),
          h("span", { class: "path" }, f.line != null ? `${f.path}:${f.line}` : String(f.path || "")),
          f.source && h("span", { class: "src" }, f.source)),
        f.problem && h("p", {}, f.problem),
        f.fix && h("p", { class: "fix" }, `Fix: ${f.fix}`)))
    : rv?.data?.verdict === "pass" && [h("p", { class: "note" }, FINDING_NOTE)];

  const staging = t.stagingUrl
    ? h("p", {}, extLink(t.stagingUrl))
    : h("p", { class: "note" }, t.stages.staging?.detail || "Starts after the merge. The deploy check for the merge commit shows up here.");

  const log = lazyDetails(`Event log (${t.events.length})`, () => h("ol", { class: "log" }, t.events.map((e) => h("li", {},
      h("time", { class: "mono", datetime: e.ts }, fmtClock(e.ts)),
      h("span", { class: "mono" }, stageLabel(e.stage, t.type)),
      h("span", { class: `mono st-${e.status}` }, e.status),
      e.link && extLink(e.link),
      e.detail && h("span", { class: "log-detail" }, e.detail)))), { open: state.logOpen, onOpen: () => { state.logOpen = true; } });
  log.addEventListener("toggle", () => { state.logOpen = log.open; });

  return [
    h("header", {},
      h("div", { class: "r-idrow" },
        h("h2", { class: "r-id", id: "receipt-title", tabindex: "-1" }, t.id),
        h("button", { class: "r-close", type: "button", "aria-label": "Close", onclick: closeReceipt }, icon("close"))),
      h("p", { class: "r-title" }, t.title || "Untitled ticket"),
      state.archived && h("p", { class: "note" }, `Archived · Read-only · ${new Date(state.archived.date).toLocaleString()}`),
      h("p", { class: "r-meta" },
        h("span", { class: `tag type-${t.type}` }, TYPE_NAME[t.type]),
        t.repo && h("span", { class: "mono" }, t.repo),
        t.url && extLink(t.url, sourceName(t.url)),
        h("time", { class: "mono", datetime: t.created }, `Opened ${fmtOpened(t.created)}`)),
      h("dl", { class: "r-figs" },
        h("div", { class: "r-now" }, h("dt", {}, `Now at ${stationOf(t)}`), h("dd", {}, stamp(t))),
        !isDone(t) && h("div", {}, h("dt", {}, "At station"), h("dd", {}, timerEl("station", t, { cls: "plain", now }))),
        h("div", {}, h("dt", {}, "Lead time"), h("dd", {}, timerEl("lead", t, { cls: "", now })))),
      t.needsYou && h("div", { class: "r-ask" }, icon("alert"), h("p", {}, t.needsDetail))),
    !state.archived && h("section", { class: "r-sec" },
      h("h3", {}, "Resume"),
      h("p", { dataset: { agentHealth: t.id } }, agentHealth(t, now)),
      t.heartbeat && h("p", { class: "note", dataset: { heartbeatTime: t.id } }, `Last heartbeat: ${new Date(t.heartbeat.ts).toLocaleString()}`),
      h("button", { type: "button", class: "session-copy", onclick: async () => {
        try { await navigator.clipboard.writeText(resumePrompt(t)); copyStatus.textContent = "Resume prompt copied"; }
        catch { copyStatus.textContent = "Could not copy. Select the prompt below and copy it manually."; }
      } }, "Copy resume prompt"),
      h("details", { class: "r-log" }, h("summary", {}, "Resume prompt"), h("pre", {}, resumePrompt(t))), copyStatus),
    h("section", { class: "r-sec" }, h("h3", {}, "Where time goes"),
      h("p", { class: "note" }, "Recorded working and waiting intervals; gaps after completed steps are excluded."),
      h("dl", { class: "time-breakdown" }, Object.entries(timeBreakdown(t, now)).map(([key, ms]) => h("div", {},
        h("dt", {}, ({ implement: "Implementation", review: "Cross-review", approval: "Human / review wait", deploy: "Deployment", other: "Other stages" })[key]),
        h("dd", { class: "mono", dataset: { timeKey: key } }, ms ? fmtDur(ms) : "0m"))))),
    h("hr", { class: "perf" }),
    h("section", { class: "r-sec acceptance" }, h("h3", {}, "Acceptance"),
      h("p", { class: "note" }, !acceptance.recorded ? "Criteria not recorded" : acceptance.total === 0 ? "No criteria recorded" : `${acceptance.passed}/${acceptance.total} passed · ${acceptance.failed} failed · ${acceptance.missing} missing proof`),
      acceptance.recorded && h("ol", {}, t.acceptance.map(item => h("li", {},
        h("strong", {}, `${item.id} · ${item.status === "passed" ? "Passed" : item.status === "failed" ? "Failed" : "Missing proof"}`),
        h("p", {}, item.text),
        item.evidence?.length ? h("ul", {}, item.evidence.map(proof => h("li", {}, proof.url ? extLink(proof.url, proof.label) : proof.label))) : h("p", { class: "note" }, "No proof recorded"))))),
    failures.length > 0 && h("section", { class: "r-sec failures" }, h("h3", {}, "Repeated failures"),
      ...failures.map(f => h("div", { class: "finding" },
        h("strong", {}, `${stageLabel(f.stage, t.type)} · ${f.summary} · ${f.count} attempts${f.resolved ? " · Resolved" : ""}`),
        h("ol", {}, f.attempts.map(a => h("li", {},
          h("time", { datetime: a.ts }, fmtOpened(a.ts)), ` · ${a.detail}`,
          a.head && h("span", { class: "mono" }, ` · head ${a.head}`),
          a.link && h("span", {}, " · ", extLink(a.link)))))))),
    h("section", { class: "r-sec budget" }, h("h3", {}, "Token budget"),
      h("p", { class: "note" }, budget.level === "none" ? "No budget set" : budget.level === "unknown" ? `Usage unknown · limit ${budget.limit.toLocaleString()}` : `${budget.used.toLocaleString()} / ${budget.limit.toLocaleString()} tokens · ${budget.percent.toLocaleString(undefined, { maximumFractionDigits: 1 })}% · ${budget.level}`),
      !state.archived && h("form", { class: "budget-form", onsubmit: e => {
        e.preventDefault();
        const form = e.currentTarget;
        const limit = Number(form.elements.limit.value);
        const warningPercent = Number(form.elements.warningPercent.value);
        if (!Number.isSafeInteger(limit) || limit <= 0 || !Number.isInteger(warningPercent) || warningPercent < 1 || warningPercent > 99) { form.reportValidity(); return; }
        try { localStorage.setItem(budgetKey(t), JSON.stringify({ limit, warningPercent })); }
        catch { form.querySelector("[role=status]").textContent = "Could not save budget locally."; return; }
        const updated = withLocalBudget(t);
        state.byId.set(t.id, updated);
        state.tickets = state.tickets.map(x => x.id === t.id ? updated : x);
        rankedNeeds = rankNeeds(state.tickets);
        receiptSig = "";
        render();
      } },
        h("label", {}, "Limit", h("input", { name: "limit", type: "number", min: "1", max: String(Number.MAX_SAFE_INTEGER), step: "1", required: true, value: t.tokenBudget?.limit || "" })),
        h("label", {}, "Warn at %", h("input", { name: "warningPercent", type: "number", min: "1", max: "99", step: "1", required: true, value: t.tokenBudget?.warningPercent || 80 })),
        h("button", { type: "submit", class: "session-copy" }, "Save budget"),
        h("button", { type: "button", onclick: () => {
          try { localStorage.removeItem(budgetKey(t)); }
          catch { return; }
          const recorded = fold(t.events)[0];
          const updated = recorded || t;
          state.byId.set(t.id, updated);
          state.tickets = state.tickets.map(x => x.id === t.id ? updated : x);
          rankedNeeds = rankNeeds(state.tickets);
          receiptSig = "";
          render();
        } }, "Use recorded budget"),
        h("p", { class: "note", role: "status" }))),
    (t.sessionId || t.model || t.harness || t.reasoning || t.usage) && h("section", { class: "r-sec" },
      h("h3", {}, "Agent"),
      t.harness && h("p", {}, "Harness: ", h("span", {}, t.harness)),
      t.model && h("p", {}, "Model: ", h("span", { class: "mono agent-id" }, t.model)),
      h("p", {}, "Reasoning level: ", h("span", {}, t.reasoning || "Unavailable")),
      h("p", {}, "Tokens: ", h("span", { class: "mono" }, t.usage ? `${t.usage.total.toLocaleString()} total · ${t.usage.input.toLocaleString()} input · ${t.usage.output.toLocaleString()} output` : "Unavailable")),
      t.usage && h("p", { class: "note" }, `Input includes ${t.usage.cached.toLocaleString()} cached reads and ${t.usage.cacheWrite.toLocaleString()} cache writes. Reported usage across ticket sessions.`),
      t.sessionId && h("p", {}, "Session ID: ", h("code", { class: "agent-id" }, t.sessionId)),
      t.sessionId && !state.archived && h("button", { class: "session-copy", type: "button", onclick: copySession }, "Copy session ID"),
      t.sessionId && sessionCopyStatus),
    h("ol", { class: "r-stages" }, keys.map((k) => stageLine(t, k, now))),
    findings && h("section", { class: "r-sec" }, h("h3", {}, "Cross-review findings"), findings),
    (t.pr || t.prState) && h("section", { class: "r-sec" },
      h("h3", {}, "Pull request"),
      t.pr && h("p", {}, extLink(t.pr, undefined, "git-pull-request")),
      t.prState && h("div", { class: "chips" }, prChips(t.prState)),
      t.prState?.review === "stale" && h("p", { class: "note" }, "The approval predates the latest push. Approve the current head to continue.")),
    hasStaging && h("section", { class: "r-sec" }, h("h3", {}, "Staging"), staging),
    log,
    state.archived && lazyDetails("Raw events", () => h("pre", {}, JSON.stringify(t.events, null, 2))),
  ].filter(Boolean);
}

function renderReceipt() {
  const el = $("#receipt");
  $("#receipt-backdrop").hidden = !state.selected;
  // The scrim makes the receipt modal: keep Tab inside it.
  for (const id of ["#topbar", "#main", "#banner", "#archive-status"]) $(id).inert = !!state.selected;
  const t = state.archived ? state.archived.byId.get(state.selected) : state.byId.get(state.selected);
  if (!state.selected) {
    el.classList.remove("open");
    el.inert = true;
    receiptSig = "";
    $("#receipt-body").replaceChildren();
    return;
  }
  const wasOpen = el.classList.contains("open");
  const sig = `${state.selected}|${state.archived?.id || "live"}|${t ? `${state.archived ? state.archived.id : workflowSig.get(t.id)}` : state.loaded ? "none" : "loading"}`;
  el.inert = false;
  el.classList.add("open");
  el.setAttribute("aria-labelledby", "receipt-title");
  if (sig === receiptSig && wasOpen) return;
  const sameTicket = receiptSig.split("|")[0] === state.selected && wasOpen;
  receiptSig = sig;
  const scroll = el.scrollTop;
  const body = $("#receipt-body");
  if (t) body.replaceChildren(...receiptEl(t));
  else {
    body.replaceChildren(
      h("div", { class: "r-idrow" }, h("h2", { class: "r-id", id: "receipt-title", tabindex: "-1" }, state.selected),
        h("button", { class: "r-close", type: "button", "aria-label": "Close", onclick: closeReceipt }, icon("close"))),
      h("p", { class: "r-title" }, state.loaded ? "No events found for this ticket." : "Loading…"));
  }
  if (sameTicket) el.scrollTop = scroll;
  else {
    el.scrollTop = 0;
    $("#receipt-title")?.focus({ preventScroll: true });
  }
}

function markSelected() {
  for (const el of document.querySelectorAll("[data-ticket]")) {
    const on = el.dataset.ticket === state.selected;
    el.classList.toggle("selected", on);
    if (on) el.setAttribute("aria-current", "true");
    else el.removeAttribute("aria-current");
  }
  for (const tr of document.querySelectorAll("tr[data-row]")) tr.classList.toggle("selected", tr.dataset.row === state.selected);
}

function openTicket(id, origin) {
  receiptRequest++;
  if (!origin?.dataset.archive) state.archived = null;
  trigger = { id, scope: origin?.dataset.archive ? "archive" : origin?.dataset.scope || "rail", archiveId: origin?.dataset.archive || "" };
  if (location.hash !== `#${id}`) history.pushState(null, "", `#${encodeURIComponent(id)}`);
  state.selected = id;
  markSelected();
  renderReceipt();
}

function closeReceipt() {
  if (!state.selected) return;
  receiptRequest++;
  const t = trigger;
  state.selected = "";
  state.archived = null;
  if (location.hash) history.pushState(null, "", location.pathname + location.search);
  markSelected();
  renderReceipt();
  const back = t?.archiveId ? null : t && [...document.querySelectorAll("[data-ticket]")].find((el) => el.dataset.ticket === t.id && el.dataset.scope === t.scope);
  const archiveBack = t?.archiveId && [...document.querySelectorAll("[data-archived-ticket]")].find(el => el.dataset.archive === t.archiveId && el.dataset.archivedTicket === t.id);
  (back || archiveBack || $("#main")).focus?.();
}

function syncFromHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (id === state.selected) return;
  receiptRequest++;
  state.selected = id;
  state.archived = null;
  if (!id) receiptSig = "";
  markSelected();
  renderReceipt();
}

/* Render */
function render() {
  updateControls();
  renderNeeds();
  if (state.view === "release") renderRelease();
  if (state.archivesOpen) { $("#needs").hidden = true; renderArchives(); }
  const msg = messageEl();
  if (state.view === "rail") {
    renderRail();
    $("#rail-msg").replaceChildren(...(msg ? [msg] : []));
  } else if (state.view === "list") {
    renderList();
    $("#list-msg").replaceChildren(...(msg ? [msg] : []));
  }
  renderReceipt();
}

/* Wiring */
function setLive(on) {
  if (state.live === on) return;
  state.live = on;
  updateControls();
}

function connect() {
  let wasDown = false;
  const es = new EventSource("/api/stream");
  es.addEventListener("hello", () => {
    setLive(true);
    if (wasDown) load();
    wasDown = false;
  });
  es.addEventListener("change", () => load());
  es.onerror = () => { wasDown = true; setLive(false); };
}

function setHot(stage) {
  for (const el of document.querySelectorAll("#rail .head.hot")) el.classList.remove("hot");
  if (stage) for (const el of document.querySelectorAll("#rail .head")) if (el.dataset.stage === stage) el.classList.add("hot");
}

function wire() {
  $("#clear").addEventListener("click", clearBoard);
  $("#archives-toggle").addEventListener("click", () => {
    closeReceipt();
    state.archivesOpen = !state.archivesOpen;
    if (!state.archivesOpen) { archiveRequest++; state.archives = []; }
    historyStatus("");
    render();
    if (state.archivesOpen) loadArchives();
  });
  $("#receipt-backdrop").addEventListener("click", closeReceipt);
  $("#q").addEventListener("input", (e) => { state.q = e.target.value.trim(); render(); });
  $("#f-type").addEventListener("change", (e) => { state.type = e.target.value; render(); });
  $("#f-repo").addEventListener("change", (e) => { state.repo = e.target.value; render(); });
  $("#station-chip").addEventListener("click", () => { state.station = ""; render(); });
  $("#retry").addEventListener("click", load);
  $("#bell").addEventListener("click", () => {
    bell.on = !bell.on;
    localStorage.setItem("tts.bell", bell.on ? "on" : "off");
    if (bell.on) ding();
    paintBell();
  });
  const desktop = $("#desktop-alerts");
  const paintDesktop = () => { desktop.textContent = alerts.on ? "Desktop on" : "Desktop off"; desktop.setAttribute("aria-pressed", String(alerts.on)); };
  desktop.addEventListener("click", async () => {
    try {
      if (!("Notification" in window)) throw new Error("Desktop notifications are unavailable in this browser.");
      if (!alerts.on && await Notification.requestPermission() !== "granted") throw new Error("Desktop notifications are blocked. Allow them in browser settings to enable them.");
      alerts.on = !alerts.on;
      localStorage.setItem("tts.desktop", alerts.on ? "on" : "off");
      paintDesktop(); historyStatus("");
    } catch (error) { historyStatus(error.message); }
  });
  paintDesktop();
  $("#routine-alerts").checked = alerts.routine;
  $("#routine-alerts").addEventListener("change", e => { alerts.routine = e.target.checked; localStorage.setItem("tts.routine", alerts.routine ? "on" : "off"); });
  paintBell();
  for (const b of document.querySelectorAll("[data-status]")) b.addEventListener("click", () => { state.status = b.dataset.status; render(); });

  const tabs = [...document.querySelectorAll("[data-view]")];
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => { state.view = tab.dataset.view; render(); });
    tab.addEventListener("keydown", (e) => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      const next = tabs[(to + tabs.length) % tabs.length];
      state.view = next.dataset.view;
      render();
      next.focus();
    });
  });

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-ticket]");
    if (btn) return openTicket(btn.dataset.ticket, btn);
    const row = e.target.closest("tr[data-row]");
    if (row && !e.target.closest("a, button")) openTicket(row.dataset.row, row.querySelector("button[data-ticket]"));
  });
  document.addEventListener("pointerover", (e) => setHot(e.target.closest?.(".slip[data-stage]")?.dataset.stage));
  document.addEventListener("focusin", (e) => setHot(e.target.closest?.(".slip[data-stage]")?.dataset.stage));
  document.addEventListener("focusout", () => setHot(null));

  document.addEventListener("keydown", (e) => {
    const q = $("#q");
    if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) {
      e.preventDefault();
      q.focus();
      q.select();
    } else if (e.key === "Escape") {
      if (document.activeElement === q && q.value) { q.value = ""; state.q = ""; render(); }
      else if (state.selected) closeReceipt();
    }
  });

  addEventListener("popstate", syncFromHash);
  addEventListener("hashchange", syncFromHash);
  new ResizeObserver(([entry]) => document.documentElement.style.setProperty("--topbar-h", `${Math.round(entry.target.getBoundingClientRect().height)}px`)).observe($("#topbar"));
}

for (const el of document.querySelectorAll("[data-icon]")) el.replaceWith(icon(el.dataset.icon));
buildTable();
wire();
syncFromHash();
render();
load();
connect();
setInterval(refreshTimers, 30000);

function usageSummary(summary) {
  return summary ? `${summary.tokens.toLocaleString()} reported tokens · ${summary.reported}/${summary.tickets} tickets with usage` : 'Usage unavailable';
}
function renderStats(summary) {
  const root = $('#stats');
  if (!summary) { root.hidden = true; return; }
  root.hidden = false;
  root.replaceChildren(h('summary', {}, 'Cycle times and usage · live tickets and archives'),
    h('p', { class: 'mono' }, usageSummary(summary)),
    h('p', {}, 'Completed stage visits only; active and skipped stages are excluded. p90 uses the nearest rank.'),
    h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Station', 'Samples', 'Median', 'p90'].map(text => h('th', { scope: 'col' }, text)))),
      h('tbody', {}, summary.stages.map(s => h('tr', {}, h('th', { scope: 'row' }, STAGE_LABELS[s.key]),
        h('td', { class: 'mono' }, String(s.count)), h('td', { class: 'mono' }, s.median === null ? 'Unavailable' : fmtDur(s.median)),
        h('td', { class: 'mono' }, s.p90 === null ? 'Unavailable' : fmtDur(s.p90))))))));
}
