import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_DIR = process.env.STASIS_DATA_DIR || path.join(ROOT, "data");
const TENANTS_DIR = path.join(DATA_DIR, "tenants");

export type Segment = { start: number; end: number; text: string }; // seconds
// What the host knows about a recording or photo. The agent reads the transcript and what the vision model reported; never the file.
export type Media = {
  duration: number;
  hasAudio: boolean;
  transcript: Segment[];
  transcriptSource: "recorder" | "stt" | "none";
  looks: { at: number; question: string; text: string; job: string }[];
};
export type Evidence = {
  at?: number; // for a recording: the second this evidence is seen or heard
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
  media?: Media;
  pages?: number; // a PDF whose text has been extracted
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
  history?: { action: "approved" | "rejected" | "undone"; by: string; at: string }[]; // every sign-off and undo, never erased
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
  canSign: boolean; // may approve, reject and undo decisions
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
  status: "open" | "answered" | "dismissed" | "recalled";
  recallNote?: string; // why the agent withdrew it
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
  offline?: boolean; // run on the keyword heuristics even when a model is configured (the demo seed)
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

const person = (n: number, name: string, role: string, does: string, knows: string[], reach: string, canSign = false): Person => ({ id: `P-${String(n).padStart(3, "0")}`, name, role, does, knows, reach, active: true, canSign });
export const CONSULTANT_ROLE = "ISO consultant";
// The demo client. Profiles describe the work, because a job title alone does not say who knows what.
const riversidePeople = (): Person[] => [
  person(1, "Dave Chen", "Owner", "Runs the business. Quotes jobs, talks to customers, buys material and approves anything that costs money or changes how the shop works.", ["customer requirements and complaints", "purchase orders and quotes", "suppliers and subcontractors", "policy, scope and objectives"], "At a desk with email most of the day.", true),
  person(2, "Maria Lopez", "Supervisor", "Runs the shop floor. Assigns jobs, trains operators, decides scrap or rework on rejected parts and does final inspection sign-off.", ["nonconforming parts and the red bin", "final inspection", "setup sheets and travelers", "who is trained on which machine", "gauges and calibration"], "On the floor with a phone; photos and voice notes are easiest.", true),
  person(3, "Jamal Ortiz", "Operator", "Sets up and runs the CNC lathes, mostly BRK-220 brackets. Does in-process measurement and fills in first-article sheets.", ["BRK-220 setups", "in-process and first-article measurements", "tool wear and insert changes"], "On the floor with a phone; short text answers or photos."),
  person(4, "Ravi Patel", "Operator", "Runs the mills and does machine maintenance: coolant, way lube, filters. Keeps the maintenance whiteboard.", ["machine maintenance", "the mills", "SHF-104 shafts"], "On the floor with a phone; short text answers or photos."),
  person(5, "Kayla Wu", "Office", "Handles invoices, purchase orders, shipping paperwork and filing. Keeps the training sign-in sheets and supplier paperwork.", ["invoices and delivery notes", "material certificates", "training records", "shipping and returns figures"], "At a desk with email and the filing cabinets."),
];

type Tenant = { id: string; dir: string; db: Db; timer: NodeJS.Timeout | null; rows: Record<string, Map<string, string>> };
const tenants = new Map<string, Tenant>();
const als = new AsyncLocalStorage<Tenant>();

// ---------------------------------------------------------------------------------------------
// The database. One SQLite file holds every client's records, the users and their sessions.
// Uploaded files and the generated vault stay on disk under data/tenants/<id>/.
//
// Each record type has its own table keyed by (tenant_id, id); the record itself is a JSON body.
// A tenant's records are held in memory while the server runs and written through in one
// transaction per save, so readers never see a half-written change.

fs.mkdirSync(DATA_DIR, { recursive: true });
export const sql = new DatabaseSync(path.join(DATA_DIR, "stasis.db"));
sql.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");

const COLLECTIONS = { items: "id", assessments: "clause", decisions: "id", documents: "id", people: "id", requests: "id", jobs: "id", notes: "id" } as const;
type Collection = keyof typeof COLLECTIONS;
sql.exec(`
  CREATE TABLE IF NOT EXISTS tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, demo INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, meta TEXT NOT NULL);
  ${Object.keys(COLLECTIONS)
    .map((t) => `CREATE TABLE IF NOT EXISTS ${t} (tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, id TEXT NOT NULL, status TEXT, body TEXT NOT NULL, PRIMARY KEY (tenant_id, id));`)
    .join("\n  ")}
  CREATE TABLE IF NOT EXISTS audit (seq INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, at TEXT NOT NULL, kind TEXT NOT NULL, job TEXT, tool TEXT, detail TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS audit_tenant ON audit (tenant_id, seq);
  CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, person_id TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT, is_admin INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL);
`);

const META = ["na", "seq", "assessedAt", "assessError", "focus", "fullCheck"] as const;
const AUDIT_KEPT = 600;

const cur = (): Tenant => {
  const t = als.getStore();
  if (!t) throw new Error("No tenant in scope. Every data access must run inside inTenant().");
  return t;
};

/** Runs fn with one tenant's data in scope. All data access goes through this; there is no global database object. */
export function inTenant<T>(id: string, fn: () => T): T {
  const t = tenants.get(id);
  if (!t) throw new Error(`Unknown tenant: ${id}`);
  return als.run(t, fn);
}
export const hasTenant = (id: string) => tenants.has(id);
export const tenantIds = () => [...tenants.keys()];
export const tenantId = () => cur().id;

/** The current tenant's records. It resolves on every access, so it can never point at another tenant's data. */
export const db = new Proxy({} as Db, {
  get: (_t, k) => cur().db[k as keyof Db],
  set: (_t, k, v) => ((cur().db as Record<string | symbol, unknown>)[k] = v, true),
});
export const uploadDir = () => path.join(cur().dir, "uploads");
export const vaultDir = () => path.join(cur().dir, "vault");
export const mediaDir = () => path.join(cur().dir, "media"); // frames and audio derived from videos
export const tenantUploadDir = (id: string) => path.join(TENANTS_DIR, id, "uploads");

function normalise(data: Db) {
  data.people = data.people.map((p, i) => ({ id: `P-${String(i + 1).padStart(3, "0")}`, does: "", knows: [], reach: "", active: true, canSign: /owner|director|manager|supervisor|quality/i.test(p.role), ...p }));
  data.seq = { ...emptySeq(), ...data.seq };
  data.seq.person = Math.max(data.seq.person, data.people.length);
  for (const r of data.requests) r.whyThem ??= "";
  if (data.assessedAt) for (const it of data.items) if (it.status === "done" && it.at <= data.assessedAt) it.assessed ??= true;
  // Anything mid-flight when the server stopped goes back in the queue.
  for (const it of data.items) if (it.status === "processing") it.status = "queued";
  data.jobs = data.jobs.filter((j) => j.status === "done" || j.status === "error");
  return data;
}

function mount(info: TenantInfo, data: Db): Tenant {
  const dir = path.join(TENANTS_DIR, info.id);
  fs.mkdirSync(path.join(dir, "uploads"), { recursive: true });
  const t: Tenant = { id: info.id, dir, db: data, timer: null, rows: Object.fromEntries(Object.keys(COLLECTIONS).map((c) => [c, new Map()])) };
  tenants.set(info.id, t);
  return t;
}

function loadTenant(row: { id: string; name: string; demo: number; created_at: string; meta: string }) {
  const info: TenantInfo = { id: row.id, name: row.name, demo: Boolean(row.demo), createdAt: row.created_at };
  const data = { ...empty(info), ...JSON.parse(row.meta) } as Db;
  const rows: Record<string, Map<string, string>> = {};
  for (const c of Object.keys(COLLECTIONS) as Collection[]) {
    const found = sql.prepare(`SELECT id, body FROM ${c} WHERE tenant_id = ? ORDER BY rowid`).all(row.id) as { id: string; body: string }[];
    rows[c] = new Map(found.map((r) => [r.id, r.body]));
    (data[c] as unknown[]) = found.map((r) => JSON.parse(r.body));
  }
  const audit = sql.prepare("SELECT at, kind, job, tool, detail FROM audit WHERE tenant_id = ? ORDER BY seq DESC LIMIT ?").all(row.id, AUDIT_KEPT) as unknown as AuditEntry[];
  data.audit = audit.reverse().map((a) => ({ ...a, tool: a.tool ?? undefined }));
  const t = mount(info, normalise(data));
  t.rows = rows;
  als.run(t, save);
}

/** Writes everything that changed since the last save, in one transaction. */
function flush(t: Tenant) {
  const d = t.db;
  sql.exec("BEGIN IMMEDIATE");
  try {
    sql.prepare("INSERT INTO tenants (id, name, demo, created_at, meta) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, demo = excluded.demo, meta = excluded.meta").run(
      t.id,
      d.tenant.name,
      d.tenant.demo ? 1 : 0,
      d.tenant.createdAt,
      JSON.stringify(Object.fromEntries(META.map((k) => [k, d[k]]))),
    );
    for (const [c, key] of Object.entries(COLLECTIONS) as [Collection, string][]) {
      const seen = t.rows[c];
      const now = new Set<string>();
      for (const rec of d[c] as unknown as Record<string, unknown>[]) {
        const id = String(rec[key]);
        const body = JSON.stringify(rec);
        now.add(id);
        if (seen.get(id) === body) continue;
        sql.prepare(`INSERT INTO ${c} (tenant_id, id, status, body) VALUES (?, ?, ?, ?) ON CONFLICT(tenant_id, id) DO UPDATE SET status = excluded.status, body = excluded.body`).run(t.id, id, typeof rec.status === "string" ? rec.status : null, body);
        seen.set(id, body);
      }
      for (const id of [...seen.keys()]) {
        if (now.has(id)) continue;
        sql.prepare(`DELETE FROM ${c} WHERE tenant_id = ? AND id = ?`).run(t.id, id);
        seen.delete(id);
      }
    }
    sql.exec("COMMIT");
  } catch (err) {
    sql.exec("ROLLBACK");
    throw err;
  }
}

export function save() {
  const t = cur();
  if (t.timer) return;
  t.timer = setTimeout(() => {
    t.timer = null;
    try {
      flush(t);
    } catch (err) {
      console.error(`Could not save tenant ${t.id}:`, err);
    }
  }, 100);
}
/** Writes every pending change now. Called before the process exits. */
export function flushAll() {
  for (const t of tenants.values()) {
    if (t.timer) clearTimeout(t.timer);
    t.timer = null;
    flush(t);
  }
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

export function createTenant(name: string, owner: { name: string; role: string }): TenantInfo {
  const base = slug(name) || "client";
  let id = base;
  for (let n = 2; tenants.has(id); n++) id = `${base}-${n}`;
  const info: TenantInfo = { id, name, demo: false, createdAt: new Date().toISOString() };
  flush(mount(info, empty(info, [person(1, owner.name, owner.role, "", [], "", true)])));
  return info;
}

/** Clears a tenant's submissions and everything derived from them. Staff profiles and logins are setup, not data, so they stay. */
export function reset() {
  const t = cur();
  for (const dir of [uploadDir(), mediaDir()]) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(uploadDir(), { recursive: true });
  sql.prepare("DELETE FROM audit WHERE tenant_id = ?").run(t.id);
  t.db = { ...empty(t.db.tenant, t.db.people), seq: { ...emptySeq(), person: t.db.seq.person } };
  save();
}

export function audit(kind: AuditEntry["kind"], detail: string, extra: { job?: string | null; tool?: string } = {}) {
  const e: AuditEntry = { at: new Date().toISOString(), job: extra.job ?? null, kind, tool: extra.tool, detail };
  // The audit trail is append-only and goes straight to the database; memory keeps the recent tail for display.
  sql.prepare("INSERT INTO audit (tenant_id, at, kind, job, tool, detail) VALUES (?, ?, ?, ?, ?, ?)").run(cur().id, e.at, e.kind, e.job, e.tool ?? null, e.detail);
  db.audit.push(e);
  if (db.audit.length > AUDIT_KEPT) db.audit.splice(0, db.audit.length - AUDIT_KEPT);
}

export const nextId = (kind: keyof Db["seq"]) => {
  const prefix = { item: "E", decision: "Q", doc: "D", request: "R", job: "J", person: "P", note: "N" }[kind];
  return `${prefix}-${String(++db.seq[kind]).padStart(3, "0")}`;
};

// ---------------------------------------------------------------------------------------------
// Users and sessions. These are read and written with SQL directly; nothing is cached.

export type User = { id: string; tenantId: string; personId: string; email: string; isAdmin: boolean; hasPassword: boolean };
type UserRow = { id: string; tenant_id: string; person_id: string; email: string; password_hash: string | null; is_admin: number };
const toUser = (r: UserRow): User => ({ id: r.id, tenantId: r.tenant_id, personId: r.person_id, email: r.email, isAdmin: Boolean(r.is_admin), hasPassword: Boolean(r.password_hash) });

function hashPassword(password: string, salt = crypto.randomBytes(16).toString("hex")) {
  return `scrypt$${salt}$${crypto.scryptSync(password, salt, 64).toString("hex")}`;
}
function passwordMatches(password: string, stored: string | null) {
  if (!stored) return false;
  const [, salt, hash] = stored.split("$");
  const given = crypto.scryptSync(password, salt, 64);
  const want = Buffer.from(hash, "hex");
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}
const tokenHash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
const SESSION_DAYS = 14;

export const users = {
  /** Creates a login for a person, or replaces its password. A null password means the account cannot sign in with one. */
  set(tenant: string, personId: string, email: string, password: string | null, isAdmin: boolean): User {
    const existing = sql.prepare("SELECT * FROM users WHERE tenant_id = ? AND person_id = ?").get(tenant, personId) as UserRow | undefined;
    const id = existing?.id ?? crypto.randomUUID();
    const hash = password ? hashPassword(password) : (existing?.password_hash ?? null);
    sql.prepare("INSERT INTO users (id, tenant_id, person_id, email, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET email = excluded.email, password_hash = excluded.password_hash, is_admin = excluded.is_admin").run(id, tenant, personId, email, hash, isAdmin ? 1 : 0, new Date().toISOString());
    if (password && existing) sql.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    return toUser(sql.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow);
  },
  emailTaken: (email: string, exceptPerson?: { tenant: string; personId: string }) => {
    const r = sql.prepare("SELECT tenant_id, person_id FROM users WHERE email = ?").get(email) as { tenant_id: string; person_id: string } | undefined;
    return Boolean(r && !(exceptPerson && r.tenant_id === exceptPerson.tenant && r.person_id === exceptPerson.personId));
  },
  byTenant: (tenant: string) => (sql.prepare("SELECT * FROM users WHERE tenant_id = ?").all(tenant) as UserRow[]).map(toUser),
  forPerson: (tenant: string, personId: string) => {
    const r = sql.prepare("SELECT * FROM users WHERE tenant_id = ? AND person_id = ?").get(tenant, personId) as UserRow | undefined;
    return r ? toUser(r) : null;
  },
  check(email: string, password: string): User | null {
    const r = sql.prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;
    // Hash even when the account is unknown, so timing does not reveal which emails exist.
    if (!r) return void hashPassword(password, "0".repeat(32)), null;
    return passwordMatches(password, r.password_hash) ? toUser(r) : null;
  },
  remove: (tenant: string, personId: string) => void sql.prepare("DELETE FROM users WHERE tenant_id = ? AND person_id = ?").run(tenant, personId),
};

export const sessions = {
  open(userId: string) {
    const token = crypto.randomBytes(32).toString("base64url");
    sql.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(tokenHash(token), userId, new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString());
    return { token, maxAgeSeconds: SESSION_DAYS * 86_400 };
  },
  user(token: string): User | null {
    const r = sql.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?").get(tokenHash(token), new Date().toISOString()) as UserRow | undefined;
    return r ? toUser(r) : null;
  },
  close: (token: string) => void sql.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash(token)),
  sweep: () => void sql.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(new Date().toISOString()),
};

// ---------------------------------------------------------------------------------------------

function boot() {
  fs.mkdirSync(TENANTS_DIR, { recursive: true });
  // One-time moves from the earlier file stores: a single db.json, then one db.json per tenant.
  const legacy = path.join(DATA_DIR, "db.json");
  if (fs.existsSync(legacy) && !fs.existsSync(path.join(TENANTS_DIR, "riverside"))) {
    const dir = path.join(TENANTS_DIR, "riverside");
    fs.mkdirSync(dir, { recursive: true });
    for (const f of ["db.json", "uploads", "vault"]) if (fs.existsSync(path.join(DATA_DIR, f))) fs.renameSync(path.join(DATA_DIR, f), path.join(dir, f));
  }
  const known = new Set((sql.prepare("SELECT id FROM tenants").all() as { id: string }[]).map((r) => r.id));
  for (const e of fs.readdirSync(TENANTS_DIR, { withFileTypes: true })) {
    const file = path.join(TENANTS_DIR, e.name, "db.json");
    if (!e.isDirectory() || known.has(e.name) || !fs.existsSync(file)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      const info: TenantInfo = { id: e.name, name: raw.tenant?.name ?? e.name, demo: Boolean(raw.tenant?.demo), createdAt: raw.tenant?.createdAt ?? new Date().toISOString() };
      const data = normalise({ ...empty(info), ...raw, tenant: info } as Db);
      const t = mount(info, data);
      flush(t);
      for (const a of data.audit) sql.prepare("INSERT INTO audit (tenant_id, at, kind, job, tool, detail) VALUES (?, ?, ?, ?, ?, ?)").run(info.id, a.at, a.kind, a.job ?? null, a.tool ?? null, a.detail);
      fs.renameSync(file, file + ".imported");
      tenants.delete(info.id);
      console.log(`Imported ${info.name} into the database.`);
    } catch (err) {
      console.error(`Could not import tenant ${e.name}:`, err);
    }
  }
  for (const row of sql.prepare("SELECT * FROM tenants ORDER BY created_at").all() as Parameters<typeof loadTenant>[0][]) {
    try {
      loadTenant(row);
    } catch (err) {
      console.error(`Could not load tenant ${row.id}:`, err);
    }
  }
  if (!tenants.has("riverside")) {
    const info: TenantInfo = { id: "riverside", name: "Riverside Precision Machining", demo: true, createdAt: new Date().toISOString() };
    flush(mount(info, empty(info, riversidePeople())));
  }
  // The demo client gets a login per person. They can sign in with STASIS_DEMO_PASSWORD when it is set.
  const demo = tenants.get("riverside")!;
  if (demo.db.tenant.demo) {
    // With one-click demo sign-in on, the demo client also has its outside ISO consultant on the roster: an
    // administrator (people, logins, agent settings) who holds no shop records and has no signing rights.
    if (process.env.STASIS_DEMO_LOGIN === "1" && !demo.db.people.some((p) => p.role === CONSULTANT_ROLE)) {
      inTenant("riverside", () => {
        db.people.push({ ...person(0, "Priya Shah", CONSULTANT_ROLE, "Outside ISO 9001 consultant who is getting Riverside ready for certification. Sets up the roster and logins, watches the readiness map and the agent's work. Holds no shop records.", ["ISO 9001 clauses and what an auditor asks for", "how the readiness map is graded"], "Off site; email."), id: nextId("person") });
        save();
      });
    }
    for (const p of demo.db.people) {
      const email = `${p.name.split(" ")[0].toLowerCase()}@riverside.demo`;
      const have = users.forPerson("riverside", p.id);
      if (!have && !users.emailTaken(email)) users.set("riverside", p.id, email, process.env.STASIS_DEMO_PASSWORD || null, p.role === "Owner" || p.role === CONSULTANT_ROLE);
      else if (have && process.env.STASIS_DEMO_PASSWORD && !have.hasPassword) users.set("riverside", p.id, have.email, process.env.STASIS_DEMO_PASSWORD, have.isAdmin);
    }
  }
  sessions.sweep();
}

boot();
