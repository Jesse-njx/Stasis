// Stasis host: the human-facing API, the raw file store, and the mount point for the agent API.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import multer from "multer";
import * as agent from "./agent.ts";
import { CLAUSES, GROUPS, clauseById } from "./clauses.ts";
import * as domain from "./domain.ts";
import { audit, db, nextId, reset, ROOT, save, UPLOAD_DIR } from "./store.ts";
import type { Item } from "./store.ts";
import * as vault from "./vault.ts";

const app = express();
app.use("/agent", agent.agentRouter());
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(ROOT, "web")));

const upload = multer({
  storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_req, _file, cb) => cb(null, crypto.randomUUID()) }),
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
  fs.writeFileSync(path.join(UPLOAD_DIR, stored), text);
  return addItem(filename, stored, "text/plain", Buffer.byteLength(text), by, requestId);
}
// Browsers send multipart file names as latin1 bytes; recover UTF-8 names.
const uploadName = (f: Express.Multer.File) => path.basename(Buffer.from(f.originalname, "latin1").toString("utf8"));
const stamp = () => new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", "");

app.get("/api/state", (_req, res) => {
  const byClause = domain.evidenceByClause();
  res.json({
    agent: {
      mode: agent.aiEnabled ? "dsh" : "offline",
      model: agent.aiEnabled ? agent.MODEL : null,
      status: agent.agent.status,
      error: agent.agent.error,
      registry: agent.agent.registry,
      current: agent.agent.current,
      policy: agent.policy,
    },
    busy: { jobs: db.jobs.filter((j) => j.status === "queued" || j.status === "running").map((j) => ({ id: j.id, type: j.type, status: j.status })) },
    groups: GROUPS,
    people: db.people,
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
});

app.post("/api/dump", upload.array("files"), (req, res) => {
  const files = (req.files as Express.Multer.File[]) ?? [];
  const by = who(req.body?.by);
  for (const f of files) addItem(uploadName(f), f.filename, f.mimetype, f.size, by);
  save();
  agent.queueSubmissions();
  res.json({ added: files.length });
});

app.post("/api/note", (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) return fail(res, 400, "The note is empty.");
  const by = who(req.body?.by);
  addText(`note ${stamp()} ${by.split(" ")[0].toLowerCase()}.txt`, text, by);
  save();
  agent.queueSubmissions();
  res.json({ added: 1 });
});

// A staff member answers a request the agent raised. The answer is just another submission.
app.post("/api/requests/:id/answer", upload.array("files"), (req, res) => {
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
});

app.post("/api/requests/:id/dismiss", (req, res) => {
  const r = db.requests.find((x) => x.id === req.params.id);
  if (!r || r.status !== "open") return fail(res, 400, "This request is not open.");
  r.status = "dismissed";
  r.closedAt = new Date().toISOString();
  audit("rule", `${who(req.body?.by)} dismissed ${r.id}`);
  res.json(r);
});

app.post("/api/demo", (_req, res) => {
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
});

app.post("/api/reset", async (_req, res) => {
  await agent.stopHarness();
  reset();
  vault.rebuildVault();
  res.json({ ok: true });
});

app.post("/api/assess", (_req, res) => {
  agent.enqueue("assess");
  res.json({ ok: true });
});

app.post("/api/items/:id/retry", (req, res) => {
  const it = db.items.find((i) => i.id === req.params.id);
  if (!it) return fail(res, 404, "Unknown submission.");
  if (it.status === "error") it.status = "queued";
  save();
  agent.queueSubmissions();
  res.json({ ok: true });
});

// Raw submissions are untrusted. Only images and PDFs are served as themselves; everything else is plain text.
function sendRaw(res: express.Response, file: string, name: string) {
  const ext = path.extname(name).toLowerCase();
  const type = ext === ".pdf" ? "application/pdf" : domain.IMAGE_TYPES[ext] ?? "text/plain; charset=utf-8";
  res.set({ "Content-Type": type, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox", "Content-Disposition": "inline" });
  fs.createReadStream(file).pipe(res);
}
app.get("/api/items/:id/raw", (req, res) => {
  const it = db.items.find((i) => i.id === req.params.id);
  if (!it) return void res.status(404).send("Unknown submission.");
  sendRaw(res, domain.itemPath(it), it.filename);
});

app.get("/api/vault", (_req, res) => res.json({ tree: vault.tree() }));
app.get("/api/vault/file", (req, res) => {
  const file = vault.resolve(String(req.query.path ?? ""));
  if (!file) return void res.status(404).send("Not found.");
  sendRaw(res, file, file);
});

app.post("/api/clauses/:id/draft", (req, res) => {
  if (!clauseById(req.params.id)) return fail(res, 404, "Unknown clause.");
  agent.enqueue("draft", { clause: req.params.id });
  res.json({ ok: true });
});

app.post("/api/decisions/:id", (req, res) => {
  const action = req.body?.action;
  if (action !== "approve" && action !== "reject") return fail(res, 400, "Action must be approve or reject.");
  try {
    const d = domain.decide(req.params.id, action, who(req.body?.by));
    if (d.effect.type !== "none") agent.enqueue("assess");
    else vault.rebuildVault();
    res.json(d);
  } catch (err) {
    fail(res, 400, err);
  }
});

app.get("/api/audit-pack.md", (_req, res) => {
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
});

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
  if (db.items.length && db.assessedAt && Date.now() - Date.parse(db.assessedAt) > DAY) agent.enqueue("assess");
}, 60 * 60 * 1000).unref();

for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => void agent.stopHarness().finally(() => process.exit(0)));
