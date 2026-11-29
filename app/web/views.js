// Pure render functions: state in, HTML string out. Every dynamic value goes through esc().
// Colour carries data only: covered = green, partial = amber, gap/overdue = red. The chrome stays monochrome.
import { LABEL, actor, actorName, esc, me, mmss, src, ui, url } from "./app.js";

const when = (iso) => (iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
// Short relative time for cards: "just now", "12m ago", "3h ago", "2d ago", then the date.
const ago = (iso) => {
  if (!iso) return "";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)}h ago`;
  if (m < 14 * 24 * 60) return `${Math.round(m / 1440)}d ago`;
  return new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
};
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "");
const sources = (ids) => (ids?.length ? ids.map(src).join(" ") : "<i>none</i>");
const statusOf = (c) => c.assessment?.status ?? "none";
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const GLYPH = { covered: "✓", partial: "◷", gap: "●", na: "–", none: "○" };
const pill = (st, text) => `<span class="pill ${esc(st)}"><i aria-hidden="true">${GLYPH[st] ?? "●"}</i>${esc(text ?? LABEL[st] ?? st)}</span>`;
const label = (text) => `<span class="label">${text}</span>`;
const empty = (title, text, actions = "") => `<div class="empty">${label("Nothing yet")}<h2>${title}</h2><p class="muted">${text}</p>${actions}</div>`;
const num = (to, from = to, extra = "", suffix = "") => `<span class="num" data-from="${from}" data-to="${to}" ${suffix ? `data-suffix="${suffix}"` : ""} ${extra}>${from}${suffix}</span>`;
const today = () => new Date().toISOString().slice(0, 10); // same clock as the server's overdue check
const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
const STATUSES = ["covered", "partial", "gap", "na"];
const GROUP_SHORT = { 4: "Context", 5: "Leadership", 6: "Planning", 7: "Support", 8: "Operation", 9: "Evaluation", 10: "Improvement" };

// ---------------------------------------------------------------------------------------------
// Readiness

/** What the map remembers between frames, so the next one can animate from it. */
export function snapshot(s) {
  return { assessedAt: s.assessedAt, readiness: { ...s.readiness }, statuses: Object.fromEntries(s.clauses.map((c) => [c.id, statusOf(c)])) };
}

function gaugeTimeline(gauges) {
  const t = today();
  const dates = gauges.flatMap((g) => [g.last_calibrated, g.due]).filter(Boolean);
  if (!dates.length) return "";
  const sorted = [...dates, t].sort();
  // Pad the axis by a month on each side so nothing sits on the edge.
  const start = Date.parse(`${sorted[0]}T00:00:00Z`) - 30 * 86_400_000;
  const end = Date.parse(`${sorted.at(-1)}T00:00:00Z`) + 30 * 86_400_000;
  const pos = (d) => ((Date.parse(`${d}T00:00:00Z`) - start) / (end - start)) * 100;
  const ticks = [];
  for (let m = new Date(start); m.getTime() <= end; m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1))) {
    const first = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth(), 1));
    if (first.getTime() < start || first.getUTCMonth() % 3) continue;
    const at = pos(first.toISOString().slice(0, 10));
    // Keep tick labels inside the track and clear of the "Today" label.
    if (at < 4 || at > 92 || Math.abs(at - pos(t)) < 8) continue;
    ticks.push(`<span class="tl-tick" style="left:${pos(first.toISOString().slice(0, 10)).toFixed(2)}%">${first.toLocaleString("en", { month: "short", timeZone: "UTC" })} ${String(first.getUTCFullYear()).slice(2)}</span>`);
  }
  const rows = gauges
    .map((g, i) => {
      const status = g.overdue ? "gap" : g.due ? "covered" : "partial";
      const left = g.last_calibrated ? pos(g.last_calibrated) : null;
      const due = g.due ? pos(g.due) : null;
      const late = g.overdue ? dayDiff(t, g.due) : 0;
      const ahead = g.due && !g.overdue ? dayDiff(g.due, t) : null;
      const bar = due == null ? "" : left != null ? `<span class="tl-bar ${status}" style="left:${left.toFixed(2)}%;width:${(due - left).toFixed(2)}%"></span>` : `<span class="tl-due ${status}" style="left:${due.toFixed(2)}%"></span>`;
      const over = g.overdue ? `<span class="tl-over" style="left:${due.toFixed(2)}%;width:${(pos(t) - due).toFixed(2)}%"></span>` : "";
      const note = g.overdue ? `<span class="tl-note bad">${late} day${late === 1 ? "" : "s"} overdue</span>` : ahead != null ? `<span class="tl-note">due in ${ahead} days</span>` : `<span class="tl-note">no due date on file</span>`;
      return `<div class="tl-row ${g.overdue ? "overdue" : ""}" style="--i:${i}">
        <span class="mono strong">${esc(g.gauge_id)}</span>
        <span class="tl-type">${esc(g.type || "—")}<span class="muted mono">${esc(g.cert ?? "no cert on file")}</span></span>
        <span>${pill(status, g.overdue ? "Overdue" : g.due ? "In date" : "Unknown")}</span>
        <span class="tl-track">${bar}${over}<span class="tl-today" style="left:${pos(t).toFixed(2)}%"></span>${note}</span>
        <span class="tl-dates mono">${esc(g.last_calibrated ?? "—")} → ${esc(g.due ?? "—")}</span>
        <span class="tl-src">${sources(g.sources)}</span>
      </div>`;
    })
    .join("");
  return `<section class="panel gauges">
      <header class="panel-head">${label("Gauge register · calibration timeline")}<span class="muted small">Built from ${plural(new Set(gauges.flatMap((g) => g.sources)).size, "submission")}; when a gauge appears twice, the later due date wins.</span></header>
      <div class="tl">
        <div class="tl-row tl-axis"><span>Gauge</span><span>Type · cert</span><span>Status</span><span class="tl-track">${ticks.join("")}<span class="tl-today-label" style="left:${pos(t).toFixed(2)}%">Today</span></span><span>Last → due</span><span>Source</span></div>
        ${rows}
      </div>
    </section>`;
}

// ---------------------------------------------------------------------------------------------
// Readiness visuals. Everything is drawn from state; nothing is invented.

const pt = (cx, cy, r, a) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
// One ring segment between radii r0..r1 and angles a0..a1 (radians, 0 at 12 o'clock, clockwise).
function arcPath(cx, cy, r0, r1, a0, a1) {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = pt(cx, cy, r1, a0);
  const [x1, y1] = pt(cx, cy, r1, a1);
  const [x2, y2] = pt(cx, cy, r0, a1);
  const [x3, y3] = pt(cx, cy, r0, a0);
  const f = (n) => n.toFixed(2);
  return `M${f(x0)} ${f(y0)}A${r1} ${r1} 0 ${large} 1 ${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}A${r0} ${r0} 0 ${large} 0 ${f(x3)} ${f(y3)}Z`;
}
const groupScore = (cs) => {
  const n = (k) => cs.filter((c) => statusOf(c) === k).length;
  const scored = n("covered") + n("partial") + n("gap") + n("none");
  return scored ? Math.round(((n("covered") + n("partial") * 0.5) / scored) * 100) : 100;
};
const sourcesOf = (c) => new Set(c.evidence.map((e) => e.item)).size;
const tipFor = (c) => `${c.id} · ${c.title}|${LABEL[statusOf(c)]} · ${plural(sourcesOf(c), "source")}${c.assessment?.adjusted ? " · host rule applied" : ""}`;

/** The centrepiece: inner ring = the seven clause groups, outer ring = all 22 clauses by status. */
function sunburst(s, ctx) {
  const cx = 210, cy = 210;
  const clauses = s.clauses;
  const step = (Math.PI * 2) / clauses.length;
  const gap = 0.012;
  const outer = clauses
    .map((c, i) => {
      const st = statusOf(c);
      const a0 = i * step + gap, a1 = (i + 1) * step - gap;
      const [lx, ly] = pt(cx, cy, 196, (a0 + a1) / 2);
      const changed = ctx.mode && ctx.prev?.statuses[c.id] && ctx.prev.statuses[c.id] !== st;
      return `<g class="sb-c ${st} ${changed ? "changed" : ""}" data-hl data-clause="${esc(c.id)}" data-st="${st}" data-act="open-clause" data-id="${esc(c.id)}" data-tip="${esc(tipFor(c))}" tabindex="0" role="button" aria-label="${esc(`${c.id} ${c.title}: ${LABEL[st]}`)}">
        <path d="${arcPath(cx, cy, 142, 182, a0, a1)}"></path>
        <text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" class="sb-lab">${esc(c.id)}</text>
      </g>`;
    })
    .join("");
  let start = 0;
  const inner = Object.keys(s.groups)
    .map((g) => {
      const cs = clauses.filter((c) => c.group === g);
      const a0 = start * step + gap, a1 = (start + cs.length) * step - gap;
      start += cs.length;
      const [lx, ly] = pt(cx, cy, 118, (a0 + a1) / 2);
      const pct = groupScore(cs);
      return `<g class="sb-g" data-hl data-group="${esc(g)}" data-tip="${esc(`${g} · ${s.groups[g]}|${pct}% ready · ${plural(cs.length, "clause")}`)}">
        <path d="${arcPath(cx, cy, 96, 138, a0, a1)}" style="--p:${pct / 100}"></path>
        <text x="${lx.toFixed(1)}" y="${(ly - 4).toFixed(1)}" class="sb-g-num">${esc(g)}</text>
        <text x="${lx.toFixed(1)}" y="${(ly + 9).toFixed(1)}" class="sb-g-pct">${pct}%</text>
      </g>`;
    })
    .join("");
  const ticks = Array.from({ length: 88 }, (_, i) => {
    const a = (i / 88) * Math.PI * 2;
    const [x1, y1] = pt(cx, cy, 86, a);
    const [x2, y2] = pt(cx, cy, i % 4 ? 89 : 92, a);
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
  }).join("");
  const from = ctx.mode === "enter" ? 0 : ctx.mode === "update" ? ctx.prev.readiness.percent : s.readiness.percent;
  return `<svg class="sunburst" viewBox="0 0 420 420" role="group" aria-label="Clause map: ${s.readiness.covered} covered, ${s.readiness.partial} partial, ${s.readiness.gap} gaps">
      <circle class="sb-halo" cx="${cx}" cy="${cy}" r="205"></circle>
      <g class="sb-ticks">${ticks}</g>
      <g class="sb-inner">${inner}</g>
      <g class="sb-outer">${outer}</g>
      <g class="sb-center">
        <text x="${cx}" y="${cy + 14}" class="sb-pct" data-from="${from}" data-to="${s.readiness.percent}" data-suffix="%">${from}%</text>
        <text x="${cx}" y="${cy + 36}" class="sb-sub">AUDIT READY</text>
      </g>
    </svg>`;
}

/** Evidence flow: every submission on the left, every clause on the right, one band per piece of filed evidence. */
function sankey(s) {
  const W = 500, H = 560, x0 = 158, x1 = W - 52, nodeW = 7, gapL = 7, gapR = 5;
  const clauses = s.clauses;
  const cIndex = new Map(clauses.map((c, i) => [c.id, i]));
  const links = [];
  for (const it of s.items)
    for (const cl of new Set((it.artifact?.evidence ?? []).map((e) => e.clause))) if (cIndex.has(cl)) links.push({ item: it.id, clause: cl });
  if (!links.length) return `<p class="muted small">No evidence has been filed yet.</p>`;
  const items = s.items
    .filter((it) => links.some((l) => l.item === it.id))
    .map((it) => {
      const ls = links.filter((l) => l.item === it.id);
      return { it, n: ls.length, bary: ls.reduce((a, l) => a + cIndex.get(l.clause), 0) / ls.length };
    })
    .sort((a, b) => a.bary - b.bary);
  const inCount = new Map(clauses.map((c) => [c.id, links.filter((l) => l.clause === c.id).length]));
  const zeros = clauses.filter((c) => !inCount.get(c.id)).length;
  const STUB = 6;
  const unitL = (H - gapL * (items.length - 1)) / links.length;
  const unitR = (H - gapR * (clauses.length - 1) - zeros * STUB) / links.length;
  const unit = Math.min(unitL, unitR);
  // Left nodes, centred vertically.
  const usedL = links.length * unit + gapL * (items.length - 1);
  let y = (H - usedL) / 2;
  const left = new Map();
  for (const n of items) {
    left.set(n.it.id, { y, h: n.n * unit, cursor: y, ...n });
    y += n.n * unit + gapL;
  }
  const usedR = links.length * unit + zeros * STUB + gapR * (clauses.length - 1);
  y = (H - usedR) / 2;
  const right = new Map();
  for (const c of clauses) {
    const h = inCount.get(c.id) ? inCount.get(c.id) * unit : STUB;
    right.set(c.id, { y, h, cursor: y, c });
    y += h + gapR;
  }
  // Order bands so they cross as little as possible.
  const order = new Map(items.map((n, i) => [n.it.id, i]));
  links.sort((a, b) => order.get(a.item) - order.get(b.item) || cIndex.get(a.clause) - cIndex.get(b.clause));
  const paths = links
    .map((l) => {
      const L = left.get(l.item);
      const Rn = right.get(l.clause);
      const ya = L.cursor + unit / 2;
      L.cursor += unit;
      return { l, ya, Rn };
    })
    .sort((a, b) => cIndex.get(a.l.clause) - cIndex.get(b.l.clause) || a.ya - b.ya)
    .map(({ l, ya, Rn }) => {
      const yb = Rn.cursor + unit / 2;
      Rn.cursor += unit;
      const st = statusOf(Rn.c);
      const xa = x0 + nodeW, xb = x1, xm = (xa + xb) / 2;
      return `<path class="sk-link ${st}" data-hl data-item="${esc(l.item)}" data-clause="${esc(l.clause)}" data-st="${st}" d="M${xa} ${ya.toFixed(1)}C${xm} ${ya.toFixed(1)} ${xm} ${yb.toFixed(1)} ${xb} ${yb.toFixed(1)}" style="stroke-width:${Math.max(unit - 0.6, 1).toFixed(2)}px"></path>`;
    })
    .join("");
  const short = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
  // File names get a fixed column and up to two lines, so a judge can read which file flows where.
  const wrap = (t, n = 20) => {
    const words = t.split(/\s+/);
    const lines = [""];
    for (const w of words) {
      const cur = lines.at(-1);
      if ((cur ? cur.length + 1 : 0) + w.length <= n) lines[lines.length - 1] = cur ? `${cur} ${w}` : w;
      else if (lines.length < 2) lines.push(w.length > n ? `${w.slice(0, n - 1)}…` : w);
      else {
        lines[1] = short(`${lines[1]} ${w}`, n);
        break;
      }
    }
    return lines.map((l) => (l.length > n ? `${l.slice(0, n - 1)}…` : l));
  };
  const leftList = [...left.values()].map((n) => ({ n, lines: wrap(n.it.artifact?.title ?? n.it.filename) }));
  // Push labels apart top to bottom, then back up if the last one would leave the panel.
  const LINE = 14;
  const ly = leftList.map(({ n, lines }) => n.y + n.h / 2 - ((lines.length - 1) * LINE) / 2 + 4);
  for (let i = 1; i < ly.length; i++) ly[i] = Math.max(ly[i], ly[i - 1] + leftList[i - 1].lines.length * LINE + 3);
  const lastBottom = (i) => ly[i] + (leftList[i].lines.length - 1) * LINE;
  if (lastBottom(ly.length - 1) > H - 4) {
    ly[ly.length - 1] -= lastBottom(ly.length - 1) - (H - 4);
    for (let i = ly.length - 2; i >= 0; i--) ly[i] = Math.min(ly[i], ly[i + 1] - leftList[i].lines.length * LINE - 3);
  }
  const leftNodes = leftList
    .map(({ n, lines }, i) => {
      const mid = n.y + n.h / 2;
      const labelMid = ly[i] - 4 + ((lines.length - 1) * LINE) / 2;
      return `<g class="sk-node item" data-hl data-item="${esc(n.it.id)}" data-tip="${esc(`${n.it.id} · ${n.it.artifact?.title ?? n.it.filename}|${n.it.filename} · from ${n.it.by} · evidence for ${plural(n.n, "clause")}`)}">
        <rect x="${x0}" y="${n.y.toFixed(1)}" width="${nodeW}" height="${Math.max(n.h, 2).toFixed(1)}" rx="2"></rect>
        ${Math.abs(labelMid - mid) > 3 ? `<path class="sk-leader" d="M${x0 - 1} ${mid.toFixed(1)}L${x0 - 6} ${labelMid.toFixed(1)}"></path>` : ""}
        <text x="${x0 - 9}" y="${ly[i].toFixed(1)}" text-anchor="end">${lines.map((l, k) => `<tspan x="${x0 - 9}" dy="${k ? LINE : 0}">${esc(l)}</tspan>`).join("")}</text>
      </g>`;
    })
    .join("");
  // Labels need about 12px each; nudge them apart where small nodes sit close together.
  const labelY = (nodes, minGap = 14) => {
    const ys = nodes.map((n) => n.y + n.h / 2 + 3.5);
    for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + minGap);
    const over = ys.at(-1) - (H - 2);
    if (over > 0) for (let i = ys.length - 1; i >= 0; i--) ys[i] = Math.min(ys[i], (i === ys.length - 1 ? H - 2 : ys[i + 1] - minGap));
    return ys;
  };
  const rY = labelY([...right.values()]);
  const rightNodes = [...right.values()]
    .map((n, i) => {
      const st = statusOf(n.c);
      return `<g class="sk-node clause ${st}" data-hl data-clause="${esc(n.c.id)}" data-st="${st}" data-act="open-clause" data-id="${esc(n.c.id)}" data-tip="${esc(tipFor(n.c))}">
        <rect x="${x1}" y="${n.y.toFixed(1)}" width="${nodeW}" height="${n.h.toFixed(1)}" rx="2"></rect>
        ${Math.abs(rY[i] - (n.y + n.h / 2 + 3.5)) > 2 ? `<path class="sk-leader" d="M${x1 + nodeW + 1} ${(n.y + n.h / 2).toFixed(1)}L${x1 + nodeW + 6} ${(rY[i] - 3.5).toFixed(1)}"></path>` : ""}
        <text x="${x1 + nodeW + 7}" y="${rY[i].toFixed(1)}" class="sk-id">${esc(n.c.id)}</text>
      </g>`;
    })
    .join("");
  return `<svg class="sankey" viewBox="0 0 ${W} ${H}" role="img" aria-label="${links.length} pieces of evidence from ${items.length} submissions mapped to ${clauses.length - zeros} of ${clauses.length} clauses">
      <g class="sk-links">${paths}</g><g>${leftNodes}</g><g>${rightNodes}</g>
    </svg>`;
}

function matrix(s, ctx) {
  let k = 0;
  return Object.keys(s.groups)
    .map((g) => {
      const cs = s.clauses.filter((c) => c.group === g);
      const pct = groupScore(cs);
      return `<section class="mx-col" id="group-${esc(g)}" data-hl data-group="${esc(g)}">
        <header><span class="mx-num">${esc(g)}</span><span class="mx-name">${esc(GROUP_SHORT[g] ?? s.groups[g])}</span><span class="mx-pct">${pct}%</span></header>
        <div class="mx-bar">${STATUSES.map((st) => { const n = cs.filter((c) => statusOf(c) === st).length; return n ? `<span class="${st}" style="flex:${n}"></span>` : ""; }).join("")}</div>
        ${cs
          .map((c) => {
            const st = statusOf(c);
            const n = sourcesOf(c);
            const changed = ctx.mode && ctx.prev?.statuses[c.id] && ctx.prev.statuses[c.id] !== st;
            return `<button class="mx-cell ${st} ${changed ? "changed" : ""}" style="--i:${k++}" data-hl data-clause="${esc(c.id)}" data-st="${st}" data-act="open-clause" data-id="${esc(c.id)}" data-tip="${esc(tipFor(c))}">
              <span class="mx-id">${esc(c.id)}</span><span class="mx-title">${esc(c.title)}</span>
              <span class="pips" aria-label="${plural(n, "source")}">${Array.from({ length: Math.min(n, 6) }, () => "<i></i>").join("")}${n > 6 ? `<b>+${n - 6}</b>` : ""}</span>
            </button>`;
          })
          .join("")}
      </section>`;
    })
    .join("");
}

function map(s, ctx) {
  if (!s.items.length)
    return empty(
      "Nothing has been dumped yet",
      "Stasis starts from whatever the shop already has. Nobody sorts anything.",
      `<p class="actions center"><a class="btn primary" href="#/inbox">Go to the inbox</a> ${s.tenant.demo ? `<button class="btn" data-act="demo">Load the Riverside demo dump</button>` : ""}</p>`,
    );
  const r = s.readiness;
  const prevR = ctx.mode === "enter" ? null : ctx.mode === "update" ? ctx.prev.readiness : r;
  const f = (k) => (prevR ? prevR[k] : 0);
  const overdue = s.gauges.filter((g) => g.overdue);
  const openReq = s.requests.filter((q) => q.status === "open");
  const pending = s.decisions.filter((d) => d.status === "pending");
  const filed = s.items.filter((i) => i.status === "done").length;
  const quotes = s.items.reduce((n, i) => n + (i.artifact?.evidence.length ?? 0), 0);
  const filter = ui.filter;
  const stat = (k, title) => `<button class="stat ${k} ${filter === k ? "on" : ""}" data-act="filter" data-id="${k}" aria-pressed="${filter === k}" data-tip="${esc(`${title}|Click to show only these, click again to clear`)}"><span class="stat-n" data-from="${f(k)}" data-to="${r[k]}">${f(k)}</span><span class="stat-l"><i></i>${title}</span></button>`;
  const people = new Map();
  for (const q of openReq) people.set(q.to, (people.get(q.to) ?? 0) + 1);
  const signers = s.people.filter((p) => p.active && p.canSign).map((p) => p.name);
  const initials = (n) => esc(n.split(" ").map((w) => w[0]).join("").slice(0, 2));
  const glow = ctx.mode === "update" && ctx.prev.readiness.percent !== r.percent ? (r.percent > ctx.prev.readiness.percent ? "glow-up" : "glow-down") : "";

  return `<div class="cmd ${ctx.checking ? "is-checking" : ""} ${filter ? `f-${filter}` : ""} ${glow}" data-mode="${ctx.mode ?? ""}">
    <header class="cmd-head">
      <div class="cmd-title">${label("ISO 9001:2015 · Audit readiness")}<h1>${esc(s.tenant.name)}</h1></div>
      <div class="cmd-actions"><span class="muted small mono">${ctx.checking ? `<span class="pulse">checking 22 clauses…</span>` : `checked ${esc(when(s.assessedAt)) || "never"}`}</span>${ctx.gestureOk ? `<button class="btn icon ${ctx.gesture ? "on" : ""}" data-act="gesture" aria-pressed="${Boolean(ctx.gesture)}" data-tip="${esc("Gesture mode|Spin the clause map with your hand. The camera is processed locally; nothing is uploaded. Esc turns it off.")}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11m0-1.5V4a1.5 1.5 0 0 1 3 0v7m0-5.5a1.5 1.5 0 0 1 3 0V12m0-3a1.5 1.5 0 0 1 3 0v6a7 7 0 0 1-7 7h-1a6 6 0 0 1-5-2.7L4.2 15a1.6 1.6 0 0 1 2.6-1.8L8 14.5"/></svg>${ctx.gesture ? "Gesture on" : "Gesture"}</button>` : ""}<button class="btn" data-act="assess" ${ctx.checking ? "disabled" : ""}>${ctx.checking ? "Checking…" : "Re-check"}</button><a class="btn primary" href="${esc(url("/api/audit-pack.md"))}">Readiness pack ↓</a></div>
    </header>
    <div class="stage">
      <aside class="left-col">
        <section class="stats">
          ${stat("covered", "Covered")}${stat("partial", "Partial")}${stat("gap", "Gaps")}${stat("na", "N/A")}
          <a class="stat neutral" href="#/decisions"><span class="stat-n" data-from="${prevR ? pending.length : 0}" data-to="${pending.length}">${pending.length}</span><span class="stat-l">To sign</span></a>
          <a class="stat neutral" href="#/inbox"><span class="stat-n" data-from="${prevR ? filed : 0}" data-to="${filed}">${filed}</span><span class="stat-l">Files · ${quotes} quotes</span></a>
        </section>
        ${overdue.map((g) => `<button class="alert" data-act="open-clause" data-id="7.1.5"><span class="alert-dot" aria-hidden="true"></span><span class="alert-body"><b class="mono">${esc(g.gauge_id)}</b> ${esc(g.type || "Gauge")} overdue<span class="alert-days">${dayDiff(today(), g.due)} days</span></span><span class="alert-go">7.1.5 →</span></button>`).join("")}
        <section class="panel people">
          <header class="panel-head">${label("Waiting on people")}<span class="mono">${openReq.length + pending.length}</span></header>
          <div class="faces">
            ${pending.length ? `<a class="face" href="#/decisions" data-tip="${esc(`Sign-off|${pending.length} decision${pending.length === 1 ? "" : "s"} for ${signers.join(" or ")}`)}"><span class="avatar">${initials(signers[0] ?? "?")}</span><b class="face-n">${pending.length}</b><span class="face-l">sign</span></a>` : ""}
            ${[...people].map(([name, n]) => `<a class="face" href="#/inbox" data-tip="${esc(`${name}|${n} open question${n === 1 ? "" : "s"} from the agent`)}"><span class="avatar">${initials(name)}</span><b class="face-n">${n}</b><span class="face-l">${esc(name.split(" ")[0])}</span></a>`).join("")}
            ${!pending.length && !people.size ? `<p class="muted small">Nobody is waiting.</p>` : ""}
          </div>
        </section>
      </aside>
      <section class="panel hero-viz">
        <header class="panel-head">${label("Clause map · ISO 9001 clauses 4–10")}<span class="muted small ring-hint">drag to rotate · hover · click a clause</span></header>
        <div class="ring-host" data-ring>
          ${sunburst(s, ctx)}
          <div class="ring-center" aria-hidden="true"><span class="ring-pct" data-from="${ctx.mode === "enter" ? 0 : ctx.mode === "update" ? ctx.prev.readiness.percent : r.percent}" data-to="${r.percent}" data-suffix="%">${r.percent}%</span><span class="ring-sub">AUDIT READY</span></div>
          <span class="fig tl">FIG. 01 — CLAUSE MAP · SCALE 1:1</span><span class="fig tr">ISO 9001:2015 · CL. 4–10</span>
          <span class="fig bl">${r.covered} COVERED · ${r.partial} PARTIAL · ${r.gap} GAP</span><span class="fig br">HEIGHT = SOURCES FILED</span>
        </div>
      </section>
      <section class="panel flow-viz">
        <header class="panel-head">${label("Evidence flow")}<span class="muted small">${s.items.length} files → ${s.clauses.filter((c) => c.evidence.length).length}/${s.clauses.length} clauses</span></header>
        ${sankey(s)}
      </section>
    </div>
    <section class="panel mx">
      <header class="panel-head">${label("Plan · Do · Check · Act")}<span class="muted small">every clause, grouped as the standard is</span></header>
      <div class="mx-grid">${matrix(s, ctx)}</div>
    </section>
    ${gaugeTimeline(s.gauges)}
  </div>`;
}

// ---------------------------------------------------------------------------------------------
// Clause drawer

// A quote as one span per word, so the evidence scan can light it up word by word when the drawer opens.
const words = (text, start) =>
  String(text)
    .split(/(\s+)/)
    .map((w, i) => (i % 2 ? w : `<span class="w" style="--w:${start + i / 2}">${esc(w)}</span>`))
    .join("");
function clause(c, opts = {}) {
  let wi = 0;
  const a = c.assessment;
  const st = statusOf(c);
  const drafting = ui.state.jobs.some((j) => j.type === "draft" && j.clause === c.id && (j.status === "queued" || j.status === "running"));
  const sec = (title, inner) => (inner ? `<section class="dsec">${label(title)}${inner}</section>` : "");
  const strong = c.evidence.filter((e) => e.strength === "strong").length;
  const weak = c.evidence.length - strong;
  const strength = c.evidence.length
    ? `<div class="strength" title="${strong} strong, ${weak} weak">${c.evidence.map((e) => `<span class="${e.strength === "strong" ? "covered" : "partial"}"></span>`).join("")}</div><p class="muted small">${strong} strong · ${weak} weak</p>`
    : "";
  return `<div class="${opts.fresh ? "fresh" : ""}" style="--wn:${Math.max(1, c.evidence.reduce((n, e) => n + e.quote.split(/\s+/).length, 0))}">
    ${opts.fresh && c.evidence.length ? `<div class="scanband" aria-hidden="true"></div>` : ""}
    <header class="drawer-head"><div class="drawer-id"><span class="mono strong">${esc(c.id)}</span> ${st === "none" ? "" : pill(st)}</div><button class="btn ghost sm" data-act="close" aria-label="Close">Close <kbd>Esc</kbd></button></header>
    <h2 class="drawer-title">${esc(c.title)}</h2>
    <p class="drawer-plain">${esc(c.plain)}</p>
    <p class="expects">${label("An auditor expects")} ${esc(c.expects)} <span class="tag">${esc({ maintain: "procedure", retain: "record", both: "procedure + records" }[c.docType] ?? c.docType)}</span></p>
    ${a ? sec("Assessment", `<p>${esc(a.rationale)}</p>${a.adjusted ? `<p class="rule">${label("Host rule applied")}${esc(a.adjusted)}</p>` : ""}`) : `<p class="muted">Not assessed yet.</p>`}
    ${sec(
      `Evidence · ${c.evidence.length}`,
      strength +
        c.evidence
          .map((e, i) => `<article class="ev" style="--i:${i}"><p class="ev-meta"><span class="idchip">${src(e.item, e.at)}</span><span class="ev-file">${esc(e.filename)}</span><span class="muted small">${esc(e.type)} · ${esc(e.strength)} · ${esc(e.by)}</span></p><blockquote class="scanq">${words(e.quote, wi)}</blockquote><p class="verified mono" style="--w:${(wi += e.quote.split(/\s+/).length)}">✓ quote verified word for word against ${esc(e.item)}</p><p class="muted small">${esc(e.why)}</p></article>`)
          .join(""),
    )}
    ${sec("Missing", a?.missing.length ? `<ul class="plain">${a.missing.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` : "")}
    ${sec("To close it", a?.tasks.length ? `<ul class="plain">${a.tasks.map((t) => `<li><b>${esc(t.title)}</b> <span class="tag">${esc(t.who)}</span><br><span class="muted">${esc(t.how)}</span></li>`).join("")}</ul>` : "")}
    ${sec("Staff requests", c.requests.map((q) => `<p><span class="mono muted">${esc(q.id)}</span> to ${esc(q.to)} ${pill(q.status === "open" ? "partial" : q.status === "answered" ? "covered" : "na", q.status)}<br>${esc(q.question)}${q.recallNote ? `<br><span class="muted">Withdrawn because: ${esc(q.recallNote)}</span>` : ""}</p>`).join(""))}
    ${sec(
      "Documents",
      c.documents.map((d) => `<details class="doc"><summary><span class="mono muted">${esc(d.id)}</span> ${esc(d.title)} ${pill(d.status === "approved" ? "covered" : "partial", d.status === "approved" ? "Controlled" : "Draft, unsigned")}</summary><pre>${esc(d.body)}</pre><p class="muted small">Sources: ${sources(d.sources)} · drafted by ${esc(d.generatedBy)}${d.approvedBy ? ` · approved by ${esc(d.approvedBy)}` : ""}</p></details>`).join(""),
    )}
    <footer class="drawer-foot">
      <button class="btn primary" data-act="draft" data-id="${esc(c.id)}" ${drafting ? "disabled" : ""}>${drafting ? "Drafting…" : "Draft a document for this clause"}</button>
      <span class="muted small">A draft only counts after a named person approves it.</span>
    </footer>
  </div>`;
}

// ---------------------------------------------------------------------------------------------
// Inbox

function requestCard(r, mine) {
  const open = r.status === "open";
  return `<article class="req ${esc(r.status)} ${open && mine ? "mine" : ""}">
    <header><span class="mono muted">${esc(r.id)}</span><span class="tag">Clause ${esc(r.clause)}</span><span class="muted small">to ${esc(r.to)} · ${esc(when(r.createdAt))}</span>${open ? "" : pill(r.status === "answered" ? "covered" : "na", r.status === "recalled" ? "recalled by the agent" : r.status)}</header>
    <h3>${esc(r.question)}</h3>
    <p class="muted small">Why Stasis is asking: ${esc(r.why)}</p>
    ${r.whyThem ? `<p class="muted small">Why ${mine ? "you" : esc(r.to)}: ${esc(r.whyThem)}</p>` : ""}
    ${r.dismissNote ? `<p class="muted small">Declined: ${esc(r.dismissNote)}</p>` : ""}
    ${r.recallNote ? `<p class="muted small">Withdrawn because: ${esc(r.recallNote)}</p>` : ""}
    ${
      open && mine
        ? `<div class="drop answer" data-id="${esc(r.id)}">
             <textarea data-keep="answer-${esc(r.id)}" rows="2" placeholder="Answer in a sentence, hold to talk, drop a photo or file here, or record a video. No formatting needed."></textarea>
             <footer class="actions"><button class="btn primary" data-act="answer" data-id="${esc(r.id)}">Send answer</button>
             <button class="btn ptt" data-ptt="${esc(r.id)}" title="Press and hold, talk, let go to send">Hold to talk</button>
             <button class="btn" data-act="record" data-id="${esc(r.id)}">Record a video</button>
             <button class="btn" data-act="pick" data-id="${esc(r.id)}">Attach a file</button>
             <button class="btn ghost" data-act="dismiss-open" data-id="${esc(r.id)}">Not me / can't answer</button></footer>
           </div>
           ${
             ui.declining === r.id
               ? `<div class="decline"><textarea data-keep="decline-${esc(r.id)}" rows="2" placeholder="Optional: who would know instead, or why this can't be answered."></textarea>
                  <footer class="actions"><button class="btn" data-act="dismiss" data-id="${esc(r.id)}">Decline this request</button><button class="btn ghost" data-act="dismiss-cancel">Cancel</button></footer></div>`
               : ""
           }`
        : r.answerItems.length
          ? `<p class="muted small">Answered in ${sources(r.answerItems)}</p>`
          : ""
    }
  </article>`;
}

function inbox(s, ctx) {
  const who = actorName();
  const mine = s.requests.filter((r) => r.status === "open" && r.to === who);
  const others = s.requests.filter((r) => !(r.status === "open" && r.to === who));
  const items = [...s.items].reverse();
  let fresh = 0;
  return `<header class="page-head">${label("Inbox")}<h1>Dump anything. Nobody sorts.</h1></header>
  <div class="cols">
    <section class="stack">
      ${mine.length ? `<div class="panel asking has"><header class="panel-head">${label(`Stasis is asking ${esc(who)}`)}<span class="mono">${mine.length} open</span></header>${mine.map((r) => requestCard(r, true)).join("")}</div>` : ""}
      <div class="drop big">
        <div class="drop-art" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5"/><path d="M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg></div>
        <h2>Drop files here</h2>
        <p class="muted">Photos, videos, emails, spreadsheets, scanned travelers, half-written procedures. As they are. Or walk the floor and talk.</p>
        <p class="actions center"><button class="btn primary" data-act="record">Record a video</button> <button class="btn" data-act="pick">Choose files</button> ${s.items.length || !s.tenant.demo ? "" : `<button class="btn" data-act="demo">Load the Riverside demo dump</button>`}</p>
      </div>
      <div class="panel">
        <header class="panel-head">${label("Or just say it")}</header>
        <textarea data-keep="note" rows="3" placeholder="e.g. We check first parts on every setup but nobody writes it down except on the traveler."></textarea>
        <p class="actions"><button class="btn" data-act="note">Add note as ${esc(who)}</button> <button class="btn ptt" data-ptt="" title="Press and hold, talk, let go to send">Hold to talk</button></p>
      </div>
      ${mine.length ? "" : `<div class="panel asking"><header class="panel-head">${label(`Stasis is asking ${esc(who)}`)}<span class="mono muted">0 open</span></header><p class="muted small">Nothing right now. When the agent finds a gap only you can close, the question shows up here.</p></div>`}
      ${others.length ? `<details class="panel"><summary>${label(`Other requests · ${others.length}`)}</summary>${others.map((r) => requestCard(r, false)).join("")}</details>` : ""}
    </section>
    <section class="panel subs">
      <header class="panel-head">${label("Submissions")}<span class="mono muted">${s.items.length}</span></header>
      ${
        items.length
          ? `<ul class="items">${items
              .map((i) => {
                const isNew = ctx.mode === "enter" || !ctx.seenItems?.has(i.id);
                const k = isNew ? fresh++ : 0;
                return `<li class="${esc(i.status)} ${isNew ? "new" : ""} k-${esc(i.kind)}" style="--i:${Math.min(k, 16)}" ${i.artifact ? `data-tip="${esc(`${i.artifact.title}|${i.artifact.summary}`)}"` : ""}>
                <span class="file-glyph" aria-hidden="true">${esc((i.filename.split(".").pop() || "txt").slice(0, 4).toUpperCase())}</span>
                <div class="item-head"><span class="idchip">${src(i.id)}</span><b>${esc(i.artifact?.title ?? i.filename)}</b>${i.requestId ? `<span class="tag">answers ${esc(i.requestId)}</span>` : ""}</div>
                <div class="item-meta" title="${esc(`${i.by} · ${when(i.at)}`)}"><span>${esc(i.by)}</span><span>${esc(ago(i.at))}</span>${i.pages ? `<span>${i.pages} page${i.pages === 1 ? "" : "s"} read</span>` : ""}${i.media && i.kind !== "image" ? `<span>${mmss(i.media.duration)}${i.media.transcript.length ? " · transcript" : ""}${i.media.looks.length ? ` · looked ${i.media.looks.length}×` : ""}</span>` : ""}</div>
                <div class="item-file muted small" title="${esc(i.filename)}">${esc(i.filename)}</div>
                ${i.artifact ? `<div class="sum">${esc(i.artifact.summary)}</div><div class="chips">${[...new Set(i.artifact.evidence.map((e) => e.clause))].map((c, j) => `<span class="chip" style="--j:${j}">${esc(c)}</span>`).join("")}${i.artifact.flags.map((f) => `<span class="chip flag ${esc(f.severity)}" title="${esc(f.text)}">flag ${esc(f.clause)}</span>`).join("")}</div>` : ""}
                ${i.status === "error" ? `<div class="err small">${esc(i.error)} <button class="btn sm" data-act="retry" data-id="${esc(i.id)}">Retry</button></div>` : i.status !== "done" ? `<div class="muted small working">${esc(i.status)}…</div>` : ""}
              </li>`;
              })
              .join("")}</ul>`
          : `<p class="muted small">Nothing yet.</p>`
      }
    </section>
  </div>`;
}

// ---------------------------------------------------------------------------------------------
// Decisions

function decisionCard(d, i) {
  const open = d.status === "pending";
  return `<article class="panel decision ${esc(d.status)}" style="--i:${i}">
    <header><span class="idchip">${esc(d.id)}</span><span class="tag">Clause ${esc(d.clause)}</span>${open ? pill("partial", "Awaiting sign-off") : pill(d.status === "approved" ? "covered" : "gap", d.status)}</header>
    <h3>${esc(d.title)}</h3>
    <p class="body">${esc(d.body)}</p>
    <p class="muted small">Based on ${sources(d.sources)}</p>
    ${
      open
        ? me().canSign
          ? `<footer class="actions"><button class="btn primary" data-act="decide" data-id="${esc(d.id)}" data-action="approve">Approve as ${esc(actorName())}</button>
           <button class="btn" data-act="decide" data-id="${esc(d.id)}" data-action="reject">Reject</button></footer>`
          : `<p class="muted small">Waiting for someone with signing rights.</p>`
        : `<footer class="actions"><span class="muted small grow">${esc(d.status === "approved" ? "Approved" : "Rejected")} by ${esc(d.decidedBy)} · ${esc(when(d.decidedAt))}</span>
           ${me().canSign ? `<button class="btn sm" data-act="undo" data-id="${esc(d.id)}">Undo</button>` : ""}</footer>`
    }
    ${(d.history?.length ?? 0) > 1 ? `<details class="history"><summary class="muted small">History (${d.history.length})</summary><ul class="plain">${d.history.map((h) => `<li>${esc(h.action)} by ${esc(h.by)} · ${esc(when(h.at))}</li>`).join("")}</ul></details>` : ""}
  </article>`;
}

function decisions(s) {
  const pending = s.decisions.filter((d) => d.status === "pending");
  const done = s.decisions.filter((d) => d.status !== "pending").reverse();
  const head = `<header class="page-head">${label("Decisions")}<h1>Only a person signs.</h1><p class="muted">${me().canSign ? `Signing as <b>${esc(actor())}</b>.` : `Signed in as <b>${esc(actor())}</b>, who does not have signing rights.`} The agent can propose; it has no way to approve or reject. Every decision is recorded against the person who made it and can be undone by someone with signing rights.</p></header>`;
  if (!s.decisions.length) return head + empty("No decisions waiting", "When the agent needs a human to own something (a document, a scope exclusion, an overdue gauge), it lands here.");
  return `${head}
    <section class="block">${label(`Awaiting sign-off · ${pending.length}`)}<div class="cards">${pending.map(decisionCard).join("") || `<p class="muted">All caught up.</p>`}</div></section>
    ${done.length ? `<section class="block decided">${label(`Decided · ${done.length}`)}<div class="cards">${done.map(decisionCard).join("")}</div></section>` : ""}`;
}

// ---------------------------------------------------------------------------------------------
// Vault

function treeHtml(nodes, depth = 0) {
  return `<ul>${nodes
    .map((n) =>
      n.dir
        ? `<li><details data-dir="${esc(n.path)}" ${(ui.dirs.get(n.path) ?? depth < 1) ? "open" : ""}><summary><span class="folder">${esc(n.name)}</span><span class="count mono">${(n.children ?? []).length}</span></summary>${treeHtml(n.children ?? [], depth + 1)}</details></li>`
        : `<li><button class="file ${ui.vaultPath === n.path ? "on" : ""}" data-act="vault-open" data-path="${esc(n.path)}">${esc(n.name)}</button></li>`,
    )
    .join("")}</ul>`;
}

function vault() {
  const t = ui.vaultTree ?? [];
  const head = `<header class="page-head">${label("Vault")}<h1>The folder an auditor would want.</h1><p class="muted">Generated from the dump after every job and decision. It can be deleted and rebuilt at any time; the raw submissions are the source of truth.</p></header>`;
  if (!t.length) return head + empty("The vault is empty", "Once something is dumped, Stasis generates one folder per clause, controlled documents, registers, and every raw submission. Nobody files anything by hand.");
  const p = ui.vaultPath;
  const file = p ? url(`/api/vault/file?path=${encodeURIComponent(p)}`) : "";
  const preview = !p
    ? `<p class="muted small">Pick a file. Start with README.md for the index.</p>`
    : `<header class="preview-head"><div><b>${esc(p.split("/").pop())}</b><span class="muted small mono">${esc(p.split("/").slice(0, -1).join(" / ") || "vault root")}</span></div><a class="btn sm" href="${esc(file)}" target="_blank" rel="noopener">Open raw</a></header>` +
      (ui.vaultText != null ? `<pre>${esc(ui.vaultText)}</pre>` : /\.(png|jpe?g|gif|webp)$/i.test(p) ? `<img src="${esc(file)}" alt="">` : `<p class="muted small">No inline preview for this file type.</p>`);
  return `${head}<div class="vault"><nav class="panel tree" data-scroll="tree">${treeHtml(t)}</nav><section class="panel preview" data-scroll="preview">${preview}</section></div>`;
}

// ---------------------------------------------------------------------------------------------
// Agent

function agent(s, ctx) {
  const a = s.agent;
  const p = a.policy;
  const reg = a.registry;
  const short = (t) => esc(t.replace(/^stasis_/, ""));
  const blocked = s.audit.filter((e) => e.kind === "refused" || e.kind === "denied").length;
  const rules = s.audit.filter((e) => e.kind === "rule").length;
  const calls = s.audit.filter((e) => e.kind === "call").length;
  const signed = s.decisions.filter((d) => d.status !== "pending").length;
  const working = s.busy.jobs.length;
  // The five restriction layers, outermost first, each with a count from the live policy or log.
  const layers = [
    { n: 1, name: "Composition", stat: `${p.removedCapabilities.length} capability groups removed`, tip: p.removedCapabilities.join(" · ") },
    { n: 2, name: "Guard", stat: `${p.allowedTools.length} tools allowlisted`, tip: p.allowedTools.map((t) => t.replace(/^stasis_/, "")).join(" · ") },
    { n: 3, name: "Host API", stat: `${blocked} refused · ${calls} calls`, tip: "Loopback + token, job-scoped tools, schema checks, verbatim quote checks, per-job limits" },
    { n: 4, name: "Hard rules", stat: `${rules} rule events`, tip: "No evidence = gap · leadership clauses need a signed document · overdue gauge holds 7.1.5" },
    { n: 5, name: "People sign", stat: `${signed} decided by a person`, tip: p.neverAvailable.slice(0, 3).join(" · ") },
  ];
  const ring = layers
    .map((l, i) => {
      const inset = i * 26;
      return `<g class="layer" style="--i:${i}" data-tip="${esc(`Layer ${l.n} · ${l.name}|${l.tip}`)}">
        <rect x="${10 + inset}" y="${10 + inset}" width="${400 - inset * 2}" height="${300 - inset * 2}" rx="${22 - i * 2}"></rect>
        <text x="${24 + inset}" y="${28 + inset}" class="layer-n">${l.n} · ${esc(l.name.toUpperCase())}</text>
      </g>`;
    })
    .join("");
  // How long each job took, from its real start and end times. Bars share one square-root scale so
  // a 5 ms intake and a 3 minute model run are both visible.
  const jobs = s.jobs.filter((j) => j.startedAt).slice().reverse();
  const dur = (j) => Math.max(0, Date.parse(j.endedAt ?? new Date().toISOString()) - Date.parse(j.startedAt));
  const maxD = Math.max(1, ...jobs.map(dur));
  const fmt = (ms) => (ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);
  const bars = jobs
    .map((j, i) => {
      const ms = dur(j);
      const w = Math.max(Math.sqrt(ms / maxD) * 100, 1.5);
      return `<div class="jt-row ${esc(j.status)}" style="--i:${i}"><span class="mono">${esc(j.id)}</span><span class="jt-type">${esc(j.type)}</span><span class="jt-track"><span class="jt-bar ${esc(j.type)}" style="width:${w.toFixed(2)}%" data-tip="${esc(`${j.id} · ${j.type}|${j.status} · ${fmt(ms)} · ${j.calls} calls · ${j.refused} refused · started ${clock(j.startedAt)}`)}"></span><span class="jt-ms mono">${fmt(ms)}</span></span><span class="mono muted">${j.calls}/${j.refused}</span></div>`;
    })
    .join("");
  const seenAt = ctx.seenAudit;
  const firstSeen = seenAt ? s.audit.findIndex((e) => `${e.at}|${e.detail}` === seenAt) : -1;
  return `<section class="agent-hero ${working ? "live" : ""}">
      <div class="hero-state">${label("Agent")}<span class="state ${esc(a.status)}"><i aria-hidden="true"></i>${esc(working ? "working" : a.status)}</span><span class="muted small">${a.mode === "dsh" ? `${esc(a.model)} · DeepSeek Harness` : "offline keyword heuristics"}${reg ? ` · registry verified (${reg.registered.length} tools)` : ""}</span></div>
      <div class="hero-stats">
        <span><b data-from="0" data-to="${s.jobs.length}">${s.jobs.length}</b>${label("Jobs")}</span>
        <span><b data-from="0" data-to="${calls}">${calls}</b>${label("Tool calls")}</span>
        <span class="${blocked ? "bad" : ""}"><b data-from="0" data-to="${blocked}">${blocked}</b>${label("Blocked")}</span>
      </div>
      <div class="hero-actions">${me().isAdmin ? `<button class="btn danger" data-act="reset">Reset all data</button>` : ""}</div>
    </section>
    <div class="agent-grid">
      <section class="panel layers-panel"><header class="panel-head">${label("Five layers between the model and your data")}<span class="muted small">hover a layer</span></header>
        <svg class="layers" viewBox="0 0 420 320" role="img" aria-label="Five restriction layers">${ring}
          <g class="core"><circle cx="210" cy="172" r="26"></circle><text x="210" y="176" text-anchor="middle">MODEL</text></g>
        </svg>
        <ol class="layer-legend">${layers.map((l) => `<li data-tip="${esc(`Layer ${l.n} · ${l.name}|${l.tip}`)}"><span class="mono">${l.n}</span><b>${esc(l.name)}</b><span class="muted">${esc(l.stat)}</span></li>`).join("")}</ol>
        <div class="toolbelt">${Object.entries(p.jobs).map(([job, tools]) => `<div><span class="mono strong">${esc(job)}</span>${tools.map((t) => `<span class="tool">${short(t)}</span>`).join("")}</div>`).join("")}</div>
      </section>
      <section class="panel"><header class="panel-head">${label("Jobs · duration")}<span class="muted small mono">calls/refused</span></header>
        ${jobs.length ? `<div class="jt">${bars}</div>` : `<p class="muted small">No jobs yet.</p>`}
        <header class="panel-head audit-head">${label("Audit stream")}<span class="muted small">every call, refusal and rule</span></header>
        ${
          s.audit.length
            ? `<ul class="log" data-scroll="log">${s.audit.map((e, i) => `<li class="k-${esc(e.kind)} ${seenAt && (firstSeen === -1 || i < firstSeen) ? "new" : ""}" style="--i:${Math.min(i, 12)}"><span class="muted">${esc(clock(e.at))}</span><span class="kind k-${esc(e.kind)}">${esc(e.kind)}</span>${e.job ? `<span class="muted">${esc(e.job)}</span>` : "<span></span>"}<span>${e.tool ? `<b>${short(e.tool)}</b> ` : ""}${esc(e.detail)}</span></li>`).join("")}</ul>`
            : `<p class="muted small">Nothing logged yet.</p>`
        }
      </section>
    </div>`;
}

// ---------------------------------------------------------------------------------------------
// People

function personForm(p) {
  const id = p?.id ?? "new";
  const v = (x) => esc(x ?? "");
  return `<article class="panel person editing">
    <header class="panel-head">${label(p ? `Edit ${esc(p.name)}` : "Add a person")}</header>
    <div class="form two">
      <label>Name<input data-keep="p-${esc(id)}-name" value="${v(p?.name)}" placeholder="First and last name"></label>
      <label>Role<input data-keep="p-${esc(id)}-role" value="${v(p?.role)}" placeholder="e.g. Supervisor"></label>
      <label class="wide">What they actually do<textarea data-keep="p-${esc(id)}-does" rows="3" placeholder="Day to day, in plain words: what they run, decide, check or keep.">${v(p?.does)}</textarea></label>
      <label class="wide">Best source for <span class="muted">one per line</span><textarea data-keep="p-${esc(id)}-knows" rows="4" placeholder="e.g. calibration certificates">${v(p?.knows.join("\n"))}</textarea></label>
      <label class="wide">How to reach them<input data-keep="p-${esc(id)}-reach" value="${v(p?.reach)}" placeholder="e.g. On the floor with a phone; photos are easiest"></label>
      <label class="wide check"><input type="checkbox" data-keep="p-${esc(id)}-sign" ${p?.canSign ? "checked" : ""}> May approve, reject and undo decisions</label>
    </div>
    <footer class="actions"><button class="btn primary" data-act="person-save" data-id="${esc(id)}">Save profile</button>
      <button class="btn" data-act="person-cancel">Cancel</button>
      ${p?.active ? `<button class="btn ghost" data-act="person-save" data-id="${esc(id)}" data-active="false">Remove from roster</button>` : ""}</footer>
  </article>`;
}

// Administrators give people their logins. A new password is shown once, here, and never again.
function loginRow(p) {
  const fresh = ui.newLogin?.id === p.id ? ui.newLogin : null;
  if (fresh)
    return `<div class="note login"><p>Login for <b>${esc(fresh.email)}</b>. Temporary password, shown once:</p><pre>${esc(fresh.password)}</pre>
      <p class="muted small">Pass it on in person. They can change it from their name in the sidebar.</p><footer class="actions"><button class="btn sm" data-act="login-seen">Done</button></footer></div>`;
  return `<div class="login-row"><input type="email" data-keep="login-${esc(p.id)}" value="${esc(p.login ?? "")}" placeholder="Email to sign in with" aria-label="Login email for ${esc(p.name)}">
    <button class="btn sm" data-act="person-login" data-id="${esc(p.id)}">${p.login ? "Reset password" : "Create login"}</button></div>`;
}

function people(s) {
  const card = (p, i) => {
    if (ui.editPerson === p.id) return personForm(p);
    const notes = s.notes.filter((n) => n.person === p.id && n.status !== "rejected");
    return `<article class="panel person ${p.active ? "" : "inactive"}" style="--i:${i}">
      <header class="person-head"><span class="who-mark lg" aria-hidden="true">${esc(p.name.split(" ").map((w) => w[0]).join("").slice(0, 2))}</span><div class="grow"><h3>${esc(p.name)}</h3><span class="muted small">${esc(p.role)} · <span class="mono">${esc(p.id)}</span></span></div>
        <span class="person-tags">${p.canSign ? `<span class="tag">signs</span>` : ""}${p.active ? "" : pill("na", "not on roster")}${me().isAdmin ? `<button class="btn sm" data-act="person-edit" data-id="${esc(p.id)}">Edit</button>` : ""}</span></header>
      <p>${p.does ? esc(p.does) : `<span class="err">No description yet. Until someone writes what ${esc(p.name.split(" ")[0])} actually does, the agent can only guess when to ask them.</span>`}</p>
      ${p.knows.length ? `${label("Best source for")}<p class="knows">${p.knows.map((k) => `<span class="chip">${esc(k)}</span>`).join("")}</p>` : ""}
      ${p.reach ? `<p class="muted small">Reach: ${esc(p.reach)}</p>` : ""}
      ${notes
        .map(
          (n) => `<div class="note ${esc(n.status)}"><p>${n.status === "suggested" ? pill("partial", "Suggested by the agent") : pill("covered", "Learned")} ${esc(n.note)}</p>
          <blockquote>${esc(n.quote)}</blockquote><p class="muted small">from ${src(n.source)}</p>
          ${n.status === "suggested" ? `<footer class="actions"><button class="btn sm primary" data-act="note-decide" data-id="${esc(n.id)}" data-action="accept">Add to profile</button> <button class="btn sm" data-act="note-decide" data-id="${esc(n.id)}" data-action="reject">Not true</button></footer>` : ""}</div>`,
        )
        .join("")}
      <p class="person-stats mono"><span><b>${p.open}</b> open</span><span><b>${p.answered}</b> answered</span><span><b>${p.submitted}</b> submitted</span></p>
      ${me().isAdmin && p.active ? loginRow(p) : ""}
    </article>`;
  };
  return `<header class="page-head">${label("People")}<h1>Who knows what.</h1><p class="muted">The agent decides who to ask by reading these profiles. A job title is not enough: write what each person actually does and what they are the best source for. Only people edit profiles; the agent can suggest a note, and someone here accepts or rejects it.</p>
      ${ui.editPerson === "new" || !me().isAdmin ? "" : `<p class="actions"><button class="btn primary" data-act="person-edit" data-id="new">Add a person</button></p>`}</header>
    <div class="cards">${ui.editPerson === "new" ? personForm(null) : ""}${s.people.map(card).join("")}</div>`;
}

// ---------------------------------------------------------------------------------------------
// One recording, photo or voice note: the file itself, what was said, what the agent asked to see, and what it filed.

function viewer(it) {
  const m = it.media ?? { duration: 0, transcript: [], looks: [], transcriptSource: "none" };
  const raw = esc(url(`/api/items/${it.id}/raw`));
  const at = (t) => (it.kind === "image" ? "" : `<button class="link mono" data-act="seek" data-at="${esc(t)}">${mmss(t)}</button> `);
  const player = it.kind === "video" ? `<video src="${raw}" poster="${esc(url(`/api/items/${it.id}/frame?at=1`))}" controls playsinline preload="metadata"></video>` : it.kind === "audio" ? `<audio src="${raw}" controls preload="metadata"></audio>` : `<img src="${raw}" alt="">`;
  const sec = (title, inner) => `<section>${label(title)}${inner}</section>`;
  return `<header class="drawer-head"><div><span class="idchip">${esc(it.id)}</span> <b>${esc(it.artifact?.title ?? it.filename)}</b></div><button class="btn ghost sm" data-act="viewer-close">Close</button></header>
    <p class="muted small">${esc(it.filename)} · ${esc(it.by)} · ${esc(when(it.at))}${it.kind === "image" ? "" : ` · ${mmss(m.duration)}`}${it.status === "done" ? "" : ` · ${esc(it.status)}`}</p>
    <div class="viewer">
      <div class="stage">${player}${it.artifact ? `<p>${esc(it.artifact.summary)}</p>` : ""}</div>
      <div class="side" data-scroll="viewer-side">
        ${it.kind === "image" ? "" : sec(`Transcript${m.transcriptSource === "recorder" ? " · live captions" : m.transcriptSource === "stt" ? " · speech-to-text" : ""}`, m.transcript.length ? m.transcript.map((s) => `<p>${at(s.start)}${esc(s.text)}</p>`).join("") : `<p class="muted small">No transcript. ${ui.state.routes.stt ? "" : "No speech-to-text route is configured, and the recorder sent no captions."}</p>`)}
        ${sec(
          `What the agent looked at · ${m.looks.length}`,
          m.looks.length
            ? m.looks.map((l) => `<div class="look">${it.kind === "video" ? `<img loading="lazy" src="${esc(url(`/api/items/${it.id}/frame?at=${l.at}`))}" alt="">` : ""}<div><p class="muted small">${at(l.at)}asked: ${esc(l.question)}</p><p>${esc(l.text)}</p></div></div>`).join("")
            : `<p class="muted small">${ui.state.routes.vision ? "Nothing yet. The agent asks about specific moments while it files the recording." : "No vision model is configured, so the agent works from the transcript only."}</p>`,
        )}
        ${it.artifact?.evidence.length ? sec(`Filed as evidence · ${it.artifact.evidence.length}`, it.artifact.evidence.map((e) => `<div class="ev"><p class="ev-meta">${e.at != null ? at(e.at) : ""}<span class="tag">${esc(e.clause)}</span><span class="muted small">${esc(e.type)} · ${esc(e.strength)}</span></p><blockquote class="scanq">${words(e.quote, wi)}</blockquote><p class="verified mono" style="--w:${(wi += e.quote.split(/\s+/).length)}">✓ quote verified word for word against ${esc(e.item)}</p><p class="muted small">${esc(e.why)}</p></div>`).join("")) : ""}
      </div>
    </div>`;
}

export const views = { map, inbox, decisions, people, vault, agent, clause, viewer };
