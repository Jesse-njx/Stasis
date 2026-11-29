# Stasis

**Don't organize. Just dump.** Stasis gets a small manufacturer ready for ISO 9001 certification from the mess it already has. Staff drop in anything (photos of travelers, emails, spreadsheets, a sentence typed on a phone, a video recorded while walking the floor). An agent turns the dump into evidence mapped to ISO 9001:2015 clauses, shows the gaps, drafts the missing documents, and asks named employees for what only they know. People still review and sign. We remove the organizing, not the accountability.

## Run it

```bash
npm install
cp .env.example .env   # add LLM_API_KEY, or leave it empty for offline mode
npm start              # http://localhost:4100
```

Requires Node 23.6+ (it runs the TypeScript sources directly and uses the built-in SQLite) and, for recordings, `ffmpeg` on the path. Set `STASIS_DEMO_LOGIN=1` to get one-click sign-in for the people of the demo client: three labelled buttons (Admin: the outside ISO consultant, who is added to the demo roster as an administrator without signing rights; Client: the owner; Contractor / worker: the shop supervisor) and one per remaining person. The front end also works under a path prefix behind a reverse proxy. "Load the Riverside demo dump" in the inbox loads 14 messy files from a fictional machine shop.

The Readiness page's centrepiece is a 3D clause map (`web/ring3d.js`, three.js): 22 clause segments on a machined dial, coloured by assessed status, their height the number of sources filed; drag to rotate, hover to lift, click to open the clause. Without WebGL (or with `?webgl=0`) the 2D map is used instead. "Gesture" beside Re-check switches on webcam hand tracking (`web/gesture.js`, MediaPipe HandLandmarker): an open palm spins the dial, a pinch opens the clause pointed at, two hands zoom; Esc switches it off. The camera is processed in the browser and nothing is uploaded. three.js, GSAP, the MediaPipe runtime and its model are all served from `web/vendor/`, so none of this needs the internet.

Without `LLM_API_KEY` (or with `STASIS_AI=0`) Stasis runs offline on keyword heuristics, so the whole flow can be shown with no model.

### With Docker

```bash
cp .env.example .env          # optional; without it Stasis runs offline
docker compose up --build     # http://localhost:4100
```

The image carries Node and `ffmpeg`, runs as a non-root user, and keeps the database, uploads and vault in the `stasis-data` volume (`/data` in the container). It publishes the port on 127.0.0.1 only; put HTTPS in front before exposing it. `PORT=4200 docker compose up` picks another host port.

To keep a prepared state (for example before a demo) and get back to it later:

```bash
npm run state -- save demo      # the database and every uploaded file; safe while the server runs
npm run state -- restore demo   # stop the server first
```

## Storage

Everything lives in one SQLite database, `data/stasis.db` (Node's built-in `node:sqlite`, WAL mode): one table per kind of record (submissions, assessments, decisions, documents, people, requests, jobs, profile notes), each row keyed by client, plus the audit log, users and sessions. Uploaded files and the generated vault stay on disk under `data/tenants/<client>/`. A store from before the database (`db.json`) is imported on the first start.

## Signing in

Each client has its own logins. A person signs in with an email and password and is, from then on, exactly one person on one client's roster: the server takes the name on every submission, answer and sign-off from the session, never from the request.

- Passwords are stored as salted scrypt hashes. A session is a random token in an HttpOnly, SameSite cookie; the database holds only its hash, and it expires after 14 days. Repeated failed sign-ins are slowed down.
- **New client** on the sign-in page creates a company and its first person, who becomes the administrator.
- Administrators add people, edit profiles, and give each person a login from the People page. The temporary password is shown once. Removing someone from the roster closes their login.
- Two rights are separate: *administrator* (roster, logins, reset) and *signing rights* (approve, reject and undo decisions). Anyone on the roster can dump material and answer requests addressed to them.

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
  media.ts         recordings and photos: ffmpeg frames, speech-to-text, the vision route
  pdf.ts           extracts the text layer of PDFs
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

Each client company is a tenant with its own records, staff roster, logins, uploads and vault. The human API lives under `/api/t/<tenant>/` and answers only to a session that belongs to that tenant.

Isolation is structural, not a filter. Code never queries across clients: every data access resolves through the tenant in scope (`inTenant()` in `server/store.ts`) and throws if there is none. A job is bound to its tenant by the host when it is queued. Tool calls coming back from the harness carry no tenant at all; the host runs them inside the tenant of the job it started, so the agent has no way to name, or reach, another client. Each job runs in a fresh harness session, so nothing carries over in the model's context either.

## Staff profiles and who gets asked

Each person on a client's roster has a profile: role, what they actually do, what they are the best source for, and how they can realistically answer. The People page is where they are written.

When the agent needs information it reads the profiles (plus facts the host computes: what each person submitted, where they are named, how many requests they have open) and chooses a recipient. Every request records the agent's reason for choosing that person, and the person sees it. The host refuses a request to anyone not on the roster, to someone who already declined a question on that clause, or beyond three open requests per person. Declining a request ("not me") triggers a new check so the agent can pick someone else.

Requests can pile up, so the agent can also **recall** one it sent: when the information has arrived another way, the question was aimed at the wrong person, or it no longer matters. A recalled request leaves the person's inbox and keeps its reason on record. Decisions waiting for sign-off cannot be recalled; they are the humans' to settle.

The agent cannot edit a profile. When the dump shows something a profile does not say, it can suggest a note with a verbatim quote from a submission; the note joins the profile only if a person accepts it.

## Jobs

The agent never runs free. The host gives it one job at a time:

- **intake**: read new submissions, record what each one is and which clauses it is evidence for
- **assess**: grade every clause, propose decisions, ask the right staff for missing information, and suggest profile notes
- **draft**: write a document for one clause from the evidence, to be signed by a person

A job that fails because the model endpoint stalls or drops the call is retried automatically, up to three attempts; an intake retry covers only the submissions not filed yet. An assessment always waits until every intake job of its client is through.

Staff requests show up in the named person's inbox. An answer (text or file) is just another submission and goes through intake again. An assessment also runs daily, so gaps keep being chased.

## Recordings

The Inbox, and every request, has **Record a video**: the browser opens the rear camera and microphone, the person walks and talks as if on a call, and the page captions the speech live with times (Web Speech API, where the browser has it). The recording and its captions are uploaded together. A video that was recorded elsewhere can be dropped in like any file.

The agent's model never receives a file, and does not need to be multimodal. For each recording the host keeps the video, makes it seekable, measures it, and holds the transcript. The agent reads the transcript and uses one tool, `stasis_look`, to ask what is visible at up to four moments it chooses; the host cuts those frames with `ffmpeg` and a separate vision model (`VISION_*`) answers in text. If a recording arrives without captions and `STT_*` is configured, the host transcribes it. Evidence from a recording must quote the transcript or a look answer word for word and carry its time, so anyone can click through to the second it comes from. The viewer shows the video, the transcript, every frame the agent asked about and what it was told.

For something quicker than a video there is **Hold to talk**, in the inbox and on every request: press and hold, speak, let go, and an audio-only voice memo is sent with its live captions as the transcript (Space or Enter held on the button works too; Esc cancels). Without a model, offline mode files a captioned memo from its transcript, each quote keeping the second it was said.

## PDFs

The host extracts a PDF's text layer at intake (`server/pdf.ts`, pure JavaScript, no system tools), page by page with a marker per page, and keeps it next to the upload. From then on a PDF is read, quoted and checked word for word like any text submission, with or without a model, and the vault holds the extracted text beside the original. A scanned PDF has no text layer; it is refused with advice to send photos of the pages instead. Password-protected PDFs and ones over 300 pages are refused too.

Camera and microphone access from a page needs HTTPS (or localhost). On a phone over plain HTTP, the button falls back to the phone's own camera app and uploads the result.

## Undo

Approving or rejecting a decision can be undone by anyone with signing rights. The card goes back to waiting, a document it had made controlled becomes a draft again, a clause it had declared not applicable is graded again, and the whole history (who approved, who undid, when) stays on the card and in the audit log.

## The vault

Each client's `vault/` is regenerated after every job and decision: one folder per clause (status, evidence copies, what is missing), controlled documents, drafts, registers (gauges, decisions, staff roster, staff requests) and every raw submission (a recording comes with its transcript and what the agent was shown). Nobody files anything by hand, and the folder can be deleted at any time.

## Limits

- DeepSeek Harness is a developer preview; versions are pinned in `package.json`. It adds about 1.4 GB to `node_modules`.
- The model reasons before it answers, and reasoning counts against the output cap. `STASIS_REASONING=low` (the default) finishes an assessment in a few minutes; `medium` can take more than twenty.
- Text files and text PDFs are read directly; photos and videos through the vision route; audio through its transcript. Scanned PDFs are not read (no OCR yet). Without `VISION_*` the agent works from transcripts only.
- Live captions depend on the browser's speech recognition (Chrome and Safari have it; Firefox does not), and their times are approximate.
- The server listens on `HOST` (default `0.0.0.0`, so a hosting platform can reach it; set `HOST=127.0.0.1` to keep it on this machine) and `PORT` (default 4100). Publishing it needs HTTPS in front (the session cookie is marked Secure when the request is), and there is no password reset by email: an administrator resets a login.
- The clause catalog is a paraphrase for readiness work, not the text of the standard.
