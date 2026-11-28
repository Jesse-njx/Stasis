// Stasis host: the human-facing API, the raw file store, and the mount point for the agent API.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import multer from "multer";
import * as agent from "./agent.ts";
import { CLAUSES, GROUPS, clauseById } from "./clauses.ts";
import * as domain from "./domain.ts";
import { audit, createTenant, db, hasTenant, inTenant, listTenants, nextId, reset, ROOT, save, tenantId, tenantIds, tenantUploadDir, uploadDir } from "./store.ts";
import type { Item, Person } from "./store.ts";
import * as vault from "./vault.ts";

const app = express();
app.use("/agent", agent.agentRouter());
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(ROOT, "web")));

// Everything a client owns lives under /api/t/<tenant>/. Each handler runs inside that tenant and can reach no other.
const api = express.Router({ mergeParams: true });
type TReq = express.Request<{ tenant: string; id?: string }>;
api.use((req: TReq, res, next) => (hasTenant(req.params.tenant) ? next() : void res.status(404).json({ error: "Unknown client." })));
const T =
  (fn: (req: TReq, res: express.Response) => unknown): express.RequestHandler<{ tenant: string; id?: string }> =>
  (req, res, next) => {
    try {
      Promise.resolve(inTenant(req.params.tenant, () => fn(req, res))).catch(next);
    } catch (err) {
      next(err);
    }
  };

const upload = multer({
  storage: multer.diskStorage({ destination: (req, _file, cb) => cb(null, tenantUploadDir((req as unknown as TReq).params.tenant)), filename: (_req, _file, cb) => cb(null, crypto.randomUUID()) }),
  limits: { fileSize: 25 * 1024 * 1024, files: 100 },
});

const who = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 80) : "Unknown");
const fail = (res: express.Response, status: number, err: unknown) => res.status(status).json({ error: err instanceof Error ? err.message : String(err) });

function addItem(filename: string, stored: string, mime: string, size: number, by: string, requestId?: string): Item {
  const it: Item = { id: nextId("item"), filename, stored, mime, size, by, at: new Date().toISOString(), status: "queued", ...(requestId ? { requestId } : {}) };
  db.items.push(it);
  return it;
}
function addText(filename: string, text: string, by: string, requestId?: string) {
  const stored = crypto.randomUUID();
  fs.writeFileSync(path.join(uploadDir(), stored), text);
  return addItem(filename, stored, "text/plain", Buffer.byteLength(text), by, requestId);
}
// Browsers send multipart file names as latin1 bytes; recover UTF-8 names.
const uploadName = (f: Express.Multer.File) => path.basename(Buffer.from(f.originalname, "latin1").toString("utf8"));
const stamp = () => new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "");

api.get("/state", T((_req, res) => {
  const byClause = domain.evidenceByClause();
  res.json({
    agent: {
      mode: agent.aiEnabled ? "dsh" : "offline",
      model: agent.aiEnabled ? agent.MODEL : null,
      status: agent.agent.status,
      error: agent.agent.error,
      registry: agent.agent.registry,
      current: agent.agent.currentTenant === tenantId() ? agent.agent.current : null,
      busyElsewhere: Boolean(agent.agent.currentTenant && agent.agent.currentTenant !== tenantId()),
      policy: agent.policy,
    },
    tenant: db.tenant,
    notes: db.notes,
    busy: { jobs: db.jobs.filter((j) => j.status === "queued" || j.status === "running").map((j) => ({ id: j.id, type: j.type, status: j.status })) },
    groups: GROUPS,
    people: db.people.map((p) => ({
      ...p,
      open: db.requests.filter((r) => r.to === p.name && r.status === "open").length,
      answered: db.requests.filter((r) => r.to === p.name && r.status === "answered").length,
      submitted: db.items.filter((i) => i.by === p.name).length,
    })),
    clauses: CLAUSES.map(({ kw, naHint, ...c }) => ({
      ...c,
      assessment: db.assessments.find((a) => a.clause === c.id) ?? null,
      evidence: (byClause[c.id] ?? []).map((x) => ({ item: x.item, filename: x.filename, by: x.by, ...x.e })),
      documents: db.documents.filter((d) => d.clause === c.id && d.status !== "rejected"),
      requests: db.requests.filter((r) => r.clause === c.id),
    })),
    items: db.items.map(({ stored, ...i }) => ({ ...i, kind: domain.itemKind(i) })),
    decisions: db.decisions,
    requests: db.requests,
    gauges: domain.gaugeRegister(),
    readiness: domain.readiness(),
    assessedAt: db.assessedAt,
    assessError: db.assessError,
    jobs: db.jobs.slice(-40).reverse(),
    audit: db.audit.slice(-150).reverse(),
  });
}));

api.post("/dump", upload.array("files"), T((req, res) => {
  const files = (req.files as Express.Multer.File[]) ?? [];
  const by = who(req.body?.by);
  for (const f of files) addItem(uploadName(f), f.filename, f.mimetype, f.size, by);
  save();
  agent.queueSubmissions();
  res.json({ added: files.length });
}));

api.post("/note", T((req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) return fail(res, 400, "The note is empty.");
  const by = who(req.body?.by);
  addText(`note ${stamp()} ${by.split(" ")[0].toLowerCase()}.txt`, text, by);
  save();
  agent.queueSubmissions();
  res.json({ added: 1 });
}));

// A staff member answers a request the agent raised. The answer is just another submission.
api.post("/requests/:id/answer", upload.array("files"), T((req, res) => {
  const r = db.requests.find((x) => x.id === req.params.id);
  if (!r) return fail(res, 404, "Unknown request.");
  if (r.status !== "open") return fail(res, 400, "This request is already closed.");
  const by = who(req.body?.by);
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  const files = (req.files as Express.Multer.File[]) ?? [];
  if (!text && !files.length) return fail(res, 400, "Add a sentence or a file.");
  if (text) r.answerItems.push(addText(`answer ${r.id} ${stamp()}.txt`, `Question from Stasis to ${r.to} (clause ${r.clause}): ${r.question}\n\nAnswer from ${by}:\n${text}`, by, r.id).id);
  for (const f of files) r.answerItems.push(addItem(uploadName(f), f.filename, f.mimetype, f.size, by, r.id).id);
  r.status = "answered";
  r.closedAt = new Date().toISOString();
  save();
  agent.queueSubmissions();
  res.json(r);
}));

api.post("/requests/:id/dismiss", T((req, res) => {
  const r = db.requests.find((x) => x.id === req.params.id);
  if (!r || r.status !== "open") return fail(res, 400, "This request is not open.");
  r.status = "dismissed";
  r.dismissNote = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 300) : "";
  r.closedAt = new Date().toISOString();
  audit("rule", `${who(req.body?.by)} declined ${r.id}${r.dismissNote ? `: ${r.dismissNote}` : ""}`);
  // The next check sees the decline and can pick someone else from the profiles.
  agent.touch(r.clause);
  agent.enqueue("assess");
  res.json(r);
}));

api.post("/demo", T((_req, res) => {
  if (!db.tenant.demo) return fail(res, 400, "The demo dump belongs to the demo client only.");
  const dir = path.join(ROOT, "demo-data");
  const manifest: Record<string, string> = JSON.parse(fs.readFileSync(path.join(dir, "_submitters.json"), "utf8"));
  const have = new Set(db.items.map((i) => i.filename));
  let added = 0;
  for (const [name, by] of Object.entries(manifest)) {
    if (have.has(name)) continue;
    addText(name, fs.readFileSync(path.join(dir, name), "utf8"), by);
    added++;
  }
  save();
  agent.queueSubmissions();
  res.json({ added });
}));

api.post("/reset", T(async (_req, res) => {
  if (agent.agent.currentTenant === tenantId()) await agent.stopHarness();
  reset();
  vault.rebuildVault();
  res.json({ ok: true });
}));

api.post("/assess", T((_req, res) => {
  agent.enqueue("assess", { full: true });
  res.json({ ok: true });
}));

api.post("/items/:id/retry", T((req, res) => {
  const it = db.items.find((i) => i.id === req.params.id);
  if (!it) return fail(res, 404, "Unknown submission.");
  if (it.status === "error") it.status = "queued";
  save();
  agent.queueSubmissions();
  res.json({ ok: true });
}));

// Raw submissions are untrusted. Only images and PDFs are served as themselves; everything else is plain text.
function sendRaw(res: express.Response, file: string, name: string) {
  const ext = path.extname(name).toLowerCase();
  const type = ext === ".pdf" ? "application/pdf" : domain.IMAGE_TYPES[ext] ?? "text/plain; charset=utf-8";
  res.set({ "Content-Type": type, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox", "Content-Disposition": "inline" });
  fs.createReadStream(file).pipe(res);
}
api.get("/items/:id/raw", T((req, res) => {
  const it = db.items.find((i) => i.id === req.params.id);
  if (!it) return void res.status(404).send("Unknown submission.");
  sendRaw(res, domain.itemPath(it), it.filename);
}));

api.get("/vault", T((_req, res) => res.json({ tree: vault.tree() })));
api.get("/vault/file", T((req, res) => {
  const file = vault.resolve(String(req.query.path ?? ""));
  if (!file) return void res.status(404).send("Not found.");
  sendRaw(res, file, file);
}));

api.post("/clauses/:id/draft", T((req, res) => {
  if (!clauseById(req.params.id)) return fail(res, 404, "Unknown clause.");
  agent.enqueue("draft", { clause: req.params.id });
  res.json({ ok: true });
}));

api.post("/decisions/:id", T((req, res) => {
  const action = req.body?.action;
  if (action !== "approve" && action !== "reject") return fail(res, 400, "Action must be approve or reject.");
  try {
    const d = domain.decide(req.params.id, action, who(req.body?.by));
    agent.touch(d.clause);
    if (d.effect.type !== "none") agent.enqueue("assess");
    else vault.rebuildVault();
    res.json(d);
  } catch (err) {
    fail(res, 400, err);
  }
}));

// Staff profiles. Only people edit them; the agent reads them and can only suggest notes.
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
function profileFrom(body: Record<string, unknown>): Omit<Person, "id" | "active"> {
  const knows = Array.isArray(body?.knows) ? body.knows : String(body?.knows ?? "").split(/[\n,;]/);
  return { name: clean(body?.name, 80), role: clean(body?.role, 60), does: clean(body?.does, 800), knows: knows.map((k) => clean(k, 120)).filter(Boolean).slice(0, 20), reach: clean(body?.reach, 200) };
}
api.post("/people", T((req, res) => {
  const p = profileFrom(req.body);
  if (!p.name || !p.role) return fail(res, 400, "A profile needs a name and a role.");
  if (db.people.some((x) => x.name.toLowerCase() === p.name.toLowerCase())) return fail(res, 400, "Someone with that name is already on the roster.");
  const person: Person = { id: nextId("person"), ...p, active: true };
  db.people.push(person);
  audit("rule", `${who(req.body?.by)} added ${person.name} to the roster`);
  res.json(person);
}));
api.post("/people/:id", T((req, res) => {
  const person = db.people.find((x) => x.id === req.params.id);
  if (!person) return fail(res, 404, "Unknown person.");
  const p = profileFrom(req.body);
  if (!p.name || !p.role) return fail(res, 400, "A profile needs a name and a role.");
  if (db.people.some((x) => x !== person && x.name.toLowerCase() === p.name.toLowerCase())) return fail(res, 400, "Someone with that name is already on the roster.");
  if (p.name !== person.name) {
    for (const r of db.requests) if (r.to === person.name) r.to = p.name;
    for (const i of db.items) if (i.by === person.name) i.by = p.name;
  }
  Object.assign(person, p, { active: req.body?.active !== false });
  audit("rule", `${who(req.body?.by)} updated the profile of ${person.name}${person.active ? "" : " (no longer on the roster)"}`);
  res.json(person);
}));
api.post("/notes/:id", T((req, res) => {
  const n = db.notes.find((x) => x.id === req.params.id);
  const action = req.body?.action;
  if (!n || n.status !== "suggested") return fail(res, 400, "This note is not waiting for a decision.");
  if (action !== "accept" && action !== "reject") return fail(res, 400, "Action must be accept or reject.");
  n.status = action === "accept" ? "accepted" : "rejected";
  n.decidedBy = who(req.body?.by);
  audit("rule", `${n.decidedBy} ${n.status} profile note ${n.id}`);
  res.json(n);
}));

api.get("/audit-pack.md", T((_req, res) => {
  const out: string[] = [];
  const walk = (nodes: vault.Node[]) => {
    for (const n of nodes) {
      if (n.dir) walk(n.children ?? []);
      else if (n.name.endsWith(".md") && !n.path.startsWith("5 Submissions/") && !n.path.includes("/evidence/")) out.push(fs.readFileSync(vault.resolve(n.path)!, "utf8"));
    }
  };
  walk(vault.tree());
  res.set({ "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": 'attachment; filename="iso9001-readiness-pack.md"' });
  res.send(out.join("\n\n---\n\n") || "Nothing has been dumped yet.\n");
}));

app.get("/api/tenants", (_req, res) => res.json({ tenants: listTenants() }));
app.post("/api/tenants", (req, res) => {
  const name = clean(req.body?.name, 80);
  const owner = clean(req.body?.owner, 80);
  if (!name || !owner) return fail(res, 400, "A client needs a company name and the name of its owner or quality lead.");
  res.json(createTenant(name, { name: owner, role: clean(req.body?.role, 60) || "Owner" }));
});
app.use("/api/t/:tenant", api);

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  fail(res, err instanceof multer.MulterError ? 400 : 500, err instanceof multer.MulterError ? `Upload rejected: ${err.message}` : err);
});

const port = Number(process.env.PORT) || 4100;
app.listen(port, "127.0.0.1", () => {
  console.log(`Stasis running at http://localhost:${port}`);
  console.log(agent.aiEnabled ? `Agent: ${agent.MODEL} inside DeepSeek Harness, restricted by dsh/policy.json` : "Offline mode: no LLM_API_KEY; using keyword heuristics instead of the agent.");
  agent.init(port);
});

// A daily check, so gaps get chased even when nobody dumps anything.
const DAY = 24 * 60 * 60 * 1000;
setInterval(() => {
  for (const t of tenantIds())
    inTenant(t, () => {
      if (db.items.length && db.assessedAt && Date.now() - Date.parse(db.assessedAt) > DAY) agent.enqueue("assess", { full: true });
    });
}, 60 * 60 * 1000).unref();

for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => void agent.stopHarness().finally(() => process.exit(0)));
