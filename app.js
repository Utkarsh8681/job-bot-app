// Job Bot phone app. No server: it reads and writes your private job-bot repo through the GitHub API
// with a token stored only on this phone. Posting text is untrusted: it is only ever inserted as
// text (never as HTML) and links must be http(s). Personal details come from the private repo at
// runtime, so this public code holds none.
"use strict";

const VERSION = "2.3.6";
const API = "https://api.github.com";
const RUN_TIMES_IST = [[9, 0], [13, 0], [18, 30]]; // keep in step with .github/workflows/pipeline.yml
const NCR_RE = /gurugram|gurgaon|delhi|noida|faridabad|ghaziabad|\bncr\b/i;
const REMOTE_RE = /remote|work from home|\bwfh\b|anywhere/i;
const SVG_NS = "http://www.w3.org/2000/svg";
const TABS = [["new", "Matches", "briefcase"], ["maybe", "Maybe", "maybe"], ["later", "Tonight", "moon"], ["applied", "Applied", "done"], ["more", "More", "menu"]];
const TITLES = { new: "Matches", maybe: "Maybe", later: "Tonight", applied: "Applied", more: "More", skipped: "Skipped", setup: "Connect", cv: "Your CV", posts: "Hiring posts" };
const STANDARD_CV = "data/cv/standard.pdf";
const CV_LAYOUT = 2; // bot/render.py LAYOUT: CVs made in an older layout are rebuilt on the next run
const PDFJS = "vendor/pdfjs-6.5.438/"; // Mozilla PDF.js, bundled so the CV shows inside the app (Android browsers cannot show a PDF in a page)
const ZOOMS = [1, 1.5, 2, 2.5];
const ACTIONS_FREE_MIN = 2000; // GitHub Free: $12 of Actions compute a month = 2,000 min on the standard Linux runner ($0.006/min)

// ---------- saved state ----------
const saved = {
  get(key, fallback) { try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } },
};
const cfg = saved.get("jobbot.cfg", {});
const queue = saved.get("jobbot.queue", {}); // "id.kind" -> {id, kind, action, value, at, synced}
const ui = Object.assign({ sort: "score", filter: "all", outcome: "all", q: "" }, saved.get("jobbot.ui", {}));
localStorage.removeItem("jobbot.pending"); // app v1 kept decisions here; they were already saved to GitHub

let jobs = [], answers = null, profile = null, state = null, updated = null;
let run = null, runTimer = null, dispatchedAt = 0;
let apiRate = null, actions = null, actionsAt = 0, actionsBusy = false;
let loadedAt = 0, loadTried = false, loading = false, loadError = null, syncError = null, pushStatus = "unknown";
let route = parseRoute(), lastTab = isTab(route.tab) ? route.tab : "new", cameFromApp = false;
const scrolls = {};

// ---------- icons (paths adapted from Lucide, ISC licence) ----------
const ICONS = {
  briefcase: "M3 8h18v12H3z M8 8V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v3 M3 13h18",
  moon: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z",
  done: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M8.5 12l2.5 2.5 4.5-5",
  menu: "M4 7h16 M4 12h16 M4 17h16",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  plus: "M12 5v14 M5 12h14",
  maybe: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3 M12 17h.01",
  gauge: "M12 14l4-4 M3.34 19a10 10 0 1 1 17.32 0",
  back: "M15 18l-6-6 6-6",
  refresh: "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8 M21 3v5h-5",
  share: "M12 3v12 M8 7l4-4 4 4 M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6",
  external: "M14 4h6v6 M20 4l-9 9 M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4",
  copy: "M9 9h11v11H9z M5 15H4V4h11v1",
  download: "M12 4v11 M7 10l5 5 5-5 M5 20h14",
  mail: "M3 6h18v12H3z M3 7l9 6 9-6",
  x: "M18 6L6 18 M6 6l12 12",
  check: "M5 12.5l4.5 4.5L19 7",
  minus: "M7 12h10",
  sparkles: "M12 3l1.8 4.7 4.7 1.8-4.7 1.8L12 16l-1.8-4.7-4.7-1.8 4.7-1.8z M19 15l.8 2.2 2.2.8-2.2.8L19 21l-.8-2.2-2.2-.8 2.2-.8z",
  users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75",
  file: "M14 3H6v18h12V7z M14 3v4h4 M9 13h6 M9 17h6",
  alert: "M12 4L2.5 20h19z M12 10v4 M12 17h.01",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M12 11v5 M12 8h.01",
  play: "M8 5v14l11-7z",
  bell: "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9 M10.3 21a1.94 1.94 0 0 0 3.4 0",
  pencil: "M4 20h4L19 9l-4-4L4 16z M14 6l4 4",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M20 20l-4-4",
  chevron: "M9 6l6 6-6 6",
  building: "M4 21V4h10v17 M14 9h6v12 M3 21h18 M8 8h2 M8 12h2 M8 16h2 M17 13h.01 M17 17h.01",
  pin: "M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z M12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  undo: "M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3",
  sort: "M4 7h16 M7 12h10 M10 17h4",
  steps: "M9 6h11 M9 12h11 M9 18h11 M4.5 6h.01 M4.5 12h.01 M4.5 18h.01",
  target: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0z M12 12h.01",
  flag: "M5 21V4 M5 4h11l-2 4 2 4H5",
  doc: "M14 3H6v18h12V7z M14 3v4h4 M9 13h6 M9 17h4",
  bot: "M5 8h14v11H5z M12 8V4 M9 13h.01 M15 13h.01 M9 16.5h6 M2.5 12.5v3 M21.5 12.5v3",
  clipboard: "M9 3h6v3H9z M9 4.5H6v16.5h12V4.5h-3",
  phone: "M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M11 18h2",
  archive: "M3 5h18v4H3z M5 9v11h14V9 M10 13h4",
  link: "M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1 M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1",
  image: "M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15 9h.01",
  send: "M22 2L11 13 M22 2l-7 20-4-9-9-4z",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M12 7v5l3 2",
};
function icon(name, size = 20) {
  const svg = document.createElementNS(SVG_NS, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor",
    "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", ICONS[name] || "");
  svg.append(path);
  return svg;
}

// ---------- DOM helpers ----------
function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "value") e.value = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false || c === "") continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}
const stop = fn => ev => { ev.stopPropagation(); fn(ev); };
function btn(label, onclick, { kind = "", sm = false, ic = null, disabled = false } = {}) {
  return el("button", { type: "button", class: ["btn", kind, sm && "sm"].filter(Boolean).join(" "), onclick: stop(onclick), disabled },
    ic ? icon(ic, sm ? 16 : 18) : null, label);
}
function linkBtn(label, href, { kind = "", sm = false, ic = "external" } = {}) {
  const url = safeUrl(href);
  if (!url) return null;
  return el("a", { class: ["btn", kind, sm && "sm"].filter(Boolean).join(" "), href: url, target: "_blank", rel: "noopener noreferrer",
    onclick: ev => ev.stopPropagation() }, icon(ic, sm ? 16 : 18), label);
}
function iconBtn(name, label, onclick) {
  return el("button", { type: "button", class: "ibtn", "aria-label": label, title: label, onclick: stop(onclick) }, icon(name, 17));
}
function chip(text, tone = "", ic = null) { return text ? el("span", { class: `chip ${tone}`.trim() }, ic ? icon(ic, 13) : null, text) : null; }
function card(title, ic, ...children) {
  return el("section", { class: "card" }, el("h3", { class: "card-title" }, icon(ic, 18), title), ...children);
}
function safeUrl(u) {
  try { const x = new URL(u); return x.protocol === "https:" || x.protocol === "http:" ? x.href : null; } catch { return null; }
}
const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
function fact(key, fallback = "") { return answers?.fields?.[key] || fallback; }

let snackTimer;
function snack(msg, actionLabel, action) {
  const s = document.getElementById("snack");
  s.replaceChildren(el("span", {}, msg),
    actionLabel ? el("button", { type: "button", onclick: () => { s.classList.remove("show"); action(); } }, actionLabel) : null);
  s.classList.add("show");
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => s.classList.remove("show"), actionLabel ? 6000 : 3200);
}
async function copy(text, msg = "Copied") {
  try { await navigator.clipboard.writeText(text); snack(msg); }
  catch { window.prompt("Copy this:", text); }
}

// ---------- time ----------
const DAY = 86400000;
function ago(iso) {
  const t = Date.parse(iso);
  if (!iso || isNaN(t)) return "never";
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 36 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}
function daysSince(value) {
  if (!value) return null;
  const t = Date.parse(value.length === 10 ? `${value}T00:00:00+05:30` : value);
  return isNaN(t) ? null : Math.max(0, Math.floor((Date.now() - t) / DAY));
}
function fmtDate(value) {
  const t = Date.parse(value && value.length === 10 ? `${value}T12:00:00+05:30` : value);
  return isNaN(t) ? "" : new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}
const hhmm = (h, m) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
function nextRun() {
  const ist = new Date(Date.now() + 330 * 60000); // UTC fields now read as the IST wall clock
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  for (const [h, m] of RUN_TIMES_IST) if (h * 60 + m > mins + 5) return hhmm(h, m);
  return `tomorrow ${hhmm(...RUN_TIMES_IST[0])}`;
}

// ---------- GitHub API ----------
function configured() { return Boolean(cfg.owner && cfg.repo && cfg.token); }
const ref = () => `ref=${encodeURIComponent(cfg.branch || "main")}`;
async function gh(path, opts = {}) {
  let res;
  try {
    res = await fetch(`${API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}${path}`, {
      method: opts.method || "GET", body: opts.body, cache: "no-store",
      headers: { Authorization: `Bearer ${cfg.token}`, "X-GitHub-Api-Version": "2022-11-28",
                 Accept: opts.accept || "application/vnd.github+json", ...(opts.body ? { "Content-Type": "application/json" } : {}) },
    });
  } catch {
    const err = new Error("No connection"); err.offline = true; throw err;
  }
  const left = res.headers.get("x-ratelimit-remaining");
  if (left != null) apiRate = { left: +left, limit: +(res.headers.get("x-ratelimit-limit") || 5000), reset: +(res.headers.get("x-ratelimit-reset") || 0) * 1000 };
  if (res.ok || (opts.allow || []).includes(res.status)) return res;
  let detail = "";
  try { detail = (await res.json()).message || ""; } catch { /* not JSON */ }
  const msg = {
    401: "GitHub did not accept the token. It may have expired: make a new one in Connect.",
    403: `GitHub refused: ${detail || "the token lacks a permission"}`,
    404: "Not found on GitHub. Check the username, repo name and the token's repo access.",
  }[res.status] || `GitHub error ${res.status}${detail ? `: ${detail}` : ""}`;
  const err = new Error(msg); err.status = res.status; throw err;
}
async function getJson(file, fallback) {
  const r = await gh(`/contents/${file}?${ref()}`, { accept: "application/vnd.github.raw+json", allow: [404] });
  return r.status === 404 ? fallback : r.json();
}
async function getBlob(file) {
  return (await gh(`/contents/${file}?${ref()}`, { accept: "application/vnd.github.raw+json" })).blob();
}
function base64(text) {
  let bin = "";
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin);
}
async function putFile(file, text, message) {
  for (let attempt = 0; attempt < 3; attempt++) { // 409/422: the file changed under us, so fetch its sha again
    const meta = await gh(`/contents/${file}?${ref()}`, { allow: [404] });
    const sha = meta.status === 404 ? undefined : (await meta.json()).sha;
    const r = await gh(`/contents/${file}`, { method: "PUT", allow: [409, 422],
      body: JSON.stringify({ message, content: base64(text), branch: cfg.branch || "main", sha }) });
    if (r.ok) return;
  }
  throw new Error("GitHub kept reporting a conflict");
}

// ---------- decisions: saved on the phone first, then synced to data/decisions/<id>.<kind>.json ----------
const saveQueue = () => saved.set("jobbot.queue", queue);
const unsynced = () => Object.values(queue).filter(q => !q.synced).length;
function caughtUp(job, q) {
  const done = job?.decided?.[q.kind] || (q.kind === "status" ? job?.decision_at : null);
  return Boolean(done && done >= q.at);
}
function pruneQueue() {
  for (const [key, q] of Object.entries(queue)) {
    const job = jobs.find(j => j.id === q.id);
    if (q.synced && (!job || caughtUp(job, q))) delete queue[key];
  }
  saveQueue();
}
function view(job) { // the job as the bot saved it, with this phone's not-yet-applied decisions on top
  let v = job;
  for (const kind of ["status", "outcome", "note", "cv"]) {
    const q = queue[`${job.id}.${kind}`];
    if (!q) continue;
    if (v === job) v = { ...job };
    if (kind === "status") {
      if (q.value === "applied" && job.status !== "applied") v.applied_at = q.at;
      v.status = q.value;
    } else if (kind === "outcome") v.outcome = q.value || undefined;
    else if (kind === "note") v.note = q.value;
    else v.cv_request = true;
  }
  return v;
}
const allViews = () => jobs.map(view);
function byId(id) { const j = jobs.find(x => x.id === id); return j ? view(j) : null; }

const STATUS_MSG = { skipped: "Skipped", later: "Saved for tonight", applied: "Marked as applied", new: "Back in Matches", maybe: "Back in Maybe" };
const bands = () => ({ match: state?.bands?.match ?? 70, maybe: state?.bands?.maybe ?? 50 });
const restoreTo = j => ((j.score ?? 100) >= bands().match ? "new" : "maybe");
function decide(job, kind, value, { undo = false, msg = null } = {}) {
  const before = byId(job.id);
  queue[`${job.id}.${kind}`] = { id: job.id, kind, action: kind === "cv" ? "make_cv" : kind, value, at: new Date().toISOString(), synced: false };
  saveQueue();
  render();
  updateBadge();
  const text = msg || (kind === "status" ? STATUS_MSG[value] : "Saved");
  if (undo && kind === "status" && before) snack(text, "Undo", () => decide(job, "status", before.status, { msg: "Undone" }));
  else snack(text);
  flush();
}
let flushing = false;
async function flush() {
  if (flushing || !configured() || !navigator.onLine) { renderStatus(); return; }
  flushing = true; syncError = null; renderStatus();
  try {
    for (let pass = 0; pass < 3; pass++) { // a decision made while saving is picked up by the next pass
      const todo = Object.entries(queue).filter(([, q]) => !q.synced);
      if (!todo.length) break;
      for (const [key, q] of todo) {
        const body = { id: q.id, action: q.action, at: q.at, ...(q.value !== undefined ? { value: q.value } : {}) };
        await putFile(`data/decisions/${encodeURIComponent(q.id)}.${q.kind}.json`, JSON.stringify(body) + "\n", `app: ${q.kind} ${q.id}`);
        if (queue[key] && queue[key].at === q.at) { queue[key].synced = true; saveQueue(); }
      }
    }
  } catch (e) {
    syncError = e.offline ? "offline" : e.message;
    if (!e.offline) snack(`Could not save to GitHub: ${e.message}`);
  } finally {
    flushing = false; renderStatus();
  }
}

// ---------- loading ----------
function hydrate() {
  const c = saved.get("jobbot.cache", null);
  if (!c) return;
  jobs = c.jobs || []; updated = c.updated || null; answers = c.answers || null; state = c.state || null;
}
async function load() {
  if (!configured()) { if (route.tab !== "setup") location.replace("#setup"); return; }
  if (loading) return;
  loading = true; renderChrome();
  try {
    const [j, a, s] = await Promise.all([getJson("data/jobs.json", { jobs: [] }), getJson("data/answers.json", null), getJson("data/state.json", {})]);
    jobs = j.jobs || []; updated = j.updated || null; answers = a; state = s; loadedAt = Date.now(); loadError = null; actionsAt = 0;
    if (!saved.set("jobbot.cache", { jobs, updated, answers, state })) localStorage.removeItem("jobbot.cache");
    pruneQueue();
    flush();
    checkRun();
    if (!profile) getJson("config/profile.json", null).then(p => { profile = p; }).catch(() => {});
  } catch (e) {
    loadError = e.offline ? null : e.message;
    if (!e.offline) snack(e.message);
  } finally {
    loading = false; loadTried = true; render({ soft: true }); updateBadge();
  }
}
async function checkRun() {
  if (!configured()) return;
  clearTimeout(runTimer);
  try {
    const r = await gh("/actions/workflows/pipeline.yml/runs?per_page=1");
    const w = ((await r.json()).workflow_runs || [])[0];
    const prev = run;
    if (dispatchedAt && (!w || Date.parse(w.created_at) < dispatchedAt - 60000)) {
      if (Date.now() - dispatchedAt < 180000) { runTimer = setTimeout(checkRun, 10000); return; } // GitHub has not listed it yet
      dispatchedAt = 0;
    }
    run = w ? { id: w.id, status: w.status, conclusion: w.conclusion, at: w.run_started_at || w.created_at, url: w.html_url } : null;
    const active = run && run.status !== "completed";
    if (active) runTimer = setTimeout(checkRun, 30000);
    else dispatchedAt = 0;
    if (prev && prev.status !== "completed" && run && !active && (!prev.id || prev.id === run.id)) {
      snack(run.conclusion === "success" ? "The bot finished its run" : "The bot's run failed. See More");
      load();
    }
    render({ soft: true });
  } catch { /* run status is a nice-to-have */ }
}
async function runNow() {
  try {
    await gh("/actions/workflows/pipeline.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: cfg.branch || "main" }) });
    dispatchedAt = Date.now();
    run = { status: "queued", at: new Date().toISOString() };
    snack("Bot started. Results in about 10 minutes.");
    render({ soft: true });
    runTimer = setTimeout(checkRun, 10000);
  } catch (e) { snack(e.message); }
}
function updateBadge() {
  const n = allViews().filter(j => j.status === "new").length;
  try {
    if (n && navigator.setAppBadge) navigator.setAppBadge(n).catch(() => {});
    else if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
  } catch { /* badges are optional */ }
}

// Last run's log lines, in plain words.
function problems() {
  const out = [], seen = new Set();
  // act: needs you to fix something (shown on Matches); the rest sort themselves out on the next run.
  const add = (key, short, text, act = false) => { if (!seen.has(key)) { seen.add(key); out.push({ short, text, act }); } };
  const li = (state?.log || []).map(l => /linkedin: \d+ jobs from (\d+) of (\d+) searches/.exec(l)).find(Boolean);
  for (const line of state?.log || []) {
    if (/email: login failed/.test(line)) add("email", "Job-alert inbox login failed",
      "The job-alert inbox could not be opened, so alert emails were not read. Check the ALERTS_IMAP_USER and ALERTS_IMAP_PASSWORD secrets: the password must be an app password from that Google account.", true);
    else if (/GEMINI_API_KEY not set/.test(line)) add("key", "No Gemini key", "Jobs are found but not scored: add the GEMINI_API_KEY secret.", true);
    else if (/gemini: .*quota reached/.test(line)) add("quota", "Gemini's daily limit reached", "Gemini's free daily limit was reached. Waiting jobs are scored on the next runs.");
    else if (/gemini: .*(overloaded|HTTP 5\d\d)/.test(line)) add("busy", "Gemini was overloaded", "Gemini was overloaded for part of the run. Unscored jobs wait for the next run.");
    else if (/linkedin: .*(429|failed|limited)/.test(line)) add("linkedin", "LinkedIn limited some searches",
      `${li ? `LinkedIn answered ${li[1]} of ${li[2]} searches.` : "LinkedIn turned a search away."} It limits how often one address may ask, and GitHub's machines share addresses with other users. The searches it missed run first next time, and each looks back 3 days, so their jobs are caught up.`);
    else if (/ats: \S+ failed/.test(line)) add("ats", "A company board did not answer", "Some company job boards did not answer this time.");
    else if (/cv: .*failed/.test(line)) add("cv", "A CV could not be built", "A tailored CV could not be built; the standard CV is used for that job.");
  }
  return out.sort((x, y) => y.act - x.act); // the ones you must fix first
}

// ---------- CV, email, Gemini, referral ----------
function cvName(job, what = "CV") {
  const me = fact("Full name", "My").replace(/[^A-Za-z0-9]+/g, "_");
  if (!job) return `${me}_${what}.pdf`;
  const company = (job.company || "Company").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
  return `${me}_${what}_${company}.pdf`;
}
// A CV file: a job's (tailored or standard) or, with no job, your standard CV. The stamp changes when the bot rebuilds it.
function cvDoc(job) {
  const path = job ? job.cv : STANDARD_CV;
  const stamp = path === STANDARD_CV ? state?.standard_cv_hash || "" : job?.cv_built_at || "";
  return { path, name: cvName(job), stamp, what: "CV" };
}
// A job's cover letter PDF; viewed, shared and downloaded like a CV.
function coverDoc(job) {
  return { path: job.cover, name: cvName(job, "Cover_Letter"), stamp: job.cover_hash || "", what: "cover letter" };
}
const cvBlobs = new Map(); // "path|stamp" -> Promise<Blob>: view, share and download fetch it once
function cvBlob(doc) {
  const key = `${doc.path}|${doc.stamp}`;
  if (!cvBlobs.has(key)) {
    const p = getBlob(doc.path);
    p.catch(() => cvBlobs.delete(key));
    cvBlobs.set(key, p);
  }
  return cvBlobs.get(key);
}
async function cvFile(doc) { return new File([await cvBlob(doc)], doc.name, { type: "application/pdf" }); }
async function downloadCv(doc) {
  try {
    snack(`Getting your ${doc.what || "CV"}…`);
    const f = await cvFile(doc);
    const url = URL.createObjectURL(f);
    const a = el("a", { href: url, download: f.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    snack(`Saved ${f.name} to Downloads`);
  } catch (e) { snack(e.message); }
}
async function shareCv(doc) {
  try {
    const f = await cvFile(doc);
    if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f], title: f.name });
    else downloadCv(doc);
  } catch (e) { if (e.name !== "AbortError") snack(e.message); }
}
function emailDraft(job) {
  const f = answers?.fields || {};
  const subject = `Application: ${job.title || "DevOps role"} - ${f["Full name"] || ""}`.trim();
  if (job.cover_letter) return { subject, body: job.cover_letter }; // the job's cover letter, which says the CV is attached
  const body = `Dear Hiring Manager,\n\nI would like to apply for the ${job.title || ""} role at ${job.company || "your company"}. My CV is attached.\n\n` +
    `${job.pitch ? job.pitch + "\n\n" : ""}Total experience: ${f["Total experience"] || ""}\n${f["Notice period"] ? `Notice period: ${f["Notice period"]}\n` : ""}` +
    `Current location: ${f["Current location"] || ""} (${f["Preferred location"] || ""})\n\nBest regards,\n${f["Full name"] || ""}\n${f["Phone"] || ""}\n${f["LinkedIn"] || ""}`;
  return { subject, body };
}
async function emailApply(job) {
  const { subject, body } = emailDraft(job);
  try {
    // Mail apps take the CV from the share sheet but drop the recipient, so the address is copied first.
    await copy(job.email_apply, `Address copied: ${job.email_apply}`);
    const f = job.cv ? await cvFile(cvDoc(job)) : null;
    if (f && navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f], title: subject, text: body });
    else {
      location.href = `mailto:${encodeURIComponent(job.email_apply)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      if (f) snack("Attach the CV from Download");
    }
  } catch (e) { if (e.name !== "AbortError") snack(e.message); }
}
const PRESETS = {
  cover: { label: "Cover note", ask: "Write a short cover note (120 to 150 words) for this application. Make it specific to the posting, plain and confident, with no clichés." },
  answer: { label: "Answer a question", ask: "Answer this question from the application form in 80 to 120 words, in the first person:\n", tail: true },
  interview: { label: "Interview prep", ask: "List the 8 questions I am most likely to be asked for this role, each with a short answer drawn from my CV points. Then suggest 3 good questions for me to ask them." },
  fit: { label: "Fit check", ask: "Honestly assess how well I fit this role: what to emphasise, which gaps they will notice and how to address them, and any red flags in the posting." },
};
async function askGemini(job, key) {
  const p = PRESETS[key];
  try {
    if (!profile) profile = await getJson("config/profile.json", null);
    const lines = (profile?.experience || []).flatMap(e => (e.bullets || []).map(b => `- ${b.text}`)).join("\n");
    const notice = answers?.fields?.["Notice period"]; // left out when settings.yaml has none: discussed at interview
    const me = `${fact("Current role", "DevOps Engineer")}; ${answers?.total_experience || "?"} of experience; based in ${fact("Current location", "?")}${notice ? `; notice period ${notice}` : ""}`;
    const text = "I am applying for a job. Use ONLY facts from my CV points below; never invent experience, tools, employers or numbers. If something is not in my CV points, say so.\n\n" +
      `JOB: ${job.title} at ${job.company || "?"} (${job.location || "?"})\n${(job.description || "").slice(0, 5000)}\n\n` +
      `ME: ${me}\nMY CV POINTS:\n${lines}\n\nTASK: ${p.ask}`;
    await copy(text, p.tail ? "Prompt copied: paste it in Gemini, then add the question" : "Prompt copied: paste it in Gemini");
    window.open("https://gemini.google.com/app", "_blank", "noopener");
  } catch (e) { snack(e.message); }
}
async function referral(job) {
  const role = fact("Current role", "DevOps Engineer").replace(/,\s*/, " at ");
  const link = safeUrl(job.url);
  const msg = `Hi, I hope you're doing well. I'm a ${role} (${answers?.total_experience || "1+ year"} of experience) and I'm applying for the ` +
    `${job.title} role at ${job.company || "your company"}${link ? `: ${link}` : ""}. Would you be open to referring me? I'm happy to share my CV. Thank you!`;
  await copy(msg, "Referral message copied");
  window.open(`https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(job.company || "")}`, "_blank", "noopener");
}
async function shareJob(job) {
  if (!job) return;
  const url = safeUrl(job.url);
  try {
    if (navigator.share) await navigator.share({ title: job.title, text: `${job.title} at ${job.company || ""}`, url: url || undefined });
    else await copy(url || job.title, "Link copied");
  } catch (e) { if (e.name !== "AbortError") snack(e.message); }
}
async function refreshPushStatus() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) { pushStatus = "unsupported"; return; }
  if (Notification.permission === "denied") { pushStatus = "blocked"; return; }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    pushStatus = sub && Notification.permission === "granted" ? "on" : "off";
  } catch { pushStatus = "off"; }
}
async function enablePush() {
  try {
    if (pushStatus === "unsupported") throw new Error("This browser cannot receive notifications");
    if (await Notification.requestPermission() !== "granted") throw new Error("Notifications were not allowed");
    const keyRes = await gh(`/contents/config/vapid_public_key.txt?${ref()}`, { accept: "application/vnd.github.raw+json" });
    const key = (await keyRes.text()).trim();
    const raw = Uint8Array.from(atob((key + "=".repeat((4 - key.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
    let device = localStorage.getItem("jobbot.device");
    if (!device) { device = "phone-" + crypto.getRandomValues(new Uint32Array(1))[0].toString(36); localStorage.setItem("jobbot.device", device); }
    await putFile(`data/push/${device}.json`, JSON.stringify(sub.toJSON()) + "\n", "app: push subscription");
    pushStatus = "on";
    snack("Notifications are on");
  } catch (e) { snack(e.message); }
  render();
}

// ---------- job bits ----------
const scoreTone = s => s == null ? "s-none" : s >= 85 ? "s-hi" : s >= 75 ? "s-mid" : "s-lo";
function scoreBadge(score, big = false) {
  const s = el("div", { class: `score ${big ? "big " : ""}${scoreTone(score)}`, title: score == null ? "Not scored yet" : `Fit ${score} of 100`,
    "aria-label": score == null ? "Not scored yet" : `Fit ${score} of 100` }, el("b", {}, score == null ? "–" : score));
  s.style.setProperty("--p", String(Math.max(0, Math.min(100, score || 0))));
  return s;
}
const PORTALS = { linkedin: "LinkedIn", naukri: "Naukri", indeed: "Indeed", foundit: "Foundit", instahyre: "Instahyre", hirist: "Hirist",
  cutshort: "Cutshort", wellfound: "Wellfound", glassdoor: "Glassdoor", greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby", smartrecruiters: "SmartRecruiters", post: "Hiring post" };
function channelName(j) {
  if (j.email_apply) return "Email";
  if (j.channel === "company_form") return "Company site";
  const c = j.channel || (j.source || "").split(":").pop();
  return PORTALS[c] || cap(c);
}
const sourceName = j => PORTALS[(j.source || "").split(":").pop()] || j.source || "?";
function shortLoc(j) {
  const parts = String(j.location || "").split(" · ").map(p => p.split(",")[0].replace(/\s*\([^)]*\)\s*/g, " ").trim()).filter(Boolean);
  const uniq = [...new Set(parts)];
  let s = uniq.slice(0, 2).join(", ") + (uniq.length > 2 ? ` +${uniq.length - 2}` : "");
  if ((j.remote || REMOTE_RE.test(j.location || "")) && !/remote/i.test(s)) s = s ? `${s} · Remote` : "Remote";
  return s;
}
function ageText(j) {
  const d = daysSince(j.posted || j.first_seen);
  if (d == null) return null;
  const what = j.posted ? "Posted" : "Found";
  return d === 0 ? `${what} today` : d === 1 ? `${what} yesterday` : `${what} ${d}d ago`;
}
function shortAge(j) {
  const d = daysSince(j.posted || j.first_seen);
  return d == null ? null : d === 0 ? "today" : `${d}d ago`;
}
function flagChip(f) {
  if (f.startsWith("⚠")) return chip("Check posting", "bad");
  if (f === "senior title") return chip("Senior title", "warn");
  if (f.startsWith("remote, region not stated")) return chip("Remote: check region", "warn");
  if (f.startsWith("location: India, city not stated")) return chip("City not stated", "warn");
  if (f.startsWith("read from a screenshot")) return chip("From a screenshot", "warn");
  if (/^asks \d+ years - kept/.test(f)) return chip(f.replace(/ - .*/, ""), "warn");
  return null;
}
// LinkedIn jobs: Easy Apply, the company's site, or not checked yet. The bot checks shown jobs only, up to 10 a run,
// so an applied or skipped job that was never checked shows nothing.
function easyChip(j) {
  if (j.source !== "linkedin") return null;
  if (j.easy_apply) return chip("Easy Apply", "good");
  if (j.easy_apply === false) return chip("No Easy Apply"); // applies on the company's site ("Company site" is a channel chip)
  return ["new", "later", "maybe"].includes(j.status) ? chip("Easy Apply?", "unsure") : null;
}
function cvChip(j) {
  if (j.cv_status === "ok") return chip("Tailored CV", "good", "file");
  if (j.cv) return chip("Standard CV", "", "file");
  return null;
}
function humanFlag(f) {
  return cap(f.replace(/^⚠\s*/, ""))
    .replace(/^Senior title$/, "The title says senior. The years asked decide; check the posting.")
    .replace(/^Years of experience not stated$/, "The posting does not say how many years it wants.");
}

// ---------- views: lists ----------
const FILTERS = [["all", "All"], ["ncr", "NCR"], ["remote", "Remote"], ["top", "80+"], ["easy", "Easy Apply"], ["form", "Company form"], ["email", "Email apply"]];
function matches(j, f) {
  if (f === "ncr") return NCR_RE.test(j.location || "");
  if (f === "remote") return Boolean(j.remote) || REMOTE_RE.test(j.location || "");
  if (f === "top") return (j.score || 0) >= 80;
  if (f === "easy") return Boolean(j.easy_apply);
  if (f === "form") return Boolean(j.form?.fields?.length);
  if (f === "email") return Boolean(j.email_apply);
  return true;
}
function sorted(list) {
  const date = j => j.posted || j.first_seen || "";
  const byScore = (a, b) => (b.score || 0) - (a.score || 0);
  return list.sort(ui.sort === "new" ? (a, b) => date(b).localeCompare(date(a)) || byScore(a, b) : (a, b) => byScore(a, b) || date(b).localeCompare(date(a)));
}
function setUi(patch) { Object.assign(ui, patch); saved.set("jobbot.ui", ui); render(); }

function listPage(tab) {
  const all = allViews();
  const items = all.filter(j => j.status === tab);
  const out = [];
  if (tab === "new") out.push(...banners(all));
  if (tab === "maybe" && items.length) {
    const b = bands();
    out.push(el("p", { class: "intro" }, `Scored ${b.maybe}–${b.match - 1}: weaker fits that may still be worth a look. They come with your standard CV and no notification; save one for Tonight and the next run tailors a CV.`));
  }
  if (items.length > 2 || ui.filter !== "all") {
    const chips = FILTERS.filter(([k]) => k === "all" || k === ui.filter || items.some(j => matches(j, k))).map(([k, label]) =>
      el("button", { type: "button", class: "fchip" + (ui.filter === k ? " on" : ""), onclick: () => setUi({ filter: k }) },
        label, k === "all" ? null : el("small", {}, items.filter(j => matches(j, k)).length)));
    out.push(el("div", { class: "toolbar" },
      el("button", { type: "button", class: "fchip sort", onclick: () => setUi({ sort: ui.sort === "score" ? "new" : "score" }) },
        icon("sort", 15), ui.sort === "score" ? "Best fit" : "Newest"), chips));
  }
  const shown = sorted(items.filter(j => matches(j, ui.filter)));
  if (tab === "later") shown.sort((a, b) => Number(Boolean(b.easy_apply)) - Number(Boolean(a.easy_apply))); // quickest to send first
  if (!items.length) out.push(emptyState(tab));
  else if (!shown.length) out.push(el("div", { class: "empty" }, el("h3", {}, "Nothing in this filter"), btn("Show all", () => setUi({ filter: "all" }), { kind: "tonal" })));
  else out.push(el("div", { class: "list" }, shown.map(jobCard)));
  return out;
}
function banners(all) {
  const out = [];
  if (run && run.status !== "completed") out.push(banner("run", "The bot is running now", "New matches appear here when it finishes, usually within 10 minutes."));
  const fix = problems().filter(p => p.act);
  if (fix.length) out.push(banner("warn", fix.map(p => p.short).join(" · "), "Needs a fix from you. Tap for what to do.", () => switchTab("more")));
  const waiting = all.filter(j => j.status === "pending").length;
  if (waiting) out.push(banner("info", `${plural(waiting, "more job")} waiting to be scored`,
    `Gemini scores them on the next runs (next run ${nextRun()}). ${bands().match}+ show here, ${bands().maybe}–${bands().match - 1} in Maybe.`));
  return out;
}
function banner(tone, title, text, onclick) {
  return el(onclick ? "button" : "div", { type: onclick ? "button" : null, class: `banner ${tone}`, onclick },
    tone === "run" ? el("span", { class: "spin" }) : icon(tone === "warn" ? "alert" : "info", 20),
    el("div", {}, el("b", {}, title), el("span", {}, text)),
    onclick ? icon("chevron", 18) : null);
}
function emptyState(tab) {
  const e = {
    new: ["briefcase", "No new matches right now", `The bot checks LinkedIn, 53 company job boards and your job alerts at 09:00, 13:00 and 18:30. Next run at ${nextRun()}.`],
    maybe: ["maybe", "Nothing here right now", `Jobs scoring ${bands().maybe}–${bands().match - 1} land here: weaker fits that may still be worth a look.`],
    later: ["moon", "Nothing saved for tonight", "Tap Tonight on a match to keep it for when you have time to apply properly."],
    applied: ["done", "No applications yet", "When you mark a job as applied, it lands here so you can track replies and interviews."],
    skipped: ["archive", "No skipped jobs", "Jobs you skip stay here for 21 days, in case you change your mind."],
  }[tab];
  const maybes = tab === "new" ? allViews().filter(j => j.status === "maybe").length : 0;
  return el("div", { class: "empty" }, el("div", { class: "ico" }, icon(e[0], 30)), el("h3", {}, e[1]), el("p", {}, e[2]),
    maybes ? btn(`See ${maybes} in Maybe`, () => switchTab("maybe"), { kind: "tonal", ic: "maybe" })
      : tab === "new" && configured() && !(run && run.status !== "completed") ? btn("Run the bot now", runNow, { kind: "tonal", ic: "play" }) : null);
}
function jobCard(j) {
  const quick = [];
  const set = (value, label, ic, kind = "ghost") => btn(label, () => decide(j, "status", value, { undo: true }), { sm: true, kind, ic });
  if (j.status === "new" || j.status === "maybe") quick.push(set("skipped", "Skip", "x"), set("later", "Tonight", "moon", "tonal"));
  else if (j.status === "later") quick.push(set("skipped", "Skip", "x"), set("applied", "Applied", "check", "tonal"));
  else if (j.status === "skipped") quick.push(set(restoreTo(j), "Restore", "undo", "tonal"));
  const open = () => openPage(`job/${j.id}`);
  return el("article", { class: "job", tabindex: "0", onclick: open, onkeydown: ev => { if (ev.key === "Enter") open(); } },
    el("div", { class: "job-top" },
      scoreBadge(j.score),
      el("div", { class: "job-main" },
        el("h3", {}, j.title || "Untitled"),
        el("div", { class: "sub" }, [j.company, shortLoc(j), shortAge(j)].filter(Boolean).join(" · ")))),
    el("div", { class: "meta" }, chip(channelName(j), "primary"), easyChip(j), cvChip(j), (j.flags || []).map(flagChip).filter(Boolean).slice(0, 2)),
    quick.length ? el("div", { class: "quick" }, quick) : null);
}

// ---------- views: one job ----------
function jobPage(id) {
  const j = byId(id);
  if (!j && !loadTried && configured()) { // opened from a notification before the first load finished
    return el("div", { class: "empty" }, el("div", { class: "ico" }, el("span", { class: "spin" })), el("h3", {}, "Loading the job…"));
  }
  if (!j) {
    return el("div", { class: "empty" }, el("div", { class: "ico" }, icon("search", 30)), el("h3", {}, "This job is no longer here"),
      el("p", {}, "It may have been cleared after 21 days."), btn("Back to Matches", () => switchTab("new"), { kind: "tonal" }));
  }
  return [heroSection(j), applyCard(j), fitCard(j), helpCard(j), j.status === "applied" ? outcomeCard(j) : null, notesCard(j), descCard(j),
    el("p", { class: "foot" }, `Found ${fmtDate(j.first_seen)} via ${sourceName(j)}${j.poster ? `, posted by ${j.poster}` : ""}`)];
}
function heroSection(j) {
  const status = { maybe: ["Maybe: weaker fit", ""], later: ["Saved for tonight", "primary"], applied: [`Applied ${fmtDate(j.applied_at)}`, "good"], skipped: ["Skipped", ""] }[j.status];
  const years = j.years_min != null ? `Asks ${j.years_min}+ years` : j.score != null ? "Years not stated" : null;
  const flags = (j.flags || []).filter(f => f !== "years of experience not stated" || j.score == null);
  return el("section", { class: "hero" },
    el("div", {},
      status ? chip(status[0], status[1]) : null,
      el("h2", {}, j.title || "Untitled"),
      el("div", { class: "hero-sub" }, icon("building", 16), j.company || "Company not stated"),
      el("div", { class: "hero-sub" }, icon("pin", 16), j.location || "Location not stated")),
    scoreBadge(j.score, true),
    el("div", { class: "meta" }, chip(channelName(j), "primary"), easyChip(j), chip(ageText(j)), chip(years), j.remote ? chip("Remote") : null),
    flags.length ? el("div", { class: "flags" }, flags.map(f => el("div", {}, icon("alert", 15), el("span", {}, humanFlag(f))))) : null);
}
function step(title, text, actions = [], extra = null, actionsFirst = false) {
  const acts = actions.filter(Boolean);
  const row = acts.length ? el("div", { class: "row-btns" }, acts) : null;
  return el("li", {}, el("div", { class: "step-title" }, title), text ? el("p", { class: "step-text" }, text) : null,
    actionsFirst ? [row, extra] : [extra, row]);
}
// A CV still in the one-page layout: the tailored one for a job not applied to yet, or the standard one.
function oldCv(j) {
  if (j?.cv && j.cv_status === "ok") return j.status !== "applied" && (j.cv_layout || 1) < CV_LAYOUT;
  return (!j || j.cv === STANDARD_CV) && (state?.standard_cv_layout || 1) < CV_LAYOUT;
}
function oldCvNote() {
  const active = run && run.status !== "completed";
  return el("div", { class: "cv-old" },
    el("span", {}, active ? "Made in the old one-page layout. The run in progress rebuilds it at 1.5 to 2 pages."
      : "Made in the old one-page layout. The next run rebuilds it at 1.5 to 2 pages (runs at 9:00, 13:00 and 18:30)."),
    active || !configured() ? null : btn("Run now", runNow, { sm: true, ic: "play", kind: "tonal" }));
}
function applyCard(j) {
  const steps = [];
  const viaEmail = Boolean(j.email_apply);
  if (j.cv) {
    const tailored = j.cv_status === "ok";
    steps.push(step(tailored ? "Your CV, tailored for this job" : "Your CV",
      tailored ? "Built from your real CV lines and ordered for this posting. View it here before you send it." : (j.cv_notes || [])[0] || "Your standard CV.",
      [btn("View CV", () => openPage(`cv/${j.id}`), { kind: viaEmail ? "tonal" : "primary", ic: "eye" }),
       btn("Share", () => shareCv(cvDoc(j)), { ic: "share" }), btn("Download", () => downloadCv(cvDoc(j)), { ic: "download" })],
      oldCv(j) ? oldCvNote() : null));
    if (j.cover_letter) {
      steps.push(step("Your cover letter",
        j.cover ? "Made from this job's pitch and CV lines, in your CV's style. Attach it where a form offers a cover letter, or paste the text."
          : "Its PDF could not be built; paste the text where a form asks for a cover letter.",
        [j.cover ? btn("View letter", () => openPage(`cv/${j.id}.cover`), { kind: "tonal", ic: "eye" }) : null,
         j.cover ? btn("Share", () => shareCv(coverDoc(j)), { ic: "share" }) : null,
         btn("Copy text", () => copy(j.cover_letter, "Cover letter copied"), { ic: "copy" })]));
    }
  } else if (j.channel === "naukri") {
    steps.push(step("Your CV", j.cv_request ? "A tailored CV is requested. It is built on the next run."
      : "Naukri sends the CV from your Naukri profile. If the job says 'Apply on company site', make a tailored one.",
      [j.cv_request ? null : btn("Make tailored CV", () => decide(j, "cv", true, { msg: "Tailored CV requested for the next run" }), { ic: "file", kind: "tonal" })]));
  } else {
    steps.push(step("Your CV", "It is built on the next run."));
  }
  const open = j.apply_url || j.url;
  if (viaEmail) {
    steps.push(step("Email your application", `Send your CV to ${j.email_apply}. Email CV copies the address and opens your mail app with the CV and a drafted message.`,
      [btn("Email CV", () => emailApply(j), { kind: "primary", ic: "mail" }), btn("Copy address", () => copy(j.email_apply, "Address copied"), { ic: "copy" }),
       j.post_url ? linkBtn("Open post", j.post_url) : null]));
  } else if (j.form?.fields?.length) {
    const you = j.form.you || 0;
    steps.push(step("Fill in the company form",
      `${plural(j.form.fields.length, "question")}, ${you ? `${you} need your own answer` : "all drafted"}. Open the form and copy each answer across. You press Submit yourself.`,
      [linkBtn("Open form", j.form.url || open, { kind: "primary" })], formList(j), true));
  } else if (j.easy_apply) {
    const qa = j.easy_apply_qa || [];
    const you = qa.filter(f => f.source === "you").length;
    steps.push(step("Easy Apply on LinkedIn",
      `Opens the job on LinkedIn. Upload the CV above when it asks, then answer its questions${qa.length ? `; answers to the usual ones are below${you ? `, ${you} left for you` : ""}` : ""}. ` +
      "LinkedIn shows a job's own questions only once you are signed in, so some may differ. You press Submit yourself.",
      [linkBtn("Open on LinkedIn", open, { kind: "primary" })],
      qa.length ? qaList(j, qa, `Show answers to ${plural(qa.length, "usual question")}`) : null, true));
  } else if (j.channel === "post") {
    const own = j.apply_url && j.apply_url !== j.post_url ? j.apply_url : null;
    steps.push(step(own ? "Apply through the post's link" : "Reply to the post", j.channel_note || "Open the post and apply as it says.",
      [own ? linkBtn("Open apply link", own, { kind: "primary" }) : null, linkBtn("Open post", j.post_url, own ? {} : { kind: "primary" })]));
  } else {
    const where = { linkedin: "on LinkedIn", naukri: "on Naukri", company_form: "on the company site" }[j.channel] || `on ${channelName(j)}`;
    steps.push(step(`Apply ${where}`, j.channel_note || "Open the posting and apply with the CV above.", [linkBtn("Open job", open)]));
  }
  if (j.pitch) steps.push(step("For “Why this role?” boxes", null, [btn("Copy pitch", () => copy(j.pitch, "Pitch copied"), { sm: true, ic: "copy" })], el("blockquote", { class: "pitch" }, j.pitch)));
  if (j.status !== "applied") steps.push(step("Done?", "Mark it applied and it moves to your tracker.",
    [btn("Mark as applied", () => decide(j, "status", "applied", { undo: true }), { kind: "tonal", ic: "check" })]));
  return card("How to apply", "steps", el("ol", { class: "steps" }, steps));
}
function formList(j) {
  return qaList(j, j.form.fields, `Show the ${plural(j.form.fields.length, "question")}`);
}
// Questions with drafted answers and Copy buttons: a company form's real questions, or Easy Apply's usual ones.
function qaList(j, fields, summary) {
  const rows = fields.map(f => {
    const mine = f.source === "you";
    const file = f.kind === "file";
    const letter = f.source === "cover";
    const shown = file && f.source === "cv" ? "Upload your CV" : file && letter ? "Upload your cover letter"
      : letter ? "Your cover letter, whole (Copy pastes all of it)" : f.answer;
    return el("li", { class: mine ? "you" : "" },
      el("div", { class: "q" }, f.label, f.required ? el("span", { class: "req", title: "Required" }, " *") : null),
      mine && f.options?.length ? el("div", { class: "opts" }, f.options.slice(0, 8).join(" · ") + (f.options.length > 8 ? " …" : "")) : null,
      el("div", { class: "a" },
        mine ? chip("Your answer", "warn", "pencil") : el("span", {}, shown),
        !mine && !file && f.answer ? iconBtn("copy", "Copy answer", () => copy(f.answer, letter ? "Cover letter copied" : "Answer copied")) : null,
        file && f.source === "cv" && j.cv ? btn("Share CV", () => shareCv(cvDoc(j)), { sm: true, ic: "share" }) : null,
        file && letter && j.cover ? btn("Share letter", () => shareCv(coverDoc(j)), { sm: true, ic: "share" }) : null),
      f.hint ? el("div", { class: "hint" }, f.hint) : null);
  });
  return el("details", { class: "qa-wrap", "data-k": "qa" }, el("summary", {}, summary), el("ol", { class: "qa" }, rows));
}
function fitCard(j) {
  if (j.score == null) return null;
  const sc = j.scores || {};
  const bars = [["Tech match", sc.tech], ["Experience", sc.experience], ["Career fit", sc.career]].filter(([, v]) => v != null).map(([label, v]) => {
    const fill = el("i", { class: "fill" });
    fill.style.width = `${Math.max(0, Math.min(100, v))}%`;
    return el("div", { class: `bar-row ${scoreTone(v)}` }, el("span", {}, label), el("div", { class: "bar" }, fill), el("b", {}, v));
  });
  return card("Why it fits", "target",
    bars.length ? el("div", { class: "bars" }, bars) : null,
    j.why?.length ? el("ul", { class: "ticks good" }, j.why.map(w => el("li", {}, icon("check", 16), el("span", {}, w)))) : null,
    j.gaps?.length ? [el("div", { class: "mini-title" }, "Gaps they may notice"),
      el("ul", { class: "ticks warn" }, j.gaps.map(g => el("li", {}, icon("minus", 16), el("span", {}, g))))] : null,
    j.scored_with ? el("p", { class: "muted small" }, `Scored by ${modelName(j.scored_with)}, the backup model, while Gemini's free calls were used up. Its scores can be a little less sharp.`) : null);
}
function helpCard(j) {
  return card("Get help", "sparkles",
    el("p", { class: "muted small" }, "Copies a prompt with this job and your CV points, then opens your Gemini app. Paste it there."),
    el("div", { class: "chips-row" }, Object.entries(PRESETS).map(([k, p]) => btn(p.label, () => askGemini(j, k), { sm: true, kind: "tonal" }))),
    el("div", { class: "divider" }),
    el("div", { class: "help-row" },
      el("div", {}, el("b", {}, "Ask for a referral"),
        el("p", { class: "muted small" }, `Copies a short message and opens LinkedIn to find people at ${j.company || "the company"}.`)),
      btn("Referral", () => referral(j), { sm: true, ic: "users" })));
}
const OUTCOMES = [["", "Waiting"], ["interview", "Interview"], ["offer", "Offer"], ["rejected", "Rejected"], ["no_reply", "No reply"]];
function outcomeCard(j) {
  const current = j.outcome || "";
  const days = daysSince(j.applied_at);
  const when = days == null ? "" : days === 0 ? " (today)" : ` (${plural(days, "day")} ago)`;
  return card("Application status", "flag",
    el("p", { class: "muted small" }, `Applied ${fmtDate(j.applied_at)}${when}.` +
      (!current && days >= 7 ? " No reply after a week: a short, polite follow-up to the recruiter often helps." : "")),
    el("div", { class: "seg" }, OUTCOMES.map(([value, label]) =>
      el("button", { type: "button", class: value === current ? "on" : "", "aria-pressed": String(value === current),
        onclick: () => decide(j, "outcome", value, { msg: `Status: ${label}` }) }, label))));
}
function notesCard(j) {
  const ta = el("textarea", { rows: "3", maxlength: "2000", "aria-label": "Notes", placeholder: "Recruiter's name, referral, interview date…", value: j.note || "" });
  const save = btn("Save note", () => decide(j, "note", ta.value.trim(), { msg: ta.value.trim() ? "Note saved" : "Note removed" }), { sm: true, kind: "tonal" });
  save.disabled = true;
  ta.addEventListener("input", () => { save.disabled = ta.value.trim() === (j.note || ""); });
  return card("Your notes", "pencil", el("p", { class: "muted small" }, "Only you see these. They are saved in your private repo."), ta,
    el("div", { class: "row-btns end" }, save));
}
function descCard(j) {
  if (!j.description) return null;
  return el("details", { class: "card desc-card", "data-k": "desc" }, el("summary", {}, icon("doc", 18), "Job description"), el("pre", { class: "desc" }, j.description));
}
function actionBar(j) {
  const set = (value, label, ic, kind = "", leave = false) => btn(label, () => {
    decide(j, "status", value, { undo: true });
    if (leave) back();
  }, { kind, ic });
  if (j.status === "new" || j.status === "maybe") return [set("skipped", "Skip", "x", "", true), set("later", "Tonight", "moon", "", true), set("applied", "Applied", "check", "primary")];
  if (j.status === "later") return [set("skipped", "Skip", "x", "", true), set(restoreTo(j), "Not tonight", "undo", "", true), set("applied", "Applied", "check", "primary")];
  if (j.status === "applied") return [set("later", "Not applied yet", "undo")];
  if (j.status === "skipped") return [set(restoreTo(j), `Restore to ${TITLES[restoreTo(j)]}`, "undo", "tonal", true)];
  return [];
}

// ---------- views: applied ----------
const OUTCOME_CHIP = { "": ["Waiting", "primary"], interview: ["Interview", "good"], offer: ["Offer", "good"], rejected: ["Rejected", "bad"], no_reply: ["No reply", ""] };
function appliedPage() {
  const applied = allViews().filter(j => j.status === "applied").sort((a, b) => (b.applied_at || "").localeCompare(a.applied_at || ""));
  if (!applied.length) return emptyState("applied");
  const count = pred => applied.filter(pred).length;
  const tile = (n, label) => el("div", { class: "tile" }, el("b", {}, n), el("span", {}, label));
  const stats = el("div", { class: "stats" }, tile(applied.length, "Applied"), tile(count(j => { const d = daysSince(j.applied_at); return d != null && d < 7; }), "This week"),
    tile(count(j => j.outcome === "interview" || j.outcome === "offer"), "Interviews"), tile(count(j => j.outcome === "offer"), "Offers"));
  const box = el("div", { class: "list" });
  const fill = () => {
    const q = ui.q.trim().toLowerCase();
    const want = ui.outcome === "all" ? null : ui.outcome === "waiting" ? "" : ui.outcome;
    const shown = applied.filter(j => (want === null || (j.outcome || "") === want) &&
      (!q || `${j.title} ${j.company} ${j.location} ${j.note || ""}`.toLowerCase().includes(q)));
    box.replaceChildren(...(shown.length ? shown.map(appliedCard) : [el("p", { class: "muted center" }, "Nothing matches.")]));
  };
  const input = el("input", { type: "search", placeholder: "Search title, company or notes", "aria-label": "Search applications", value: ui.q });
  input.addEventListener("input", () => { ui.q = input.value; saved.set("jobbot.ui", ui); fill(); });
  const filters = [["all", "All"], ["waiting", "Waiting"], ["interview", "Interview"], ["offer", "Offer"], ["rejected", "Rejected"], ["no_reply", "No reply"]]
    .map(([k, label]) => {
      const n = k === "all" ? applied.length : count(j => (j.outcome || "") === (k === "waiting" ? "" : k));
      return k !== "all" && k !== ui.outcome && !n ? null
        : el("button", { type: "button", class: "fchip" + (ui.outcome === k ? " on" : ""), onclick: () => setUi({ outcome: k }) }, label, el("small", {}, n));
    });
  fill();
  return [stats, applied.length > 4 ? el("label", { class: "search" }, icon("search", 18), input) : null, el("div", { class: "toolbar" }, filters), box];
}
function appliedCard(j) {
  const days = daysSince(j.applied_at);
  const [label, tone] = OUTCOME_CHIP[j.outcome || ""] || OUTCOME_CHIP[""];
  const open = () => openPage(`job/${j.id}`);
  return el("article", { class: "job compact", tabindex: "0", onclick: open, onkeydown: ev => { if (ev.key === "Enter") open(); } },
    el("div", { class: "job-main" },
      el("h3", {}, j.title || "Untitled"),
      el("div", { class: "sub" }, [j.company, shortLoc(j)].filter(Boolean).join(" · ")),
      el("div", { class: "meta" }, chip(label, tone), chip(days == null ? "Applied" : days === 0 ? "Applied today" : `Applied ${days}d ago`),
        !j.outcome && days >= 7 ? chip("Follow up?", "warn") : null, j.note ? chip("Note", "", "pencil") : null)),
    icon("chevron", 20));
}

// ---------- views: more ----------
function morePage() {
  return [botCard(),
    linkRow("send", "Hiring posts", "Send the bot posts with openings: links, text or screenshots", () => openPage("posts")),
    usageCard(), answersCard(), phoneCard(),
    state?.standard_cv_hash ? linkRow("file", "Your standard CV", "View or download the CV used when a job has no tailored one", () => openPage("cv/standard")) : null,
    linkRow("archive", "Skipped jobs", (() => { const n = allViews().filter(j => j.status === "skipped").length; return n ? `${n} kept for 21 days, in case you change your mind` : "None"; })(), () => openPage("skipped")),
    linkRow("link", "GitHub connection", `${cfg.owner}/${cfg.repo} · ${cfg.branch || "main"}`, () => openPage("setup")),
    el("p", { class: "foot" }, `Job Bot app ${VERSION}`)];
}
function linkRow(ic, title, text, onclick) {
  return el("button", { type: "button", class: "card linkrow", onclick }, icon(ic, 20), el("div", {}, el("b", {}, title), el("span", { class: "muted small" }, text)), icon("chevron", 18));
}

// ---------- hiring posts: links, text and screenshots for the bot to read ----------
// Each post goes to data/inbox/<id>.json (and <id>.jpg); the bot reads them on its next run and
// records what it found in data/posts.json. Until a post is uploaded it waits in Cache Storage
// (OUTBOX), which survives the app closing. Shares from other apps arrive through sw.js.
const OUTBOX = "jobbot-outbox", SHARES = "jobbot-share";
const URL_G = /https?:\/\/[^\s<>"'()[\]{}]+/g;
const PROFILE_RE = /^https?:\/\/(?:[\w-]+\.)?linkedin\.com\/in\/[^/?#\s]+/i; // a person's LinkedIn profile
let postLog = null, people = null, postsAt = 0, postsBusy = false, postsError = null;
let outbox = [], picked = [], draft = "", sending = false;
const sentList = () => saved.get("jobbot.sent", []);
const outKey = (id, ext) => new URL(`outbox/${id}.${ext}`, document.baseURI).href;

async function loadPosts(force = false) {
  if (!configured() || postsBusy || (!force && Date.now() - postsAt < 60000)) return;
  postsBusy = true;
  try {
    const [l, p] = await Promise.all([getJson("data/posts.json", { items: [] }), getJson("data/recruiters.json", { people: [] })]);
    postLog = Array.isArray(l?.items) ? l.items : [];
    people = Array.isArray(p?.people) ? p.people.filter(x => safeUrl(x?.url)) : [];
    postsError = null;
    const read = new Set(postLog.map(e => e.id)); // sent posts the bot has read are no longer waiting
    saved.set("jobbot.sent", sentList().filter(s => !read.has(s.id) && Date.now() - Date.parse(s.at) < 14 * DAY));
  } catch (e) {
    postsError = e.message;
  } finally {
    postsAt = Date.now(); postsBusy = false;
    if (route.tab === "posts") render({ soft: true });
  }
}
function newPostId() {
  const r = [...crypto.getRandomValues(new Uint8Array(3))].map(b => b.toString(16).padStart(2, "0")).join("");
  return `${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}-${r}`;
}
// Pasted or shared text: just links become one post per link; anything longer is one post (links and all).
function splitPaste(raw) {
  const text = String(raw || "").replace(/\r/g, "").trim();
  if (!text) return [];
  const urls = [...new Set((text.match(URL_G) || []).map(u => u.replace(/[.,;:!?]+$/, "")))].filter(safeUrl);
  const words = text.replace(URL_G, " ").replace(/\s+/g, " ").trim();
  if (words.length < 40) return urls.slice(0, 20).map(url => ({ url, kind: "link", preview: url }));
  return [{ text: text.slice(0, 20000), kind: "text", preview: words.slice(0, 140) }];
}
async function shrinkImage(blob) { // phone screenshots: JPEG, at most 1280 wide and 2800 tall, still readable
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, 1280 / bmp.width, 2800 / bmp.height);
  const canvas = el("canvas", { width: Math.max(1, Math.round(bmp.width * scale)), height: Math.max(1, Math.round(bmp.height * scale)) });
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  return new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error("Could not read that image"))), "image/jpeg", 0.82));
}
async function outboxAdd(item, blob) {
  if (!("caches" in window)) throw new Error("This browser cannot keep posts to send");
  const c = await caches.open(OUTBOX);
  if (blob) await c.put(outKey(item.id, "jpg"), new Response(blob, { headers: { "Content-Type": "image/jpeg" } }));
  await c.put(outKey(item.id, "json"), new Response(JSON.stringify(item), { headers: { "Content-Type": "application/json" } }));
}
async function outboxRead() {
  if (!("caches" in window)) return [];
  const c = await caches.open(OUTBOX), items = [];
  for (const req of await c.keys()) {
    if (!req.url.endsWith(".json")) continue;
    try { items.push(await (await c.match(req)).json()); } catch { await c.delete(req); }
  }
  return items.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}
async function queuePosts(entries, images) {
  let n = 0;
  for (const e of entries) {
    await outboxAdd({ id: newPostId(), at: new Date().toISOString(), via: "app", ...e });
    n++;
  }
  for (const img of images) {
    if (!/^image\//.test(img.type || "")) continue;
    const id = newPostId();
    await outboxAdd({ id, at: new Date().toISOString(), via: "app", image: `${id}.jpg`, kind: "screenshot", preview: "Screenshot" }, await shrinkImage(img));
    n++;
  }
  return n;
}
async function blobBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
async function putNew(file, content, message) { // 422: it is already there (sent before the app was closed)
  await gh(`/contents/${file}`, { method: "PUT", allow: [422], body: JSON.stringify({ message, content, branch: cfg.branch || "main" }) });
}
async function sendOutbox() {
  if (sending || !configured() || !navigator.onLine || !("caches" in window)) return 0;
  sending = true;
  let sent = 0;
  try {
    const c = await caches.open(OUTBOX);
    for (const item of await outboxRead()) {
      const { kind, preview, ...file } = item;
      if (item.image) {
        const img = await c.match(outKey(item.id, "jpg"));
        if (!img) { await c.delete(outKey(item.id, "json")); continue; }
        await putNew(`data/inbox/${item.image}`, await blobBase64(await img.blob()), `app: post ${item.id} (screenshot)`);
      }
      await putNew(`data/inbox/${item.id}.json`, base64(JSON.stringify(file) + "\n"), `app: post ${item.id}`);
      saved.set("jobbot.sent", [...sentList(), { id: item.id, at: item.at, kind, preview }].slice(-50));
      await c.delete(outKey(item.id, "jpg"));
      await c.delete(outKey(item.id, "json"));
      sent++;
    }
  } catch (e) {
    if (!e.offline) snack(`Could not send posts: ${e.message}`);
  } finally {
    sending = false;
    outbox = await outboxRead().catch(() => []);
    if (route.tab === "posts") render({ soft: true });
  }
  return sent;
}
async function importShares() { // what sw.js kept from Share -> Job Bot
  if (!("caches" in window) || !(await caches.has(SHARES))) return 0;
  const c = await caches.open(SHARES);
  let n = 0;
  for (const req of await c.keys()) {
    if (!req.url.endsWith(".json")) continue;
    try {
      const meta = await (await c.match(req)).json();
      const images = [];
      for (const key of (meta.files || []).slice(0, 10)) {
        const r = await c.match(key);
        if (r) images.push(await r.blob());
        await c.delete(key);
      }
      n += await queuePosts(splitPaste([meta.title, meta.text, meta.url].filter(Boolean).join("\n")), images);
    } catch { /* a share that cannot be read is dropped */ }
    await c.delete(req);
  }
  return n;
}
async function syncPosts() {
  const n = await importShares().catch(() => 0);
  outbox = await outboxRead().catch(() => []);
  if (n) snack(`${plural(n, "shared post")} added`);
  if (route.tab === "posts") render({ soft: true });
  const sent = await sendOutbox();
  if (sent && n) snack(`${plural(sent, "post")} sent. The next run reads ${sent === 1 ? "it" : "them"}.`, "Run now", runNow);
}
async function sendPosts() {
  const entries = splitPaste(draft);
  if (!entries.length && !picked.length) { snack("Paste a link or a post's text, or add a screenshot"); return; }
  try {
    const n = await queuePosts(entries, picked.map(p => p.file));
    picked.forEach(p => URL.revokeObjectURL(p.url));
    picked = []; draft = "";
    outbox = await outboxRead();
    render();
    if (!navigator.onLine) { snack(`${plural(n, "post")} kept. They are sent when you are back online.`); return; }
    const sent = await sendOutbox();
    if (sent) snack(`${plural(sent, "post")} sent. The next run reads ${sent === 1 ? "it" : "them"}.`, "Run now", runNow);
  } catch (e) { snack(e.message); }
}
function pickImages(files) {
  for (const file of [...files].filter(f => /^image\//.test(f.type)).slice(0, 10 - picked.length)) picked.push({ file, url: URL.createObjectURL(file) });
  render();
}

const WHERE = { new: "In Matches", maybe: "In Maybe", later: "In Tonight", applied: "Applied", skipped: "Skipped", pending: "Being scored" };
const postIcon = kind => (kind === "screenshot" ? "image" : kind === "link" ? "link" : "doc");
function postsPage() {
  loadPosts();
  const read = new Set((postLog || []).map(e => e.id));
  const waiting = [...outbox.map(o => ({ ...o, local: true })), ...sentList().filter(s => !read.has(s.id))];
  return [sendCard(), waiting.length ? waitingCard(waiting) : null, postLogCard(), peopleCard()];
}
function sendCard() {
  const area = el("textarea", { rows: 4, placeholder: "Paste links to hiring posts (one per line), or a post's text", "aria-label": "Post links or text", value: draft,
    oninput: ev => { draft = ev.target.value; } });
  const files = el("input", { type: "file", accept: "image/*", multiple: true, hidden: true, onchange: ev => pickImages(ev.target.files) });
  const thumbs = picked.length ? el("div", { class: "thumbs" }, picked.map((p, i) => el("div", { class: "thumb" }, el("img", { src: p.url, alt: "Screenshot to send" }),
    iconBtn("x", "Remove", () => { URL.revokeObjectURL(p.url); picked.splice(i, 1); render(); })))) : null;
  return card("Send posts to the bot", "plus",
    el("p", { class: "muted small" }, "From LinkedIn or anywhere else: links, the post's text, or screenshots. The next run reads them and adds the openings to your lists, scored and with a CV."),
    area, thumbs, files,
    el("div", { class: "row-btns" }, btn("Add screenshots", () => files.click(), { ic: "image" }),
      btn(sending ? "Sending…" : "Send", sendPosts, { kind: "primary", ic: "send", disabled: sending || !configured() })),
    el("p", { class: "muted small tip" }, "Faster on Android: on a post in the LinkedIn app, tap Share, then Job Bot (the app must be installed: browser menu, Add to Home screen). You can also email a post or its screenshot to your alerts inbox."));
}
function waitingCard(waiting) {
  const active = run && run.status !== "completed";
  return card("Waiting for the bot", "clock",
    el("ul", { class: "post-list" }, waiting.map(w => el("li", {}, icon(postIcon(w.kind), 17),
      el("div", { class: "post-body" }, el("span", { class: "post-prev" }, w.preview || "Post"),
        el("span", { class: "muted small" }, w.local ? (navigator.onLine ? "Sending…" : "Not sent yet: no connection") : `Sent ${ago(w.at)}. Read on the next run (${nextRun()}).`))))),
    el("div", { class: "row-btns" }, btn(active ? "Running…" : "Read them now", runNow, { kind: "tonal", ic: "play", disabled: active || !configured() })));
}
function postLogCard() {
  if (!postLog) return postsError ? card("Read by the bot", "doc", el("p", { class: "muted small" }, `Could not load: ${postsError}`)) : null;
  if (!postLog.length) return null;
  return card("Read by the bot", "doc", el("ul", { class: "post-list" }, postLog.slice(0, 25).map(postRow)));
}
function postRow(e) {
  const meta = [e.poster ? `by ${e.poster}` : null, e.via === "email" ? "sent by email" : null, e.read_at ? `read ${ago(e.read_at)}` : null].filter(Boolean).join(" · ");
  const body = e.status === "read" ? el("ul", { class: "openings" }, (e.openings || []).map(openingRow))
    : el("p", { class: `post-note ${e.status === "no_openings" ? "" : "warn"}`.trim() }, e.note || (e.status === "no_openings" ? "No job openings in this post." : "The bot could not read this post."));
  return el("li", {}, icon(postIcon(e.kind), 17),
    el("div", { class: "post-body" }, el("span", { class: "post-prev" }, e.preview || "Post"), meta ? el("span", { class: "muted small" }, meta) : null, body,
      e.url ? el("div", { class: "row-btns" }, linkBtn("Open post", e.url, { sm: true })) : null));
}
function openingRow(o) {
  const j = byId(o.job) || (o.twin ? byId(o.twin) : null);
  const label = [o.title, o.company].filter(Boolean).join(" · ") || "Opening";
  if (j) return el("li", {}, el("button", { type: "button", class: "opening", onclick: () => openPage(`job/${j.id}`) },
    el("span", {}, label), chip(WHERE[j.status] || cap(j.status), j.status === "new" ? "good" : j.status === "later" ? "primary" : ""), icon("chevron", 16)));
  return el("li", {}, el("div", { class: "opening" }, el("span", {}, label), el("span", { class: "muted small" }, o.outcome || "Not in your lists")));
}
function personName(u) {
  const m = PROFILE_RE.exec(u || "");
  if (!m) { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } }
  const slug = decodeURIComponent(m[0].split("/").pop()).replace(/-[0-9a-f]{6,}$/i, "");
  return slug.split(/[-_]+/).map(cap).join(" ");
}
const activityUrl = u => { const m = PROFILE_RE.exec(u || ""); return m ? `${m[0]}/recent-activity/all/` : u; };
async function savePeople(list, msg) {
  const before = people;
  people = list; render();
  try {
    await putFile("data/recruiters.json", JSON.stringify({ people: list }, null, 1) + "\n", "app: people who post openings");
    snack(msg);
  } catch (e) { people = before; render(); snack(`Could not save: ${e.message}`); }
}
function addPerson(value) {
  const url = safeUrl(String(value || "").trim());
  if (!url) { snack("Paste the link to their profile"); return; }
  const clean = (PROFILE_RE.exec(url) || [url])[0];
  if ((people || []).some(p => p.url === clean)) { snack("Already in the list"); return; }
  savePeople([...(people || []), { url: clean, added: new Date().toISOString() }], "Added");
}
function peopleCard() {
  if (people === null) return null;
  const input = el("input", { type: "url", inputmode: "url", placeholder: "Their LinkedIn profile link", "aria-label": "Profile link" });
  return card("People who post openings", "users",
    el("p", { class: "muted small" }, "LinkedIn shows their posts only to signed-in members, so the bot cannot check them itself. Open their posts from here and share or screenshot the hiring ones. To hear of each new post, follow them on LinkedIn and tap the bell on their profile."),
    people.length ? el("ul", { class: "people" }, people.map((p, i) => el("li", {},
      el("div", { class: "post-body" }, el("b", {}, personName(p.url)), el("span", { class: "muted small" }, `Added ${fmtDate(p.added)}`)),
      linkBtn("Open posts", activityUrl(p.url), { sm: true }),
      iconBtn("x", "Remove", () => savePeople(people.filter((_, k) => k !== i), "Removed"))))) : null,
    el("form", { class: "add-person", onsubmit: ev => { ev.preventDefault(); addPerson(input.value); } },
      input, btn("Add", () => addPerson(input.value), { ic: "plus", kind: "tonal" })));
}
function botCard() {
  const last = state?.last_run;
  const active = run && run.status !== "completed";
  const failed = run && run.status === "completed" && run.conclusion && run.conclusion !== "success";
  const probs = problems();
  const tone = active ? "run" : failed ? "bad" : probs.length ? "warn" : "ok";
  const headline = active ? "Running now" : failed ? "Last run failed" : probs.length ? "Working, with problems" : last ? "Working" : "Not run yet";
  const tile = (n, label) => el("div", { class: "tile" }, el("b", {}, n), el("span", {}, label));
  return card("Bot", "bot",
    el("div", { class: "health" }, active ? el("span", { class: "spin sm" }) : el("span", { class: `dot ${tone}` }), el("b", {}, headline),
      el("span", { class: "muted" }, `${last ? `Last run ${ago(last.at)} · ` : ""}next ${nextRun()} · runs at 09:00, 13:00 and 18:30`)),
    last ? el("div", { class: "stats" }, tile((last.found ?? 0).toLocaleString("en-IN"), "Found"), tile(last.added ?? 0, "Added"),
      tile(last.scored ?? 0, "Scored"), tile(last.cvs ?? 0, "CVs")) : null,
    last ? el("p", { class: "muted small" }, `${last.gemini_calls ?? 0} Gemini calls used (limit 10 a run)${last.backup_calls ? ` + ${last.backup_calls} backup (Gemma)` : ""} · ${plural(last.waiting_score ?? 0, "job")} waiting to be scored`) : null,
    probs.length ? el("ul", { class: "problems" }, probs.map(p => el("li", {}, icon("alert", 16), el("span", {}, p.text)))) : null,
    failed ? el("p", { class: "muted small" }, "The GitHub run itself failed. Open it on GitHub to see which step.") : null,
    el("div", { class: "row-btns" }, btn(active ? "Running…" : "Run the bot now", runNow, { kind: "primary", ic: "play", disabled: active || !configured() }),
      linkBtn("On GitHub", run?.url || `https://github.com/${encodeURIComponent(cfg.owner || "")}/${encodeURIComponent(cfg.repo || "")}/actions`)),
    state?.log?.length ? el("details", { class: "log-wrap", "data-k": "log" }, el("summary", {}, "Last run's log"), el("pre", { class: "log" }, state.log.join("\n"))) : null);
}
// ---------- usage: Gemini calls, Actions minutes, GitHub API ----------
async function loadActions() {
  if (!configured() || actionsBusy || Date.now() - actionsAt < 300000) return;
  actionsBusy = true;
  try {
    const now = new Date();
    const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1), end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
    const since = encodeURIComponent(">=" + new Date(start).toISOString().slice(0, 10));
    const runs = [];
    for (let page = 1; page <= 5; page++) {
      const list = (await (await gh(`/actions/runs?per_page=100&page=${page}&created=${since}`)).json()).workflow_runs || [];
      runs.push(...list);
      if (list.length < 100) break;
    }
    // GitHub rounds each job up to a whole minute; each run here is one job, and its run time includes queueing,
    // so this errs a little high.
    const mins = runs.map(w => Math.max(0, Math.ceil(((w.status === "completed" ? Date.parse(w.updated_at) : Date.now()) - Date.parse(w.run_started_at || w.created_at)) / 60000)) || 0);
    const done = mins.filter((m, i) => m > 0 && runs[i].status === "completed");
    actions = { used: mins.reduce((a, b) => a + b, 0), runs: runs.length, avg: done.length ? done.reduce((a, b) => a + b, 0) / done.length : 0, end };
  } catch (e) {
    actions = { error: e.message };
  } finally {
    actionsAt = Date.now(); actionsBusy = false;
    if (route.tab === "more") render({ soft: true });
  }
}
const istTime = t => new Date(t).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
function meter(label, value, used, limit) {
  const frac = limit ? Math.min(1, used / limit) : 0;
  const fill = el("i", { class: "fill" });
  fill.style.width = `${Math.round(frac * 100)}%`;
  return el("div", { class: `meter ${frac >= 0.9 ? "u-bad" : frac >= 0.7 ? "u-warn" : "u-ok"}` },
    el("div", { class: "meter-top" }, el("b", {}, label), el("span", {}, value)), limit ? el("div", { class: "bar" }, fill) : null);
}
// "gemini-flash-lite-latest" -> "Flash Lite", "gemma-4-31b-it" -> "Gemma 4 31B"
const modelName = m => String(m || "").replace(/^gemini-/, "").replace(/-latest$/, "").replace(/-it$/, "").split("-")
  .filter(w => !/^a\d+b$/i.test(w)).map(w => (/^\d+b$/i.test(w) ? w.toUpperCase() : cap(w))).join(" ");
function geminiUsage() {
  const g = state?.gemini;
  if (!g?.models) return [el("p", { class: "muted small" }, "Shown after the bot's next run.")];
  let reset = Date.parse(g.resets_at);
  const today = Date.now() < reset; // still the quota day these counts belong to
  while (reset <= Date.now()) reset += DAY;
  const name = modelName;
  let total = 0;
  const rows = Object.entries(g.models).map(([m, u]) => {
    const used = today ? u.used || 0 : 0, limit = g.limits?.[m]?.per_day;
    total += used;
    if (today && u.full) return meter(name(m), limit ? `limit of ${limit} reached` : "daily limit reached", 1, 1);
    return meter(name(m), limit ? `${used} of ${limit} used · ${Math.max(0, limit - used)} left` : `${used} used · limit not known yet`, used, limit);
  });
  return [...rows,
    el("p", { class: "muted small" }, `${plural(total, "call")} today. Resets at ${istTime(reset)} (midnight in California). The bot spends at most ${g.per_run || 10} Gemini calls a run, so up to ${(g.per_run || 10) * RUN_TIMES_IST.length} a day on schedule.`),
    g.backup_per_run ? el("p", { class: "muted small" }, "When the Gemini models are out of calls or overloaded, Gemma (Google's open model, same key, a much larger free quota) scores and tailors instead. Jobs and CVs it did say so.") : null,
    el("p", { class: "muted small" }, "Google doesn't publish the free daily limit or let apps read what's left, so the bot counts its own calls. A limit appears here once Google states it, which happens when one runs out."),
    linkBtn("Your limits in AI Studio", "https://aistudio.google.com/rate-limit?timeRange=last-28-days", { sm: true })];
}
function actionsUsage() {
  loadActions();
  if (!actions) return [el("p", { class: "muted small" }, "Counting this month's runs…")];
  if (actions.error) return [el("p", { class: "muted small" }, `Could not read the runs: ${actions.error}`)];
  const { used, avg, runs, end } = actions;
  const left = Math.max(0, ACTIONS_FREE_MIN - used);
  const perDay = avg * RUN_TIMES_IST.length;
  const projected = Math.round(used + ((end - Date.now()) / DAY) * perDay);
  const outDate = perDay ? new Date(Date.now() + (left / perDay) * DAY) : null;
  const fmt = n => Math.round(n).toLocaleString("en-IN");
  return [meter("Minutes", `${fmt(used)} of ${fmt(ACTIONS_FREE_MIN)} used · ${fmt(left)} left`, used, ACTIONS_FREE_MIN),
    el("p", { class: "muted small" }, avg
      ? `${plural(runs, "run")} so far, about ${avg.toFixed(1)} min each, so roughly ${plural(Math.floor(left / avg), "more run")}. `
        + (projected <= ACTIONS_FREE_MIN ? `At ${RUN_TIMES_IST.length} runs a day the month ends near ${fmt(projected)} min.`
          : `At ${RUN_TIMES_IST.length} runs a day they run out around ${fmtDate(outDate.toISOString())}; runs then pause until the allowance resets. Nothing is billed.`)
      : "No finished runs this month yet."),
    el("p", { class: "muted small" }, "Counted from this repo's runs, rounded up the way GitHub bills them. Other private repos using Actions share the same 2,000 minutes. GitHub resets the allowance each billing cycle."),
    linkBtn("Billing on GitHub", "https://github.com/settings/billing", { sm: true })];
}
function usageCard() {
  const r = apiRate;
  return card("Usage", "gauge",
    el("div", { class: "mini-title" }, "Gemini today"), geminiUsage(),
    el("div", { class: "mini-title" }, "GitHub Actions this month"), actionsUsage(),
    el("div", { class: "mini-title" }, "GitHub API, this phone"),
    r ? meter("Requests", `${r.left.toLocaleString("en-IN")} of ${r.limit.toLocaleString("en-IN")} left · resets ${istTime(r.reset)}`, r.limit - r.left, r.limit)
      : el("p", { class: "muted small" }, "Shown after the app talks to GitHub."));
}

function answersCard() {
  if (!answers?.fields) return null;
  return card("Your standard answers", "clipboard",
    el("p", { class: "muted small" }, "For forms that ask the usual questions. Salary is always left to you."),
    el("div", { class: "kv" }, Object.entries(answers.fields).map(([k, v]) =>
      el("div", { class: "kv-row" }, el("div", {}, el("span", { class: "k" }, k), el("span", { class: "v" }, v)), iconBtn("copy", `Copy ${k}`, () => copy(v, `${k} copied`))))));
}
function phoneCard() {
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const text = {
    on: "On: new matches, plus an evening reminder.",
    off: "Off. Turn on to hear about new matches.",
    blocked: "Blocked for this site in the browser's settings. Allow notifications there, then reopen the app.",
    unsupported: "This browser cannot receive notifications. On iPhone, add the app to the Home Screen first.",
    unknown: "Checking…",
  }[pushStatus];
  return card("This phone", "phone",
    el("div", { class: "setting" }, el("div", {}, el("b", {}, "Notifications"), el("p", { class: "muted small" }, text)),
      pushStatus === "off" ? btn("Turn on", enablePush, { sm: true, kind: "tonal", ic: "bell" }) : pushStatus === "on" ? chip("On", "good") : null),
    standalone ? null : el("div", { class: "setting" }, el("div", {}, el("b", {}, "Install"),
      el("p", { class: "muted small" }, "Browser menu ⋮ → Add to Home screen. It then opens full screen, like an app."))));
}

// ---------- views: connect ----------
function setupPage() {
  const field = (id, label, opts = {}) => el("label", { class: "field" }, el("span", {}, label),
    el("input", { id: `f-${id}`, type: opts.type || "text", value: opts.keep ? "" : (cfg[id] || opts.def || ""), placeholder: opts.ph || "",
      autocomplete: "off", autocapitalize: "off", spellcheck: "false" }), opts.hint ? el("small", {}, opts.hint) : null);
  const err = el("p", { class: "form-error", role: "alert" });
  const connect = btn(configured() ? "Save" : "Connect", async () => {
    const get = id => document.getElementById(`f-${id}`).value.trim();
    const next = { owner: get("owner"), repo: get("repo") || "job-bot", branch: get("branch") || "main", token: get("token") || cfg.token };
    if (!next.owner || !next.token) { err.textContent = "Fill in your GitHub username and the token."; return; }
    const old = { ...cfg };
    Object.assign(cfg, next);
    connect.disabled = true; err.textContent = "";
    try {
      await gh("");
      saved.set("jobbot.cfg", cfg);
      snack("Connected");
      location.replace("#new");
      load();
      refreshPushStatus();
    } catch (e) {
      for (const k of Object.keys(cfg)) delete cfg[k];
      Object.assign(cfg, old);
      err.textContent = e.offline ? "No connection. Try again when online." : e.message;
    } finally { connect.disabled = false; }
  }, { kind: "primary" });
  const disconnect = () => {
    if (!window.confirm("Remove the token from this phone?")) return;
    delete cfg.token;
    saved.set("jobbot.cfg", cfg);
    localStorage.removeItem("jobbot.cache");
    jobs = []; answers = null; state = null;
    render();
  };
  return [
    el("div", { class: "welcome" }, el("img", { src: "icon-192.png", alt: "" }), el("h2", {}, configured() ? "GitHub connection" : "Connect Job Bot"),
      el("p", { class: "muted" }, "The app reads and updates your private job-bot repo with a GitHub token that stays on this phone.")),
    el("section", { class: "card" },
      field("owner", "GitHub username", { ph: "your-username" }),
      field("repo", "Private repo", { def: "job-bot" }),
      field("branch", "Branch", { def: "main" }),
      field("token", "Fine-grained token", { type: "password", keep: true, ph: configured() ? "Saved. Leave empty to keep it" : "github_pat_…",
        hint: "Repository access: only job-bot. Permissions: Contents and Actions, read and write." }),
      err,
      el("div", { class: "row-btns" }, connect, configured() ? btn("Remove token", disconnect, { kind: "ghost" }) : null)),
    el("details", { class: "card help", "data-k": "help" }, el("summary", {}, "How to make the token"),
      el("ol", { class: "plain" },
        el("li", {}, "github.com → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token."),
        el("li", {}, "Repository access: Only select repositories → job-bot."),
        el("li", {}, "Repository permissions: Contents → Read and write; Actions → Read and write."),
        el("li", {}, "Generate, copy it, and paste it above. Set a reminder for its expiry date."))),
  ];
}

// ---------- views: CV viewer (PDF.js draws the pages on this phone; nothing is sent anywhere) ----------
const MAX_CANVAS_PX = 2400; // widest page bitmap, so zooming in cannot run a phone out of memory
let pdfjs = null, viewer = null;
function loadPdfJs() {
  if (!pdfjs) {
    pdfjs = import(`./${PDFJS}pdf.min.js`).then(lib => {
      lib.GlobalWorkerOptions.workerSrc = new URL(`${PDFJS}pdf.worker.min.js`, location.href).href;
      return lib;
    });
    pdfjs.catch(() => { pdfjs = null; });
  }
  return pdfjs;
}
function cvTarget(id) {
  if (id === "standard") {
    const has = state?.standard_cv_hash || jobs.some(j => j.cv === STANDARD_CV);
    return has ? { doc: cvDoc(null), title: "Standard CV", kind: "Standard CV", about: "Attached when a job has no tailored CV yet." } : null;
  }
  if (id.endsWith(".cover")) {
    const jl = byId(id.slice(0, -".cover".length));
    if (!jl?.cover) return null;
    return { doc: coverDoc(jl), title: jl.company ? `Letter · ${jl.company}` : "Cover letter", kind: "Cover letter",
             about: [jl.title, jl.company].filter(Boolean).join(" · "), job: jl, letter: true };
  }
  const j = byId(id);
  if (!j?.cv) return null;
  const tailored = j.cv_status === "ok";
  return { doc: cvDoc(j), title: j.company ? `CV · ${j.company}` : "Your CV", kind: tailored ? "Tailored CV" : "Standard CV",
           about: [j.title, j.company].filter(Boolean).join(" · "), job: j };
}
function cvPage(id) {
  const t = cvTarget(id);
  const what = id.endsWith(".cover") ? "cover letter" : "CV";
  if (!t && !loadTried && configured()) {
    return el("div", { class: "empty" }, el("div", { class: "ico" }, el("span", { class: "spin" })), el("h3", {}, `Loading your ${what}…`));
  }
  if (!t) {
    closeViewer();
    return el("div", { class: "empty" }, el("div", { class: "ico" }, icon("file", 30)), el("h3", {}, `This ${what} is not here`),
      el("p", {}, `The job may have been cleared, or its ${what} is still being built.`), btn("Back", back, { kind: "tonal" }));
  }
  const key = `${t.doc.path}|${t.doc.stamp}`;
  if (viewer?.key !== key) { closeViewer(); viewer = makeViewer(t.doc, key); }
  return [el("section", { class: "cv-info" },
    el("div", { class: "cv-about" }, chip(t.kind, t.kind === "Tailored CV" ? "good" : "", "file"), t.about ? el("span", { class: "cv-job" }, t.about) : null),
    viewer.tools), !t.letter && oldCv(t.job) ? oldCvNote() : null, viewer.pages];
}
function makeViewer(doc, key) {
  const v = { key, doc, zoom: 1, pdf: null, task: null, gen: 0, width: 0, closed: false };
  const zoomBy = d => () => {
    const i = ZOOMS.indexOf(v.zoom) + d;
    if (i < 0 || i >= ZOOMS.length) return;
    v.zoom = ZOOMS[i];
    showZoom(v);
    drawPages(v).catch(() => {});
  };
  v.count = el("span", { class: "muted small" }, "Opening…");
  v.zoomText = el("span", { class: "zoom-val", "aria-live": "polite" }, "100%");
  v.out = iconBtn("minus", "Zoom out", zoomBy(-1));
  v.in = iconBtn("plus", "Zoom in", zoomBy(1));
  v.tools = el("div", { class: "cv-tools" }, v.count, el("div", { class: "zoom" }, v.out, v.zoomText, v.in));
  v.pages = el("div", { class: "cv-pages", role: "document", "aria-label": doc.name },
    el("div", { class: "cv-page loading" }, el("span", { class: "spin" })));
  showZoom(v);
  openViewer(v);
  return v;
}
function showZoom(v) {
  v.zoomText.textContent = `${Math.round(v.zoom * 100)}%`;
  v.out.disabled = v.zoom === ZOOMS[0];
  v.in.disabled = v.zoom === ZOOMS[ZOOMS.length - 1];
  v.pages.classList.toggle("zoomed", v.zoom > 1);
}
async function openViewer(v) {
  try {
    const [lib, blob] = await Promise.all([loadPdfJs(), cvBlob(v.doc)]);
    if (v.closed) return;
    // Everything the CV needs is inside the file: no fonts, colour profiles or WebAssembly are fetched.
    v.task = lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), useWasm: false, useWorkerFetch: false, enableXfa: false });
    v.pdf = await v.task.promise;
    if (v.closed) return;
    v.count.textContent = plural(v.pdf.numPages, "page");
    await drawPages(v);
  } catch (e) {
    if (v.closed) return;
    v.count.textContent = "Could not open it";
    v.pages.replaceChildren(el("div", { class: "cv-error" }, icon("alert", 22),
      el("p", {}, e.offline ? `No connection. The ${v.doc.what || "CV"} comes from your GitHub repo, so this needs the internet once.`
        : `This phone could not show the ${v.doc.what || "CV"} here (${e.message || e}). Download it instead.`),
      el("div", { class: "row-btns" }, btn("Try again", () => { closeViewer(); render(); }, { kind: "tonal", ic: "refresh" }),
        btn("Download", () => downloadCv(v.doc), { ic: "download" }))));
  }
}
async function drawPages(v) {
  if (!v.pdf) return;
  const gen = ++v.gen;
  v.width = v.pages.clientWidth || document.getElementById("main").clientWidth - 28;
  const cssW = Math.floor(Math.max(240, v.width - 2) * v.zoom);
  const px = Math.min(window.devicePixelRatio || 1, MAX_CANVAS_PX / cssW);
  const n = v.pdf.numPages;
  for (let i = 1; i <= n; i++) {
    const page = await v.pdf.getPage(i);
    if (gen !== v.gen || v.closed) return;
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: (cssW / base.width) * px });
    const canvas = el("canvas", { class: "cv-canvas", role: "img", "aria-label": `Page ${i} of ${n}` });
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${Math.round((cssW * base.height) / base.width)}px`;
    await page.render({ canvas, viewport: vp }).promise;
    if (gen !== v.gen || v.closed) return;
    const sheet = el("div", { class: "cv-page" }, canvas);
    if (i === 1) v.pages.replaceChildren(sheet); // page 1 shows as soon as it is drawn
    else v.pages.append(sheet);
  }
}
function closeViewer() {
  if (!viewer) return;
  viewer.closed = true;
  viewer.task?.destroy().catch(() => {});
  viewer = null;
}
let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (route.tab === "cv" && viewer && viewer.pages.clientWidth !== viewer.width) drawPages(viewer).catch(() => {});
  }, 200);
});

// ---------- routing & chrome ----------
function isTab(t) { return TABS.some(([k]) => k === t); }
function parseRoute() {
  const h = decodeURIComponent(location.hash.replace(/^#/, ""));
  if (h.startsWith("job/")) return { tab: "job", id: h.slice(4) };
  if (h.startsWith("cv/")) return { tab: "cv", id: h.slice(3) };
  return { tab: TITLES[h] && h !== "cv" ? h : "new" };
}
const routeKey = r => (r.tab === "job" || r.tab === "cv" ? `${r.tab}/${r.id}` : r.tab);
function switchTab(tab) {
  if (route.tab === tab) { window.scrollTo({ top: 0, behavior: "smooth" }); return; }
  location.replace(`#${tab}`); // tabs do not stack up history, so Back leaves the app from a tab
}
function openPage(hash) { cameFromApp = true; location.hash = `#${hash}`; }
function back() {
  if (cameFromApp) { cameFromApp = false; history.back(); }
  else location.replace(`#${lastTab}`);
}
window.addEventListener("hashchange", () => {
  scrolls[routeKey(route)] = window.scrollY;
  route = parseRoute();
  if (isTab(route.tab)) { lastTab = route.tab; cameFromApp = false; }
  if (route.tab !== "cv") closeViewer();
  render();
  window.scrollTo(0, route.tab === "job" || route.tab === "cv" ? 0 : scrolls[routeKey(route)] || 0);
});

function buildChrome() {
  const backBtn = document.getElementById("back");
  backBtn.append(icon("back", 24));
  backBtn.addEventListener("click", back);
  document.getElementById("act").addEventListener("click", () => {
    if (route.tab === "job") return shareJob(byId(route.id));
    if (route.tab === "posts") { loadPosts(true); syncPosts(); }
    load();
  });
  document.getElementById("status").addEventListener("click", () => (unsynced() ? flush() : load()));
  document.getElementById("nav").replaceChildren(...TABS.map(([tab, label, ic]) =>
    el("button", { type: "button", "data-tab": tab, onclick: () => switchTab(tab) },
      el("span", { class: "pill" }, icon(ic, 22), el("b", { class: "badge", id: `badge-${tab}` })), el("span", { class: "lbl" }, label))));
}
function statusInfo() {
  const n = unsynced();
  if (!configured()) return { text: "Not connected", tone: "warn" };
  if (!navigator.onLine) return { text: n ? `Offline · ${plural(n, "change")} saved on this phone` : "Offline · showing saved data", tone: "warn" };
  if (n && syncError) return { text: `${plural(n, "change")} not synced yet · tap to retry`, tone: "bad" };
  if (n) return { text: "Saving…", tone: "run" };
  if (loading) return { text: "Updating…", tone: "run" };
  if (run && run.status !== "completed") return { text: "The bot is running…", tone: "run" };
  if (loadError) return { text: loadError, tone: "bad" };
  return { text: updated ? `Updated ${ago(updated)} · next run ${nextRun()}` : `Next run ${nextRun()}`, tone: "ok" };
}
function renderStatus() {
  const s = statusInfo();
  document.getElementById("status").replaceChildren(s.tone === "run" ? el("span", { class: "spin sm" }) : el("span", { class: `dot ${s.tone}` }), el("span", {}, s.text));
}
function renderChrome() {
  const j = route.tab === "job" ? byId(route.id) : null;
  const cv = route.tab === "cv" ? cvTarget(route.id) : null;
  document.getElementById("title").textContent = route.tab === "job" ? (j?.company || "Job") : cv ? cv.title : TITLES[route.tab];
  document.getElementById("back").hidden = !(route.tab === "job" || route.tab === "cv" || route.tab === "skipped" || route.tab === "posts" || (route.tab === "setup" && configured()));
  const act = document.getElementById("act");
  act.hidden = route.tab === "setup" || route.tab === "cv";
  act.replaceChildren(icon(route.tab === "job" ? "share" : "refresh", 22));
  act.setAttribute("aria-label", route.tab === "job" ? "Share this job" : "Refresh");
  act.classList.toggle("spinning", loading && route.tab !== "job");
  const views = allViews();
  for (const [tab] of TABS) {
    document.querySelector(`#nav [data-tab="${tab}"]`).classList.toggle("on", lastTab === tab && route.tab !== "setup");
    const n = ["new", "maybe", "later"].includes(tab) ? views.filter(x => x.status === tab).length : 0;
    const badge = document.getElementById(`badge-${tab}`);
    badge.textContent = n ? (n > 99 ? "99+" : String(n)) : "";
    badge.classList.toggle("quiet", tab === "maybe");
  }
  const inJob = Boolean(route.tab === "job" && j);
  document.getElementById("nav").hidden = inJob || route.tab === "cv" || (route.tab === "setup" && !configured());
  const bar = document.getElementById("actionbar");
  bar.hidden = !(inJob || cv);
  if (inJob) bar.replaceChildren(...actionBar(j));
  else if (cv) bar.replaceChildren(btn("Download", () => downloadCv(cv.doc), { ic: "download" }), btn(cv.letter ? "Share letter" : "Share CV", () => shareCv(cv.doc), { kind: "primary", ic: "share" }));
  document.body.classList.toggle("has-actionbar", Boolean(inJob || cv));
  renderStatus();
}
function render({ soft = false } = {}) {
  const main = document.getElementById("main");
  const active = document.activeElement;
  // Background refreshes must not wipe what is being typed.
  if (soft && main.contains(active) && /^(INPUT|TEXTAREA)$/.test(active.tagName)) { renderChrome(); return; }
  renderChrome();
  const page = route.tab === "job" ? jobPage(route.id) : route.tab === "cv" ? cvPage(route.id) : route.tab === "applied" ? appliedPage() : route.tab === "more" ? morePage()
    : route.tab === "setup" ? setupPage() : route.tab === "posts" ? postsPage() : listPage(route.tab);
  const key = routeKey(route), same = main.dataset.route === key;
  const open = same ? [...main.querySelectorAll("details[open][data-k]")].map(d => d.dataset.k) : [];
  const y = window.scrollY;
  main.classList.toggle("enter", !same);
  main.replaceChildren(...[page].flat().filter(Boolean));
  main.dataset.route = key;
  for (const k of open) { const d = main.querySelector(`details[data-k="${k}"]`); if (d) d.open = true; }
  if (same) window.scrollTo(0, y);
}

// ---------- start ----------
buildChrome();
hydrate();
if (!configured() && route.tab !== "setup") { location.replace("#setup"); route = { tab: "setup" }; }
render();
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("message", ev => { // a notification was tapped while the app was open
    const hash = String(ev.data?.open || "");
    if (/^#(new|maybe|later|applied|more|job\/[\w.:-]+)$/.test(hash)) location.hash = hash;
  });
}
refreshPushStatus().then(() => { if (route.tab === "more") render({ soft: true }); });
load();
syncPosts(); // posts shared from other apps, and any not yet sent
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") { clearTimeout(runTimer); return; }
  syncPosts();
  if (Date.now() - loadedAt > 120000) load();
  else if (run && run.status !== "completed") checkRun();
});
window.addEventListener("online", () => { flush(); load(); syncPosts(); });
window.addEventListener("offline", renderStatus);
setInterval(renderStatus, 60000);
