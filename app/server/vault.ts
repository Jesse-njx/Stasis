// The vault is the organised view of the dump: a folder tree an auditor could browse.
// Nobody files anything into it. It is regenerated from the store after every job and decision,
// so it can be deleted at any time without losing data.
import fs from "node:fs";
import path from "node:path";
import { CLAUSES, GROUPS } from "./clauses.ts";
import * as domain from "./domain.ts";
import { db, vaultDir } from "./store.ts";

const safe = (s: string) => s.replace(/[\/\\:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 90) || "untitled";
const day = (iso?: string) => (iso ?? "").slice(0, 10);

function write(rel: string, content: string) {
  const p = path.join(vaultDir(), rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}
function copy(rel: string, from: string) {
  const p = path.join(vaultDir(), rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  try {
    // A hard link where possible: recordings are large and the vault is rebuilt often.
    try {
      fs.linkSync(from, p);
    } catch {
      fs.copyFileSync(from, p);
    }
  } catch {
    /* the raw file is gone; the index still lists it */
  }
}

export function rebuildVault() {
  try {
    build();
  } catch (err) {
    console.error("Vault rebuild failed:", err);
  }
}

function build() {
  fs.rmSync(vaultDir(), { recursive: true, force: true });
  if (!db.items.length) return;
  const byClause = domain.evidenceByClause();
  const r = domain.readiness();
  const gauges = domain.gaugeRegister();

  const index: string[] = [
    `# QMS vault: ${db.tenant.name}`,
    ``,
    `Generated ${new Date().toISOString()}. Readiness ${r.percent}%: ${r.covered} covered, ${r.partial} partial, ${r.gap} gaps, ${r.na} not applicable.`,
    ``,
    `This folder is generated from ${db.items.length} raw submissions. Nothing here was filed by hand.`,
    ``,
    `- \`1 Clauses/\` one folder per ISO 9001 clause: status, evidence copies, what is missing`,
    `- \`2 Controlled documents/\` documents approved by management`,
    `- \`3 Drafts/\` documents awaiting sign-off`,
    `- \`4 Registers/\` gauge register, decision log, staff roster, staff requests`,
    `- \`5 Submissions/\` every raw submission, untouched`,
    ``,
    `| Clause | Title | Status | Sources |`,
    `|---|---|---|---|`,
  ];

  for (const c of CLAUSES) {
    const a = db.assessments.find((x) => x.clause === c.id);
    const ev = byClause[c.id] ?? [];
    const dir = `1 Clauses/${c.group} ${safe(GROUPS[c.group])}/${c.id} ${safe(c.title)}`;
    index.push(`| ${c.id} | ${c.title} | ${(a?.status ?? "not assessed").toUpperCase()} | ${[...new Set(ev.map((x) => x.item))].join(", ") || "none"} |`);
    const L = [`# ${c.id} ${c.title}`, ``, `Status: **${(a?.status ?? "not assessed").toUpperCase()}**`, ``, c.plain, ``, `An auditor expects: ${c.expects}`, ``];
    if (a) L.push(`## Assessment`, ``, a.rationale, ...(a.adjusted ? [``, `Host rule applied: ${a.adjusted}`] : []), ``);
    if (ev.length) {
      L.push(`## Evidence`, ``);
      for (const x of ev) L.push(`- [${x.item}] ${x.filename} (${x.e.type}, ${x.e.strength}; from ${x.by})`, `  > ${x.e.quote.replace(/\s+/g, " ")}`, `  ${x.e.why}`);
      L.push(``);
    }
    if (a?.missing.length) L.push(`## Missing`, ``, ...a.missing.map((m) => `- ${m}`), ``);
    if (a?.tasks.length) L.push(`## To close it`, ``, ...a.tasks.map((t) => `- ${t.title} (${t.who}): ${t.how}`), ``);
    const reqs = db.requests.filter((q) => q.clause === c.id);
    if (reqs.length) L.push(`## Staff requests`, ``, ...reqs.map((q) => `- ${q.id} to ${q.to} (${q.status}): ${q.question}`), ``);
    write(`${dir}/README.md`, L.join("\n"));
    for (const id of new Set(ev.map((x) => x.item))) {
      const it = db.items.find((i) => i.id === id)!;
      copy(`${dir}/evidence/${it.id} ${safe(it.filename)}`, domain.itemPath(it));
    }
  }
  write(`README.md`, index.join("\n") + "\n");

  for (const d of db.documents.filter((x) => x.status !== "rejected")) {
    const head =
      d.status === "approved"
        ? `Controlled document ${d.id} · clause ${d.clause} · approved by ${d.approvedBy} on ${day(d.approvedAt)}`
        : `DRAFT ${d.id} · clause ${d.clause} · not approved · drafted ${day(d.createdAt)} by ${d.generatedBy}`;
    write(`${d.status === "approved" ? "2 Controlled documents" : "3 Drafts"}/${d.id} ${safe(d.title)}.md`, `# ${d.title}\n\n${head}\nSources: ${d.sources.join(", ") || "none"}\n\n${d.body}\n`);
  }

  if (gauges.length) {
    write(
      `4 Registers/Gauge register.csv`,
      ["Gauge ID,Type,Last calibrated,Due,Cert,Status,Sources", ...gauges.map((g) => [g.gauge_id, g.type, g.last_calibrated ?? "", g.due ?? "", g.cert ?? "", g.overdue ? "OVERDUE" : g.due ? "in date" : "unknown", g.sources.join(" ")].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))].join("\n") + "\n",
    );
  }
  write(
    `4 Registers/Decision log.md`,
    `# Decision log\n\n` +
      (db.decisions.map((d) => `- ${d.id} [${d.clause}] ${d.title} — ${d.status === "pending" ? "AWAITING SIGN-OFF" : `${d.status.toUpperCase()} by ${d.decidedBy} on ${day(d.decidedAt)}`}. Sources: ${d.sources.join(", ") || "none"}`).join("\n") || "No decisions yet.") +
      "\n",
  );
  write(
    `4 Registers/Staff requests.md`,
    `# Staff requests\n\n` +
      (db.requests.map((q) => `- ${q.id} [${q.clause}] to ${q.to}, ${day(q.createdAt)} — ${q.status.toUpperCase()}${q.answerItems.length ? ` (answered in ${q.answerItems.join(", ")})` : ""}${q.recallNote ? ` (withdrawn by the agent: ${q.recallNote})` : ""}\n  ${q.question}`).join("\n") || "No requests yet.") +
      "\n",
  );

  write(
    `4 Registers/Staff roster.md`,
    `# Staff roster and responsibilities\n\n` +
      db.people
        .filter((p) => p.active)
        .map((p) => `## ${p.name} (${p.role})\n\n${p.does || "Not described yet."}\n${p.knows.length ? `\nBest source for: ${p.knows.join("; ")}.\n` : ""}`)
        .join("\n"),
  );

  for (const it of db.items) {
    copy(`5 Submissions/${it.id} ${safe(it.filename)}`, domain.itemPath(it));
    // A PDF also gets the text the host extracted from it: exactly what the agent read and quoted.
    if (domain.itemKind(it) === "pdf" && fs.existsSync(domain.pdfTextPath(it))) copy(`5 Submissions/${it.id} ${safe(it.filename)}.text.txt`, domain.pdfTextPath(it));
    // A recording or photo also gets what was said and what the agent was told it shows, as text an auditor can read.
    const m = it.media;
    if (m && (m.transcript.length || m.looks.length))
      write(
        `5 Submissions/${it.id} ${safe(it.filename)}.transcript.md`,
        `# ${it.id} ${it.filename}\n\nSubmitted by ${it.by}.${m.duration ? ` Length ${domain.clock(m.duration)}.` : ""}\n\n## Transcript\n\n` +
          (m.transcript.map((s) => `- [${domain.clock(s.start)}] ${s.text}`).join("\n") || "None.") +
          `\n\n## What the agent asked to see\n\n` +
          (m.looks.map((l) => `### At ${domain.clock(l.at)}: ${l.question}\n\n${l.text}`).join("\n\n") || "Nothing.") +
          "\n",
      );
  }
  write(`5 Submissions/index.md`, `# Submissions\n\n` + db.items.map((i) => `- ${i.id} ${i.filename} — ${i.by}, ${i.at}${i.artifact ? ` — ${i.artifact.title}` : ` (${i.status})`}`).join("\n") + "\n");
}

export type Node = { name: string; path: string; dir: boolean; children?: Node[] };
export function tree(rel = ""): Node[] {
  const abs = path.join(vaultDir(), rel);
  if (!fs.existsSync(abs)) return [];
  return fs
    .readdirSync(abs, { withFileTypes: true })
    .filter((e) => !e.name.startsWith("."))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    .map((e) => {
      const p = rel ? `${rel}/${e.name}` : e.name;
      return e.isDirectory() ? { name: e.name, path: p, dir: true, children: tree(p) } : { name: e.name, path: p, dir: false };
    });
}

// Resolves a vault-relative path and refuses anything that escapes the vault.
export function resolve(rel: string): string | null {
  const abs = path.resolve(vaultDir(), rel);
  if (abs !== vaultDir() && !abs.startsWith(vaultDir() + path.sep)) return null;
  return fs.existsSync(abs) && fs.statSync(abs).isFile() ? abs : null;
}
