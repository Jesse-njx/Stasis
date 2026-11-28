// Offline mode: keyword heuristics that stand in for the AI agents when no Claude credentials are set.
// It keeps the whole flow demonstrable without a network, but it only matches words; it does not understand.
import { CLAUSES, clauseById } from "./clauses.ts";
import type { Artifact, Assessment, Evidence, Flag, Gauge } from "./store.ts";

const rx = (list: string[]) => list.map((s) => new RegExp(s, "i"));
const RULES = CLAUSES.map((c) => ({ c, kw: rx(c.kw), na: rx(c.naHint ?? []) }));

const FLAG_RULES: { re: RegExp; flag: Omit<Flag, "text">; label: string }[] = [
  { re: /when it (looks|sounds|gets) bad|by (feel|eye)|when it wears/i, flag: { severity: "medium", clause: "8.5.1" }, label: "Informal practice with no defined limit" },
  { re: /line[- ]down|not acceptable|second time|again this (week|month)/i, flag: { severity: "high", clause: "9.1.2" }, label: "A customer was affected" },
  { re: /only .{0,30} knows how|in (her|his|my) head/i, flag: { severity: "medium", clause: "6.1" }, label: "Knowledge held by one person" },
];

const clip = (s: string) => (s.length > 220 ? s.slice(0, 217) + "..." : s);

function toIsoDate(s: string): string | null {
  const t = s.trim();
  let m = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // US order, as a US shop would write it
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return null;
}

// Reads a gauge list out of anything that looks like a CSV with an id column and a due-date column.
export function parseGauges(text: string): Gauge[] {
  const lines = text.split(/\r?\n/).filter((l) => l.includes(","));
  const cells = (l: string) => l.split(",").map((s) => s.trim());
  // A header row is several short labels, one of them a due date and one an identifier.
  const h = lines.findIndex((l) => /due/i.test(l) && /(gau?ge|id|tool)/i.test(l) && cells(l).length >= 4 && cells(l).every((c) => c.length <= 30));
  if (h < 0) return [];
  const cols = cells(lines[h]).map((s) => s.toLowerCase());
  const col = (re: RegExp) => cols.findIndex((c) => re.test(c));
  const iId = col(/id|gau?ge/), iType = col(/type|desc/), iLast = col(/last|calibrated/), iDue = col(/due/), iCert = col(/cert/);
  const out: Gauge[] = [];
  for (const line of lines.slice(h + 1)) {
    const cell = line.split(",").map((s) => s.trim());
    if (!/^[A-Za-z0-9][\w-]{1,19}$/.test(cell[iId] ?? "")) continue; // skips blank rows and stray comments
    out.push({
      gauge_id: cell[iId],
      type: iType >= 0 ? cell[iType] ?? "" : "",
      last_calibrated: iLast >= 0 ? toIsoDate(cell[iLast] ?? "") : null,
      due: toIsoDate(cell[iDue] ?? ""),
      cert: iCert >= 0 && cell[iCert] && !/^[-?]*$/.test(cell[iCert]) ? cell[iCert] : null,
    });
  }
  return out;
}

export function ingestOffline(filename: string, text: string): Artifact {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const evidence: Evidence[] = [];
  const naHints: string[] = [];
  for (const { c, kw, na } of RULES) {
    const hits = lines.filter((l) => kw.some((r) => r.test(l)));
    if (hits.length) {
      evidence.push({
        clause: c.id,
        type: c.docType === "maintain" ? "maintain" : "retain",
        strength: hits.length >= 2 ? "strong" : "weak",
        quote: clip(hits[0]),
        why: `Mentions ${c.title.toLowerCase()} on ${hits.length} line${hits.length > 1 ? "s" : ""} (keyword match).`,
      });
    }
    if (na.length && lines.some((l) => na.some((r) => r.test(l)))) naHints.push(c.id);
  }
  const flags: Flag[] = [];
  for (const f of FLAG_RULES) {
    const hit = lines.find((l) => f.re.test(l));
    if (hit) flags.push({ ...f.flag, text: `${f.label}: "${clip(hit)}"` });
  }
  const top = evidence.map((e) => clauseById(e.clause)!.title.toLowerCase()).slice(0, 3);
  return {
    title: filename.replace(/\.[a-z0-9]+$/i, ""),
    kind: "other",
    summary: top.length ? `Text touching on ${top.join(", ")}.` : "No quality-related content recognised by keyword matching.",
    document_date: text.match(/\b20\d\d-\d\d-\d\d\b/)?.[0] ?? null,
    people: [],
    evidence,
    gauges: parseGauges(text),
    flags,
    not_applicable_hints: naHints,
  };
}

export function assessOffline(input: {
  evidenceByClause: Record<string, { item: string; e: Evidence }[]>;
  approvedDocClauses: string[];
  naHints: Record<string, string[]>; // clause -> item ids
}) {
  const assessments: Assessment[] = CLAUSES.map((c) => {
    const ev = input.evidenceByClause[c.id] ?? [];
    const approved = input.approvedDocClauses.includes(c.id);
    const score = ev.reduce((n, x) => n + (x.e.strength === "strong" ? 1 : 0.5), 0) + (approved ? 2 : 0);
    let status: Assessment["status"] = score >= 2 ? "covered" : score > 0 ? "partial" : "gap";
    if (c.needsLeadership && !approved && status === "covered") status = "partial";
    const ids = [...new Set(ev.map((x) => x.item))];
    const rationale =
      status === "gap"
        ? "Nothing in the dump mentions this."
        : `Found in ${ids.join(", ")}${approved ? ", plus an approved document" : ""}. ${status === "partial" ? "The evidence is thin or informal." : "Several independent submissions support it."}`;
    const missing: string[] = [];
    if (status !== "covered") {
      if (c.needsLeadership && !approved) missing.push("A document approved by the owner.");
      if (!ev.length) missing.push(c.expects);
      else if (status === "partial") missing.push("More than one solid record, or a written description of the practice.");
    }
    return {
      clause: c.id,
      status,
      rationale,
      missing,
      tasks: status === "covered" ? [] : [{ ...c.task, who: c.needsLeadership ? "Owner" : "Supervisor" }],
    };
  });
  const decisions = Object.entries(input.naHints).map(([clause, items]) => ({
    title: `Declare ${clause} ${clauseById(clause)!.title} not applicable?`,
    body: "Submissions suggest parts are made strictly to customer drawings. If the shop does no design work, this clause can be excluded from the scope, with that justification recorded.",
    clause,
    artifact_ids: items,
    proposes_not_applicable: true,
  }));
  const ncr = input.evidenceByClause["8.7"] ?? [];
  if (ncr.length >= 2 && !(input.evidenceByClause["10.2"] ?? []).length) {
    decisions.push({
      title: "Open a corrective action for the repeated defect?",
      body: "Nonconforming parts appear in more than one submission and no root-cause record was found. A repeated defect normally needs a corrective action: root cause, fix, and a check that it worked.",
      clause: "10.2",
      artifact_ids: [...new Set(ncr.map((x) => x.item))],
      proposes_not_applicable: false,
    });
  }
  return { assessments, decisions };
}

export function draftOffline(input: { clause: string; evidence: { id: string; quote: string; why: string }[]; missing: string[] }) {
  const c = clauseById(input.clause)!;
  const body = [
    `1. Purpose`,
    `${c.plain}`,
    ``,
    `2. What we do today (taken from submitted evidence)`,
    ...(input.evidence.length ? input.evidence.map((e) => `- "${e.quote}" [${e.id}]`) : ["- NEEDS INPUT: no evidence was found for this clause."]),
    ``,
    `3. Open points`,
    ...(input.missing.length ? input.missing.map((m) => `- NEEDS INPUT: ${m}`) : ["- None identified."]),
    ``,
    `Assembled in offline mode from matched text. Review every line before approving.`,
  ].join("\n");
  return { title: `${c.title} (draft)`, body };
}

// Offline stand-in for the agent's staff requests: each open gap goes to the person whose profile
// best matches the clause, by keyword. It never asks someone who declined that clause, never
// duplicates an open request, and stays within the same per-person limit the agent has.
const STOP = new Set(["about", "their", "which", "other", "these", "things"]);
export function askOffline(input: {
  gaps: string[];
  people: { name: string; role: string; does: string; knows: string[]; active: boolean }[];
  requests: { to: string; clause: string; status: string }[];
  maxRequests: number;
  perPerson: number;
}) {
  const out: { to: string; clause: string; question: string; why: string; whyThem: string }[] = [];
  const open = (name: string) => input.requests.filter((r) => r.status === "open" && r.to === name).length + out.filter((o) => o.to === name).length;
  for (const id of input.gaps) {
    if (out.length >= input.maxRequests) break;
    const c = clauseById(id);
    if (!c || input.requests.some((r) => r.clause === id && r.status === "open")) continue;
    const words = c.title.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 5 && !STOP.has(w));
    const tests = [...rx(c.kw), ...words.map((w) => new RegExp(`\\b${w.slice(0, 6)}`, "i"))];
    let best: { name: string; score: number; because: string } | null = null;
    for (const p of input.people) {
      if (!p.active || open(p.name) >= input.perPerson) continue;
      if (input.requests.some((r) => r.status === "dismissed" && r.to === p.name && r.clause === id)) continue;
      const lines = [...p.knows, p.does];
      const hits = lines.map((l) => ({ l, n: tests.filter((t) => t.test(l)).length })).filter((h) => h.n).sort((a, b) => b.n - a.n);
      // The clause's own task often names who should do it ("have the supervisor ..."); that is the strongest hint.
      const role = p.role.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const named = Boolean(role) && new RegExp(`\\b${role}\\b`).test(c.task.how.toLowerCase());
      const score = hits.length + (named ? 2 : 0) + (c.needsLeadership && /owner/i.test(p.role) ? 1 : 0);
      const because = named ? `the task for this clause names the ${p.role.toLowerCase()}` : hits.length ? `profile says "${clip(hits[0].l)}"` : `${p.role}, and this clause needs a decision by top management`;
      if (score > (best?.score ?? 0)) best = { name: p.name, score, because };
    }
    if (!best) continue;
    out.push({
      to: best.name,
      clause: id,
      question: c.task.how,
      why: `Nothing in the dump covers ${c.id} ${c.title} yet. An auditor expects: ${c.expects}`,
      whyThem: `Matched by keyword: ${best.because}.`,
    });
  }
  return out;
}
