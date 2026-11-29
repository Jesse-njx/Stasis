// Stasis front end. Everything shown comes from /api/t/<client>/state; all submitted content is treated as untrusted text.
// This module owns the render loop, the motion system (count-ups, the donut sweep, route and drawer transitions),
// uploads, the in-page recorder and sign-in. views.js turns state into HTML.
import { views, snapshot } from "./views.js";
import { gestureSupported, startGestures } from "./gesture.js";

export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const LABEL = { covered: "Covered", partial: "Partial", gap: "Gap", na: "N/A", none: "Not assessed" };
export const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export const ui = {
  state: null,
  openClause: null,
  vaultPath: null,
  vaultTree: null,
  vaultText: null,
  dirs: new Map(),
  tenant: null,
  editPerson: null,
  declining: null,
  viewing: null,
  newLogin: null,
  // Motion bookkeeping
  route: null, // route last rendered
  mapSnap: null, // readiness numbers and clause statuses the person last saw on the map
  checkingUntil: 0, // a re-check shows its working state at least this long
  animUntil: 0, // polling waits until the current choreography has finished
  seenItems: new Set(),
  seenAudit: null,
  badges: {},
  filter: null, // status the readiness charts are filtered to
  demo: null, // the demo client's people, when one-click demo sign-in is on
};
let lastJson = "";
let poll;
let pendingTimer = null;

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
  t.classList.remove("show");
  void t.offsetWidth;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 4000);
}

const ROUTES = ["map", "inbox", "decisions", "people", "vault", "agent"];
const route = () => {
  const r = (location.hash.replace(/^#\/?/, "") || "map").split("/")[0];
  return ROUTES.includes(r) ? r : "map";
};

// ---------------------------------------------------------------------------------------------
// Motion: GSAP timelines choreograph each page's entrance and the moment an assessment changes.
// Everything moves by transform and opacity; the Sankey bands draw in by stroke offset.

const G = () => window.gsap;
function counts(root, delay = 0) {
  for (const el of root.querySelectorAll("[data-to]")) {
    const from = Number(el.dataset.from ?? 0);
    const to = Number(el.dataset.to);
    const suffix = el.dataset.suffix ?? "";
    if (from === to || reduced() || !G()) {
      el.textContent = `${to}${suffix}`;
      continue;
    }
    const o = { v: from };
    G().to(o, { v: to, duration: 1, delay, ease: "power3.out", onUpdate: () => (el.textContent = `${Math.round(o.v)}${suffix}`) });
  }
}
function choreograph(view, r, mode) {
  const gsap = G();
  if (!gsap || reduced()) {
    counts(view);
    return 0;
  }
  const q = (sel) => [...view.querySelectorAll(sel)];
  const tl = gsap.timeline({ defaults: { ease: "expo.out", duration: 0.8 } });
  // Explicit start and end states, and inline styles cleared afterwards so CSS (hover, dimming) owns them again.
  const enter = (targets, from, pos, extra = {}) => {
    if (!targets.length) return;
    const to = { opacity: 1, x: 0, y: 0, scale: 1, rotation: 0, clearProps: "opacity,transform,translate,rotate,scale", ...extra };
    tl.fromTo(targets, { opacity: 0, ...from }, to, pos);
  };
  if (r === "map" && mode === "enter") {
    enter(q(".cmd-head > *"), { y: -10 }, 0, { stagger: 0.06, duration: 0.5 });
    enter(q(".stat"), { x: -16 }, 0.05, { stagger: 0.05, duration: 0.6 });
    enter(q(".sb-halo, .sb-ticks"), {}, 0.15, { duration: 1.2 });
    enter(q(".sb-g"), { scale: 0.55, rotation: -40, svgOrigin: "210 210" }, 0.15, { svgOrigin: "210 210", stagger: 0.05, duration: 0.9 });
    enter(q(".sb-c"), { scale: 0.8, svgOrigin: "210 210" }, 0.3, { svgOrigin: "210 210", stagger: 0.022, duration: 0.7 });
    enter(q(".sk-node"), { x: (i, el) => (el.classList.contains("item") ? -14 : 14) }, 0.35, { stagger: 0.012, duration: 0.5 });
    const links = q(".sk-link");
    for (const l of links) {
      const len = l.getTotalLength();
      l.style.strokeDasharray = `${len}`;
      l.style.strokeDashoffset = `${len}`;
    }
    if (links.length) tl.to(links, { strokeDashoffset: 0, duration: 1, ease: "power2.inOut", stagger: 0.008, onComplete: () => links.forEach((l) => (l.style.strokeDasharray = l.style.strokeDashoffset = "")) }, 0.45);
    enter(q(".left-col .alert, .left-col .people"), { x: -18 }, 0.55, { stagger: 0.08, duration: 0.6 });
    enter(q(".mx-col"), { y: 18 }, 0.7, { stagger: 0.05, duration: 0.6 });
    enter(q(".gauges"), { y: 12 }, 0.85, { duration: 0.6 });
    enter(q(".tl-bar, .tl-over"), { scaleX: 0, opacity: 1, transformOrigin: "left center" }, 0.95, { scaleX: 1, stagger: 0.06, duration: 0.8 });
    counts(view, 0.2);
    pulseChanged(q, tl, 1.3);
  } else if (r === "map" && mode === "update") {
    counts(view);
    pulseChanged(q, tl, 0.1);
  } else if (r === "agent" && mode === "enter") {
    enter(q(".layer"), { scale: 0.92, transformOrigin: "50% 50%" }, 0, { stagger: 0.08, duration: 0.7 });
    enter(q(".core"), { scale: 0, transformOrigin: "50% 50%" }, 0.45, { duration: 0.7, ease: "back.out(2)" });
    enter(q(".jt-bar"), { scaleX: 0, opacity: 1, transformOrigin: "left center" }, 0.2, { scaleX: 1, stagger: 0.04, duration: 0.6 });
    counts(view, 0.1);
  } else counts(view);
  return tl.duration();
}
// The Dump Moment: files that were just dropped (or the demo dump) fly from where they were dropped,
// arc into the submissions grid and land with a bounce. The thesis, "just dump", made visible.
function dumpMoment(view) {
  const gsap = G();
  const cards = [...view.querySelectorAll(".items li.new")];
  if (!gsap || reduced() || !cards.length) return;
  view.querySelector(".items")?.classList.add("flying"); // GSAP owns these cards, not the CSS fade
  const zone = view.querySelector(".drop.big")?.getBoundingClientRect();
  const from = ui.dropPoint ?? (zone ? { x: zone.left + zone.width / 2, y: zone.top + zone.height / 2 } : { x: innerWidth / 2, y: innerHeight / 2 });
  ui.dropPoint = null;
  const stagger = Math.min(0.07, 1.1 / cards.length);
  cards.forEach((el, i) => {
    const r = el.getBoundingClientRect();
    const dx = from.x - (r.left + r.width / 2), dy = from.y - (r.top + r.height / 2);
    const at = i * stagger;
    // Different eases on x and y bend the straight line into an arc.
    gsap.fromTo(el, { x: dx, opacity: 0, scale: 0.35, rotation: (Math.random() - 0.5) * 40 }, { x: 0, opacity: 1, scale: 1, rotation: 0, duration: 0.7, delay: at, ease: "power2.out", clearProps: "opacity,scale,rotation,x" });
    gsap.fromTo(el, { y: dy - 60 }, { y: 0, duration: 0.8, delay: at, ease: "bounce.out", clearProps: "y,transform" });
  });
  ui.animUntil = Math.max(ui.animUntil, Date.now() + Math.round((cards.length * stagger + 0.9) * 1000));
}

// Clauses whose status changed since the person last looked pop once, with a ring.
function pulseChanged(q, tl, at) {
  const arcs = q(".sb-c.changed");
  const cells = q(".mx-cell.changed");
  if (arcs.length) tl.fromTo(arcs, { scale: 1.14, svgOrigin: "210 210" }, { scale: 1, svgOrigin: "210 210", duration: 1.2, ease: "elastic.out(1, 0.45)", clearProps: "transform" }, at);
  if (cells.length) tl.fromTo(cells, { scale: 1.08 }, { scale: 1, duration: 1, ease: "elastic.out(1, 0.5)", clearProps: "transform,scale" }, at);
}

// ---------------------------------------------------------------------------------------------
// Linked highlighting and the tooltip: hovering any clause, file or group lights up the same
// thing in every chart and dims the rest.

const tip = document.createElement("div");
tip.className = "tip";
tip.setAttribute("role", "tooltip");
document.body.append(tip);
function showTip(el, x, y) {
  const [title, sub] = (el.dataset.tip ?? "").split("|");
  if (!title) return hideTip();
  tip.innerHTML = `<b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ""}`;
  tip.classList.add("on");
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.transform = `translate(${Math.min(x + 14, innerWidth - w - 8)}px, ${Math.max(8, y - h - 12)}px)`;
}
const hideTip = () => tip.classList.remove("on");
function highlight(el, fromRing) {
  const root = $("view").querySelector(".cmd");
  if (!root) return;
  if (!fromRing) ring?.highlight(null);
  for (const x of root.querySelectorAll(".hl")) x.classList.remove("hl");
  if (!el) return root.classList.remove("has-hl");
  const { clause: c, item: it, group: g } = el.dataset;
  const links = [...root.querySelectorAll(".sk-link")];
  const cs = new Set(), is = new Set();
  let ls;
  if (g) for (const x of ui.state.clauses) if (x.group === g) cs.add(x.id);
  if (c) cs.add(c);
  if (it && !c) {
    is.add(it);
    ls = links.filter((l) => l.dataset.item === it);
    ls.forEach((l) => cs.add(l.dataset.clause));
  } else {
    ls = links.filter((l) => cs.has(l.dataset.clause));
    ls.forEach((l) => is.add(l.dataset.item));
  }
  for (const x of root.querySelectorAll("[data-hl]")) {
    if (x.classList.contains("sk-link")) continue;
    if ((x.dataset.clause && cs.has(x.dataset.clause)) || (x.dataset.item && is.has(x.dataset.item)) || (g && x.dataset.group === g)) x.classList.add("hl");
  }
  ls.forEach((l) => l.classList.add("hl"));
  root.classList.add("has-hl");
  if (!fromRing) ring?.highlight(cs);
}
let hoverEl = null;
document.addEventListener("mouseover", (e) => {
  const el = e.target.closest?.("[data-tip], [data-hl]");
  if (el === hoverEl) return;
  hoverEl = el;
  if (!el) {
    hideTip();
    return highlight(null);
  }
  if (el.dataset.tip) showTip(el, e.clientX, e.clientY);
  else hideTip();
  highlight(el.matches("[data-hl]") ? el : null);
});
document.addEventListener("mousemove", (e) => hoverEl?.dataset.tip && tip.classList.contains("on") && showTip(hoverEl, e.clientX, e.clientY));
document.addEventListener("focusin", (e) => {
  const el = e.target.closest?.("[data-tip]");
  if (!el) return;
  const r = el.getBoundingClientRect();
  showTip(el, r.left + r.width / 2, r.top);
  if (el.matches("[data-hl]")) highlight(el);
});
document.addEventListener("focusout", () => {
  hideTip();
  highlight(null);
});
window.addEventListener("scroll", () => (hideTip(), (hoverEl = null), highlight(null)), { passive: true });
// SVG clause arcs act as buttons from the keyboard too.
document.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches?.('g[role="button"][data-act]')) {
    e.preventDefault();
    e.target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  }
});

// ---------------------------------------------------------------------------------------------
// The 3D clause map and gesture mode. Both load lazily: three.js only when Readiness renders,
// MediaPipe only when someone switches gesture mode on. Without WebGL the 2D map stays.

const ring3dOk = (() => {
  if (new URLSearchParams(location.search).get("webgl") === "0") return false;
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
})();
let ring = null;
let ringLoading = null;
let gesture = null;
function ringHover(id, x, y) {
  const el = id ? $("view").querySelector(`.sb-c[data-clause="${CSS.escape(id)}"]`) : null;
  if (!el) {
    hideTip();
    highlight(null, true);
    return;
  }
  showTip(el, x, y);
  highlight(el, true);
}
function openClause(id) {
  ui.openClause = id;
  renderDrawer(true);
}
function mountRing(view, s, mode) {
  const host = view.querySelector("[data-ring]");
  if (!host || !ring3dOk) return 0;
  if (ring) return ring.mount(host, s, { filter: ui.filter, assemble: Boolean(mode) });
  ringLoading ??= import("./ring3d.js")
    .then((m) => {
      ring = m.createRing({ onHover: ringHover, onOpen: openClause });
      window.__ring = ring; // fps and quality readout for whoever is checking performance
      const now = $("view").querySelector("[data-ring]");
      if (now && ui.state) {
        const seconds = ring.mount(now, ui.state, { filter: ui.filter, assemble: true });
        ui.animUntil = Math.max(ui.animUntil, Date.now() + Math.round(seconds * 1000) + 60);
      }
    })
    .catch((err) => console.warn("3D clause map unavailable; staying on the 2D map.", err));
  return 0;
}
async function toggleGesture() {
  if (gesture) return gesture.stop("button");
  if (!ring) return toast("The 3D clause map is still loading.");
  try {
    const sens = 5.2; // a hand sweep across the camera is most of a turn
    let cur = null;
    gesture = await startGestures({
      loadVision: () => import("./vendor/mediapipe/vision_bundle.mjs"),
      wasmUrl: new URL("vendor/mediapipe/wasm", document.baseURI).href,
      modelUrl: new URL("vendor/mediapipe/hand_landmarker.task", document.baseURI).href,
      legend: [["Open palm", "move to spin the dial"], ["Pinch", "open the clause you point at"], ["Two hands", "spread or close to zoom"]],
      onFrame: (f) => {
        if (f.lost || !f.hands.length) return ring.setCursor(null); // frozen until a hand is back
        if (f.hands.length === 2) {
          ring.setCursor(null);
          return ring.zoomBy(f.dSpread * 9);
        }
        const h = f.hands[0];
        // The hand's pinch point, mapped onto the dial's box with a little gain so the edges are reachable.
        cur = { x: Math.min(1, Math.max(0, 0.5 + (h.px - 0.5) * 1.5)), y: Math.min(1, Math.max(0, 0.5 + (h.py - 0.5) * 1.5)) };
        ring.setCursor(cur, h.pinch);
        if (h.open && !f.reacquired) ring.rotateBy(h.dx * sens, h.dy * 1.2);
        if (h.pinchStart) {
          const id = ring.pickNearest();
          if (id) openClause(id);
        }
      },
      onStop: (reason) => {
        gesture = null;
        ring?.setCursor(null);
        if (reason !== "route" && ui.state) render();
        if (reason === "camera off") toast("Camera off, so gesture mode is off.");
      },
    });
    render();
  } catch (err) {
    gesture = null;
    toast(err?.name === "NotAllowedError" ? "Camera permission was refused. Gesture mode stays off; the mouse still works." : `Gesture mode could not start: ${err?.message ?? err}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Render loop

export async function refresh(force) {
  if (!ui.tenant) return;
  try {
    // Hold the next frame until the running choreography (or a re-check's working state) is done.
    const wait = Math.max(ui.animUntil, ui.checkingUntil) - Date.now();
    if (wait > 0 && !force) {
      clearTimeout(pendingTimer);
      pendingTimer = setTimeout(() => refresh(), wait + 30);
      return;
    }
    const res = await fetch(url("/api/state"));
    if (res.status === 401 || res.status === 403) return showAuth();
    const text = await res.text();
    if (!force && text === lastJson) return;
    lastJson = text;
    ui.state = JSON.parse(text);
    if (route() === "vault") await loadVault();
    render();
  } catch (err) {
    // A network blip while the server restarts is expected; anything else is a bug worth seeing.
    if (!(err instanceof TypeError && /fetch|network/i.test(err.message))) console.error(err);
  }
}

async function loadVault() {
  ui.vaultTree = (await api("/api/vault")).tree;
  if (ui.vaultPath) {
    const res = await fetch(url(`/api/vault/file?path=${encodeURIComponent(ui.vaultPath)}`));
    ui.vaultText = res.ok ? ((res.headers.get("content-type") || "").startsWith("text/") ? await res.text() : null) : "This file no longer exists.";
  }
}

const checking = () => Date.now() < ui.checkingUntil || Boolean(ui.state?.busy.jobs.some((j) => j.type === "assess"));

function render() {
  const s = ui.state;
  const r = route();
  const entering = r !== ui.route;
  document.title = `Stasis · ${s.tenant.name}`;
  $("top").hidden = $("view").hidden = false;
  $("auth").hidden = true;
  $("client-name").textContent = s.tenant.name;
  $("me").innerHTML = `<span class="who-mark" aria-hidden="true">${esc(s.me.name.split(" ").map((w) => w[0]).join("").slice(0, 2))}</span><span class="who-text"><b>${esc(s.me.name)}</b><span>${esc(s.me.role)}</span></span>`;
  renderMode(s);
  renderDemoSwitch(s);
  renderNav(s, r);
  $("busy").classList.toggle("on", s.busy.jobs.length > 0 || Date.now() < ui.checkingUntil);

  // What kind of frame this is decides the motion: entering a page choreographs it, a new
  // assessment on the map animates between old and new numbers, anything else is a quiet redraw.
  let ctx;
  if (r === "map") {
    const snap = s.items.length && s.assessedAt ? snapshot(s) : null;
    const prev = ui.mapSnap;
    const isChecking = checking();
    const changed = Boolean(prev && snap && s.assessedAt !== prev.assessedAt && !isChecking);
    ctx = { mode: entering ? "enter" : changed ? "update" : null, prev, checking: isChecking, gestureOk: ring3dOk && gestureSupported(), gesture: Boolean(gesture) };
    if (snap && !isChecking) ui.mapSnap = snap;
  } else ctx = { mode: entering ? "enter" : null, seenItems: ui.seenItems, seenAudit: ui.seenAudit };

  // Re-rendering must not eat what someone is typing.
  const val = (el) => (el.type === "checkbox" ? el.checked : el.value);
  const kept = new Map([...document.querySelectorAll("#view [data-keep], #drawer [data-keep]")].map((el) => [el.dataset.keep, val(el)]));
  const focused = document.activeElement?.dataset?.keep;
  const scroll = [...document.querySelectorAll("[data-scroll]")].map((el) => [el.dataset.scroll, el.scrollTop]);
  const view = $("view");
  view.innerHTML = views[r](s, ctx);
  view.dataset.route = r;
  for (const el of view.querySelectorAll("[data-keep]")) {
    if (!kept.has(el.dataset.keep)) continue;
    if (el.type === "checkbox") el.checked = kept.get(el.dataset.keep);
    else if (kept.get(el.dataset.keep)) el.value = kept.get(el.dataset.keep);
  }
  if (focused) document.querySelector(`[data-keep="${CSS.escape(focused)}"]`)?.focus();
  for (const [k, top] of scroll) document.querySelector(`[data-scroll="${CSS.escape(k)}"]`)?.scrollTo(0, top);

  if (entering) {
    view.classList.remove("route-in");
    void view.offsetWidth;
    view.classList.add("route-in");
    window.scrollTo({ top: 0 });
  }
  hideTip();
  hoverEl = null;
  const ringSeconds = r === "map" ? mountRing(view, s, ctx.mode) : 0;
  if (r !== "map" && gesture) gesture.stop("route");
  if (ctx.mode) {
    const seconds = Math.max(choreograph(view, r, ctx.mode), ringSeconds);
    ui.animUntil = Date.now() + Math.round(seconds * 1000) + 60;
  }
  if (r === "inbox" && !entering && s.items.some((it) => !ui.seenItems.has(it.id))) dumpMoment(view);
  for (const it of s.items) ui.seenItems.add(it.id);
  if (r === "agent") ui.seenAudit = s.audit[0] ? `${s.audit[0].at}|${s.audit[0].detail}` : null;
  ui.route = r;
  renderDrawer(false);
  renderViewer();
}

// Judges switch between the demo client's people without signing out. It uses the same one-click
// demo sign-in as the sign-in page, so it exists only where the server allows that.
const DEMO_LABEL = (p) => (/owner/i.test(p.role) ? "Client" : /supervisor/i.test(p.role) ? "Worker" : "Team");
function renderDemoSwitch(s) {
  const box = $("demo-switch");
  const demo = ui.demo;
  const show = Boolean(demo && s.tenant.demo && demo.people.some((p) => p.id === s.me.personId));
  box.hidden = !show;
  if (!show) return;
  const sel = $("demo-role");
  const opts = demo.people.map((p) => `<option value="${esc(p.id)}" title="${esc(p.role)}">${esc(DEMO_LABEL(p))} · ${esc(p.name)}</option>`).join("");
  if (sel.dataset.opts !== opts) {
    sel.innerHTML = opts;
    sel.dataset.opts = opts;
  }
  if (document.activeElement !== sel) sel.value = s.me.personId;
}
$("demo-role").addEventListener("change", async (e) => {
  const id = e.target.value;
  const p = ui.demo?.people.find((x) => x.id === id);
  try {
    await post("/api/auth/demo", { person: id });
    // A different person sees different badges and a different inbox; replay the page's entrance for them.
    Object.assign(ui, { route: null, badges: {}, openClause: null, editPerson: null, declining: null, newLogin: null });
    lastJson = "";
    await refresh(true);
    if (p) toast(`Now viewing as ${p.name} (${p.role}).`);
  } catch (err) {
    toast(err.message);
  }
});

function renderMode(s) {
  const m = $("mode");
  const a = s.agent;
  const working = s.busy.jobs.length;
  m.className = `mode ${a.status === "locked" || a.status === "error" ? "bad" : working ? "live" : ""}`;
  m.innerHTML = `<i aria-hidden="true"></i>${a.mode === "offline" ? "Offline · heuristics" : a.status === "locked" ? "Agent locked" : esc(a.model)}${working ? ` · ${working} job${working > 1 ? "s" : ""}` : ""}`;
}

// Small line icons for the navigation. Every label is also text.
const icon = (d) => `<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
  map: icon('<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 8 8h-8z"/>'),
  inbox: icon('<path d="M4 13l2.5-7h11L20 13v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M4 13h4l1.5 2h5L16 13h4"/>'),
  decisions: icon('<path d="M5 12.5l4 4L19 7"/>'),
  people: icon('<circle cx="9" cy="8" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M16 5.5a3 3 0 0 1 0 5.5M17.5 14.5A5.5 5.5 0 0 1 20.5 19"/>'),
  vault: icon('<path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>'),
  agent: icon('<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>'),
};
const TABS = [
  ["map", "Readiness"],
  ["inbox", "Inbox"],
  ["decisions", "Decisions"],
  ["people", "People"],
  ["vault", "Vault"],
  ["agent", "Agent"],
];
// The nav is built once and updated in place, so its indicator can slide and badges can pop.
function renderNav(s, r) {
  const nav = $("nav");
  if (!nav.dataset.built) {
    nav.innerHTML = `<span class="nav-ind" aria-hidden="true"></span>${TABS.map(([id, label]) => `<a href="#/${id}" data-tab="${id}">${ICONS[id]}<span class="nav-label">${label}</span><b class="badge" hidden></b></a>`).join("")}`;
    nav.dataset.built = "1";
  }
  const counts = {
    inbox: s.requests.filter((q) => q.status === "open" && q.to === s.me.name).length,
    decisions: s.decisions.filter((d) => d.status === "pending").length,
    people: s.notes.filter((n) => n.status === "suggested").length,
    agent: s.agent.status === "locked" ? "!" : 0,
  };
  for (const a of nav.querySelectorAll("a")) {
    const id = a.dataset.tab;
    const on = id === r;
    a.classList.toggle("on", on);
    if (on) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
    const b = a.querySelector(".badge");
    const n = counts[id] || "";
    b.hidden = !n;
    b.classList.toggle("hot", id === "decisions" || id === "agent");
    if (String(n) !== String(ui.badges[id] ?? "")) {
      b.textContent = n;
      if (n && ui.badges[id] !== undefined) {
        b.classList.remove("pop");
        void b.offsetWidth;
        b.classList.add("pop");
      }
    }
    ui.badges[id] = n;
  }
  placeIndicator();
}
function placeIndicator() {
  const nav = $("nav");
  const on = nav.querySelector("a.on");
  const ind = nav.querySelector(".nav-ind");
  if (!on || !ind) return;
  ind.style.width = `${on.offsetWidth}px`;
  ind.style.height = `${on.offsetHeight}px`;
  ind.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
  requestAnimationFrame(() => ind.classList.add("ready"));
}
window.addEventListener("resize", placeIndicator);

// ---------------------------------------------------------------------------------------------
// Drawer: slides in, closes on Escape, scrim click and every route change.

let drawerFor = null;
function renderDrawer(opening) {
  const c = ui.openClause && ui.state?.clauses.find((x) => x.id === ui.openClause);
  const d = $("drawer");
  const open = Boolean(c);
  d.classList.toggle("open", open);
  $("scrim").classList.toggle("open", open);
  d.toggleAttribute("inert", !open);
  if (!c) {
    drawerFor = null;
    return;
  }
  const fresh = opening || drawerFor !== c.id;
  $("drawer-inner").innerHTML = views.clause(c, { fresh });
  if (fresh) {
    d.scrollTop = 0;
    d.querySelector("[data-act=close]")?.focus({ preventScroll: true });
  }
  drawerFor = c.id;
}
function closeDrawer() {
  ui.openClause = null;
  renderDrawer(false);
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
  const lines = rec.segments.map((s) => `<p><span class="mono">${mmss(s.start)}</span> ${esc(s.text)}</p>`);
  if (rec.interim) lines.push(`<p class="muted"><span class="mono">${mmss(rec.interimAt ?? 0)}</span> ${esc(rec.interim)}</p>`);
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
    if (d.act === "open-clause") {
      ui.openClause = d.id;
      return renderDrawer(true);
    } else if (d.act === "close") return closeDrawer();
    else if (d.act === "gesture") return toggleGesture();
    else if (d.act === "filter") {
      ui.filter = ui.filter === d.id ? null : d.id;
      return render();
    } else if (d.act === "goto-group") {
      const el = document.getElementById(`group-${d.id}`);
      if (!el) return;
      el.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" });
      el.classList.remove("flash");
      void el.offsetWidth;
      el.classList.add("flash");
      return;
    } else if (d.act === "decide") {
      await post(`/api/decisions/${d.id}`, { action: d.action });
      toast(`${d.action === "approve" ? "Approved" : "Rejected"} and recorded under ${actor()}.`);
    } else if (d.act === "undo") {
      await post(`/api/decisions/${d.id}/undo`);
      toast("Undone. The decision is waiting for sign-off again.");
    } else if (d.act === "draft") {
      await post(`/api/clauses/${d.id}/draft`);
      toast("Draft requested. It will need a sign-off before it counts.");
    } else if (d.act === "retry") await post(`/api/items/${d.id}/retry`);
    else if (d.act === "assess") {
      // A re-check shows its working state for at least 1.4s, even when offline heuristics answer instantly.
      ui.checkingUntil = Date.now() + 1400;
      render();
      await post("/api/assess");
      setTimeout(() => refresh(true), 1450);
      return;
    } else if (d.act === "demo") {
      const b = t.getBoundingClientRect();
      ui.dropPoint = { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      await post("/api/demo");
    }
    else if (d.act === "reset") {
      if (!confirm("Delete every submission, decision and request of this client? The roster and logins are kept.")) return;
      await post("/api/reset");
      ui.mapSnap = null;
      ui.seenItems.clear();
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
      if (location.hash && location.hash !== "#/map") history.replaceState(null, "", "#/map");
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
    ui.dropPoint = { x: e.clientX, y: e.clientY };
    await upload([...e.dataTransfer.files], zone.dataset.id || null);
  } catch (err) {
    toast(err.message);
  }
  refresh(true);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && ui.openClause && !document.querySelector("dialog[open]")) closeDrawer();
});
$("scrim").addEventListener("click", closeDrawer);
// Remember which vault folders are open, so a re-render does not collapse them.
document.addEventListener("toggle", (e) => e.target.dataset?.dir && ui.dirs.set(e.target.dataset.dir, e.target.open), true);
window.addEventListener("hashchange", () => {
  if ($("viewer").open) $("viewer").close();
  closeDrawer();
  // Route changes cross-fade with the View Transitions API where it exists; the CSS route-in is the fallback.
  if (document.startViewTransition && !reduced() && ui.state) document.startViewTransition(() => refresh(true));
  else refresh(true);
});

// Magnetic navigation: a link leans up to 4px towards the pointer. Pointer devices only.
if (matchMedia("(hover: hover) and (pointer: fine)").matches) {
  $("nav").addEventListener("mousemove", (e) => {
    const a = e.target.closest("a");
    if (!a || reduced()) return;
    const r = a.getBoundingClientRect();
    const k = (v) => Math.max(-4, Math.min(4, v * 8));
    a.style.translate = `${k((e.clientX - r.left) / r.width - 0.5)}px ${k((e.clientY - r.top) / r.height - 0.5)}px`;
  });
  $("nav").addEventListener("mouseout", (e) => e.target.closest("a")?.style.removeProperty("translate"));
}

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

// Demo sign-in as hairline rows, grouped so a visitor finds the client and a worker at once.
function demoLogin(demo) {
  // The server marks who stands for each role a visitor expects to try (admin, client, worker).
  const as = (k, re) => demo.people.filter((p) => (p.as ? p.as === k : re.test(p.role)));
  const admin = as("admin", /consultant/i);
  const owner = as("client", /owner/i);
  const worker = as("worker", /supervisor/i);
  const team = demo.people.filter((p) => !admin.includes(p) && !owner.includes(p) && !worker.includes(p));
  const row = (p, label, what) => `<button class="demo-row" data-act="demo-login" data-id="${esc(p.id)}">
      <span class="demo-role">${label}</span>
      <span class="demo-who"><b>${esc(p.name)}</b><span>${esc(p.role)}${what ? ` · ${what}` : ""}</span></span>
      <span class="demo-go" aria-hidden="true">→</span>
    </button>`;
  return `<div class="demo-head"><span class="label">Live demo · ${esc(demo.client)}</span><h2>Step in as someone at the shop</h2><p class="muted">One click, no password.</p></div>
    <div class="demo-list">
      ${admin.map((p) => row(p, "Admin", "roster, logins, agent settings")).join("")}
      ${owner.map((p) => row(p, "Client", "readiness, sign-offs, roster")).join("")}
      ${worker.map((p) => row(p, "Worker", "questions from the agent")).join("")}
      ${team.map((p) => row(p, "Team", "")).join("")}
    </div>`;
}

function showAuth(info) {
  clearInterval(poll);
  Object.assign(ui, { tenant: null, state: null, openClause: null, viewing: null, newLogin: null, route: null, mapSnap: null, badges: {} });
  ui.seenItems.clear();
  lastJson = "";
  for (const dlg of document.querySelectorAll("dialog[open]")) dlg.close();
  renderDrawer(false);
  $("top").hidden = $("view").hidden = true;
  $("busy").classList.remove("on");
  $("view").innerHTML = "";
  $("auth").hidden = false;
  document.title = "Stasis · Sign in";
  const show = (demo) => {
    $("demo-login").hidden = $("auth-or").hidden = !demo;
    if (demo) $("demo-login").innerHTML = demoLogin(demo);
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
  ui.demo = info.demo;
  clearInterval(poll);
  await refresh(true);
  poll = setInterval(refresh, 1500);
}
start();
