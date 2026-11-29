// Stasis host: the human-facing API, the raw file store, and the mount point for the agent API.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import multer from "multer";
import * as agent from "./agent.ts";
import { CLAUSES, GROUPS, clauseById } from "./clauses.ts";
import * as domain from "./domain.ts";
import * as media from "./media.ts";
import { audit, CONSULTANT_ROLE, createTenant, db, flushAll, hasTenant, inTenant, nextId, reset, ROOT, save, sessions, tenantId, tenantIds, tenantUploadDir, uploadDir, users } from "./store.ts";
import type { Item, Person, Segment, User } from "./store.ts";
import * as vault from "./vault.ts";

const app = express();
app.set("trust proxy", "loopback"); // so a TLS-terminating proxy on this machine makes the session cookie Secure
app.use("/agent", agent.agentRouter());
app.use(express.json({ limit: "1mb" }));
// The landing page is the front door at "/", the app lives at "/app" (its hash routes, #/map and so on,
// work unchanged). Both pages load their assets from the same static folder by relative path.
const WEB = path.join(ROOT, "web");
app.get("/", (_req, res) => res.sendFile(path.join(WEB, "landing.html")));
// "/app/" goes to "/app" so the page's relative asset paths keep resolving from the root.
app.get("/app", (req, res) => (req.path.endsWith("/") ? res.redirect(301, "../app") : res.sendFile(path.join(WEB, "index.html"))));
app.use(express.static(WEB, { index: false }));

const fail = (res: express.Response, status: number, err: unknown) => res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// ---------------------------------------------------------------------------------------------
// Sign-in. A session is a random token in an HttpOnly cookie; only its hash is stored.

const COOKIE = "stasis_session";
const DEMO_LOGIN = process.env.STASIS_DEMO_LOGIN === "1";
const sessionToken = (req: express.Request) => (req.headers.cookie ?? "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? "";
const currentUser = (req: express.Request): User | null => (sessionToken(req) ? sessions.user(sessionToken(req)) : null);
function signIn(req: express.Request, res: express.Response, user: User) {
  const s = sessions.open(user.id);
  res.setHeader("Set-Cookie", `${COOKIE}=${s.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${s.maxAgeSeconds}${req.secure ? "; Secure" : ""}`);
  res.json({ tenant: user.tenantId });
}
// Slows down password guessing: a handful of failures per address and per account, then a wait.
const failures = new Map<string, { n: number; until: number }>();
const blocked = (key: string) => (failures.get(key)?.until ?? 0) > Date.now();
function failed(key: string) {
  const f = failures.get(key) ?? { n: 0, until: 0 };
  f.n++;
  if (f.n >= 5) Object.assign(f, { n: 0, until: Date.now() + 60_000 });
  failures.set(key, f);
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Which demo person stands for each role a visitor expects to try: the administrator, the client, a worker.
const demoAs = (p: Person) => (p.role === CONSULTANT_ROLE ? "admin" : p.role === "Owner" ? "client" : p.role === "Supervisor" ? "worker" : null);

app.get("/api/auth/me", (req, res) => {
  const u = currentUser(req);
  res.json({
    user: u ? { tenant: u.tenantId, email: u.email } : null,
    demo: DEMO_LOGIN && hasTenant("riverside") ? inTenant("riverside", () => (db.tenant.demo ? { client: db.tenant.name, people: db.people.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name, role: p.role, as: demoAs(p) })) } : null)) : null,
  });
});
app.post("/api/auth/login", (req, res) => {
  const email = clean(req.body?.email, 200);
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const keys = [`ip:${req.ip}`, `email:${email.toLowerCase()}`];
  if (keys.some(blocked)) return fail(res, 429, "Too many attempts. Wait a minute and try again.");
  const user = email && password ? users.check(email, password) : null;
  if (!user) return void keys.forEach(failed), fail(res, 401, "Email or password is wrong.");
  signIn(req, res, user);
});
app.post("/api/auth/logout", (req, res) => {
  if (sessionToken(req)) sessions.close(sessionToken(req));
  res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  res.json({ ok: true });
});
// A new client signs itself up: the company, and the first person, who becomes its administrator.
app.post("/api/auth/signup", (req, res) => {
  const company = clean(req.body?.company, 80);
  const name = clean(req.body?.name, 80);
  const email = clean(req.body?.email, 200);
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!company || !name) return fail(res, 400, "Enter the company name and your name.");
  if (!EMAIL.test(email)) return fail(res, 400, "Enter a valid email address.");
  if (password.length < 10) return fail(res, 400, "Choose a password of at least 10 characters.");
  if (users.emailTaken(email)) return fail(res, 400, "That email already has an account. Sign in instead.");
  const t = createTenant(company, { name, role: clean(req.body?.role, 60) || "Owner" });
  signIn(req, res, users.set(t.id, "P-001", email, password, true));
});
// Demo only (STASIS_DEMO_LOGIN=1): step into the demo client as one of its people, without a password.
app.post("/api/auth/demo", (req, res) => {
  if (!DEMO_LOGIN || !hasTenant("riverside") || !inTenant("riverside", () => db.tenant.demo)) return fail(res, 404, "Demo sign-in is off.");
  const user = users.forPerson("riverside", clean(req.body?.person, 20));
  if (!user) return fail(res, 404, "Unknown demo person.");
  seedDemo();
  signIn(req, res, user);
});
app.post("/api/auth/password", (req, res) => {
  const u = currentUser(req);
  if (!u) return fail(res, 401, "Sign in first.");
  const next = typeof req.body?.next === "string" ? req.body.next : "";
  if (next.length < 10) return fail(res, 400, "Choose a password of at least 10 characters.");
  if (u.hasPassword && !users.check(u.email, typeof req.body?.current === "string" ? req.body.current : "")) return fail(res, 401, "The current password is wrong.");
  users.set(u.tenantId, u.personId, u.email, next, u.isAdmin);
  signIn(req, res, u);
});

// ---------------------------------------------------------------------------------------------
// Everything a client owns lives under /api/t/<tenant>/. A request gets in only with a session that
// belongs to that tenant; each handler then runs inside the tenant and can reach no other.
const api = express.Router({ mergeParams: true });
type TReq = express.Request<{ tenant: string; id?: string }>;
type Me = { user: User; person: Person; name: string; label: string; canSign: boolean; isAdmin: boolean };
api.use((req: TReq, res, next) => {
  const user = currentUser(req);
  if (!user) return void res.status(401).json({ error: "Sign in first." });
  // The same answer whether the client does not exist or is someone else's.
  if (user.tenantId !== req.params.tenant || !hasTenant(req.params.tenant)) return void res.status(403).json({ error: "You do not have access to this client." });
  const person = inTenant(user.tenantId, () => db.people.find((p) => p.id === user.personId && p.active));
  if (!person) return void res.status(403).json({ error: "This account is no longer on the roster." });
  res.locals.me = { user, person, name: person.name, label: `${person.name} (${person.role})`, canSign: person.canSign, isAdmin: user.isAdmin } satisfies Me;
  next();
});
const me = (res: express.Response) => res.locals.me as Me;
const need = (res: express.Response, ok: boolean, what: string) => (ok ? true : (fail(res, 403, `Only ${what} can do this.`), false));
const T =
  (fn: (req: TReq, res: express.Response) => unknown): express.RequestHandler<{ tenant: string; id?: string }> =>
  (req, res, next) => {
    try {
      // Every change a person makes is written through, even when the handler itself forgets to save.
      // save() is debounced and writes only what changed, so this costs nothing on a read.
      const write = req.method !== "GET" ? () => inTenant(req.params.tenant, save) : () => {};
      Promise.resolve(inTenant(req.params.tenant, () => fn(req, res)))
        .then(write, (err) => (write(), next(err)))
        .catch(next);
    } catch (err) {
      next(err);
    }
  };

const upload = multer({
  storage: multer.diskStorage({ destination: (req, _file, cb) => cb(null, tenantUploadDir((req as unknown as TReq).params.tenant)), filename: (_req, _file, cb) => cb(null, crypto.randomUUID()) }),
  limits: { fileSize: 600 * 1024 * 1024, files: 100 },
});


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
  const m = me(res);
  const logins = m.isAdmin ? users.byTenant(tenantId()) : [];
  res.json({
    me: { personId: m.person.id, name: m.name, role: m.person.role, label: m.label, email: m.user.email, hasPassword: m.user.hasPassword, canSign: m.canSign, isAdmin: m.isAdmin },
    routes: media.describeRoutes(),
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
      login: logins.find((u) => u.personId === p.id)?.email ?? null,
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

// What the in-page recorder sends along with a video: live captions with their times, and the length.
function recorded(body: Record<string, unknown>): Item["media"] | undefined {
  let transcript: Segment[] = [];
  try {
    const raw = JSON.parse(typeof body?.transcript === "string" ? body.transcript : "[]");
    if (Array.isArray(raw)) transcript = raw.filter((s) => typeof s?.text === "string" && s.text.trim() && Number.isFinite(s.start)).slice(0, 2000).map((s) => ({ start: Math.max(0, Number(s.start)), end: Math.max(0, Number(s.end) || Number(s.start)), text: String(s.text).trim().slice(0, 1000) }));
  } catch {
    /* no captions */
  }
  const duration = Number(body?.duration) || 0;
  return transcript.length || duration ? { duration, hasAudio: true, transcript, transcriptSource: transcript.length ? "recorder" : "none", looks: [] } : undefined;
}

api.post("/dump", upload.array("files"), T((req, res) => {
  const files = (req.files as Express.Multer.File[]) ?? [];
  const by = me(res).name;
  const rec = files.length === 1 ? recorded(req.body) : undefined;
  for (const f of files) Object.assign(addItem(uploadName(f), f.filename, f.mimetype, f.size, by), rec && domain.isMedia({ filename: uploadName(f) }) ? { media: rec } : {});
  save();
  agent.queueSubmissions();
  res.json({ added: files.length });
}));

api.post("/note", T((req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) return fail(res, 400, "The note is empty.");
  const by = me(res).name;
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
  const by = me(res).name;
  if (!need(res, r.to === by || me(res).isAdmin, `${r.to} or an administrator`)) return;
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  const files = (req.files as Express.Multer.File[]) ?? [];
  if (!text && !files.length) return fail(res, 400, "Add a sentence or a file.");
  if (text) r.answerItems.push(addText(`answer ${r.id} ${stamp()}.txt`, `Question from Stasis to ${r.to} (clause ${r.clause}): ${r.question}\n\nAnswer from ${by}:\n${text}`, by, r.id).id);
  const rec = files.length === 1 ? recorded(req.body) : undefined;
  for (const f of files) {
    const it = addItem(uploadName(f), f.filename, f.mimetype, f.size, by, r.id);
    if (rec && domain.isMedia(it)) it.media = rec;
    r.answerItems.push(it.id);
  }
  r.status = "answered";
  r.closedAt = new Date().toISOString();
  save();
  agent.queueSubmissions();
  res.json(r);
}));

api.post("/requests/:id/dismiss", T((req, res) => {
  const r = db.requests.find((x) => x.id === req.params.id);
  if (!r || r.status !== "open") return fail(res, 400, "This request is not open.");
  if (!need(res, r.to === me(res).name || me(res).isAdmin, `${r.to} or an administrator`)) return;
  r.status = "dismissed";
  r.dismissNote = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 300) : "";
  r.closedAt = new Date().toISOString();
  audit("rule", `${me(res).label} declined ${r.id}${r.dismissNote ? `: ${r.dismissNote}` : ""}`);
  // The next check sees the decline and can pick someone else from the profiles.
  agent.touch(r.clause);
  agent.enqueue("assess");
  res.json(r);
}));

// Adds the Riverside demo files that are not in the vault yet and queues them. Call inside the demo tenant.
function loadDemoDump(offline = false) {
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
  agent.queueSubmissions(offline);
  return added;
}

// A demo visitor should land on a filled board, not an empty one: when the demo client has nothing in it,
// the dump is loaded and filed on the offline heuristics, which takes well under a second and needs no model.
function seedDemo() {
  if (!DEMO_LOGIN || !hasTenant("riverside")) return;
  inTenant("riverside", () => {
    if (!db.tenant.demo || db.items.length) return;
    const added = loadDemoDump(true);
    if (added) audit("rule", `Demo client seeded with ${added} files from the Riverside demo dump (offline heuristics).`);
  });
}

api.post("/demo", T((_req, res) => {
  if (!db.tenant.demo) return fail(res, 400, "The demo dump belongs to the demo client only.");
  if (!need(res, me(res).isAdmin, "an administrator")) return;
  res.json({ added: loadDemoDump() });
}));

api.post("/reset", T(async (_req, res) => {
  if (!need(res, me(res).isAdmin, "an administrator")) return;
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

// Raw submissions are untrusted. Images, recordings and PDFs are served as themselves; everything else is plain text.
function sendRaw(res: express.Response, file: string, name: string) {
  const ext = path.extname(name).toLowerCase();
  const type = ext === ".pdf" ? "application/pdf" : domain.IMAGE_TYPES[ext] ?? domain.VIDEO_TYPES[ext] ?? domain.AUDIO_TYPES[ext] ?? "text/plain; charset=utf-8";
  // sendFile answers Range requests, which a video player needs to seek.
  res.sendFile(file, { dotfiles: "allow", headers: { "Content-Type": type, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox", "Content-Disposition": "inline" } });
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
    if (!need(res, me(res).canSign, "someone with signing rights")) return;
    const d = domain.decide(req.params.id!, action, me(res).label);
    agent.touch(d.clause);
    if (d.effect.type !== "none") agent.enqueue("assess");
    else vault.rebuildVault();
    res.json(d);
  } catch (err) {
    fail(res, 400, err);
  }
}));

// Staff profiles. Only people edit them; the agent reads them and can only suggest notes.
function profileFrom(body: Record<string, unknown>): Omit<Person, "id" | "active"> {
  const knows = Array.isArray(body?.knows) ? body.knows : String(body?.knows ?? "").split(/[\n,;]/);
  return { name: clean(body?.name, 80), role: clean(body?.role, 60), does: clean(body?.does, 800), knows: knows.map((k) => clean(k, 120)).filter(Boolean).slice(0, 20), reach: clean(body?.reach, 200), canSign: body?.canSign === true };
}
api.post("/people", T((req, res) => {
  if (!need(res, me(res).isAdmin, "an administrator")) return;
  const p = profileFrom(req.body);
  if (!p.name || !p.role) return fail(res, 400, "A profile needs a name and a role.");
  if (db.people.some((x) => x.name.toLowerCase() === p.name.toLowerCase())) return fail(res, 400, "Someone with that name is already on the roster.");
  const person: Person = { id: nextId("person"), ...p, active: true };
  db.people.push(person);
  audit("rule", `${me(res).label} added ${person.name} to the roster`);
  res.json(person);
}));
api.post("/people/:id", T((req, res) => {
  if (!need(res, me(res).isAdmin, "an administrator")) return;
  const person = db.people.find((x) => x.id === req.params.id);
  if (!person) return fail(res, 404, "Unknown person.");
  const p = profileFrom(req.body);
  if (person.id === me(res).person.id && (req.body?.active === false || !p.canSign)) p.canSign = person.canSign;
  if (person.id === me(res).person.id && req.body?.active === false) return fail(res, 400, "You cannot remove yourself from the roster.");
  if (!p.name || !p.role) return fail(res, 400, "A profile needs a name and a role.");
  if (db.people.some((x) => x !== person && x.name.toLowerCase() === p.name.toLowerCase())) return fail(res, 400, "Someone with that name is already on the roster.");
  if (p.name !== person.name) {
    for (const r of db.requests) if (r.to === person.name) r.to = p.name;
    for (const i of db.items) if (i.by === person.name) i.by = p.name;
  }
  Object.assign(person, p, { active: req.body?.active !== false });
  if (!person.active) users.remove(tenantId(), person.id);
  audit("rule", `${me(res).label} updated the profile of ${person.name}${person.active ? "" : " (no longer on the roster; their login is closed)"}`);
  res.json(person);
}));
// Gives a person a login, or resets it. The temporary password is shown to the administrator once and stored only as a hash.
api.post("/people/:id/login", T((req, res) => {
  if (!need(res, me(res).isAdmin, "an administrator")) return;
  const person = db.people.find((x) => x.id === req.params.id && x.active);
  if (!person) return fail(res, 404, "Unknown person.");
  const email = clean(req.body?.email, 200);
  if (!EMAIL.test(email)) return fail(res, 400, "Enter a valid email address.");
  if (users.emailTaken(email, { tenant: tenantId(), personId: person.id })) return fail(res, 400, "That email already has an account.");
  const password = crypto.randomBytes(9).toString("base64url");
  const existing = users.forPerson(tenantId(), person.id);
  users.set(tenantId(), person.id, email, password, existing?.isAdmin ?? false);
  audit("rule", `${me(res).label} ${existing ? "reset" : "created"} the login of ${person.name}`);
  res.json({ email, password });
}));
api.post("/notes/:id", T((req, res) => {
  const n = db.notes.find((x) => x.id === req.params.id);
  const action = req.body?.action;
  if (!need(res, me(res).isAdmin || me(res).canSign, "an administrator")) return;
  if (!n || n.status !== "suggested") return fail(res, 400, "This note is not waiting for a decision.");
  if (action !== "accept" && action !== "reject") return fail(res, 400, "Action must be accept or reject.");
  n.status = action === "accept" ? "accepted" : "rejected";
  n.decidedBy = me(res).label;
  audit("rule", `${n.decidedBy} ${n.status} profile note ${n.id}`);
  res.json(n);
}));

api.post("/decisions/:id/undo", T((req, res) => {
  if (!need(res, me(res).canSign, "someone with signing rights")) return;
  try {
    const d = domain.undo(req.params.id!, me(res).label);
    agent.touch(d.clause);
    agent.enqueue("assess");
    res.json(d);
  } catch (err) {
    fail(res, 400, err);
  }
}));

// One frame of a recording, for the people looking at what the agent cited.
api.get("/items/:id/frame", T(async (req, res) => {
  const it = db.items.find((i) => i.id === req.params.id);
  if (!it || domain.itemKind(it) !== "video") return void res.status(404).send("Not a video.");
  const at = Math.min(Math.max(0, Number(req.query.at) || 0), it.media?.duration ?? 0);
  res.sendFile(await media.frame(it, at), { dotfiles: "allow", headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" } });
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

app.use("/api/t/:tenant", api);

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  fail(res, err instanceof multer.MulterError ? 400 : 500, err instanceof multer.MulterError ? `Upload rejected: ${err.message}` : err);
});

const port = Number(process.env.PORT) || 4100;
// 0.0.0.0 so a hosting platform (or a phone on the same network) can reach it; set HOST=127.0.0.1 to keep it local.
const host = process.env.HOST || "0.0.0.0";
app.listen(port, host, () => {
  console.log(`Stasis running at http://localhost:${port} (listening on ${host})`);
  console.log(agent.aiEnabled ? `Agent: ${agent.MODEL} inside DeepSeek Harness, restricted by dsh/policy.json` : "Offline mode: no LLM_API_KEY; using keyword heuristics instead of the agent.");
  seedDemo();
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

for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    flushAll();
    void agent.stopHarness().finally(() => process.exit(0));
  });
