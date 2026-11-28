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

To keep a prepared state (for example before a demo) and get back to it later:

```bash
npm run state -- save demo
npm run state -- restore demo   # stop the server first
```

## Layout

```
server/            the host: the only thing that reads or writes data
  index.ts         human-facing API and static front end
  agent.ts         harness lifecycle, job queue, the agent API (every tool call lands here)
  domain.ts        hard rules, decisions, readiness
  vault.ts         generates the organised folder tree
  store.ts         per-client JSON stores, staff profiles, audit log
  clauses.ts       paraphrased ISO 9001 clause catalog
  offline.ts       keyword heuristics used when no model is configured
dsh/               everything that runs inside DeepSeek Harness
  policy.json      the single source of truth for what the agent may do
  stasis.patch.yml harness composition: what is removed, what is inserted
  plugins/stasis-guard   denies every tool that is not on the allowlist, audits the tool registry
  plugins/stasis-tools   the stasis_* tools; each one only forwards to the host
web/               front end (Readiness, Inbox, Decisions, Vault, Agent)
demo-data/         the Riverside Precision Machining dump
data/tenants/<id>/ created at run time, one folder per client: db.json, uploads/, vault/ (gitignored)
```

## How the agent is restricted

The agent lives in [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`). It is boxed in by five independent layers, so no single failure gives it more reach.

1. **Composition.** `dsh/stasis.patch.yml` starts from the `sdk-minimal` profile and disables the shell, PTY, background jobs, file tools, working-directory and MCP plugins. The sandbox policy is read-only. The harness process gets a minimal environment.
2. **Guard plugin.** `stasis-guard` registers a tool guard that denies any tool not listed in `policy.json` (guards in dsh are monotonic: nothing can re-allow a denied call). At start-up it reports the full tool registry to the host; if anything unexpected is registered the host locks the agent and runs no jobs.
3. **Host agent API.** The `stasis_*` tools contain no logic. They call the host on loopback with a per-process token. The host accepts a call only while a job is running, only if the tool belongs to that job type, and only if the arguments pass schema validation. It also checks that every quoted piece of evidence appears verbatim in the cited submission, that cited submissions exist and are in the job's scope, that staff requests go to someone on the roster, and that per-job limits are not exceeded.
4. **Hard rules.** Whatever the agent proposes, the host applies rules it cannot argue with: no evidence means a gap; clauses that need a leadership decision stay partial until a person approves a document; an overdue gauge holds calibration at partial.
5. **Human sign-off.** Approving a decision, making a document controlled, or declaring a clause not applicable exists only in the human API. There is no agent tool for it.

Every tool call, refusal, denial and rule application is written to the audit log, visible on the Agent page.

## Clients (tenants)

Each client company is a tenant with its own folder, store, staff roster, uploads and vault. The human API lives under `/api/t/<tenant>/`, and the front end selects a client with `?t=<tenant>`.

Isolation is structural, not a filter. There is no global database: every data access resolves through the tenant in scope (`inTenant()` in `server/store.ts`) and throws if there is none. A job is bound to its tenant by the host when it is queued. Tool calls coming back from the harness carry no tenant at all; the host runs them inside the tenant of the job it started, so the agent has no way to name, or reach, another client. Each job runs in a fresh harness session, so nothing carries over in the model's context either.

There is no login yet. Anyone who can reach the server can pick any client, which is why it binds to 127.0.0.1.

## Staff profiles and who gets asked

Each person on a client's roster has a profile: role, what they actually do, what they are the best source for, and how they can realistically answer. The People page is where they are written.

When the agent needs information it reads the profiles (plus facts the host computes: what each person submitted, where they are named, how many requests they have open) and chooses a recipient. Every request records the agent's reason for choosing that person, and the person sees it. The host refuses a request to anyone not on the roster, to someone who already declined a question on that clause, or beyond three open requests per person. Declining a request ("not me") triggers a new check so the agent can pick someone else.

The agent cannot edit a profile. When the dump shows something a profile does not say, it can suggest a note with a verbatim quote from a submission; the note joins the profile only if a person accepts it.

## Jobs

The agent never runs free. The host gives it one job at a time:

- **intake**: read new submissions, record what each one is and which clauses it is evidence for
- **assess**: grade every clause, propose decisions, ask the right staff for missing information, and suggest profile notes
- **draft**: write a document for one clause from the evidence, to be signed by a person

A job that fails because the model endpoint stalls or drops the call is retried automatically, up to three attempts; an intake retry covers only the submissions not filed yet. An assessment always waits until every intake job of its client is through.

Staff requests show up in the named person's inbox. An answer (text or file) is just another submission and goes through intake again. An assessment also runs daily, so gaps keep being chased.

## The vault

Each client's `vault/` is regenerated after every job and decision: one folder per clause (status, evidence copies, what is missing), controlled documents, drafts, registers (gauges, decisions, staff roster, staff requests) and every raw submission. Nobody files anything by hand, and the folder can be deleted at any time.

## Limits

- DeepSeek Harness is a developer preview; versions are pinned in `package.json`. It adds about 1.4 GB to `node_modules`.
- The model reasons before it answers, and reasoning counts against the output cap. `STASIS_REASONING=low` (the default) finishes an assessment in a few minutes; `medium` can take more than twenty.
- Text files and images are read. PDFs and audio are stored and listed but not read yet.
- One shop, no login: "Acting as" is a selector, not authentication. The server binds to 127.0.0.1 only.
- The clause catalog is a paraphrase for readiness work, not the text of the standard.
