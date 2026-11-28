// Stasis front end. Everything shown comes from /api/state; all submitted content is treated as untrusted text.
import { views } from "./views.js";

export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const LABEL = { covered: "Covered", partial: "Partial", gap: "Gap", na: "N/A", none: "" };

export const ui = { state: null, openClause: null, vaultPath: null, vaultTree: null, vaultText: null, dirs: new Map(), tenant: null, tenants: [], editPerson: null };
let lastJson = "";

export const actor = () => $("who").value;
export const actorName = () => actor().replace(/\s*\(.*\)$/, "");
// Every data URL is scoped to the selected client.
export const url = (path) => path.replace(/^\/api(?!\/tenants)/, `/api/t/${encodeURIComponent(ui.tenant)}`);
export const src = (id) => {
  const it = ui.state.items.find((i) => i.id === id);
  return `<a href="${esc(url(`/api/items/${id}/raw`))}" target="_blank" rel="noopener" title="${esc(it?.filename ?? "")}">${esc(id)}</a>`;
};

export async function api(path, opts = {}) {
  const res = await fetch(url(path), opts);
  const data = await res.json().catch(() => ({}));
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
  try {
    const text = await (await fetch(url("/api/state"))).text();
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
  // Acting-as selector, kept stable across refreshes.
  const who = $("who");
  const want = s.people.filter((p) => p.active).map((p) => `${p.name} (${p.role})`);
  if ([...who.options].map((o) => o.value).join("|") !== want.join("|")) {
    const keep = who.value;
    who.innerHTML = want.map((w) => `<option>${esc(w)}</option>`).join("");
    if (want.includes(keep)) who.value = keep;
  }

  const m = $("mode");
  const a = s.agent;
  const working = s.busy.jobs.length;
  m.className = `mode ${a.status === "locked" || a.status === "error" ? "bad" : a.mode === "dsh" ? "ai" : "offline"}`;
  m.textContent = a.mode === "offline" ? "Offline · keyword heuristics" : a.status === "locked" ? "Agent locked" : `${a.model} in dsh${working ? ` · ${working} job${working > 1 ? "s" : ""}` : a.busyElsewhere ? " · busy" : ""}`;
  m.classList.toggle("pulse", working > 0);

  const mine = s.requests.filter((r) => r.status === "open" && r.to === actorName()).length;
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
  const kept = {};
  for (const el of document.querySelectorAll("[data-keep]")) kept[el.dataset.keep] = el.value;
  const focused = document.activeElement?.dataset?.keep;
  const scroll = [...document.querySelectorAll("[data-scroll]")].map((el) => [el.dataset.scroll, el.scrollTop]);
  $("view").innerHTML = (views[route()] ?? views.map)(s);
  for (const el of document.querySelectorAll("[data-keep]")) if (kept[el.dataset.keep]) el.value = kept[el.dataset.keep];
  if (focused) document.querySelector(`[data-keep="${CSS.escape(focused)}"]`)?.focus();
  for (const [k, top] of scroll) document.querySelector(`[data-scroll="${CSS.escape(k)}"]`)?.scrollTo(0, top);
  renderDrawer();
}

function renderDrawer() {
  const c = ui.openClause && ui.state.clauses.find((x) => x.id === ui.openClause);
  $("drawer").hidden = $("scrim").hidden = !c;
  if (c) $("drawer-inner").innerHTML = views.clause(c);
}

async function upload(files, requestId, text) {
  const fd = new FormData();
  fd.append("by", actorName());
  if (text) fd.append("text", text);
  for (const f of files) fd.append("files", f);
  const out = await api(requestId ? `/api/requests/${requestId}/answer` : "/api/dump", { method: "POST", body: fd });
  toast(requestId ? "Answer sent. It goes through the same intake as any other submission." : `${out.added} file${out.added === 1 ? "" : "s"} dumped.`);
}

let fileTarget = null; // request id when the picker was opened from a request card
document.addEventListener("click", async (ev) => {
  const t = ev.target.closest("[data-act]");
  if (!t) return;
  const d = t.dataset;
  try {
    if (d.act === "open-clause") ui.openClause = d.id;
    else if (d.act === "close") ui.openClause = null;
    else if (d.act === "decide") {
      await post(`/api/decisions/${d.id}`, { action: d.action, by: actor() });
      toast(`${d.action === "approve" ? "Approved" : "Rejected"} and recorded under ${actor()}.`);
    } else if (d.act === "draft") {
      await post(`/api/clauses/${d.id}/draft`);
      toast("Draft requested. It will need a sign-off before it counts.");
    } else if (d.act === "retry") await post(`/api/items/${d.id}/retry`);
    else if (d.act === "pick") {
      fileTarget = d.id || null;
      $("file").click();
      return;
    } else if (d.act === "note") {
      const el = document.querySelector('[data-keep="note"]');
      if (!el.value.trim()) return;
      await post("/api/note", { text: el.value, by: actorName() });
      el.value = "";
    } else if (d.act === "answer") {
      const el = document.querySelector(`[data-keep="answer-${CSS.escape(d.id)}"]`);
      if (!el.value.trim()) return toast("Type a sentence, or attach a file instead.");
      await upload([], d.id, el.value);
      el.value = "";
    } else if (d.act === "dismiss") {
      const note = prompt("Optional: who would know instead, or why can't this be answered?", "");
      if (note === null) return;
      await post(`/api/requests/${d.id}/dismiss`, { by: actor(), note });
      toast("Declined. The next check will look for someone else to ask.");
    } else if (d.act === "person-edit") ui.editPerson = d.id;
    else if (d.act === "person-cancel") ui.editPerson = null;
    else if (d.act === "person-save") {
      const f = (k) => document.querySelector(`[data-keep="p-${CSS.escape(d.id)}-${k}"]`).value;
      const body = { name: f("name"), role: f("role"), does: f("does"), knows: f("knows"), reach: f("reach"), active: d.active !== "false", by: actor() };
      await post(d.id === "new" ? "/api/people" : `/api/people/${d.id}`, body);
      ui.editPerson = null;
      toast(d.active === "false" ? "Removed from the roster. Their history is kept." : "Profile saved. The agent uses it from the next check.");
    } else if (d.act === "note-decide") await post(`/api/notes/${d.id}`, { action: d.action, by: actor() });
    else if (d.act === "new-client") {
      const name = prompt("Company name of the new client");
      if (!name) return;
      const owner = prompt("Name of its owner or quality lead (the first person on the roster)");
      if (!owner) return;
      const t = await post("/api/tenants", { name, owner });
      location.search = `?t=${encodeURIComponent(t.id)}`;
      return;
    }
    else if (d.act === "demo") {
      const out = await post("/api/demo");
      toast(out.added ? `${out.added} messy files dumped from Riverside Precision Machining.` : "Demo files are already loaded.");
    } else if (d.act === "assess") {
      await post("/api/assess");
      toast("Check queued.");
    } else if (d.act === "reset") {
      if (!confirm("Delete every submission, decision, request and document?")) return;
      await post("/api/reset");
      Object.assign(ui, { openClause: null, vaultPath: null, vaultText: null });
    } else if (d.act === "vault-open") {
      ui.vaultPath = d.path;
      await loadVault();
    }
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
  if (e.key === "Escape" && ui.openClause) {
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
$("who").addEventListener("change", () => refresh(true));
window.addEventListener("hashchange", () => refresh(true));

$("tenant").addEventListener("change", (e) => (location.search = `?t=${encodeURIComponent(e.target.value)}`));

async function boot() {
  ui.tenants = (await (await fetch("/api/tenants")).json()).tenants;
  const asked = new URLSearchParams(location.search).get("t");
  ui.tenant = ui.tenants.some((t) => t.id === asked) ? asked : ui.tenants[0].id;
  $("tenant").innerHTML = ui.tenants.map((t) => `<option value="${esc(t.id)}" ${t.id === ui.tenant ? "selected" : ""}>${esc(t.name)}</option>`).join("");
  refresh();
  setInterval(refresh, 1500);
}
boot();
