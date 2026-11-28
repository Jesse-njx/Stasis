import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_DIR = process.env.STASIS_DATA_DIR || path.join(ROOT, "data");
const TENANTS_DIR = path.join(DATA_DIR, "tenants");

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
  assessed?: boolean; // an assessment has already taken this submission into account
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
// A staff profile. The agent reads these to decide who to ask; only people edit them.
export type Person = {
  id: string; // P-001
  name: string;
  role: string;
  does: string; // what this person actually does day to day
  knows: string[]; // records, machines, customers or topics they are the best source for
  reach: string; // how they can realistically answer (phone on the floor, desk with email...)
  active: boolean;
};
// Something the agent noticed about a person in the dump. It only becomes part of a profile when a human accepts it.
export type ProfileNote = {
  id: string; // N-001
  person: string; // Person id
  note: string;
  source: string; // item id
  quote: string;
  status: "suggested" | "accepted" | "rejected";
  createdAt: string;
  decidedBy?: string;
};
export type StaffRequest = {
  id: string; // R-001
  to: string;
  question: string;
  why: string;
  whyThem: string; // the agent's stated reason for picking this person
  clause: string;
  status: "open" | "answered" | "dismissed";
  dismissNote?: string;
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
  attempt?: number; // 2 or 3 when this job is an automatic retry
};
export type AuditEntry = {
  at: string;
  job: string | null;
  kind: "call" | "refused" | "denied" | "registry" | "job" | "rule";
  tool?: string;
  detail: string;
};
export type TenantInfo = { id: string; name: string; demo: boolean; createdAt: string };
export type Db = {
  tenant: TenantInfo;
  notes: ProfileNote[];
  items: Item[];
  assessments: Assessment[];
  decisions: Decision[];
  documents: Doc[];
  na: string[]; // clauses declared not applicable by a human
  people: Person[];
  requests: StaffRequest[];
  jobs: Job[];
  audit: AuditEntry[];
  seq: { item: number; decision: number; doc: number; request: number; job: number; person: number; note: number };
  assessedAt: string | null;
  assessError: string | null;
  focus: string[]; // clauses touched by a human action since the last check
  fullCheck: boolean; // the next check must cover every clause
};

const emptySeq = () => ({ item: 0, decision: 0, doc: 0, request: 0, job: 0, person: 0, note: 0 });
const empty = (tenant: TenantInfo, people: Person[] = []): Db => ({
  tenant,
  notes: [],
  items: [],
  assessments: [],
  decisions: [],
  documents: [],
  na: [],
  people,
  requests: [],
  jobs: [],
  audit: [],
  seq: { ...emptySeq(), person: people.length },
  assessedAt: null,
  assessError: null,
  focus: [],
  fullCheck: false,
});

const person = (n: number, name: string, role: string, does: string, knows: string[], reach: string): Person => ({ id: `P-${String(n).padStart(3, "0")}`, name, role, does, knows, reach, active: true });
// The demo client. Profiles describe the work, because a job title alone does not say who knows what.
const riversidePeople = (): Person[] => [
  person(1, "Dave Chen", "Owner", "Runs the business. Quotes jobs, talks to customers, buys material and approves anything that costs money or changes how the shop works.", ["customer requirements and complaints", "purchase orders and quotes", "suppliers and subcontractors", "policy, scope and objectives"], "At a desk with email most of the day."),
  person(2, "Maria Lopez", "Supervisor", "Runs the shop floor. Assigns jobs, trains operators, decides scrap or rework on rejected parts and does final inspection sign-off.", ["nonconforming parts and the red bin", "final inspection", "setup sheets and travelers", "who is trained on which machine", "gauges and calibration"], "On the floor with a phone; photos and voice notes are easiest."),
  person(3, "Jamal Ortiz", "Operator", "Sets up and runs the CNC lathes, mostly BRK-220 brackets. Does in-process measurement and fills in first-article sheets.", ["BRK-220 setups", "in-process and first-article measurements", "tool wear and insert changes"], "On the floor with a phone; short text answers or photos."),
  person(4, "Ravi Patel", "Operator", "Runs the mills and does machine maintenance: coolant, way lube, filters. Keeps the maintenance whiteboard.", ["machine maintenance", "the mills", "SHF-104 shafts"], "On the floor with a phone; short text answers or photos."),
  person(5, "Kayla Wu", "Office", "Handles invoices, purchase orders, shipping paperwork and filing. Keeps the training sign-in sheets and supplier paperwork.", ["invoices and delivery notes", "material certificates", "training records", "shipping and returns figures"], "At a desk with email and the filing cabinets."),
];

type Tenant = { id: string; dir: string; db: Db; timer: NodeJS.Timeout | null };
const tenants = new Map<string, Tenant>();
const als = new AsyncLocalStorage<Tenant>();

const cur = (): Tenant => {
  const t = als.getStore();
  if (!t) throw new Error("No tenant in scope. Every data access must run inside inTenant().");
  return t;
};

/** Runs fn with one tenant's data in scope. All data access goes through this; there is no global database. */
export function inTenant<T>(id: string, fn: () => T): T {
  const t = tenants.get(id);
  if (!t) throw new Error(`Unknown tenant: ${id}`);
  return als.run(t, fn);
}
export const hasTenant = (id: string) => tenants.has(id);
export const tenantIds = () => [...tenants.keys()];
export const listTenants = () => [...tenants.values()].map((t) => t.db.tenant);
export const tenantId = () => cur().id;

/** The current tenant's database. It resolves on every access, so it can never point at another tenant's data. */
export const db = new Proxy({} as Db, {
  get: (_t, k) => cur().db[k as keyof Db],
  set: (_t, k, v) => ((cur().db as Record<string | symbol, unknown>)[k] = v, true),
});
export const uploadDir = () => path.join(cur().dir, "uploads");
export const vaultDir = () => path.join(cur().dir, "vault");
export const tenantUploadDir = (id: string) => path.join(TENANTS_DIR, id, "uploads");

function mount(id: string, fresh?: Db) {
  const dir = path.join(TENANTS_DIR, id);
  fs.mkdirSync(path.join(dir, "uploads"), { recursive: true });
  let data = fresh;
  if (!data) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, "db.json"), "utf8"));
    const info: TenantInfo = raw.tenant ?? { id, name: id, demo: false, createdAt: new Date().toISOString() };
    data = { ...empty(info), ...raw, tenant: { ...info, id }, seq: { ...emptySeq(), ...raw.seq } } as Db;
    // Older stores kept people as { name, role } only.
    data.people = data.people.map((p, i) => ({ id: `P-${String(i + 1).padStart(3, "0")}`, does: "", knows: [], reach: "", active: true, ...p }));
    data.seq.person = Math.max(data.seq.person, data.people.length);
    for (const r of data.requests) r.whyThem ??= "";
    if (data.assessedAt) for (const it of data.items) if (it.status === "done" && it.at <= data.assessedAt) it.assessed ??= true;
    // Anything mid-flight when the server stopped goes back in the queue.
    for (const it of data.items) if (it.status === "processing") it.status = "queued";
    data.jobs = data.jobs.filter((j) => j.status === "done" || j.status === "error");
  }
  const t: Tenant = { id, dir, db: data, timer: null };
  tenants.set(id, t);
  return t;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

export function createTenant(name: string, owner: { name: string; role: string }): TenantInfo {
  const base = slug(name) || "client";
  let id = base;
  for (let n = 2; tenants.has(id); n++) id = `${base}-${n}`;
  const info: TenantInfo = { id, name, demo: false, createdAt: new Date().toISOString() };
  mount(id, empty(info, [person(1, owner.name, owner.role, "", [], "")]));
  inTenant(id, save);
  return info;
}

function boot() {
  fs.mkdirSync(TENANTS_DIR, { recursive: true });
  // One-time move of a single-tenant store into the demo tenant.
  const legacy = path.join(DATA_DIR, "db.json");
  if (fs.existsSync(legacy) && !fs.existsSync(path.join(TENANTS_DIR, "riverside"))) {
    const dir = path.join(TENANTS_DIR, "riverside");
    fs.mkdirSync(dir, { recursive: true });
    for (const f of ["db.json", "uploads", "vault"]) if (fs.existsSync(path.join(DATA_DIR, f))) fs.renameSync(path.join(DATA_DIR, f), path.join(dir, f));
  }
  for (const e of fs.readdirSync(TENANTS_DIR, { withFileTypes: true })) {
    if (!e.isDirectory() || !fs.existsSync(path.join(TENANTS_DIR, e.name, "db.json"))) continue;
    try {
      mount(e.name);
    } catch (err) {
      console.error(`Could not load tenant ${e.name}:`, err);
    }
  }
  const demoInfo = (): TenantInfo => ({ id: "riverside", name: "Riverside Precision Machining", demo: true, createdAt: new Date().toISOString() });
  if (!tenants.has("riverside")) {
    mount("riverside", empty(demoInfo(), riversidePeople()));
    inTenant("riverside", save);
  } else {
    // A migrated demo store gets its name and the written profiles, unless someone has already edited them.
    const d = tenants.get("riverside")!.db;
    if (d.tenant.name === "riverside") Object.assign(d.tenant, { name: demoInfo().name, demo: true });
    const seed = riversidePeople();
    for (const p of d.people) if (!p.does) Object.assign(p, seed.find((x) => x.name === p.name) ? { ...seed.find((x) => x.name === p.name)!, id: p.id } : {});
    inTenant("riverside", save);
  }
}

export function save() {
  const t = cur();
  if (t.timer) return;
  t.timer = setTimeout(() => {
    t.timer = null;
    const file = path.join(t.dir, "db.json");
    fs.writeFileSync(file + ".tmp", JSON.stringify(t.db, null, 2));
    fs.renameSync(file + ".tmp", file);
  }, 100);
}

/** Clears a tenant's submissions and everything derived from them. Staff profiles are setup, not data, so they stay. */
export function reset() {
  const t = cur();
  for (const f of fs.readdirSync(uploadDir())) fs.rmSync(path.join(uploadDir(), f), { force: true });
  t.db = { ...empty(t.db.tenant, t.db.people), seq: { ...emptySeq(), person: t.db.seq.person } };
  save();
}

export function audit(kind: AuditEntry["kind"], detail: string, extra: { job?: string | null; tool?: string } = {}) {
  db.audit.push({ at: new Date().toISOString(), job: extra.job ?? null, kind, tool: extra.tool, detail });
  if (db.audit.length > 600) db.audit.splice(0, db.audit.length - 600);
  save();
}

export const nextId = (kind: keyof Db["seq"]) => {
  const prefix = { item: "E", decision: "Q", doc: "D", request: "R", job: "J", person: "P", note: "N" }[kind];
  return `${prefix}-${String(++db.seq[kind]).padStart(3, "0")}`;
};

boot();
