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
// The app may be served under a path prefix behind a reverse proxy (https://host/some/prefix/). Routes live in the
// hash, so the page's own directory is that prefix.
const BASE = new URL(".", location.href).pathname.replace(/\/$/, "");
export const url = (path) => BASE + path.replace(/^\/api(?!\/auth)/, `/api/t/${encodeURIComponent(ui.tenant)}`);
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
  $("me").textContent = `${s.me.name} · ${s.me.role}`;

  const m = $("mode");
  const a = s.agent;
  const working = s.busy.jobs.length;
  m.className = `mode ${a.status === "locked" || a.status === "error" ? "bad" : a.mode === "dsh" ? "ai" : "offline"}`;
  m.textContent = a.mode === "offline" ? "Offline · keyword heuristics" : a.status === "locked" ? "Agent locked" : `${a.model} in dsh${working ? ` · ${working} job${working > 1 ? "s" : ""}` : a.busyElsewhere ? " · busy" : ""}`;
  m.classList.toggle("pulse", working > 0);

  const mine = s.requests.filter((r) => r.status === "open" && r.to === s.me.name).length;
  const pending = s.decisions.filter((d) => d.status === "pending").length;
  const tabs = [
    ["map", "Readiness", ""],
    ["inbox", "Inbox", mine],
    ["decisions", "Decisions", pending],
    ["people", "People", s.notes.filter((n) => n.status === "suggested").length],
    ["vault", "Vault", ""],
    ["agent", "Agent", a.status === "locked" ? "!" : ""],
  ];
  $("nav").innerHTML = tabs.map(([id, label, n]) => `<a href="#/${id}" class="${route() === id ? "on" : ""}">${label}${n ? `<b>${n}</b>` : ""}</a>`).join("");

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
// `t` holds startedAt, segments, interim, interimAt, speech and recorder; used by the video recorder and the voice memo.
function listen(t, onChange) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return false;
  const sr = new SR();
  sr.continuous = true;
  sr.interimResults = true;
  sr.lang = navigator.language || "en-US";
  sr.onresult = (ev) => {
    const now = (performance.now() - t.startedAt) / 1000;
    t.interim = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const text = ev.results[i][0].transcript.trim();
      if (!text) continue;
      if (ev.results[i].isFinal) {
        t.segments.push({ start: Math.round((t.interimAt ?? Math.max(0, now - 2)) * 10) / 10, end: Math.round(now * 10) / 10, text });
        t.interimAt = null;
      } else {
        t.interimAt ??= now;
        t.interim += `${text} `;
      }
    }
    onChange();
  };
  sr.onend = () => {
    if (t.speech !== sr) return;
    if (t.recorder?.state === "recording") sr.start(); // it stops itself after a pause
    else t.onSpeechEnd?.();
  };
  sr.onerror = () => {};
  try {
    sr.start();
    t.speech = sr;
    return true;
  } catch {
    return false;
  }
}
const recListen = () => listen(rec, recCaptions);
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
// Voice memo: press and hold a "Hold to talk" button, speak, let go and it is sent.
// Audio only, captioned live like the video recorder; the captions become its transcript.

const PTT_MIN_S = 0.7;
const PTT_MAX_S = 300;
const ptt = { holding: false, requestId: null, stream: null, recorder: null, chunks: [], startedAt: 0, segments: [], interim: "", interimAt: null, speech: null, timer: null, button: null, cancelled: false, onSpeechEnd: null };

function pttShow(html) {
  const box = $("ptt");
  box.hidden = !html;
  box.innerHTML = html || "";
}
function pttDraw() {
  const s = (performance.now() - ptt.startedAt) / 1000;
  const words = [...ptt.segments.map((x) => x.text), ptt.interim.trim()].filter(Boolean).join(" ");
  pttShow(
    `<p><span class="rec-dot"></span><b>${mmss(s)}</b> ${ptt.requestId ? `answering ${esc(ptt.requestId)} · ` : ""}release to send, Esc to cancel</p>` +
      `<p class="ptt-words">${words ? esc(words.slice(-280)) : `<span class="meta">${ptt.speech ? "Listening…" : "Recording. This browser has no live captions; the memo is sent without a transcript."}</span>`}</p>`,
  );
  if (s >= PTT_MAX_S) pttRelease();
}
function pttStopTracks() {
  clearInterval(ptt.timer);
  ptt.stream?.getTracks().forEach((t) => t.stop());
  ptt.stream = null;
  ptt.button?.classList.remove("on");
}
async function pttPress(button) {
  if (ptt.holding || ptt.recorder) return;
  if (!canRecord()) return toast("This browser cannot record from the page. Type the note, or attach a recording.");
  Object.assign(ptt, { holding: true, cancelled: false, requestId: button.dataset.ptt || null, button, chunks: [], segments: [], interim: "", interimAt: null, speech: null });
  button.classList.add("on");
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (err) {
    ptt.holding = false;
    pttStopTracks();
    return toast(`The microphone could not be opened (${err.name}). Allow it for this site and try again.`);
  }
  // The first press often ends while the browser is still asking for the microphone.
  if (!ptt.holding) {
    stream.getTracks().forEach((t) => t.stop());
    pttStopTracks();
    return toast("Microphone ready. Press and hold the button while you talk.");
  }
  ptt.stream = stream;
  const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
  ptt.recorder = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 64_000 } : undefined);
  ptt.recorder.ondataavailable = (e) => e.data.size && ptt.chunks.push(e.data);
  ptt.startedAt = performance.now();
  ptt.recorder.start(500);
  listen(ptt, pttDraw);
  ptt.timer = setInterval(pttDraw, 250);
  pttDraw();
}
async function pttRelease(cancel = false) {
  if (!ptt.holding) return;
  ptt.holding = false;
  ptt.cancelled = cancel;
  const recorder = ptt.recorder;
  if (!recorder) return; // still waiting for the microphone; pttPress cleans up
  const duration = (performance.now() - ptt.startedAt) / 1000;
  // Wait for the last audio chunk and for the speech recognizer to deliver its final words.
  const stopped = new Promise((r) => (recorder.onstop = r));
  const heard = new Promise((r) => {
    ptt.onSpeechEnd = r;
    setTimeout(r, 1500);
  });
  if (recorder.state !== "inactive") recorder.stop();
  try {
    ptt.speech?.stop();
  } catch {
    /* already stopped */
  }
  if (!ptt.speech) ptt.onSpeechEnd();
  pttStopTracks();
  await Promise.all([stopped, heard]);
  ptt.speech = null;
  ptt.recorder = null;
  if (ptt.interim.trim()) ptt.segments.push({ start: Math.round((ptt.interimAt ?? 0) * 10) / 10, end: Math.round(duration * 10) / 10, text: ptt.interim.trim() });
  if (cancel) return pttShow("");
  if (duration < PTT_MIN_S) {
    pttShow("");
    return toast("Too short. Keep holding the button while you talk, then let go.");
  }
  const type = recorder.mimeType || "audio/webm";
  const blob = new Blob(ptt.chunks, { type });
  const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "weba";
  const name = `voice memo ${new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace("T", " ").replace(":", ".")}.${ext}`;
  pttShow(`<p class="meta">Sending ${mmss(duration)} voice memo…</p>`);
  try {
    await upload([new File([blob], name, { type })], ptt.requestId, "", { transcript: JSON.stringify(ptt.segments), duration: String(Math.round(duration * 10) / 10) });
    pttShow("");
    refresh(true);
  } catch (err) {
    pttShow("");
    toast(err.message);
  }
}
document.addEventListener("pointerdown", (ev) => {
  const b = ev.target.closest("[data-ptt]");
  if (!b || ev.button > 0) return;
  ev.preventDefault();
  void pttPress(b);
});
for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, () => void pttRelease());
window.addEventListener("blur", () => void pttRelease());
document.addEventListener("contextmenu", (ev) => ev.target.closest("[data-ptt]") && ev.preventDefault());
// Keyboard: hold Space or Enter on the focused button.
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && ptt.holding) return void (ev.preventDefault(), pttRelease(true));
  const b = ev.target.closest?.("[data-ptt]");
  if (!b || ev.repeat || (ev.key !== " " && ev.key !== "Enter")) return;
  ev.preventDefault();
  void pttPress(b);
});
document.addEventListener("keyup", (ev) => {
  if ((ev.key === " " || ev.key === "Enter") && ev.target.closest?.("[data-ptt]")) void pttRelease();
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
    $("demo-login").hidden = !demo;
    if (!demo) return;
    const ROLES = [["admin", "Admin demo login", "roster, logins, agent settings"], ["client", "Client demo login", "readiness map, decisions to sign"], ["worker", "Contractor / worker demo login", "the requests addressed to them"]];
    const btn = (p, cls, label) => `<button class="btn ${cls}" data-act="demo-login" data-id="${esc(p.id)}">${label}</button>`;
    const main = ROLES.map(([as, title, sees]) => [demo.people.find((p) => p.as === as), title, sees]).filter(([p]) => p);
    const rest = demo.people.filter((p) => !p.as);
    $("demo-login").innerHTML = `<h4>Demo: step in at ${esc(demo.client)}, no password</h4>
      <div class="demo-roles">${main.map(([p, title, sees]) => btn(p, "primary", `<b>${title}</b><span class="meta">${esc(p.name)}, ${esc(p.role)} · ${sees}</span>`)).join("")}</div>
      ${rest.length ? `<p class="meta">Or anyone else on the roster: ${rest.map((p) => btn(p, "small", `${esc(p.name)} <span class="meta">${esc(p.role)}</span>`)).join(" ")}</p>` : ""}`;
  };
  if (info) show(info.demo);
  else
    fetch(url("/api/auth/me"))
      .then((r) => r.json())
      .then((i) => show(i.demo))
      .catch(() => {});
}

async function start() {
  const info = await (await fetch(url("/api/auth/me"))).json();
  if (!info.user) return showAuth(info);
  ui.tenant = info.user.tenant;
  clearInterval(poll);
  await refresh(true);
  poll = setInterval(refresh, 1500);
}
start();
