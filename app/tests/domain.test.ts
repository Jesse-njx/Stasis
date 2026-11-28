// Layer 4 (hard rules), sign-off and undo, readiness, and tenant isolation in the store.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, test } from "node:test";
import { loadModules } from "./helpers.ts";

const { store, domain, clauses } = await loadModules();
const { db, inTenant, uploadDir, createTenant } = store;
const T = "riverside";
const run = <R>(fn: () => R) => inTenant(T, fn);

type Ev = { clause: string; quote: string; strength?: "strong" | "weak" };
function addItem(text: string, evidence: Ev[] = [], extra: Record<string, unknown> = {}) {
  const stored = crypto.randomUUID();
  fs.writeFileSync(path.join(uploadDir(), stored), text);
  const it = {
    id: store.nextId("item"),
    filename: "note.txt",
    stored,
    mime: "text/plain",
    size: text.length,
    by: "Maria Lopez",
    at: new Date().toISOString(),
    status: "done" as const,
    artifact: {
      title: "t",
      kind: "other",
      summary: "s",
      document_date: null,
      people: [],
      evidence: evidence.map((e) => ({ type: "retain" as const, strength: e.strength ?? "strong", why: "w", ...e })),
      gauges: [],
      flags: [],
      not_applicable_hints: [],
      ...extra,
    },
  };
  db.items.push(it);
  return it;
}
const status = (clause: string) => db.assessments.find((a) => a.clause === clause)!;
const proposeAll = (s: "covered" | "partial" | "gap") => clauses.CLAUSES.map((c) => ({ clause: c.id, status: s, rationale: "agent says so", missing: [], tasks: [] }));
const leadership = clauses.CLAUSES.filter((c) => c.needsLeadership).map((c) => c.id);

beforeEach(() => run(() => store.reset()));

describe("quoteFound (verbatim evidence check)", () => {
  const src = "Maria: we  check the bores\nwith the “go/no-go” gauge every 10 parts.";
  test("forgives whitespace, case and typographic quotes only", () => {
    assert.ok(domain.quoteFound(src, 'WE CHECK THE BORES with the "go/no-go" gauge'));
  });
  test("rejects a quote that is not in the source", () => {
    assert.ok(!domain.quoteFound(src, "we check the bores with a CMM every part"));
  });
  test("rejects quotes too short to mean anything", () => {
    assert.ok(!domain.quoteFound(src, "we"));
    assert.ok(!domain.quoteFound(src, "   "));
  });
});

describe("applyRules (layer 4: the host overrides the agent)", () => {
  test("a clause with no evidence becomes a gap, whatever the agent proposed", () =>
    run(() => {
      domain.applyRules(proposeAll("covered"), []);
      for (const c of clauses.CLAUSES) {
        assert.equal(status(c.id).status, "gap", c.id);
        assert.match(status(c.id).adjusted ?? "", /no submission supports/);
        assert.ok(status(c.id).tasks.length, `a gap gets a task (${c.id})`);
      }
    }));

  test("a leadership clause stays partial until management approves a document", () =>
    run(() => {
      const id = leadership[0];
      addItem("Our policy is to ship good parts on time.", [{ clause: id, quote: "ship good parts on time" }]);
      domain.applyRules(proposeAll("covered"), []);
      assert.equal(status(id).status, "partial");
      assert.match(status(id).adjusted!, /approved by management/);

      const doc = domain.addDraft(id, "Quality policy", "We ship good parts [E-001].", "test");
      const card = db.decisions.find((d) => d.effect.type === "approve_doc" && d.effect.docId === doc.id)!;
      domain.decide(card.id, "approve", "Dave Chen (Owner)");
      domain.applyRules(proposeAll("covered"), []);
      assert.equal(status(id).status, "covered");
    }));

  test("an overdue gauge holds 7.1.5 at partial and raises one sign-off card", () =>
    run(() => {
      const csv = "Gauge ID,Type,Range,Last calibrated,Due,Cert #\nCAL-07,Caliper,0-150,2025-09-10,2026-09-10,-";
      addItem(csv, [{ clause: "7.1.5", quote: "CAL-07,Caliper" }], {
        gauges: [{ gauge_id: "CAL-07", type: "Caliper", last_calibrated: "2025-09-10", due: "2020-01-01", cert: null }],
      });
      domain.applyRules(proposeAll("covered"), []);
      assert.equal(status("7.1.5").status, "partial");
      assert.match(status("7.1.5").missing[0], /CAL-07 is past its calibration due date/);
      const cards = db.decisions.filter((d) => d.key === "gauge:CAL-07");
      assert.equal(cards.length, 1);
      // Re-assessing does not duplicate the card, and keeps its id.
      domain.applyRules(proposeAll("covered"), []);
      const again = db.decisions.filter((d) => d.key === "gauge:CAL-07");
      assert.equal(again.length, 1);
      assert.equal(again[0].id, cards[0].id);
    }));

  test("a decision a person already made is never raised again", () =>
    run(() => {
      const p = { key: "ai:8.7:open-ncr", title: "Open NCR?", body: "b", clause: "8.7", sources: [], effect: { type: "none" as const } };
      domain.applyRules([], [p]);
      const card = db.decisions.find((d) => d.key === p.key)!;
      domain.decide(card.id, "reject", "Dave Chen (Owner)");
      domain.applyRules([], [p]);
      const same = db.decisions.filter((d) => d.key === p.key);
      assert.equal(same.length, 1);
      assert.equal(same[0].status, "rejected");
    }));

  test("only a human-approved N/A decision makes a clause not applicable", () =>
    run(() => {
      domain.applyRules([], [{ key: "na:8.3", title: "Exclude design?", body: "b", clause: "8.3", sources: [], effect: { type: "na", clause: "8.3" } }]);
      assert.equal(status("8.3").status, "gap", "a proposal alone changes nothing");
      const card = db.decisions.find((d) => d.key === "na:8.3")!;
      domain.decide(card.id, "approve", "Dave Chen (Owner)");
      domain.applyRules(proposeAll("covered"), []);
      assert.equal(status("8.3").status, "na");
      assert.ok(db.na.includes("8.3"));
    }));
});

describe("sign-off and undo", () => {
  test("approving a draft makes it controlled; undo makes it a draft again and keeps the history", () =>
    run(() => {
      addItem("we red-tag bad parts", [{ clause: "8.7", quote: "red-tag bad parts" }]);
      const doc = domain.addDraft("8.7", "NCR procedure", "Red tag it [E-001] [E-999].", "test");
      assert.deepEqual(doc.sources, ["E-001"], "only citations of real submissions count");
      const card = db.decisions.find((d) => d.key === `doc:${doc.id}`)!;

      domain.decide(card.id, "approve", "Dave Chen (Owner)");
      assert.equal(doc.status, "approved");
      assert.equal(doc.approvedBy, "Dave Chen (Owner)");
      assert.throws(() => domain.decide(card.id, "approve", "Dave Chen (Owner)"), /already been made/);

      domain.undo(card.id, "Maria Lopez (Supervisor)");
      assert.equal(doc.status, "draft");
      assert.equal(doc.approvedBy, undefined);
      assert.equal(card.status, "pending");
      assert.deepEqual(card.history!.map((h) => h.action), ["approved", "undone"]);
      assert.throws(() => domain.undo(card.id, "x"), /not been made yet/);
    }));

  test("undoing an N/A approval puts the clause back in scope as a gap", () =>
    run(() => {
      domain.applyRules([], [{ key: "na:8.3", title: "Exclude design?", body: "b", clause: "8.3", sources: [], effect: { type: "na", clause: "8.3" } }]);
      const card = db.decisions.find((d) => d.key === "na:8.3")!;
      domain.decide(card.id, "approve", "Dave");
      domain.applyRules([], []);
      assert.equal(status("8.3").status, "na");
      domain.undo(card.id, "Dave");
      assert.ok(!db.na.includes("8.3"));
      assert.equal(status("8.3").status, "gap");
    }));

  test("a new draft supersedes the old one and withdraws its pending card", () =>
    run(() => {
      const a = domain.addDraft("5.2", "Policy v1", "v1", "test");
      const b = domain.addDraft("5.2", "Policy v2", "v2", "test");
      assert.equal(a.status, "rejected");
      assert.equal(b.status, "draft");
      assert.ok(!db.decisions.some((d) => d.effect.type === "approve_doc" && d.effect.docId === a.id));
      assert.ok(db.decisions.some((d) => d.effect.type === "approve_doc" && d.effect.docId === b.id));
    }));
});

describe("gauge register and readiness", () => {
  test("the same gauge in two submissions merges, and the later due date wins", () =>
    run(() => {
      const g = (due: string, cert: string | null) => ({ gauges: [{ gauge_id: "mic-03", type: "Micrometer", last_calibrated: null, due, cert }] });
      addItem("a", [], g("2020-01-15", null));
      addItem("b", [], g("2999-01-15", "LAB-1"));
      const reg = domain.gaugeRegister();
      assert.equal(reg.length, 1);
      assert.equal(reg[0].gauge_id, "MIC-03");
      assert.equal(reg[0].due, "2999-01-15");
      assert.equal(reg[0].cert, "LAB-1");
      assert.equal(reg[0].overdue, false);
      assert.deepEqual(reg[0].sources, ["E-001", "E-002"]);
    }));

  test("readiness counts partial as half and leaves N/A out", () =>
    run(() => {
      db.assessments = [
        { clause: "4.1", status: "covered", rationale: "", missing: [], tasks: [] },
        { clause: "4.3", status: "partial", rationale: "", missing: [], tasks: [] },
        { clause: "5.2", status: "gap", rationale: "", missing: [], tasks: [] },
        { clause: "8.3", status: "na", rationale: "", missing: [], tasks: [] },
      ];
      assert.deepEqual(domain.readiness(), { covered: 1, partial: 1, gap: 1, na: 1, percent: 50 });
      db.assessments = [];
      assert.equal(domain.readiness().percent, 0);
    }));
});

describe("tenant isolation in the store", () => {
  test("data access outside a tenant throws instead of guessing", () => {
    assert.throws(() => db.items.length, /No tenant in scope/);
  });

  test("one client's records are invisible from another client's scope", () => {
    const other = createTenant("Acme Tooling", { name: "Ann Lee", role: "Owner" });
    run(() => addItem("riverside secret", [{ clause: "8.7", quote: "riverside secret" }]));
    inTenant(other.id, () => {
      assert.equal(db.items.length, 0);
      assert.deepEqual(domain.evidenceByClause(), {});
      assert.notEqual(uploadDir(), run(() => uploadDir()));
    });
    assert.throws(() => inTenant("no-such-client", () => 1), /Unknown tenant/);
  });

  test("a company name that collides with an existing client gets its own id", () => {
    const t = createTenant("Riverside", { name: "Someone", role: "Owner" });
    assert.notEqual(t.id, "riverside");
    assert.match(t.id, /^riverside-\d+$/);
  });
});
