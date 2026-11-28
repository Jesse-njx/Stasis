// Pure render functions: state in, HTML string out. Every dynamic value goes through esc().
import { LABEL, actor, actorName, esc, me, mmss, src, ui, url } from "./app.js";

const when = (iso) => (iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "");
const sources = (ids) => (ids?.length ? ids.map(src).join(" ") : "<i>none</i>");
const statusOf = (c) => c.assessment?.status ?? "none";
const pill = (st) => `<span class="pill ${esc(st)}">${esc(LABEL[st] ?? st)}</span>`;
const empty = (title, text, actions = "") => `<div class="empty"><h2>${title}</h2><p>${text}</p>${actions}</div>`;

function decisionCard(d) {
  const open = d.status === "pending";
  return `<article class="card decision ${esc(d.status)}">
    <header><span class="idchip">${esc(d.id)}</span><span class="pill clause">Clause ${esc(d.clause)}</span>${open ? "" : `<span class="pill ${d.status === "approved" ? "covered" : "gap"}">${esc(d.status)}</span>`}</header>
    <h3>${esc(d.title)}</h3>
    <p class="body">${esc(d.body)}</p>
    <p class="meta">Based on ${sources(d.sources)}</p>
    ${
      open
        ? me().canSign
          ? `<footer><button class="btn primary" data-act="decide" data-id="${esc(d.id)}" data-action="approve">Approve as ${esc(actorName())}</button>
           <button class="btn ghost-line" data-act="decide" data-id="${esc(d.id)}" data-action="reject">Reject</button></footer>`
          : `<p class="meta">Waiting for someone with signing rights.</p>`
        : `<footer><span class="meta">${esc(d.status === "approved" ? "Approved" : "Rejected")} by ${esc(d.decidedBy)} · ${esc(when(d.decidedAt))}</span>
           ${me().canSign ? `<button class="btn small" data-act="undo" data-id="${esc(d.id)}">Undo</button>` : ""}</footer>`
    }
    ${(d.history?.length ?? 0) > 1 ? `<details class="history"><summary>History (${d.history.length})</summary><ul>${d.history.map((h) => `<li>${esc(h.action)} by ${esc(h.by)} · ${esc(when(h.at))}</li>`).join("")}</ul></details>` : ""}
  </article>`;
}

function requestCard(r, mine) {
  const open = r.status === "open";
  return `<article class="card request ${esc(r.status)}">
    <header><span class="id">${esc(r.id)}</span><span class="chip">Clause ${esc(r.clause)}</span><span class="meta">to ${esc(r.to)} · ${esc(when(r.createdAt))}</span>${open ? "" : `<span class="pill ${r.status === "answered" ? "covered" : "na"}">${esc(r.status === "recalled" ? "recalled by the agent" : r.status)}</span>`}</header>
    <h3>${esc(r.question)}</h3>
    <p class="meta">Why Stasis is asking: ${esc(r.why)}</p>
    ${r.whyThem ? `<p class="meta">Why ${mine ? "you" : esc(r.to)}: ${esc(r.whyThem)}</p>` : ""}
    ${r.dismissNote ? `<p class="meta">Declined: ${esc(r.dismissNote)}</p>` : ""}
    ${r.recallNote ? `<p class="meta">Withdrawn because: ${esc(r.recallNote)}</p>` : ""}
    ${
      open && mine
        ? `<div class="drop answer" data-id="${esc(r.id)}">
             <textarea data-keep="answer-${esc(r.id)}" rows="2" placeholder="Answer in a sentence, drop a photo or file here, or record a video. No formatting needed."></textarea>
             <footer><button class="btn primary" data-act="answer" data-id="${esc(r.id)}">Send answer</button>
             <button class="btn" data-act="record" data-id="${esc(r.id)}">Record a video</button>
             <button class="btn" data-act="pick" data-id="${esc(r.id)}">Attach a file</button>
             <button class="btn ghost" data-act="dismiss-open" data-id="${esc(r.id)}">Not me / can't answer</button></footer>
           </div>
           ${
             ui.declining === r.id
               ? `<div class="decline"><textarea data-keep="decline-${esc(r.id)}" rows="2" placeholder="Optional: who would know instead, or why this can't be answered."></textarea>
                  <footer><button class="btn" data-act="dismiss" data-id="${esc(r.id)}">Decline this request</button><button class="btn ghost" data-act="dismiss-cancel">Cancel</button></footer></div>`
               : ""
           }`
        : r.answerItems.length
          ? `<p class="meta">Answered in ${sources(r.answerItems)}</p>`
          : ""
    }
  </article>`;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const RANK = { gap: 0, none: 0, partial: 1, covered: 2, na: 3 };

// Donut of clause statuses, proportional to the same counts as the legend.
function ring(r) {
  const total = r.covered + r.partial + r.gap + r.na || 1;
  const R = 38;
  const C = 2 * Math.PI * R;
  let off = 0;
  const arcs = ["covered", "partial", "gap", "na"]
    .filter((k) => r[k])
    .map((k) => {
      const len = (r[k] / total) * C;
      const out = `<circle class="arc ${k}" r="${R}" cx="46" cy="46" stroke-dasharray="${Math.max(len - 1.5, 0.1).toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}"></circle>`;
      off += len;
      return out;
    })
    .join("");
  return `<svg class="ring" viewBox="0 0 92 92" role="img" aria-label="Audit readiness ${r.percent} percent"><circle class="track" r="${R}" cx="46" cy="46"></circle><g transform="rotate(-90 46 46)">${arcs}</g><text x="46" y="52" class="ring-pct">${r.percent}%</text></svg>`;
}

function tile(c) {
  const st = statusOf(c);
  const n = new Set(c.evidence.map((e) => e.item)).size;
  const asks = c.requests.filter((q) => q.status === "open").length;
  return `<button class="tile ${st}" data-act="open-clause" data-id="${esc(c.id)}">
    <span class="num">${esc(c.id)}</span><span class="title">${esc(c.title)}</span>
    <span class="foot"><span class="st">${st === "none" ? "Not assessed" : esc(LABEL[st])}</span> · ${plural(n, "source")}${asks ? ` · ${asks} asked` : ""}${c.assessment?.adjusted ? ` · <span class="ruled">rule applied</span>` : ""}</span>
  </button>`;
}

function map(s) {
  if (!s.items.length)
    return empty(
      "Nothing has been dumped yet",
      "Stasis starts from whatever the shop already has: photos of travelers, emails, spreadsheets, texts, half-finished procedures. Nobody sorts anything.",
      `<p><a class="btn primary" href="#/inbox">Go to the inbox</a> ${s.tenant.demo ? `<button class="btn" data-act="demo">Load the Riverside demo dump</button>` : ""}</p>`,
    );
  const r = s.readiness;
  const total = r.covered + r.partial + r.gap + r.na || 1;
  const bar = ["covered", "partial", "gap", "na"].map((k) => `<span class="${k}" style="width:${(r[k] / total) * 100}%"></span>`).join("");
  const overdue = s.gauges.filter((g) => g.overdue);
  const openReq = s.requests.filter((q) => q.status === "open");
  const pending = s.decisions.filter((d) => d.status === "pending");
  const kpi = (label, n, href, tone = "") => `<a class="kpi ${tone}" ${href ? `href="${href}"` : ""}><span class="kpi-value">${n}</span><span class="kpi-label">${label}</span></a>`;

  const groups = Object.entries(s.groups)
    .map(([g, title]) => {
      const cs = s.clauses.filter((c) => c.group === g);
      const count = (k) => cs.filter((c) => statusOf(c) === k).length;
      const parts = [["covered", "covered"], ["partial", "partial"], ["gap", "gap"], ["na", "N/A"]].filter(([k]) => count(k)).map(([k, w]) => `${count(k)} ${w}`);
      return `<section class="group">
        <header class="group-head"><h3><b>${esc(g)}</b> ${esc(title)}</h3><span class="group-count">${parts.join(" · ") || "not assessed"}</span>
          <span class="group-bar" title="${count("covered")} of ${cs.length} covered"><span style="width:${(count("covered") / (cs.length || 1)) * 100}%"></span></span></header>
        <div class="tiles">${cs.map(tile).join("")}</div></section>`;
    })
    .join("");

  const worst = [...s.clauses]
    .filter((c) => RANK[statusOf(c)] <= 1)
    .sort((a, b) => RANK[statusOf(a)] - RANK[statusOf(b)])
    .slice(0, 5);
  const signers = s.people.filter((p) => p.active && p.canSign).map((p) => p.name);
  const waiting = [
    ...openReq.map((q) => ({ href: "#/inbox", tag: "Request", text: q.question, who: q.to })),
    ...pending.map((d) => ({ href: "#/decisions", tag: "Sign-off", text: d.title, who: signers.join(" or ") || "someone with signing rights" })),
  ].slice(0, 3);

  const rail = `<aside class="rail">
      <section class="card rail-card"><h2>Top gaps to close</h2>
        ${
          worst.length
            ? `<ul class="rank">${worst
                .map((c) => {
                  const n = new Set(c.evidence.map((e) => e.item)).size;
                  return `<li><button data-act="open-clause" data-id="${esc(c.id)}"><i class="dot ${statusOf(c)}"></i><span class="num">${esc(c.id)}</span><span class="rank-title">${esc(c.title)}</span><span class="rank-n">${plural(n, "source")}</span></button></li>`;
                })
                .join("")}</ul>`
            : `<p class="meta">No gaps or partial clauses.</p>`
        }</section>
      <section class="card rail-card"><h2>Needs a person <span class="meta">${openReq.length + pending.length}</span></h2>
        ${
          waiting.length
            ? `<ul class="waiting">${waiting.map((w) => `<li><a href="${w.href}"><span class="chip">${w.tag}</span><span class="w-text">${esc(w.text)}</span><span class="meta">Waiting on ${esc(w.who)}</span></a></li>`).join("")}</ul>`
            : `<p class="meta">Nothing is waiting on anyone.</p>`
        }</section>
    </aside>`;

  const gauges = s.gauges.length
    ? `<section class="card gauges"><header class="card-head"><h2>Gauge register</h2><span class="meta">Built from ${plural(new Set(s.gauges.flatMap((g) => g.sources)).size, "submission")}; the later due date wins when a gauge appears twice.</span></header>
        <div class="table-wrap"><table><thead><tr><th>Gauge</th><th>Type</th><th>Last calibrated</th><th>Due</th><th>Cert</th><th>Status</th><th>Sources</th></tr></thead><tbody>
        ${s.gauges
          .map(
            (g) => `<tr class="${g.overdue ? "bad" : ""}"><td class="mono"><b>${esc(g.gauge_id)}</b></td><td>${esc(g.type)}</td><td class="num-cell">${esc(g.last_calibrated ?? "unknown")}</td><td class="num-cell">${esc(g.due ?? "unknown")}</td><td class="mono">${esc(g.cert ?? "none on file")}</td>
              <td>${g.overdue ? `<span class="pill gap">Overdue</span>` : g.due ? `<span class="pill covered">In date</span>` : `<span class="pill partial">Unknown</span>`}</td><td>${sources(g.sources)}</td></tr>`,
          )
          .join("")}
        </tbody></table></div></section>`
    : "";

  return `<section class="band">
      ${ring(r)}
      <div class="band-main">
        <div class="band-title"><h2>Audit readiness</h2><span class="meta">ISO 9001:2015 · ${esc(s.tenant.name)}</span></div>
        <div class="bar">${bar}</div>
        <p class="legend"><span class="dot covered"></span>${r.covered} covered <span class="dot partial"></span>${r.partial} partial <span class="dot gap"></span>${r.gap} gaps <span class="dot na"></span>${r.na} not applicable</p>
        <p class="meta">${plural(s.items.length, "submission")} · last checked ${esc(when(s.assessedAt)) || "never"}${s.busy.jobs.length ? ` · <span class="pulse">agent working</span>` : ""}${s.assessError ? ` · <span class="err">${esc(s.assessError)}</span>` : ""}</p>
      </div>
      <div class="kpis">
        ${kpi("Open requests", openReq.length, "#/inbox", openReq.length ? "warn" : "")}
        ${kpi("Awaiting sign-off", pending.length, "#/decisions", pending.length ? "warn" : "")}
        ${kpi("Overdue items", overdue.length, "", overdue.length ? "bad" : "")}
        ${kpi("Submissions", s.items.length, "#/inbox")}
      </div>
      <div class="band-actions"><button class="btn" data-act="assess">Re-check now</button><a class="btn primary" href="${esc(url("/api/audit-pack.md"))}">Download readiness pack</a></div>
    </section>
    ${
      overdue.length
        ? `<button class="alert alert-link" data-act="open-clause" data-id="7.1.5"><span class="alert-icon" aria-hidden="true">!</span><span>Overdue calibration: ${overdue.map((g) => `<b>${esc(g.gauge_id)}</b> (due ${esc(g.due)})`).join(", ")}. Parts measured with an overdue gauge are a likely audit finding.</span><span class="alert-go">Open 7.1.5 <span aria-hidden="true">→</span></span></button>`
        : ""
    }
    <div class="ready-grid"><div class="ready-main">${groups}</div>${rail}</div>
    ${gauges}`;
}

function clause(c) {
  const a = c.assessment;
  const st = statusOf(c);
  const drafting = ui.state.jobs.some((j) => j.type === "draft" && j.clause === c.id && (j.status === "queued" || j.status === "running"));
  const sec = (title, inner) => (inner ? `<section class="dsec"><h4>${title}</h4>${inner}</section>` : "");
  return `<header class="drawer-head"><div class="drawer-id"><span class="num">${esc(c.id)}</span> ${st === "none" ? "" : pill(st)}</div><button class="btn ghost" data-act="close" aria-label="Close">Close</button></header>
    <h2 class="drawer-title">${esc(c.title)}</h2>
    <p class="drawer-plain">${esc(c.plain)}</p>
    <p class="expects"><b>An auditor expects:</b> ${esc(c.expects)} <span class="chip">${esc({ maintain: "kept current (procedure)", retain: "kept as proof (record)", both: "procedure and records" }[c.docType] ?? c.docType)}</span></p>
    ${a ? sec("Assessment", `<p>${esc(a.rationale)}</p>${a.adjusted ? `<p class="rule">Host rule applied: ${esc(a.adjusted)}</p>` : ""}`) : `<p class="meta">Not assessed yet.</p>`}
    ${sec(
      `Evidence <span class="meta">${c.evidence.length}</span>`,
      c.evidence
        .map((e) => `<article class="ev"><p class="ev-meta"><span class="idchip">${src(e.item, e.at)}</span> <span class="ev-file">${esc(e.filename)}</span> <span class="meta">${esc(e.type)} · ${esc(e.strength)} · from ${esc(e.by)}</span></p><blockquote>${esc(e.quote)}</blockquote><p class="meta">${esc(e.why)}</p></article>`)
        .join(""),
    )}
    ${sec("Missing", a?.missing.length ? `<ul>${a.missing.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` : "")}
    ${sec("To close it", a?.tasks.length ? `<ul>${a.tasks.map((t) => `<li><b>${esc(t.title)}</b> <span class="chip">${esc(t.who)}</span><br>${esc(t.how)}</li>`).join("")}</ul>` : "")}
    ${sec("Staff requests", c.requests.map((q) => `<p><span class="id">${esc(q.id)}</span> to ${esc(q.to)} <span class="pill ${q.status === "open" ? "partial" : q.status === "answered" ? "covered" : "na"}">${esc(q.status)}</span><br>${esc(q.question)}${q.recallNote ? `<br><span class="meta">Withdrawn because: ${esc(q.recallNote)}</span>` : ""}</p>`).join(""))}
    ${sec(
      "Documents",
      c.documents.map((d) => `<details class="doc"><summary><span class="id">${esc(d.id)}</span> ${esc(d.title)} ${pill(d.status === "approved" ? "covered" : "partial").replace(/>(Covered|Partial)</, `>${d.status === "approved" ? "Controlled" : "Draft, unsigned"}<`)}</summary><pre>${esc(d.body)}</pre><p class="meta">Sources: ${sources(d.sources)} · drafted by ${esc(d.generatedBy)}${d.approvedBy ? ` · approved by ${esc(d.approvedBy)}` : ""}</p></details>`).join(""),
    )}
    <footer class="drawer-foot">
      <button class="btn primary" data-act="draft" data-id="${esc(c.id)}" ${drafting ? "disabled" : ""}>${drafting ? "Drafting…" : "Draft a document for this clause"}</button>
      <span class="meta">A draft only counts after a named person approves it.</span>
    </footer>`;
}

function inbox(s) {
  const me = actorName();
  const mine = s.requests.filter((r) => r.status === "open" && r.to === me);
  const others = s.requests.filter((r) => !(r.status === "open" && r.to === me));
  const items = [...s.items].reverse();
  return `<div class="cols">
    <section>
      <div class="drop big">
        <h2>Dump anything</h2>
        <p>Photos, videos, emails, spreadsheets, scanned travelers, half-written procedures. Drop them here as they are, or walk the floor with your phone and talk.</p>
        <p><button class="btn primary" data-act="record">Record a video</button> <button class="btn" data-act="pick">Choose files</button> ${s.items.length || !s.tenant.demo ? "" : `<button class="btn" data-act="demo">Load the Riverside demo dump</button>`}</p>
      </div>
      <div class="panel">
        <h2>Or just say it</h2>
        <textarea data-keep="note" rows="3" placeholder="e.g. We check first parts on every setup but nobody writes it down except on the traveler."></textarea>
        <p><button class="btn" data-act="note">Add note as ${esc(me)}</button></p>
      </div>
      <div class="panel asking ${mine.length ? "has" : ""}">
        <h2>Stasis is asking ${esc(me)} <span class="meta">${mine.length} open</span></h2>
        ${mine.length ? mine.map((r) => requestCard(r, true)).join("") : `<p class="meta">Nothing right now. When the agent finds a gap only you can close, the question shows up here.</p>`}
      </div>
      ${others.length ? `<details class="panel"><summary>Other requests (${others.length})</summary>${others.map((r) => requestCard(r, false)).join("")}</details>` : ""}
    </section>
    <section class="panel">
      <h2>Submissions <span class="meta">${s.items.length}</span></h2>
      ${
        items.length
          ? `<ul class="items">${items
              .map(
                (i) => `<li class="${esc(i.status)}">
                <div class="item-head"><span class="idchip">${src(i.id)}</span> <b>${esc(i.artifact?.title ?? i.filename)}</b>${i.requestId ? ` <span class="chip">answers ${esc(i.requestId)}</span>` : ""}</div>
                <div class="meta">${esc(i.filename)} · ${esc(i.by)} · ${esc(when(i.at))}${i.media && i.kind !== "image" ? ` · ${mmss(i.media.duration)}${i.media.transcript.length ? " · transcript" : ""}${i.media.looks.length ? ` · agent looked ${i.media.looks.length}×` : ""}` : ""}</div>
                ${i.artifact ? `<div class="sum">${esc(i.artifact.summary)}</div><div class="meta chips">${[...new Set(i.artifact.evidence.map((e) => e.clause))].map((c) => `<span class="chip">${esc(c)}</span>`).join(" ")}${i.artifact.flags.map((f) => ` <span class="chip flag ${esc(f.severity)}" title="${esc(f.text)}">flag ${esc(f.clause)}</span>`).join("")}</div>` : ""}
                ${i.status === "error" ? `<div class="err">${esc(i.error)} <button class="btn small" data-act="retry" data-id="${esc(i.id)}">Retry</button></div>` : i.status !== "done" ? `<div class="meta working">${esc(i.status)}…</div>` : ""}
              </li>`,
              )
              .join("")}</ul>`
          : `<p class="meta">Nothing yet.</p>`
      }
    </section>
  </div>`;
}

function decisions(s) {
  const pending = s.decisions.filter((d) => d.status === "pending");
  const done = s.decisions.filter((d) => d.status !== "pending").reverse();
  if (!s.decisions.length) return empty("No decisions waiting", "When the agent needs a human to own something (a document, a scope exclusion, an overdue gauge), it lands here. The agent can propose; only a person can approve.");
  return `<p class="notice">${me().canSign ? `Signing as <b>${esc(actor())}</b>.` : `You are signed in as <b>${esc(actor())}</b>, who does not have signing rights.`} The agent has no way to approve or reject anything here; each decision is recorded against the person who made it, and can be undone by someone with signing rights.</p>
    <section><h2>Awaiting sign-off <span class="meta">${pending.length}</span></h2><div class="cards">${pending.map(decisionCard).join("") || `<p class="meta">All caught up.</p>`}</div></section>
    ${done.length ? `<section><h2>Decided <span class="meta">${done.length}</span></h2><div class="cards">${done.map(decisionCard).join("")}</div></section>` : ""}`;
}

function treeHtml(nodes, depth = 0) {
  return `<ul>${nodes
    .map((n) =>
      n.dir
        ? `<li><details data-dir="${esc(n.path)}" ${(ui.dirs.get(n.path) ?? depth < 1) ? "open" : ""}><summary><span class="folder">${esc(n.name)}</span><span class="count">${(n.children ?? []).length}</span></summary>${treeHtml(n.children ?? [], depth + 1)}</details></li>`
        : `<li><button class="file ${ui.vaultPath === n.path ? "on" : ""}" data-act="vault-open" data-path="${esc(n.path)}">${esc(n.name)}</button></li>`,
    )
    .join("")}</ul>`;
}

function vault() {
  const t = ui.vaultTree ?? [];
  if (!t.length) return empty("The vault is empty", "Once something is dumped, Stasis generates an auditor-ready folder tree here: one folder per clause, controlled documents, registers, and every raw submission. Nobody files anything by hand.");
  const p = ui.vaultPath;
  const file = p ? url(`/api/vault/file?path=${encodeURIComponent(p)}`) : "";
  const preview = !p
    ? `<p class="meta">Pick a file. Start with README.md for the index.</p>`
    : `<header><div><b>${esc(p.split("/").pop())}</b><span class="meta">${esc(p.split("/").slice(0, -1).join(" / ") || "vault root")}</span></div> <a class="btn small" href="${esc(file)}" target="_blank" rel="noopener">Open raw</a></header>` +
      (ui.vaultText != null ? `<pre>${esc(ui.vaultText)}</pre>` : /\.(png|jpe?g|gif|webp)$/i.test(p) ? `<img src="${esc(file)}" alt="">` : `<p class="meta">No inline preview for this file type.</p>`);
  return `<p class="lede">Generated from the dump after every job and decision. It can be deleted and rebuilt at any time; the raw submissions are the source of truth.</p>
    <div class="vault"><nav class="tree" data-scroll="tree">${treeHtml(t)}</nav><section class="preview" data-scroll="preview">${preview}</section></div>`;
}

function agent(s) {
  const a = s.agent;
  const p = a.policy;
  const reg = a.registry;
  const list = (xs) => `<ul>${xs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
  const short = (t) => esc(t.replace(/^stasis_/, ""));
  const blocked = s.audit.filter((e) => e.kind === "refused" || e.kind === "denied").length;
  return `<section class="summary">
      <div class="score"><span class="state ${esc(a.status)}">${esc(a.status)}</span><span class="meta">${a.mode === "dsh" ? `${esc(a.model)} inside DeepSeek Harness` : "no model configured; keyword heuristics"}</span></div>
      <div class="summary-main"><p>${esc(p.summary)}</p>${a.error ? `<p class="err">${esc(a.error)}</p>` : ""}
        <p class="meta">${reg ? `Tool registry audited: ${reg.registered.length} tools registered, ${reg.unexpected.length} unexpected.${reg.unexpected.length ? ` <span class="err">${esc(reg.unexpected.join(", "))}</span>` : ""}` : "Tool registry is audited each time the harness starts; the host refuses to run jobs if anything unexpected is registered."} · ${blocked} blocked action${blocked === 1 ? "" : "s"} in the recent log</p></div>
      <div class="summary-actions">${me().isAdmin ? `<button class="btn danger" data-act="reset">Reset all data</button>` : ""}</div>
    </section>
    <div class="grid3">
      <section class="panel"><h2>What it can do</h2>
        ${Object.entries(p.jobs).map(([job, tools]) => `<p><b>${esc(job)}</b><br>${tools.map((t) => `<span class="chip ok">${short(t)}</span>`).join(" ")}</p>`).join("")}
        <p class="meta">Recordings: the agent never receives a file. It reads the transcript and asks what is visible at moments it picks (${s.routes.vision ? `answered by ${esc(s.routes.vision)}` : "no vision model configured, so it works from transcripts only"}; speech-to-text ${s.routes.stt ? esc(s.routes.stt) : "comes from the recorder's live captions"}).</p>
        <p class="meta">A tool only works while a job of that type is running. Limits per job: ${esc(p.limits.callsPerJob)} calls, ${esc(p.limits.requestsPerJob)} staff requests, ${esc(p.limits.decisionsPerJob)} proposals; at most ${esc(p.limits.openRequestsPerPerson)} open requests per person.</p></section>
      <section class="panel"><h2>Removed from the harness</h2>${list(p.removedCapabilities)}</section>
      <section class="panel"><h2>Never available to the agent</h2>${list(p.neverAvailable)}</section>
    </div>
    <div class="cols">
      <section class="panel"><h2>Jobs</h2>
        ${
          s.jobs.length
            ? `<div class="table-wrap"><table><thead><tr><th>Job</th><th>Type</th><th>Status</th><th>Calls</th><th>Refused</th><th>Scope</th><th>Started</th></tr></thead><tbody>${s.jobs
                .map((j) => `<tr class="${j.status === "error" ? "bad" : ""}"><td>${esc(j.id)}</td><td>${esc(j.type)}</td><td><span class="pill ${{ done: "covered", error: "gap", running: "partial" }[j.status] ?? "na"}">${esc(j.status)}</span>${j.error ? `<div class="err">${esc(j.error)}</div>` : ""}${j.note ? `<div class="meta">${esc(j.note)}</div>` : ""}</td><td>${esc(j.calls)}</td><td>${esc(j.refused)}</td><td>${esc(j.clause ?? (j.items.length ? `${j.items.length} item${j.items.length === 1 ? "" : "s"}` : "all"))}</td><td>${esc(clock(j.startedAt))}</td></tr>`)
                .join("")}</tbody></table></div>`
            : `<p class="meta">No jobs yet.</p>`
        }</section>
      <section class="panel"><h2>Audit log <span class="meta">every tool call, refusal and rule</span></h2>
        ${
          s.audit.length
            ? `<ul class="log" data-scroll="log">${s.audit.map((e) => `<li class="${esc(e.kind)}"><span class="meta">${esc(clock(e.at))}</span> <span class="chip ${esc(e.kind)}">${esc(e.kind)}</span> ${e.job ? `<span class="id">${esc(e.job)}</span> ` : ""}${e.tool ? `<b>${short(e.tool)}</b> ` : ""}${esc(e.detail)}</li>`).join("")}</ul>`
            : `<p class="meta">Nothing logged yet.</p>`
        }</section>
    </div>`;
}

function personForm(p) {
  const id = p?.id ?? "new";
  const v = (x) => esc(x ?? "");
  return `<article class="card person editing">
    <h3>${p ? `Edit ${esc(p.name)}` : "Add a person"}</h3>
    <div class="form">
      <label>Name<input data-keep="p-${esc(id)}-name" value="${v(p?.name)}" placeholder="First and last name"></label>
      <label>Role<input data-keep="p-${esc(id)}-role" value="${v(p?.role)}" placeholder="e.g. Supervisor"></label>
      <label class="wide">What they actually do<textarea data-keep="p-${esc(id)}-does" rows="3" placeholder="Day to day, in plain words: what they run, decide, check or keep.">${v(p?.does)}</textarea></label>
      <label class="wide">Best source for <span class="meta">one per line</span><textarea data-keep="p-${esc(id)}-knows" rows="4" placeholder="e.g. calibration certificates">${v(p?.knows.join("\n"))}</textarea></label>
      <label class="wide">How to reach them<input data-keep="p-${esc(id)}-reach" value="${v(p?.reach)}" placeholder="e.g. On the floor with a phone; photos are easiest"></label>
      <label class="wide check"><input type="checkbox" data-keep="p-${esc(id)}-sign" ${p?.canSign ? "checked" : ""}> May approve, reject and undo decisions</label>
    </div>
    <footer><button class="btn primary" data-act="person-save" data-id="${esc(id)}">Save profile</button>
      <button class="btn" data-act="person-cancel">Cancel</button>
      ${p?.active ? `<button class="btn ghost" data-act="person-save" data-id="${esc(id)}" data-active="false">Remove from roster</button>` : ""}</footer>
  </article>`;
}

// Administrators give people their logins. A new password is shown once, here, and never again.
function loginRow(p) {
  const fresh = ui.newLogin?.id === p.id ? ui.newLogin : null;
  if (fresh)
    return `<div class="note login"><p>Login for <b>${esc(fresh.email)}</b>. Temporary password, shown once:</p><pre>${esc(fresh.password)}</pre>
      <p class="meta">Pass it on in person. They can change it from their name in the top bar.</p><footer><button class="btn small" data-act="login-seen">Done</button></footer></div>`;
  return `<div class="login-row"><input type="email" data-keep="login-${esc(p.id)}" value="${esc(p.login ?? "")}" placeholder="Email to sign in with" aria-label="Login email for ${esc(p.name)}">
    <button class="btn small" data-act="person-login" data-id="${esc(p.id)}">${p.login ? "Reset password" : "Create login"}</button></div>`;
}

// One recording, photo or voice note: the file itself, what was said, what the agent asked to see, and what it filed.
function viewer(it) {
  const m = it.media ?? { duration: 0, transcript: [], looks: [], transcriptSource: "none" };
  const raw = esc(url(`/api/items/${it.id}/raw`));
  const at = (t) => (it.kind === "image" ? "" : `<button class="link id" data-act="seek" data-at="${esc(t)}">${mmss(t)}</button> `);
  const player = it.kind === "video" ? `<video src="${raw}" poster="${esc(url(`/api/items/${it.id}/frame?at=1`))}" controls playsinline preload="metadata"></video>` : it.kind === "audio" ? `<audio src="${raw}" controls preload="metadata"></audio>` : `<img src="${raw}" alt="">`;
  const sec = (title, inner) => `<section><h4>${title}</h4>${inner}</section>`;
  return `<header class="drawer-head"><div><span class="id">${esc(it.id)}</span> <b>${esc(it.artifact?.title ?? it.filename)}</b></div><button class="btn ghost" data-act="viewer-close">Close</button></header>
    <p class="meta">${esc(it.filename)} · ${esc(it.by)} · ${esc(when(it.at))}${it.kind === "image" ? "" : ` · ${mmss(m.duration)}`}${it.status === "done" ? "" : ` · ${esc(it.status)}`}</p>
    <div class="viewer">
      <div class="stage">${player}${it.artifact ? `<p>${esc(it.artifact.summary)}</p>` : ""}</div>
      <div class="side" data-scroll="viewer-side">
        ${it.kind === "image" ? "" : sec(`Transcript <span class="meta">${m.transcriptSource === "recorder" ? "live captions from the recorder" : m.transcriptSource === "stt" ? "speech-to-text" : ""}</span>`, m.transcript.length ? m.transcript.map((s) => `<p>${at(s.start)}${esc(s.text)}</p>`).join("") : `<p class="meta">No transcript. ${ui.state.routes.stt ? "" : "No speech-to-text route is configured, and the recorder sent no captions."}</p>`)}
        ${sec(
          `What the agent looked at <span class="meta">${m.looks.length}</span>`,
          m.looks.length
            ? m.looks.map((l) => `<div class="look">${it.kind === "video" ? `<img loading="lazy" src="${esc(url(`/api/items/${it.id}/frame?at=${l.at}`))}" alt="">` : ""}<div><p class="meta">${at(l.at)}asked: ${esc(l.question)}</p><p>${esc(l.text)}</p></div></div>`).join("")
            : `<p class="meta">${ui.state.routes.vision ? "Nothing yet. The agent asks about specific moments while it files the recording." : "No vision model is configured, so the agent works from the transcript only."}</p>`,
        )}
        ${it.artifact?.evidence.length ? sec(`Filed as evidence <span class="meta">${it.artifact.evidence.length}</span>`, it.artifact.evidence.map((e) => `<div class="ev"><p class="meta">${e.at != null ? at(e.at) : ""}<span class="chip">${esc(e.clause)}</span> ${esc(e.type)} · ${esc(e.strength)}</p><blockquote>${esc(e.quote)}</blockquote><p>${esc(e.why)}</p></div>`).join("")) : ""}
      </div>
    </div>`;
}

function people(s) {
  const card = (p) => {
    if (ui.editPerson === p.id) return personForm(p);
    const notes = s.notes.filter((n) => n.person === p.id && n.status !== "rejected");
    return `<article class="card person ${p.active ? "" : "dismissed"}">
      <header><span class="id">${esc(p.id)}</span><h3>${esc(p.name)}</h3><span class="chip">${esc(p.role)}</span>${p.canSign ? `<span class="chip ok">signs</span>` : ""}${p.active ? "" : `<span class="pill na">not on roster</span>`}
        ${me().isAdmin ? `<button class="btn small" data-act="person-edit" data-id="${esc(p.id)}">Edit</button>` : ""}</header>
      <p>${p.does ? esc(p.does) : `<span class="err">No description yet. Until someone writes what ${esc(p.name.split(" ")[0])} actually does, the agent can only guess when to ask them.</span>`}</p>
      ${p.knows.length ? `<p class="meta">Best source for</p><p>${p.knows.map((k) => `<span class="chip ok">${esc(k)}</span>`).join(" ")}</p>` : ""}
      ${p.reach ? `<p class="meta">Reach: ${esc(p.reach)}</p>` : ""}
      ${notes
        .map(
          (n) => `<div class="note ${esc(n.status)}"><p>${n.status === "suggested" ? `<span class="pill partial">Suggested by the agent</span> ` : `<span class="pill covered">Learned</span> `}${esc(n.note)}</p>
          <blockquote>${esc(n.quote)}</blockquote><p class="meta">from ${src(n.source)}</p>
          ${n.status === "suggested" ? `<footer><button class="btn small primary" data-act="note-decide" data-id="${esc(n.id)}" data-action="accept">Add to profile</button> <button class="btn small" data-act="note-decide" data-id="${esc(n.id)}" data-action="reject">Not true</button></footer>` : ""}</div>`,
        )
        .join("")}
      <p class="meta">${p.open} open request${p.open === 1 ? "" : "s"} · ${p.answered} answered · ${p.submitted} submission${p.submitted === 1 ? "" : "s"}</p>
      ${me().isAdmin && p.active ? loginRow(p) : ""}
    </article>`;
  };
  return `<p class="lede">The agent decides who to ask by reading these profiles. A job title is not enough: write what each person actually does and what they are the best source for. Only people edit profiles; the agent can suggest a note, and someone here accepts or rejects it.</p>
    <p>${ui.editPerson === "new" || !me().isAdmin ? "" : `<button class="btn primary" data-act="person-edit" data-id="new">Add a person</button>`}</p>
    <div class="cards">${ui.editPerson === "new" ? personForm(null) : ""}${s.people.map(card).join("")}</div>`;
}

export const views = { map, inbox, decisions, people, vault, agent, clause, viewer };
