// PDFs and voice memos: the host reads them, the agent (or offline mode) files what they say.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { makePdf, Server, uploadFiles } from "./helpers.ts";

process.env.STASIS_DATA_DIR ??= fs.mkdtempSync(path.join((await import("node:os")).tmpdir(), "stasis-pdfunit-"));
const { pdfToText } = await import("../server/pdf.ts");

const CERT = [
  ["Calibration certificate LAB-77812", "Instrument: outside micrometer MIC-03", "Calibrated 2026-01-15 by Northgate Metrology"],
  ["Next calibration due 2027-01-15", "Measurement uncertainty within tolerance. Signed J. Park"],
];

describe("pdfToText", () => {
  test("reads every page and marks where each one starts", async () => {
    const out = await pdfToText(makePdf(CERT));
    assert.equal(out.pages, 2);
    assert.match(out.text, /--- Page 1 of 2 ---\nCalibration certificate LAB-77812/);
    assert.match(out.text, /--- Page 2 of 2 ---\nNext calibration due 2027-01-15/);
  });

  test("a PDF with no text layer (a scan) is refused with advice, not guessed at", async () => {
    await assert.rejects(pdfToText(makePdf([[], []])), /no readable text.*photo of each page/);
  });

  test("a file that is not a PDF is refused", async () => {
    await assert.rejects(pdfToText(new TextEncoder().encode("hello, this is not a pdf")), /not a readable PDF/);
  });
});

describe("uploads through the server (offline mode)", () => {
  const srv = new Server();
  before(() => srv.start());
  after(() => srv.stop());

  test("a PDF is read, filed, and its extracted text lands in the vault", async () => {
    const c = srv.client();
    await c.demo("P-001");
    const up = await uploadFiles(c, "/api/t/riverside/dump", [{ name: "cal cert MIC-03.pdf", type: "application/pdf", bytes: makePdf(CERT) }]);
    assert.equal(up.status, 200, JSON.stringify(up.json));
    const s = await c.idle();
    const it = s.items.find((i: any) => i.filename === "cal cert MIC-03.pdf");
    assert.equal(it.status, "done", it.error);
    assert.equal(it.kind, "pdf");
    assert.equal(it.pages, 2);
    assert.ok(it.artifact, "the PDF was filed");
    const extracted = fs.readFileSync(path.join(srv.dataDir, "tenants", "riverside", "vault", "5 Submissions", `${it.id} cal cert MIC-03.pdf.text.txt`), "utf8");
    assert.match(extracted, /micrometer MIC-03/);
  });

  test("a scanned PDF ends in a clear error instead of an empty filing", async () => {
    const c = srv.client();
    await c.demo("P-001");
    await uploadFiles(c, "/api/t/riverside/dump", [{ name: "scan.pdf", type: "application/pdf", bytes: makePdf([[]]) }]);
    const s = await c.idle();
    const it = s.items.find((i: any) => i.filename === "scan.pdf");
    assert.equal(it.status, "error");
    assert.match(it.error, /probably a scan/);
  });

  test("a hold-to-talk voice memo is filed from its live captions, each quote keeping its second", async () => {
    const c = srv.client();
    await c.demo("P-002");
    const transcript = [
      { start: 0.4, end: 4.1, text: "First piece off the machine comes to me, we measure the bore and initial the first piece box on the traveler." },
      { start: 4.6, end: 9.8, text: "If a part is out of tolerance it gets a red tag and goes in the red bin by the inspection bench." },
      { start: 10.2, end: 13.0, text: "The boring bar insert, honestly we change it when it looks bad." },
    ];
    // The bytes never reach ffmpeg in offline mode: the memo is read from its transcript.
    const up = await uploadFiles(c, "/api/t/riverside/dump", [{ name: "voice memo 2026-11-28 09.12.weba", type: "audio/webm", bytes: new Uint8Array(4096) }], { transcript: JSON.stringify(transcript), duration: "13.4" });
    assert.equal(up.status, 200);
    const s = await c.idle();
    const it = s.items.find((i: any) => i.filename.startsWith("voice memo"));
    assert.equal(it.kind, "audio");
    assert.equal(it.status, "done", it.error);
    assert.equal(it.media.transcript.length, 3);
    assert.equal(it.media.transcriptSource, "recorder");
    assert.ok(it.artifact.evidence.length, "the memo produced evidence");
    for (const e of it.artifact.evidence) assert.ok(transcript.some((t) => t.start === e.at), `evidence has a caption time: ${JSON.stringify(e)}`);
    assert.ok(it.artifact.flags.some((f: any) => f.clause === "8.5.1"), "the informal 'when it looks bad' practice is flagged");
  });

});
