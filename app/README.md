# Stasis

**Don't organize. Just dump.** Stasis gets a small manufacturer ready for ISO 9001 certification from the mess it already has. Staff drop in anything (photos of travelers, emails, spreadsheets, a sentence typed on a phone). An agent turns the dump into evidence mapped to ISO 9001:2015 clauses, shows the gaps, drafts the missing documents, and asks named employees for what only they know. People still review and sign. We remove the organizing, not the accountability.

## Run it

```bash
npm install
cp .env.example .env   # add LLM_API_KEY, or leave it empty for offline mode
npm start              # http://localhost:4100
```

Requires Node 22.18+ (it runs the TypeScript sources directly). "Load the Riverside demo dump" in the inbox loads 14 messy files from a fictional machine shop.

Without `LLM_API_KEY` (or with `STASIS_AI=0`) Stasis runs offline on keyword heuristics, so the whole flow can be shown with no model.

## Layout

```
server/            the host: the only thing that reads or writes data
  index.ts         human-facing API and static front end
  agent.ts         harness lifecycle, job queue, the agent API (every tool call lands here)
  domain.ts        hard rules, decisions, readiness
  vault.ts         generates the organised folder tree
  store.ts         JSON store and audit log
  clauses.ts       paraphrased ISO 9001 clause catalog
  offline.ts       keyword heuristics used when no model is configured
dsh/               everything that runs inside DeepSeek Harness
  policy.json      the single source of truth for what the agent may do
  stasis.patch.yml harness composition: what is removed, what is inserted
  plugins/stasis-guard   denies every tool that is not on the allowlist, audits the tool registry
  plugins/stasis-tools   the six stasis_* tools; each one only forwards to the host
web/               front end (Readiness, Inbox, Decisions, Vault, Agent)
demo-data/         the Riverside Precision Machining dump
data/              created at run time: uploads/, db.json, vault/ (gitignored)
```

## How the agent is restricted

The agent lives in [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`). It is boxed in by five independent layers, so no single failure gives it more reach.

1. **Composition.** `dsh/stasis.patch.yml` starts from the `sdk-minimal` profile and disables the shell, PTY, background jobs, file tools, working-directory and MCP plugins. The sandbox policy is read-only. The harness process gets a minimal environment.
2. **Guard plugin.** `stasis-guard` registers a tool guard that denies any tool not listed in `policy.json` (guards in dsh are monotonic: nothing can re-allow a denied call). At start-up it reports the full tool registry to the host; if anything unexpected is registered the host locks the agent and runs no jobs.
3. **Host agent API.** The six `stasis_*` tools contain no logic. They call the host on loopback with a per-process token. The host accepts a call only while a job is running, only if the tool belongs to that job type, and only if the arguments pass schema validation. It also checks that every quoted piece of evidence appears verbatim in the cited submission, that cited submissions exist and are in the job's scope, that staff requests go to someone on the roster, and that per-job limits are not exceeded.
4. **Hard rules.** Whatever the agent proposes, the host applies rules it cannot argue with: no evidence means a gap; clauses that need a leadership decision stay partial until a person approves a document; an overdue gauge holds calibration at partial.
5. **Human sign-off.** Approving a decision, making a document controlled, or declaring a clause not applicable exists only in the human API. There is no agent tool for it.

Every tool call, refusal, denial and rule application is written to the audit log, visible on the Agent page.

## Jobs

The agent never runs free. The host gives it one job at a time:

- **intake**: read new submissions, record what each one is and which clauses it is evidence for
- **assess**: grade every clause, propose decisions, and ask staff for missing information
- **draft**: write a document for one clause from the evidence, to be signed by a person

Staff requests show up in the named person's inbox. An answer (text or file) is just another submission and goes through intake again. An assessment also runs daily, so gaps keep being chased.

## The vault

`data/vault/` is regenerated after every job and decision: one folder per clause (status, evidence copies, what is missing), controlled documents, drafts, registers (gauges, decisions, staff requests) and every raw submission. Nobody files anything by hand, and the folder can be deleted at any time.

## Limits

- DeepSeek Harness is a developer preview; versions are pinned in `package.json`. It adds about 1.4 GB to `node_modules`.
- Text files and images are read. PDFs and audio are stored and listed but not read yet.
- One shop, no login: "Acting as" is a selector, not authentication. The server binds to 127.0.0.1 only.
- The clause catalog is a paraphrase for readiness work, not the text of the standard.
