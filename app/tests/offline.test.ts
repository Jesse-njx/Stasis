// Offline mode keeps the demo running with no model. Its output must obey the same rules as the agent's.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { DEMO, loadModules } from "./helpers.ts";

const { domain, clauses } = await loadModules();
const offline = await import("../server/offline.ts");
const files = Object.keys(JSON.parse(fs.readFileSync(path.join(DEMO, "_submitters.json"), "utf8")));
const read = (f: string) => fs.readFileSync(path.join(DEMO, f), "utf8");

describe("ingestOffline on the Riverside dump", () => {
  test("every demo file in the manifest exists", () => {
    for (const f of files) assert.ok(fs.existsSync(path.join(DEMO, f)), f);
  });

  test("every quote it files is verbatim in its source (the same check the agent faces)", () => {
    for (const f of files) {
      const text = read(f);
      for (const e of offline.ingestOffline(f, text).evidence) {
        const quote = e.quote.endsWith("...") ? e.quote.slice(0, -3) : e.quote;
        assert.ok(domain.quoteFound(text, quote), `${f}: "${e.quote}"`);
        assert.ok(clauses.clauseById(e.clause), `${f}: unknown clause ${e.clause}`);
      }
    }
  });

  test("the dump as a whole touches most of the standard", () => {
    const hit = new Set(files.flatMap((f) => offline.ingestOffline(f, read(f)).evidence.map((e) => e.clause)));
    assert.ok(hit.size >= clauses.CLAUSES.length / 2, `only ${hit.size} clauses matched`);
  });
});

describe("parseGauges", () => {
  test("reads the messy gauge sheet, skipping its junk header rows", () => {
    const g = offline.parseGauges(read("gauges NEW (2).csv"));
    assert.ok(g.length >= 2);
    const mic = g.find((x) => x.gauge_id === "MIC-03")!;
    assert.deepEqual(mic, { gauge_id: "MIC-03", type: "Micrometer", last_calibrated: "2026-01-15", due: "2027-01-15", cert: "LAB-77812" });
    assert.equal(g.find((x) => x.gauge_id === "CAL-07")!.cert, null, "a dash is not a certificate");
  });

  test("US-style dates become ISO dates; a file with no gauge header yields nothing", () => {
    const g = offline.parseGauges("Gauge ID,Type,Last calibrated,Due\nPIN-1,Pin set,3/4/2025,3/4/2026");
    assert.equal(g[0].due, "2026-03-04");
    assert.deepEqual(offline.parseGauges("hello, world\nnothing, here"), []);
  });
});

describe("assessOffline and draftOffline", () => {
  test("a leadership clause is never covered without an approved document", () => {
    const strong = (item: string) => ({ item, e: { clause: "", type: "retain" as const, strength: "strong" as const, quote: "q", why: "w" } });
    const lead = clauses.CLAUSES.find((c) => c.needsLeadership)!.id;
    const ev = { [lead]: [strong("E-001"), strong("E-002"), strong("E-003")] };
    const without = offline.assessOffline({ evidenceByClause: ev, approvedDocClauses: [], naHints: {} });
    assert.equal(without.assessments.find((a) => a.clause === lead)!.status, "partial");
    const withDoc = offline.assessOffline({ evidenceByClause: ev, approvedDocClauses: [lead], naHints: {} });
    assert.equal(withDoc.assessments.find((a) => a.clause === lead)!.status, "covered");
  });

  test("a draft with no evidence says so instead of inventing practice", () => {
    const d = offline.draftOffline({ clause: "9.2", evidence: [], missing: ["An internal audit plan."] });
    assert.match(d.body, /NEEDS INPUT: no evidence/);
    assert.match(d.body, /NEEDS INPUT: An internal audit plan/);
  });
});

describe("askOffline (staff requests without a model)", () => {
  const people = [
    { name: "Dave Chen", role: "Owner", does: "Runs the business.", knows: ["policy, scope and objectives"], active: true },
    { name: "Maria Lopez", role: "Supervisor", does: "Runs the floor.", knows: ["gauges and calibration"], active: true },
    { name: "Gone Person", role: "Supervisor", does: "", knows: [], active: false },
  ];
  test("a gap goes to the person its task names, with the reason recorded", () => {
    const out = offline.askOffline({ gaps: ["6.1"], people, requests: [], maxRequests: 4, perPerson: 3 });
    assert.equal(out.length, 1);
    assert.equal(out[0].to, "Maria Lopez");
    assert.match(out[0].whyThem, /names the supervisor/);
  });
  test("never someone who declined that clause, never off the active roster, never a duplicate", () => {
    const declined = [{ to: "Maria Lopez", clause: "6.1", status: "dismissed" }];
    assert.ok(!offline.askOffline({ gaps: ["6.1"], people, requests: declined, maxRequests: 4, perPerson: 3 }).some((o) => o.to === "Maria Lopez" || o.to === "Gone Person"));
    const open = [{ to: "Dave Chen", clause: "6.1", status: "open" }];
    assert.equal(offline.askOffline({ gaps: ["6.1"], people, requests: open, maxRequests: 4, perPerson: 3 }).length, 0);
  });
  test("respects the per-person and per-check limits", () => {
    const gaps = clauses.CLAUSES.map((c) => c.id);
    const out = offline.askOffline({ gaps, people, requests: [], maxRequests: 4, perPerson: 1 });
    assert.ok(out.length <= 2);
    assert.equal(new Set(out.map((o) => o.to)).size, out.length);
    assert.ok(offline.askOffline({ gaps, people, requests: [], maxRequests: 2, perPerson: 3 }).length <= 2);
  });
  test("a role with regex characters cannot break matching", () => {
    assert.doesNotThrow(() => offline.askOffline({ gaps: ["6.1"], people: [{ name: "X", role: "R&D (lead) [*]", does: "", knows: [], active: true }], requests: [], maxRequests: 4, perPerson: 3 }));
  });
});
