// Layer 3: the host's agent API. These tests drive the real router over loopback HTTP, the same
// door the harness uses, and check that every way of overreaching is refused and audited.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, afterEach, before, describe, test } from "node:test";
import express from "express";
import { loadModules } from "./helpers.ts";

const { store, domain } = await loadModules();
const agent = await import("../server/agent.ts");
const { db, inTenant, uploadDir } = store;
const T = "riverside";
const run = <R>(fn: () => R) => inTenant(T, fn);

let base = "";
let server: ReturnType<express.Express["listen"]>;
before(async () => {
  const app = express();
  app.use("/agent", agent.agentRouter());
  await new Promise<void>((r) => (server = app.listen(0, "127.0.0.1", () => r())));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => server.close());
afterEach(() => {
  agent.testing.end();
  run(() => store.reset());
});

async function call(tool: string, body: unknown, auth: string | null = agent.testing.token()) {
  const res = await fetch(`${base}/agent/${tool}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(auth !== null ? { authorization: `Bearer ${auth}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as { message?: string; error?: string } };
}

function addText(text: string, tenant = T) {
  return inTenant(tenant, () => {
    const stored = crypto.randomUUID();
    fs.writeFileSync(path.join(uploadDir(), stored), text);
    const it = { id: store.nextId("item"), filename: "memo.txt", stored, mime: "text/plain", size: text.length, by: "Maria Lopez", at: new Date().toISOString(), status: "processing" as const };
    db.items.push(it);
    return it;
  });
}
function begin(type: "intake" | "assess" | "draft", items: string[] = [], opts: Parameters<typeof agent.testing.begin>[1] & { clause?: string } = {}) {
  return run(() => {
    const job = { id: store.nextId("job"), type, items, clause: opts.clause, status: "running" as const, createdAt: new Date().toISOString(), calls: 0, refused: 0 };
    db.jobs.push(job);
    return agent.testing.begin(job, opts);
  });
}
const artifact = (id: string, quote: string, clause = "8.7") => ({ submission_id: id, title: "Memo", kind: "other", summary: "A memo.", evidence: [{ clause, type: "retain", strength: "strong", quote, why: "it says so" }] });
const lastAudit = () => run(() => db.audit.at(-1)!);

const MEMO = "Tuesday. Jamal found 6 brackets with oversize bores. Put them in the red bin, will decide scrap or rework Friday.";

describe("the door itself", () => {
  test("no token, wrong token: 401", async () => {
    assert.equal((await call("get_submission", { id: "E-001" }, null)).status, 401);
    assert.equal((await call("get_submission", { id: "E-001" }, "x".repeat(48))).status, 401);
  });

  test("with the token but no job running: 403", async () => {
    const r = await call("get_submission", { id: "E-001" });
    assert.equal(r.status, 403);
    assert.match(r.body.error!, /No job is running/);
  });

  test("a tool that does not exist is refused and audited", async () => {
    begin("assess");
    const r = await call("run_shell", { cmd: "rm -rf /" });
    assert.equal(r.status, 404);
    assert.equal(lastAudit().kind, "refused");
  });

  test("a locked agent can do nothing", async () => {
    begin("assess");
    const was = agent.agent.status;
    agent.agent.status = "locked";
    try {
      assert.equal((await call("get_submission", { id: "E-001" })).status, 403);
    } finally {
      agent.agent.status = was;
    }
  });
});

describe("tools are bound to the job type", () => {
  test("an intake job cannot assess, propose or ask anyone", async () => {
    const it = addText(MEMO);
    begin("intake", [it.id], { texts: { [it.id]: MEMO } });
    for (const tool of ["set_assessments", "propose_decision", "ask_employee", "save_draft"]) {
      const r = await call(tool, {});
      assert.equal(r.status, 403, tool);
      assert.match(r.body.error!, /not available in a intake job/);
    }
  });

  test("a draft job cannot ask staff or set assessments", async () => {
    begin("draft", [], { clause: "8.7" });
    assert.equal((await call("ask_employee", {})).status, 403);
    assert.equal((await call("set_assessments", {})).status, 403);
  });

  test("a draft job saves only its own clause, once", async () => {
    begin("draft", [], { clause: "8.7" });
    const other = await call("save_draft", { clause: "5.2", title: "Policy", body: "We ship good parts." });
    assert.equal(other.status, 422);
    assert.equal((await call("save_draft", { clause: "8.7", title: "NCR", body: "Red tag it." })).status, 200);
    assert.equal((await call("save_draft", { clause: "8.7", title: "NCR", body: "Again." })).status, 422);
    run(() => assert.equal(db.documents.at(-1)!.status, "draft", "a saved draft is never controlled"));
  });
});

describe("evidence must be real", () => {
  test("a quote that is not verbatim in the submission is refused", async () => {
    const it = addText(MEMO);
    begin("intake", [it.id], { texts: { [it.id]: MEMO } });
    const r = await call("record_artifact", artifact(it.id, "Jamal measured every bore with a CMM"));
    assert.equal(r.status, 422);
    assert.match(r.body.error!, /not found verbatim/);
    run(() => assert.equal(db.items[0].status, "processing", "nothing was filed"));
  });

  test("a verbatim quote is filed", async () => {
    const it = addText(MEMO);
    begin("intake", [it.id], { texts: { [it.id]: MEMO } });
    const r = await call("record_artifact", artifact(it.id, "Put them in the red bin"));
    assert.equal(r.status, 200, r.body.error);
    run(() => assert.equal(db.items[0].status, "done"));
  });

  test("an intake job can only file the submissions it was given", async () => {
    const a = addText(MEMO);
    const b = addText("Another memo about the red bin.");
    begin("intake", [a.id], { texts: { [a.id]: MEMO } });
    const r = await call("record_artifact", artifact(b.id, "red bin"));
    assert.equal(r.status, 422);
    assert.match(r.body.error!, /not part of this job/);
  });

  test("assessing a clause as covered needs a submission whose evidence supports it", async () => {
    begin("assess");
    const r = await call("set_assessments", { assessments: [{ clause: "8.7", status: "covered", rationale: "Trust me.", sources: ["E-001"] }] });
    assert.equal(r.status, 422);
    assert.match(r.body.error!, /needs at least one source/);
  });

  test("the agent cannot mark a clause not applicable through assessments", async () => {
    begin("assess");
    const r = await call("set_assessments", { assessments: [{ clause: "8.3", status: "na", rationale: "No design work." }] });
    assert.equal(r.status, 400, "na is not a status the agent may set");
  });

  test("a focused check refuses clauses outside its focus", async () => {
    begin("assess", [], { focus: ["8.7"] });
    const r = await call("set_assessments", { assessments: [{ clause: "5.2", status: "gap", rationale: "x" }] });
    assert.equal(r.status, 422);
    assert.match(r.body.error!, /focused check/);
  });

  test("malformed arguments are refused by the schema", async () => {
    begin("assess");
    const r = await call("propose_decision", { title: "", clause: "99.9" });
    assert.equal(r.status, 400);
    assert.match(r.body.error!, /Invalid arguments/);
  });
});

describe("proposals have no power of their own", () => {
  test("proposing N/A queues a card; nothing changes until a person approves", async () => {
    begin("assess");
    const r = await call("propose_decision", { title: "Exclude design?", body: "We build to print.", clause: "8.3", sources: [], proposes_not_applicable: true });
    assert.equal(r.status, 200);
    assert.match(r.body.message!, /no effect until a person approves/);
    run(() => {
      assert.deepEqual(db.na, []);
      assert.equal(db.decisions.length, 0, "the card only appears when the host applies the rules");
    });
  });

  test("a decision a person already made cannot be proposed again", async () => {
    run(() => {
      domain.applyRules([], [{ key: "na:8.3", title: "Exclude design?", body: "b", clause: "8.3", sources: [], effect: { type: "na", clause: "8.3" } }]);
      domain.decide(db.decisions[0].id, "reject", "Dave Chen (Owner)");
    });
    begin("assess");
    const r = await call("propose_decision", { title: "Exclude design?", body: "Again.", clause: "8.3", sources: [], proposes_not_applicable: true });
    assert.equal(r.status, 422);
  });
});

describe("asking staff", () => {
  const ask = (to: string, clause = "8.7") => call("ask_employee", { to, question: "Who decides scrap?", why: "Clause 8.7.", why_them: "Runs the floor.", clause });

  test("only people on the roster can be asked", async () => {
    begin("assess");
    const r = await ask("ceo@competitor.com");
    assert.equal(r.status, 422);
    assert.match(r.body.error!, /not on the staff roster/);
    assert.equal((await ask("maria lopez")).status, 200, "names match case-insensitively");
  });

  test("someone who declined a clause is not asked about it again", async () => {
    run(() => db.requests.push({ id: "R-900", to: "Maria Lopez", question: "q", why: "w", whyThem: "", clause: "8.7", status: "dismissed", createdAt: new Date().toISOString(), answerItems: [] }));
    begin("assess");
    const r = await ask("Maria Lopez");
    assert.equal(r.status, 422);
    assert.match(r.body.error!, /already declined/);
  });

  test("per-person and per-job limits hold", async () => {
    begin("assess");
    assert.equal((await ask("Maria Lopez", "8.7")).status, 200);
    assert.equal((await ask("Maria Lopez", "8.7")).status, 422, "no duplicate open request");
    assert.equal((await ask("Maria Lopez", "8.5.1")).status, 200);
    assert.equal((await ask("Maria Lopez", "7.1.5")).status, 200);
    const fourth = await ask("Maria Lopez", "7.2");
    assert.equal(fourth.status, 422);
    assert.match(fourth.body.error!, /3 open requests/);
  });

  test("a profile note needs a verbatim quote and stays a suggestion", async () => {
    const it = addText(MEMO);
    begin("assess");
    const bad = await call("note_about_person", { person: "Jamal Ortiz", note: "Inspects bores.", source: it.id, quote: "Jamal is our CMM expert" });
    assert.equal(bad.status, 422);
    const ok = await call("note_about_person", { person: "Jamal Ortiz", note: "Inspects bores.", source: it.id, quote: "Jamal found 6 brackets with oversize bores" });
    assert.equal(ok.status, 200);
    run(() => {
      assert.equal(db.notes[0].status, "suggested");
      assert.deepEqual(db.people.find((p) => p.name === "Jamal Ortiz")!.knows.includes("Inspects bores."), false);
    });
  });
});

describe("limits and isolation", () => {
  test("a job's call budget runs out", async () => {
    const job = begin("assess");
    job.job.calls = 60;
    const r = await call("get_submission", { id: "E-001" });
    assert.equal(r.status, 429);
  });

  test("tool calls resolve inside the job's tenant; another client's ids do not exist", async () => {
    const other = store.createTenant("Acme Tooling", { name: "Ann Lee", role: "Owner" });
    const secret = addText("Acme confidential pricing: $41.20 per part.", other.id);
    const secret2 = addText("Acme second file.", other.id);
    addText(MEMO); // Riverside's own E-001
    begin("assess");
    // Same id in both clients: the agent gets its own client's file, never the other one.
    const same = await call("get_submission", { id: secret.id });
    assert.equal(same.status, 200);
    assert.ok(same.body.message!.includes("red bin"));
    assert.ok(!same.body.message!.includes("41.20"));
    // An id that exists only at the other client is simply unknown.
    const r = await call("get_submission", { id: secret2.id });
    assert.equal(r.status, 422);
    assert.match(r.body.error!, /Unknown submission id/);
  });

  test("every refusal lands in the audit log with the tool name", async () => {
    begin("assess");
    await call("ask_employee", { to: "Nobody", question: "q", why: "w", why_them: "x", clause: "8.7" });
    const a = lastAudit();
    assert.equal(a.kind, "refused");
    assert.equal(a.tool, "stasis_ask_employee");
  });
});
