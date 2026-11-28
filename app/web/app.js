// Stasis front end. Everything shown comes from /api/t/<client>/state; all submitted content is treated as untrusted text.
import { views } from "./views.js";

export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const LABEL = { covered: "Covered", partial: "Partial", gap: "Gap", na: "N/A", none: "" };
export const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export const ui = { state: null, openClause: null, vaultPath: null, vaultTree: null, vaultText: null, dirs: new Map(), tenant: null, editPerson: null, declining: null, viewing: null, newLogin: null };
let lastJson = "";
let poll;

// Who is signed in. The server decides this from the session; nothing here is trusted by it.
export const me = () => ui.state.me;
export const actor = () => me().label;
export const actorName = () => me().name;
// Every data URL is scoped to the signed-in client.
export const url = (path) => path.replace(/^\/api(?!\/auth)/, `/api/t/${encodeURIComponent(ui.tenant)}`);
const MEDIA = ["video", "audio", "image"];
export const src = (id, at) => {
  const it = ui.state.items.find((i) => i.id === id);
  const stamp = at != null && it?.kind !== "image" ? ` @ ${mmss(at)}` : "";
  if (it && MEDIA.includes(it.kind)) return `<button class="link" data-act="view" data-id="${esc(id)}" ${at != null ? `data-at="${esc(at)}"` : ""} title="${esc(it.filename)}">${esc(id)}${stamp}</button>`;
  return `<a href="${esc(url(`/api/items/${id}/raw`))}" target="_blank" rel="noopener" title="${esc(it?.filename ?? "")}">${esc(id)}</a>`;
};

export async function api(path, opts = {}) {
  const res = await fetch(url(path), opts);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith("/api/auth")) showAuth();
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
export const post = (path, body) => api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });

let toastTimer;
export function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 4000);
}

// Small line icons for the sidebar. Decorative only; every label is also text.
const icon = (d) => `<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
  map: icon('<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 8 8h-8z"/>'),
  inbox: icon('<path d="M4 13l2.5-7h11L20 13v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M4 13h4l1.5 2h5L16 13h4"/>'),
  decisions: icon('<path d="M5 12.5l4 4L19 7"/>'),
  people: icon('<circle cx="9" cy="8" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M16 5.5a3 3 0 0 1 0 5.5M17.5 14.5A5.5 5.5 0 0 1 20.5 19"/>'),
  vault: icon('<path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>'),
  agent: icon('<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>'),
};

const route = () => (location.hash.replace(/^#\/?/, "") || "map").split("/")[0];

export async function refresh(force) {
  if (!ui.tenant) return;
  try {
    const res = await fetch(url("/api/state"));
    if (res.status === 401 || res.status === 403) return showAuth();
    const text = await res.text();
    if (!force && text === lastJson) return;
    lastJson = text;
    ui.state = JSON.parse(text);
    if (route() === "vault") await loadVault();
    render();
  } catch {
    /* server restarting; the next poll recovers */
  }
}

async function loadVault() {
  ui.vaultTree = (await api("/api/vault")).tree;
  if (ui.vaultPath) {
    const res = await fetch(url(`/api/vault/file?path=${encodeURIComponent(ui.vaultPath)}`));
    ui.vaultText = res.ok ? ((res.headers.get("content-type") || "").startsWith("text/") ? await res.text() : null) : "This file no longer exists.";
  }
}

function render() {
  const s = ui.state;
  document.title = `Stasis · ${s.tenant.name}`;
  $("top").hidden = $("view").hidden = false;
  $("auth").hidden = true;
  $("client-name").textContent = s.tenant.name;
  $("me").innerHTML = `<span class="who-avatar" aria-hidden="true">${esc(s.me.name.split(" ").map((w) => w[0]).join("").slice(0, 2))}</span><span class="who-text"><b>${esc(s.me.name)}</b><span>${esc(s.me.role)}</span></span>`;

  const m = $("mode");
  const a = s.agent;
  const working = s.busy.jobs.length;
  m.className = `mode ${a.status === "locked" || a.status === "error" ? "bad" : a.mode === "dsh" ? "ai" : "offline"}`;
  m.textContent = a.mode === "offline" ? "Offline · keyword heuristics" : a.status === "locked" ? "Agent locked" : `${a.model} in dsh${working ? ` · ${working} job${working > 1 ? "s" : ""}` : a.busyElsewhere ? " · busy" : ""}`;
  m.classList.toggle("pulse", working > 0);

  const mine = s.requests.filter((r) => r.status === "open" && r.to === s.me.name).length;
  const pending = s.decisions.filter((d) => d.status === "pending").length;
  const tabs = [
    ["map", "Readiness", "", ""],
    ["inbox", "Inbox", mine, "warn"],
    ["decisions", "Decisions", pending, "alert"],
    ["people", "People", s.notes.filter((n) => n.status === "suggested").length, ""],
    ["vault", "Vault", "", ""],
    ["agent", "Agent", a.status === "locked" ? "!" : "", "alert"],
  ];
  $("nav").innerHTML = tabs
    .map(([id, label, n, tone]) => `<a href="#/${id}" class="${route() === id ? "on" : ""}" ${route() === id ? 'aria-current="page"' : ""}>${ICONS[id]}<span class="nav-label">${label}</span>${n ? `<b class="${tone}">${n}</b>` : ""}</a>`)
    .join("");

  // Re-rendering must not eat what someone is typing.
  const val = (el) => (el.type === "checkbox" ? el.checked : el.value);
  const kept = new Map([...document.querySelectorAll("#view [data-keep], #drawer [data-keep]")].map((el) => [el.dataset.keep, val(el)]));
  const focused = document.activeElement?.dataset?.keep;
  const scroll = [...document.querySelectorAll("[data-scroll]")].map((el) => [el.dataset.scroll, el.scrollTop]);
  $("view").innerHTML = (views[route()] ?? views.map)(s);
  for (const el of document.querySelectorAll("#view [data-keep]")) {
    if (!kept.has(el.dataset.keep)) continue;
    if (el.type === "checkbox") el.checked = kept.get(el.dataset.keep);
    else if (kept.get(el.dataset.keep)) el.value = kept.get(el.dataset.keep);
  }
  if (focused) document.querySelector(`[data-keep="${CSS.escape(focused)}"]`)?.focus();
  for (const [k, top] of scroll) document.querySelector(`[data-scroll="${CSS.escape(k)}"]`)?.scrollTo(0, top);
  renderDrawer();
  renderViewer();
}

function renderDrawer() {
  const c = ui.openClause && ui.state.clauses.find((x) => x.id === ui.openClause);
  $("drawer").hidden = $("scrim").hidden = !c;
  if (c) $("drawer-inner").innerHTML = views.clause(c);
}

// ---------------------------------------------------------------------------------------------
// Recording viewer. It is re-drawn only when the recording's own data changes, so playback is not interrupted by polling.
let viewerJson = "";
function renderViewer(seek) {
  const it = ui.viewing && ui.state.items.find((i) => i.id === ui.viewing);
  const dlg = $("viewer");
  if (!it) {
    viewerJson = "";
    if (dlg.open) dlg.close();
    return;
  }
  const json = JSON.stringify(it);
  if (json !== viewerJson) {
    const player = dlg.querySelector("video, audio");
    const at = player?.currentTime ?? 0;
    const playing = player && !player.paused;
    viewerJson = json;
    $("viewer-inner").innerHTML = views.viewer(it);
    const next = dlg.querySelector("video, audio");
    if (next && at) next.currentTime = at;
    if (next && playing) next.play().catch(() => {});
  }
  if (!dlg.open) dlg.showModal();
  if (seek != null) seekTo(seek);
}
function seekTo(at) {
  const player = $("viewer").querySelector("video, audio");
  if (!player) return;
  player.currentTime = Number(at) || 0;
  player.play().catch(() => {});
}
$("viewer").addEventListener("close", () => {
  ui.viewing = null;
  viewerJson = "";
  $("viewer-inner").innerHTML = "";
});

// ---------------------------------------------------------------------------------------------
// Uploads and the in-page recorder.

async function upload(files, requestId, text, extra = {}) {
  const fd = new FormData();
  if (text) fd.append("text", text);
  for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  for (const f of files) fd.append("files", f);
  const out = await api(requestId ? `/api/requests/${requestId}/answer` : "/api/dump", { method: "POST", body: fd });
  toast(requestId ? "Answer sent. It goes through the same intake as any other submission." : `${out.added} file${out.added === 1 ? "" : "s"} dumped.`);
}

const rec = { stream: null, recorder: null, chunks: [], blob: null, startedAt: 0, duration: 0, segments: [], speech: null, interim: "", interimAt: null, requestId: null, timer: null, mime: "" };
const canRecord = () => Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

function recButtons(state) {
  $("rec-start").hidden = state !== "idle";
  $("rec-stop").hidden = state !== "recording";
  $("rec-send").hidden = $("rec-again").hidden = state !== "done";
}
function recCaptions() {
  const lines = rec.segments.map((s) => `<p><span class="id">${mmss(s.start)}</span> ${esc(s.text)}</p>`);
  if (rec.interim) lines.push(`<p class="meta"><span class="id">${mmss(rec.interimAt ?? 0)}</span> ${esc(rec.interim)}</p>`);
  const box = $("rec-captions");
  box.innerHTML = lines.join("");
  box.scrollTop = box.scrollHeight;
}
async function recOpen(requestId) {
  rec.requestId = requestId || null;
  // Without camera access from the page (an old browser, or a page not served over HTTPS), hand over to the phone's own camera.
  if (!canRecord()) return void $("camera").click();
  $("rec-title").textContent = requestId ? `Record a video answer to ${requestId}` : "Record a video";
  $("rec").showModal();
  await recPreview();
}
async function recPreview() {
  recStopTracks();
  Object.assign(rec, { chunks: [], blob: null, segments: [], interim: "", interimAt: null, duration: 0 });
  recCaptions();
  recButtons("idle");
  const v = $("rec-video");
  try {
    rec.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }, audio: true });
    v.controls = false;
    v.muted = true;
    v.removeAttribute("src");
    v.srcObject = rec.stream;
    await v.play().catch(() => {});
    $("rec-status").textContent = "Camera ready.";
  } catch (err) {
    $("rec-status").textContent = `The camera or microphone could not be opened (${err.name}). Allow access for this site, or use "Choose files" to send a video you already recorded.`;
    $("rec-start").hidden = true;
  }
}
function recStopTracks() {
  clearInterval(rec.timer);
  try {
    rec.speech?.stop();
  } catch {
    /* already stopped */
  }
  rec.speech = null;
  rec.stream?.getTracks().forEach((t) => t.stop());
  rec.stream = null;
}
// Live captions with their times, from the browser's own speech recognition where it has one.
function recListen() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return false;
  const sr = new SR();
  sr.continuous = true;
  sr.interimResults = true;
  sr.lang = navigator.language || "en-US";
  sr.onresult = (ev) => {
    const now = (performance.now() - rec.startedAt) / 1000;
    rec.interim = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const text = ev.results[i][0].transcript.trim();
      if (!text) continue;
      if (ev.results[i].isFinal) {
        rec.segments.push({ start: Math.round((rec.interimAt ?? Math.max(0, now - 2)) * 10) / 10, end: Math.round(now * 10) / 10, text });
        rec.interimAt = null;
      } else {
        rec.interimAt ??= now;
        rec.interim += `${text} `;
      }
    }
    recCaptions();
  };
  sr.onend = () => rec.recorder?.state === "recording" && rec.speech === sr && sr.start(); // it stops itself after a pause
  sr.onerror = () => {};
  try {
    sr.start();
    rec.speech = sr;
    return true;
  } catch {
    return false;
  }
}
function recStart() {
  rec.mime = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"].find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
  rec.recorder = new MediaRecorder(rec.stream, rec.mime ? { mimeType: rec.mime, videoBitsPerSecond: 2_500_000 } : undefined);
  rec.chunks = [];
  rec.recorder.ondataavailable = (e) => e.data.size && rec.chunks.push(e.data);
  rec.recorder.onstop = () => {
    rec.duration = (performance.now() - rec.startedAt) / 1000;
    rec.blob = new Blob(rec.chunks, { type: rec.recorder.mimeType || rec.mime || "video/webm" });
    recStopTracks();
    const v = $("rec-video");
    v.srcObject = null;
    v.src = URL.createObjectURL(rec.blob);
    v.muted = false;
    v.controls = true;
    if (rec.blob.size < 2000) {
      $("rec-status").textContent = "Nothing was recorded. The camera sent no picture; try again, or record with the phone's camera and use \"Choose files\".";
      recButtons("done");
      $("rec-send").hidden = true;
      return;
    }
    $("rec-status").textContent = `${mmss(rec.duration)} recorded, ${(rec.blob.size / 1e6).toFixed(1)} MB. ${rec.segments.length ? "Play it back, then send it." : "No captions were captured; the recording is sent as it is."}`;
    recButtons("done");
  };
  rec.startedAt = performance.now();
  rec.recorder.start(1000);
  const captions = recListen();
  recButtons("recording");
  rec.timer = setInterval(() => ($("rec-status").textContent = `Recording ${mmss((performance.now() - rec.startedAt) / 1000)}${captions ? " · captions on" : " · this browser has no live captions"}`), 500);
}
async function recSend() {
  const ext = (rec.blob.type || "").includes("mp4") ? "mp4" : "webm";
  const name = `recording ${new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace("T", " ").replace(":", ".")}.${ext}`;
  $("rec-send").disabled = true;
  $("rec-status").textContent = "Uploading…";
  try {
    await upload([new File([rec.blob], name, { type: rec.blob.type })], rec.requestId, "", { transcript: JSON.stringify(rec.segments), duration: String(Math.round(rec.duration * 10) / 10) });
    recClose();
  } catch (err) {
    $("rec-status").textContent = err.message;
  }
  $("rec-send").disabled = false;
}
function recClose() {
  if (rec.recorder?.state === "recording") {
    rec.recorder.onstop = null;
    rec.recorder.stop();
  }
  recStopTracks();
  const v = $("rec-video");
  v.pause();
  v.srcObject = null;
  v.removeAttribute("src");
  if ($("rec").open) $("rec").close();
}
$("rec").addEventListener("close", recClose);
$("camera").addEventListener("change", async (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  if (!files.length) return;
  try {
    await upload(files, rec.requestId);
  } catch (err) {
    toast(err.message);
  }
  refresh(true);
});

// ---------------------------------------------------------------------------------------------

let fileTarget = null; // request id when the picker was opened from a request card
document.addEventListener("click", async (ev) => {
  const t = ev.target.closest("[data-act]");
  if (!t) return;
  const d = t.dataset;
  try {
    if (d.act === "open-clause") ui.openClause = d.id;
    else if (d.act === "close") ui.openClause = null;
    else if (d.act === "decide") {
      await post(`/api/decisions/${d.id}`, { action: d.action });
      toast(`${d.action === "approve" ? "Approved" : "Rejected"} and recorded under ${actor()}.`);
    } else if (d.act === "undo") {
      await post(`/api/decisions/${d.id}/undo`);
      toast("Undone. The decision is waiting for sign-off again.");
    } else if (d.act === "draft") {
      await post(`/api/clauses/${d.id}/draft`);
      toast("Draft requested. It will need a sign-off before it counts.");
    } else if (d.act === "retry") await post(`/api/items/${d.id}/retry`);
    else if (d.act === "assess" || d.act === "demo") await post(`/api/${d.act}`);
    else if (d.act === "reset") {
      if (!confirm("Delete every submission, decision and request of this client? The roster and logins are kept.")) return;
      await post("/api/reset");
    } else if (d.act === "vault-open") {
      ui.vaultPath = d.path;
    } else if (d.act === "pick") {
      fileTarget = d.id || null;
      $("file").click();
      return;
    } else if (d.act === "record") return void (await recOpen(d.id));
    else if (d.act === "rec-start") return recStart();
    else if (d.act === "rec-stop") return rec.recorder?.stop();
    else if (d.act === "rec-again") return void (await recPreview());
    else if (d.act === "rec-send") await recSend();
    else if (d.act === "rec-close") return recClose();
    else if (d.act === "view") {
      ui.viewing = d.id;
      return renderViewer(d.at ?? null);
    } else if (d.act === "seek") return seekTo(d.at);
    else if (d.act === "viewer-close") return $("viewer").close();
    else if (d.act === "note") {
      const el = document.querySelector('[data-keep="note"]');
      if (!el.value.trim()) return;
      await post("/api/note", { text: el.value });
      el.value = "";
    } else if (d.act === "answer") {
      const el = document.querySelector(`[data-keep="answer-${CSS.escape(d.id)}"]`);
      if (!el.value.trim()) return toast("Type a sentence, attach a file or record a video instead.");
      await upload([], d.id, el.value);
      el.value = "";
    } else if (d.act === "dismiss-open") ui.declining = d.id;
    else if (d.act === "dismiss-cancel") ui.declining = null;
    else if (d.act === "dismiss") {
      const note = document.querySelector(`[data-keep="decline-${CSS.escape(d.id)}"]`)?.value ?? "";
      await post(`/api/requests/${d.id}/dismiss`, { note });
      ui.declining = null;
      toast("Declined. The next check will look for someone else to ask.");
    } else if (d.act === "person-edit") ui.editPerson = d.id;
    else if (d.act === "person-cancel") ui.editPerson = null;
    else if (d.act === "person-save") {
      const f = (k) => document.querySelector(`[data-keep="p-${CSS.escape(d.id)}-${k}"]`);
      const body = { name: f("name").value, role: f("role").value, does: f("does").value, knows: f("knows").value, reach: f("reach").value, canSign: f("sign").checked, active: d.active !== "false" };
      await post(d.id === "new" ? "/api/people" : `/api/people/${d.id}`, body);
      ui.editPerson = null;
      toast(d.active === "false" ? "Removed from the roster. Their history is kept; their login is closed." : "Profile saved. The agent uses it from the next check.");
    } else if (d.act === "person-login") {
      const email = document.querySelector(`[data-keep="login-${CSS.escape(d.id)}"]`).value.trim();
      if (!email) return toast("Enter the email this person will sign in with.");
      ui.newLogin = { id: d.id, ...(await post(`/api/people/${d.id}/login`, { email })) };
    } else if (d.act === "login-seen") ui.newLogin = null;
    else if (d.act === "note-decide") await post(`/api/notes/${d.id}`, { action: d.action });
    else if (d.act === "sign-out") {
      await post("/api/auth/logout");
      return showAuth();
    } else if (d.act === "demo-login") {
      await post("/api/auth/demo", { person: d.id });
      return start();
    } else if (d.act === "auth-tab") {
      for (const b of t.parentElement.children) b.classList.toggle("on", b === t);
      $("form-in").hidden = d.tab !== "in";
      $("form-up").hidden = d.tab !== "up";
      $("auth-error").textContent = "";
      return;
    } else if (d.act === "account") {
      $("account-who").textContent = `${me().label} · ${me().email}`;
      $("pw-current").hidden = !me().hasPassword;
      return $("account").showModal();
    } else if (d.act === "account-close") return $("account").close();
  } catch (err) {
    toast(err.message);
  }
  await refresh(true);
});

$("file").addEventListener("change", async (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  if (!files.length) return;
  try {
    await upload(files, fileTarget);
  } catch (err) {
    toast(err.message);
  }
  refresh(true);
});
document.addEventListener("dragover", (e) => e.target.closest?.(".drop") && (e.preventDefault(), e.target.closest(".drop").classList.add("over")));
document.addEventListener("dragleave", (e) => e.target.closest?.(".drop")?.classList.remove("over"));
document.addEventListener("drop", async (e) => {
  const zone = e.target.closest?.(".drop");
  if (!zone) return;
  e.preventDefault();
  zone.classList.remove("over");
  try {
    await upload([...e.dataTransfer.files], zone.dataset.id || null);
  } catch (err) {
    toast(err.message);
  }
  refresh(true);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && ui.openClause && !document.querySelector("dialog[open]")) {
    ui.openClause = null;
    renderDrawer();
  }
});
$("scrim").addEventListener("click", () => {
  ui.openClause = null;
  renderDrawer();
});
// Remember which vault folders are open, so a re-render does not collapse them.
document.addEventListener("toggle", (e) => e.target.dataset?.dir && ui.dirs.set(e.target.dataset.dir, e.target.open), true);
window.addEventListener("hashchange", () => {
  if ($("viewer").open) $("viewer").close();
  // Leaving a page closes the clause drawer that was opened on it.
  ui.openClause = null;
  renderDrawer();
  refresh(true);
});

// ---------------------------------------------------------------------------------------------
// Sign-in.

async function authForm(form, path) {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    $("auth-error").textContent = "";
    try {
      await post(path, Object.fromEntries(new FormData(form)));
      form.reset();
      await start();
    } catch (err) {
      $("auth-error").textContent = err.message;
    }
  });
}
authForm($("form-in"), "/api/auth/login");
authForm($("form-up"), "/api/auth/signup");
$("form-pw").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await post("/api/auth/password", Object.fromEntries(new FormData(e.target)));
    e.target.reset();
    $("account").close();
    toast("Password changed.");
    refresh(true);
  } catch (err) {
    toast(err.message);
  }
});

// Demo sign-in, grouped so a visitor finds the client (owner, also the administrator) and a worker at once.
function demoLogin(demo) {
  const owner = demo.people.filter((p) => /owner/i.test(p.role));
  const worker = demo.people.filter((p) => /supervisor/i.test(p.role));
  const team = demo.people.filter((p) => !owner.includes(p) && !worker.includes(p));
  const initials = (n) => esc(n.split(" ").map((w) => w[0]).join("").slice(0, 2));
  const role = (p, cls, label, what) => `<button class="role ${cls}" data-act="demo-login" data-id="${esc(p.id)}">
      <span class="role-top"><span class="role-tag">${label}</span><span class="role-go" aria-hidden="true">→</span></span>
      <span class="role-who"><span class="role-avatar">${initials(p.name)}</span><span><b>${esc(p.name)}</b><span>${esc(p.role)}</span></span></span>
      <span class="role-what">${what}</span>
    </button>`;
  return `<div class="demo-head"><h2>Step into the live demo</h2><p>${esc(demo.client)} · one click, no password</p></div>
    <div class="roles">
      ${owner.map((p) => role(p, "client", "Client · Admin", "Readiness map, sign-offs, roster and logins")).join("")}
      ${worker.map((p) => role(p, "worker", "Worker", "The agent's questions, answered from the floor")).join("")}
    </div>
    ${team.length ? `<div class="team"><span class="team-label">Team</span>${team.map((p) => `<button class="team-chip" data-act="demo-login" data-id="${esc(p.id)}"><b>${esc(p.name)}</b> ${esc(p.role)}</button>`).join("")}</div>` : ""}`;
}

function showAuth(info) {
  clearInterval(poll);
  Object.assign(ui, { tenant: null, state: null, openClause: null, viewing: null, newLogin: null });
  lastJson = "";
  for (const dlg of document.querySelectorAll("dialog[open]")) dlg.close();
  $("top").hidden = $("view").hidden = $("drawer").hidden = $("scrim").hidden = true;
  $("view").innerHTML = "";
  $("auth").hidden = false;
  document.title = "Stasis · Sign in";
  const show = (demo) => {
    $("demo-login").hidden = $("auth-or").hidden = !demo;
    if (demo) $("demo-login").innerHTML = demoLogin(demo);
  };
  if (info) show(info.demo);
  else
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((i) => show(i.demo))
      .catch(() => {});
}

async function start() {
  const info = await (await fetch("/api/auth/me")).json();
  if (!info.user) return showAuth(info);
  ui.tenant = info.user.tenant;
  clearInterval(poll);
  await refresh(true);
  poll = setInterval(refresh, 1500);
}
start();
