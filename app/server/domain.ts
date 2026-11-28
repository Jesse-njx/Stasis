// Domain logic that belongs to the host, never to the agent: evidence lookup, the gauge register,
// the hard rules that bound every assessment, decision cards and their effects, and readiness.
import fs from "node:fs";
import path from "node:path";
import { CLAUSES, clauseById } from "./clauses.ts";
import { audit, db, mediaDir, nextId, save, uploadDir } from "./store.ts";
import type { Assessment, Decision, Evidence, Gauge, Item } from "./store.ts";

export const today = () => new Date().toISOString().slice(0, 10);

export const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
export const MAX_TEXT_CHARS = 200_000;

export const itemPath = (it: Item) => path.join(uploadDir(), it.stored);
export const pdfTextPath = (it: Pick<Item, "id">) => path.join(mediaDir(), it.id, "text.txt");
export const VIDEO_TYPES: Record<string, string> = { ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm" };
export const AUDIO_TYPES: Record<string, string> = { ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg", ".weba": "audio/webm" };
export const itemKind = (it: Pick<Item, "filename">): "image" | "pdf" | "text" | "video" | "audio" => {
  const ext = path.extname(it.filename).toLowerCase();
  return IMAGE_TYPES[ext] ? "image" : VIDEO_TYPES[ext] ? "video" : AUDIO_TYPES[ext] ? "audio" : ext === ".pdf" ? "pdf" : "text";
};
export const isMedia = (it: Pick<Item, "filename">) => ["image", "video", "audio"].includes(itemKind(it));
export const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** What the agent may read and quote from a submission. For a recording or photo that is the transcript plus whatever the vision model reported. */
export function sourceText(it: Item): string {
  if (!isMedia(it)) return readText(it);
  const m = it.media;
  const kind = itemKind(it);
  const head = kind === "image" ? `${it.id} is a photo.` : `${it.id} is a ${kind} recording, ${clock(m?.duration ?? 0)} long.`;
  const transcript = m?.transcript.length ? `Transcript (${m.transcriptSource === "recorder" ? "captured live by the recorder" : "speech-to-text"}):\n${m.transcript.map((s) => `[${clock(s.start)}] ${s.text}`).join("\n")}` : kind === "image" ? "" : "No transcript is available for this recording.";
  const looks = m?.looks.length ? `What was seen when looking at it:\n${m.looks.map((l) => `[${clock(l.at)}] (asked: ${l.question}) ${l.text}`).join("\n")}` : "Nothing has been looked at yet. Use stasis_look.";
  return [head, transcript, looks].filter(Boolean).join("\n\n");
}

export function readText(it: Item): string {
  const kind = itemKind(it);
  if (kind === "pdf") {
    // The host extracts a PDF's text layer at intake (server/pdf.ts); this is what the agent reads and quotes.
    const extracted = pdfTextPath(it);
    if (!fs.existsSync(extracted)) throw new Error("The text of this PDF has not been extracted yet.");
    const text = fs.readFileSync(extracted, "utf8");
    if (text.length > MAX_TEXT_CHARS) throw new Error(`This PDF is too large to read in one pass (${text.length.toLocaleString()} characters). Split it and dump the parts.`);
    return text;
  }
  if (kind !== "text") throw new Error("This submission is not text.");
  const text = fs.readFileSync(itemPath(it)).toString("utf8");
  const bad = (text.slice(0, 4000).match(/�|\u0000/g) ?? []).length;
  if (bad > 20) throw new Error("This file type cannot be read yet. Supported: text, CSV, email exports, PDFs with selectable text, photos, videos and voice recordings.");
  if (text.length > MAX_TEXT_CHARS) throw new Error(`This file is too large to read in one pass (${text.length.toLocaleString()} characters). Split it and dump the parts.`);
  return text;
}

// Whitespace and typographic quotes are normalised; nothing else is forgiven.
const norm = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();
export const quoteFound = (source: string, quote: string) => norm(quote).length >= 4 && norm(source).includes(norm(quote));

export function evidenceByClause() {
  const out: Record<string, { item: string; filename: string; by: string; e: Evidence }[]> = {};
  for (const it of db.items) for (const e of it.artifact?.evidence ?? []) (out[e.clause] ??= []).push({ item: it.id, filename: it.filename, by: it.by, e });
  return out;
}

// One register across all submissions; when a gauge appears twice, the later due date wins.
export function gaugeRegister() {
  const reg = new Map<string, Gauge & { sources: string[] }>();
  for (const it of db.items) {
    for (const g of it.artifact?.gauges ?? []) {
      const key = g.gauge_id.trim().toUpperCase();
      const prev = reg.get(key);
      if (!prev) reg.set(key, { ...g, gauge_id: key, sources: [it.id] });
      else {
        if (!prev.sources.includes(it.id)) prev.sources.push(it.id);
        if (g.due && (!prev.due || g.due > prev.due)) Object.assign(prev, { due: g.due, last_calibrated: g.last_calibrated ?? prev.last_calibrated, cert: g.cert ?? prev.cert });
        else prev.cert ??= g.cert;
        prev.type ||= g.type;
      }
    }
  }
  const t = today();
  return [...reg.values()].map((g) => ({ ...g, overdue: Boolean(g.due && g.due < t) })).sort((a, b) => a.gauge_id.localeCompare(b.gauge_id));
}

export type Proposal = Pick<Decision, "key" | "title" | "body" | "clause" | "sources" | "effect">;
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60);

// The hard rules. Whatever the agent proposed, the stored assessment never says more than the
// evidence and the sign-offs allow.
export function applyRules(proposed: Assessment[], proposals: Proposal[]) {
  const byClause = evidenceByClause();
  const approvedDocs = db.documents.filter((d) => d.status === "approved");
  const got = new Map(proposed.map((a) => [a.clause, a]));
  const overdue = gaugeRegister().filter((g) => g.overdue);

  db.assessments = CLAUSES.map((c) => {
    const a: Assessment = { ...(got.get(c.id) ?? { clause: c.id, status: "gap", rationale: "Not assessed.", missing: [c.expects], tasks: [] }) };
    a.missing = [...(a.missing ?? [])];
    a.tasks = [...(a.tasks ?? [])];
    delete a.adjusted;
    const lower = (to: Assessment["status"], why: string) => {
      if (a.status === to) return;
      a.adjusted = `Agent proposed "${a.status}"; held at "${to}": ${why}`;
      a.status = to;
    };
    if (db.na.includes(c.id)) return { clause: c.id, status: "na", rationale: "Declared not applicable by management.", missing: [], tasks: [] } as Assessment;
    const hasDoc = approvedDocs.some((d) => d.clause === c.id);
    if (a.status !== "gap" && !(byClause[c.id] ?? []).length && !hasDoc) lower("gap", "no submission supports this clause.");
    if (c.needsLeadership && a.status === "covered" && !hasDoc) lower("partial", "this clause needs a document approved by management.");
    if (c.id === "7.1.5" && overdue.length) {
      if (a.status === "covered") lower("partial", `${overdue.map((g) => g.gauge_id).join(", ")} overdue for calibration.`);
      for (const g of overdue) a.missing.unshift(`${g.gauge_id} is past its calibration due date (${g.due}).`);
    }
    if (a.status === "gap" && !a.tasks.length) a.tasks = [{ ...c.task, who: c.needsLeadership ? "Owner" : "Supervisor" }];
    return a;
  });

  const all: Proposal[] = overdue.map((g) => ({
    key: `gauge:${g.gauge_id}`,
    title: `Pull ${g.gauge_id} from use and send it for calibration?`,
    body: `${g.gauge_id}${g.type ? ` (${g.type})` : ""} was due for calibration on ${g.due} and no newer certificate has been submitted. A gauge used past its due date is a routine audit finding. Approving records the instruction to remove it from the floor until it is recalibrated.`,
    clause: "7.1.5",
    sources: g.sources,
    effect: { type: "none" },
  }));
  all.push(...proposals.filter((p) => !(p.effect.type === "na" && db.na.includes(p.clause))));

  const keep = db.decisions.filter((d) => d.status !== "pending" || d.effect.type === "approve_doc");
  const seen = new Set(keep.map((d) => d.key));
  const pending = new Map(db.decisions.filter((d) => d.status === "pending").map((d) => [d.key, d]));
  for (const p of all) {
    if (seen.has(p.key)) continue;
    seen.add(p.key);
    const prior = pending.get(p.key);
    keep.push({ ...p, id: prior?.id ?? nextId("decision"), status: "pending", createdAt: prior?.createdAt ?? new Date().toISOString() });
  }
  db.decisions = keep;
  db.assessedAt = new Date().toISOString();
  db.assessError = null;
  save();
}

// Only a person calls this. There is no path from the agent API to here.
export function decide(id: string, action: "approve" | "reject", by: string) {
  const d = db.decisions.find((x) => x.id === id);
  if (!d) throw new Error("Unknown decision.");
  if (d.status !== "pending") throw new Error("This decision has already been made.");
  d.status = action === "approve" ? "approved" : "rejected";
  d.decidedBy = by;
  d.decidedAt = new Date().toISOString();
  if (d.effect.type === "approve_doc") {
    const docId = d.effect.docId;
    const doc = db.documents.find((x) => x.id === docId);
    if (doc) {
      doc.status = action === "approve" ? "approved" : "rejected";
      if (action === "approve") Object.assign(doc, { approvedBy: by, approvedAt: d.decidedAt });
    }
  }
  if (d.effect.type === "na" && action === "approve" && !db.na.includes(d.effect.clause)) db.na.push(d.effect.clause);
  (d.history ??= []).push({ action: d.status, by, at: d.decidedAt });
  audit("rule", `${by} ${d.status} ${d.id}: ${d.title}`);
  return d;
}

/** Takes a sign-off back. The card returns to pending and whatever the decision changed is reversed; the history keeps both steps. */
export function undo(id: string, by: string) {
  const d = db.decisions.find((x) => x.id === id);
  if (!d) throw new Error("Unknown decision.");
  if (d.status === "pending") throw new Error("This decision has not been made yet.");
  const was = d.status;
  if (d.effect.type === "approve_doc") {
    const docId = d.effect.docId;
    const doc = db.documents.find((x) => x.id === docId);
    if (doc) {
      doc.status = "draft";
      delete doc.approvedBy;
      delete doc.approvedAt;
    }
  }
  if (d.effect.type === "na" && was === "approved") {
    const clause = d.effect.clause;
    db.na = db.na.filter((c) => c !== clause);
    // The clause is back in scope but has not been judged; it reads as a gap until the next check.
    const a = db.assessments.find((x) => x.clause === clause);
    if (a?.status === "na") Object.assign(a, { status: "gap", rationale: "Back in scope after the not-applicable decision was undone. Waiting for the next check.", missing: [], tasks: [] });
  }
  d.status = "pending";
  delete d.decidedBy;
  delete d.decidedAt;
  (d.history ??= []).push({ action: "undone", by, at: new Date().toISOString() });
  audit("rule", `${by} undid the ${was === "approved" ? "approval" : "rejection"} of ${d.id}: ${d.title}`);
  save();
  return d;
}

export function addDraft(clauseId: string, title: string, body: string, generatedBy: string) {
  const c = clauseById(clauseId)!;
  for (const old of db.documents.filter((d) => d.clause === clauseId && d.status === "draft")) {
    old.status = "rejected";
    db.decisions = db.decisions.filter((q) => !(q.effect.type === "approve_doc" && q.effect.docId === old.id && q.status === "pending"));
  }
  const cited = [...new Set([...body.matchAll(/\[(E-\d+)\]/g)].map((m) => m[1]))].filter((id) => db.items.some((i) => i.id === id));
  const doc = { id: nextId("doc"), clause: clauseId, title, body, sources: cited, status: "draft" as const, createdAt: new Date().toISOString(), generatedBy };
  db.documents.push(doc);
  db.decisions.push({
    id: nextId("decision"),
    key: `doc:${doc.id}`,
    title: `Approve "${doc.title}"?`,
    body: `Draft for clause ${c.id} citing ${cited.length} submission${cited.length === 1 ? "" : "s"}. Read it, resolve any NEEDS INPUT lines, then approve to make it a controlled document.`,
    clause: clauseId,
    sources: cited,
    effect: { type: "approve_doc", docId: doc.id },
    status: "pending",
    createdAt: doc.createdAt,
  });
  save();
  return doc;
}

export function readiness() {
  const counts = { covered: 0, partial: 0, gap: 0, na: 0 };
  for (const a of db.assessments) counts[a.status]++;
  const scored = counts.covered + counts.partial + counts.gap;
  return { ...counts, percent: scored ? Math.round(((counts.covered + counts.partial * 0.5) / scored) * 100) : 0 };
}
