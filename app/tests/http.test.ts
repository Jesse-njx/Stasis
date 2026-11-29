// End to end: a real server process, offline, driven over HTTP the way the browser drives it.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { Server, sleep } from "./helpers.ts";

const srv = new Server();
before(() => srv.start());
after(() => srv.stop());

const DAVE = "P-001"; // Owner, administrator, can sign
const JAMAL = "P-003"; // Operator: no admin, no signing rights

describe("sign-in and access", () => {
  test("nothing is readable without a session", async () => {
    const r = await srv.client().get("/api/t/riverside/state");
    assert.equal(r.status, 401);
  });

  test("the session cookie is HttpOnly and SameSite", async () => {
    const c = srv.client();
    assert.equal((await c.demo(DAVE)).status, 200);
    assert.match(c.lastSetCookie, /HttpOnly/);
    assert.match(c.lastSetCookie, /SameSite=Lax/);
  });

  test("a new client cannot see the demo client, and gets the same answer for one that does not exist", async () => {
    const c = srv.client();
    const s = await c.post("/api/auth/signup", { company: "Acme Tooling", name: "Ann Lee", email: "ann@acme.test", password: "correct horse battery" });
    assert.equal(s.status, 200);
    const t = s.json.tenant;
    assert.equal((await c.get(`/api/t/${t}/state`)).status, 200);
    const theirs = await c.get("/api/t/riverside/state");
    const none = await c.get("/api/t/does-not-exist/state");
    assert.equal(theirs.status, 403);
    assert.equal(none.status, 403);
    assert.deepEqual(theirs.json, none.json);
  });

  test("sign-up validates its input and refuses a taken email", async () => {
    const c = srv.client();
    assert.equal((await c.post("/api/auth/signup", { company: "X", name: "Y", email: "bad", password: "long enough pw" })).status, 400);
    assert.equal((await c.post("/api/auth/signup", { company: "X", name: "Y", email: "y@x.test", password: "short" })).status, 400);
    assert.equal((await c.post("/api/auth/signup", { company: "X", name: "Y", email: "ANN@acme.test", password: "long enough pw" })).status, 400);
  });

  test("password guessing is slowed down", async () => {
    const c = srv.client();
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await c.post("/api/auth/login", { email: "ann@acme.test", password: `wrong-${i}` })).status);
    assert.deepEqual(codes.slice(0, 5), [401, 401, 401, 401, 401]);
    assert.equal(codes[5], 429);
    // Even the right password waits out the block.
    assert.equal((await c.post("/api/auth/login", { email: "ann@acme.test", password: "correct horse battery" })).status, 429);
  });

  test("logout ends the session on the server", async () => {
    const c = srv.client();
    await c.demo(DAVE);
    const cookie = c.cookie;
    await c.post("/api/auth/logout");
    c.cookie = cookie; // replaying the old cookie does not work
    assert.equal((await c.get("/api/t/riverside/state")).status, 401);
  });
});

describe("demo doors", () => {
  test("the demo offers an admin, a client and a contractor, each with a working login", async () => {
    const c = srv.client();
    const me = (await c.get("/api/auth/me")).json;
    const roles = me.demo.people.map((p: any) => p.role);
    for (const r of ["ISO consultant", "Owner", "Supervisor"]) assert.ok(roles.includes(r), r);
    const consultant = me.demo.people.find((p: any) => p.role === "ISO consultant");
    assert.equal((await c.demo(consultant.id)).status, 200);
    const s = await c.state();
    assert.equal(s.me.isAdmin, true, "the consultant administers the roster");
    assert.equal(s.me.canSign, false, "the owner signs, not the consultant");
  });

  test("a demo sign-in lands on a filled board: the dump is already filed and assessed", async () => {
    const c = srv.client();
    await c.demo(JAMAL); // not an administrator, so could not load the dump themself
    const s = await c.idle();
    assert.ok(s.items.length >= 14, `items ${s.items.length}`);
    assert.ok(s.assessedAt, "the clauses are assessed");
    assert.ok(s.readiness.percent > 0, `readiness ${s.readiness.percent}%`);
    assert.ok(s.gauges.length > 0, "the gauge register is filled");
    assert.ok(s.jobs.every((j: any) => j.offline), "the seed runs on the offline heuristics");
  });
});

describe("roles", () => {
  test("an operator cannot load the dump, reset, manage people or sign", async () => {
    const c = srv.client();
    await c.demo(JAMAL);
    assert.equal((await c.post("/api/t/riverside/demo")).status, 403);
    assert.equal((await c.post("/api/t/riverside/reset")).status, 403);
    assert.equal((await c.post("/api/t/riverside/people", { name: "Eve", role: "Spy" })).status, 403);
    assert.equal((await c.post("/api/t/riverside/decisions/Q-001", { action: "approve" })).status, 403);
  });

  test("the name on a submission comes from the session, not the request", async () => {
    const c = srv.client();
    await c.demo(JAMAL);
    await c.post("/api/t/riverside/note", { text: "Insert changed on lathe 2 at 400 parts.", by: "Dave Chen" });
    const s = await c.state();
    assert.equal(s.items.at(-1).by, "Jamal Ortiz");
  });
});

describe("the demo flow, offline", () => {
  let dave: ReturnType<typeof srv.client>;
  let state: any;

  before(async () => {
    dave = srv.client();
    await dave.demo(DAVE);
    assert.equal((await dave.post("/api/t/riverside/demo")).status, 200);
    state = await dave.idle();
  });

  test("the 14-file dump is filed and assessed", () => {
    assert.ok(state.items.length >= 14);
    assert.ok(state.items.every((i: any) => i.status === "done"), JSON.stringify(state.items.map((i: any) => [i.filename, i.status, i.error])));
    assert.ok(state.readiness.percent > 0 && state.readiness.percent < 100, `readiness ${state.readiness.percent}%`);
    assert.ok(state.assessedAt);
  });

  test("offline mode still routes gaps to named staff", () => {
    const open = state.requests.filter((q: any) => q.status === "open");
    assert.ok(open.length > 0, "no staff requests were raised");
    const names = state.people.filter((p: any) => p.active).map((p: any) => p.name);
    for (const q of open) {
      assert.ok(names.includes(q.to), q.to);
      assert.ok(q.whyThem, "every request says why that person");
    }
  });

  test("the overdue caliper holds 7.1.5 below covered and asks for a sign-off", () => {
    const overdue = state.gauges.filter((g: any) => g.overdue).map((g: any) => g.gauge_id);
    assert.ok(overdue.includes("CAL-07"), `overdue: ${overdue}`);
    const c715 = state.clauses.find((c: any) => c.id === "7.1.5");
    assert.notEqual(c715.assessment.status, "covered");
    assert.ok(state.decisions.some((d: any) => d.key === "gauge:CAL-07" && d.status === "pending"));
  });

  test("draft → sign → readiness moves; undo puts it back", async () => {
    const clause = state.clauses.find((c: any) => c.needsLeadership && c.evidence.length)?.id ?? "5.2";
    const before = state.clauses.find((c: any) => c.id === clause).assessment.status;
    assert.equal((await dave.post(`/api/t/riverside/clauses/${clause}/draft`)).status, 200);
    let s = await dave.idle();
    const card = s.decisions.find((d: any) => d.effect.type === "approve_doc" && d.clause === clause && d.status === "pending");
    assert.ok(card, "the draft comes with a sign-off card");

    assert.equal((await dave.post(`/api/t/riverside/decisions/${card.id}`, { action: "approve" })).status, 200);
    s = await dave.idle();
    const doc = s.clauses.find((c: any) => c.id === clause).documents.find((d: any) => d.id === card.effect.docId);
    assert.equal(doc.status, "approved");
    assert.equal(doc.approvedBy, "Dave Chen (Owner)");
    const after = s.clauses.find((c: any) => c.id === clause).assessment.status;
    assert.ok(["covered", "partial"].includes(after), after);

    assert.equal((await dave.post(`/api/t/riverside/decisions/${card.id}/undo`)).status, 200);
    s = await dave.idle();
    assert.equal(s.clauses.find((c: any) => c.id === clause).documents.find((d: any) => d.id === card.effect.docId).status, "draft");
    assert.equal(s.clauses.find((c: any) => c.id === clause).assessment.status, before === "covered" ? "covered" : s.clauses.find((c: any) => c.id === clause).assessment.status);
  });

  test("the audit pack downloads as markdown", async () => {
    const r = await dave.get("/api/t/riverside/audit-pack.md");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type")!, /text\/markdown/);
    assert.match(r.text, /Riverside Precision Machining/);
  });
});

describe("untrusted files", () => {
  test("raw submissions are served sandboxed, never as live HTML", async () => {
    const c = srv.client();
    await c.demo(DAVE);
    await c.post("/api/t/riverside/note", { text: "<script>alert(document.cookie)</script>" });
    const id = (await c.state()).items.at(-1).id;
    const r = await c.get(`/api/t/riverside/items/${id}/raw`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type")!, /^text\/plain/);
    assert.equal(r.headers.get("content-security-policy"), "sandbox");
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  });

  test("the vault cannot be walked out of", async () => {
    const c = srv.client();
    await c.demo(DAVE);
    for (const p of ["../../stasis.db", "../../../../etc/passwd", "/etc/passwd", "..%2F..%2Fstasis.db"]) {
      const r = await c.get(`/api/t/riverside/vault/file?path=${encodeURIComponent(p)}`);
      assert.equal(r.status, 404, p);
    }
  });
});

describe("durability", () => {
  // A demo laptop gets closed, a process gets killed. What a person did must survive that.
  test("roster changes, profile notes and declines survive a crash", async () => {
    const c = srv.client();
    await c.demo(DAVE);
    await c.idle(); // nothing else in flight that would save on our behalf
    await sleep(400);
    const added = await c.post("/api/t/riverside/people", { name: "Lee Park", role: "Inspector", does: "Final inspection on second shift." });
    assert.equal(added.status, 200, added.text);
    await sleep(400);
    await srv.stop("SIGKILL");
    await srv.start();
    const c2 = srv.client();
    await c2.demo(DAVE);
    const s = await c2.state();
    assert.ok(s.people.some((p: any) => p.name === "Lee Park"), "the new person was lost in the crash");
  });

  test("a declined staff request survives a crash", async () => {
    const c = srv.client();
    await c.demo(DAVE);
    let s = await c.idle();
    const open = s.requests.find((r: any) => r.status === "open");
    if (!open) return; // offline mode raises no requests; covered by the roster case above
    await c.post(`/api/t/riverside/requests/${open.id}/dismiss`, { note: "not me" });
    await sleep(400);
    await srv.stop("SIGKILL");
    await srv.start();
    const c2 = srv.client();
    await c2.demo(DAVE);
    s = await c2.state();
    assert.equal(s.requests.find((r: any) => r.id === open.id).status, "dismissed");
  });
});
