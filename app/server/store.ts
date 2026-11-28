import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_DIR = process.env.STASIS_DATA_DIR || path.join(ROOT, "data");
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
export const VAULT_DIR = path.join(DATA_DIR, "vault");
const DB_FILE = path.join(DATA_DIR, "db.json");

export type Evidence = {
  clause: string;
  type: "maintain" | "retain";
  strength: "strong" | "weak";
  quote: string;
  why: string;
};
export type Gauge = { gauge_id: string; type: string; last_calibrated: string | null; due: string | null; cert: string | null };
export type Flag = { severity: "high" | "medium" | "low"; clause: string; text: string };
export type Artifact = {
  title: string;
  kind: string;
  summary: string;
  document_date: string | null;
  people: string[];
  evidence: Evidence[];
  gauges: Gauge[];
  flags: Flag[];
  not_applicable_hints: string[]; // clause ids this submission suggests do not apply
};
export type Item = {
  id: string; // E-001
  filename: string;
  stored: string; // file name inside UPLOAD_DIR
  mime: string;
  size: number;
  by: string;
  at: string;
  status: "queued" | "processing" | "done" | "error";
  error?: string;
  artifact?: Artifact;
  requestId?: string; // set when this submission answers a staff request
};
export type Assessment = {
  clause: string;
  status: "covered" | "partial" | "gap" | "na";
  rationale: string;
  sources?: string[];
  adjusted?: string; // set when a host rule changed what the agent proposed
  missing: string[];
  tasks: { title: string; how: string; who: string }[];
};
export type Decision = {
  id: string;
  key: string; // stable identity so re-assessment does not duplicate cards
  title: string;
  body: string;
  clause: string;
  sources: string[]; // item ids
  effect: { type: "none" } | { type: "na"; clause: string } | { type: "approve_doc"; docId: string };
  status: "pending" | "approved" | "rejected";
  decidedBy?: string;
  decidedAt?: string;
  createdAt: string;
};
export type Doc = {
  id: string; // D-001
  clause: string;
  title: string;
  body: string;
  sources: string[];
  status: "draft" | "approved" | "rejected";
  createdAt: string;
  approvedBy?: string;
  approvedAt?: string;
  generatedBy: string;
};
export type Person = { name: string; role: string };
export type StaffRequest = {
  id: string; // R-001
  to: string;
  question: string;
  why: string;
  clause: string;
  status: "open" | "answered" | "dismissed";
  createdAt: string;
  closedAt?: string;
  answerItems: string[];
};
export type Job = {
  id: string; // J-001
  type: "intake" | "assess" | "draft";
  items: string[];
  clause?: string;
  status: "queued" | "running" | "done" | "error";
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
  calls: number;
  refused: number;
  error?: string;
  note?: string;
};
export type AuditEntry = {
  at: string;
  job: string | null;
  kind: "call" | "refused" | "denied" | "registry" | "job" | "rule";
  tool?: string;
  detail: string;
};
export type Db = {
  items: Item[];
  assessments: Assessment[];
  decisions: Decision[];
  documents: Doc[];
  na: string[]; // clauses declared not applicable by a human
  people: Person[];
  requests: StaffRequest[];
  jobs: Job[];
  audit: AuditEntry[];
  seq: { item: number; decision: number; doc: number; request: number; job: number };
  assessedAt: string | null;
  assessError: string | null;
};

const empty = (): Db => ({
  items: [],
  assessments: [],
  decisions: [],
  documents: [],
  na: [],
  people: [
    { name: "Dave Chen", role: "Owner" },
    { name: "Maria Lopez", role: "Supervisor" },
    { name: "Jamal Ortiz", role: "Operator" },
    { name: "Ravi Patel", role: "Operator" },
    { name: "Kayla Wu", role: "Office" },
  ],
  requests: [],
  jobs: [],
  audit: [],
  seq: { item: 0, decision: 0, doc: 0, request: 0, job: 0 },
  assessedAt: null,
  assessError: null,
});

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function load(): Db {
  try {
    const db = { ...empty(), ...JSON.parse(fs.readFileSync(DB_FILE, "utf8")) } as Db;
    // Anything mid-flight when the server stopped goes back in the queue.
    for (const it of db.items) if (it.status === "processing") it.status = "queued";
    db.jobs = db.jobs.filter((j) => j.status === "done" || j.status === "error");
    return db;
  } catch {
    return empty();
  }
}

export let db: Db = load();

let timer: NodeJS.Timeout | null = null;
export function save() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    const tmp = DB_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
  }, 100);
}

export function reset() {
  for (const f of fs.readdirSync(UPLOAD_DIR)) fs.rmSync(path.join(UPLOAD_DIR, f), { force: true });
  db = empty();
  save();
}

export function audit(kind: AuditEntry["kind"], detail: string, extra: { job?: string | null; tool?: string } = {}) {
  db.audit.push({ at: new Date().toISOString(), job: extra.job ?? null, kind, tool: extra.tool, detail });
  if (db.audit.length > 600) db.audit.splice(0, db.audit.length - 600);
  save();
}

export const nextId = (kind: "item" | "decision" | "doc" | "request" | "job") => {
  const prefix = { item: "E", decision: "Q", doc: "D", request: "R", job: "J" }[kind];
  return `${prefix}-${String(++db.seq[kind]).padStart(3, "0")}`;
};
