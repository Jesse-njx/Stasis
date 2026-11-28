# Stasis — Demo Video Script and Judging Plan

Track 3, "Audit-Ready, Faster": help a small manufacturer get ISO 9001-ready faster and cheaper.

---

## 1. What we must deliver (verified against kdubhacks.com, 2026-11-27)

| Requirement | Source | Status for Stasis |
|---|---|---|
| Submit in the KDubHacks.com participant portal (team lead submits, one per team) | slide + /rules | To do |
| Title and description | slide + /rules | Draft below (section 6) |
| Published website, "easy access to the dashboards" | slide + /judging | **Blocking.** Server binds to 127.0.0.1 today. Needs a public deploy |
| YouTube demo | slide says 2–3 min; /schedule says **2 min**, played on the main screen | **Aim for 1:55** so both are satisfied |
| GitHub repo | slide; /judging scores the repo feature by feature | Push and make public before freeze |
| Easy login for admins and clients | slide; /judging asks for **demo login buttons** (admin, client, contractor) | **Blocking.** No login exists; "Acting as" is a selector |
| Deadline | /rules + /schedule | **Sun Nov 29, 3:00 PM ET — submission due and code freeze** |
| Preliminary assessment | slide + /schedule | Sat Nov 28, throughout the day; judges come to the table. Book the slot in the portal; watch email |
| Live presentation | /schedule | Sun 3:45 PM in the track room: **2 min pitch + 3 min Q&A** |

Notes:
- The general rubric on /judging (17 equal-weight features: weather, 3D view, mobile app, job/worker details…) is written for a contractor-management product and does not mention ISO 9001. Judging is "against the published criteria for each track", so treat Track 3's own goal (faster, cheaper ISO 9001 readiness) as primary, and pick up general-rubric points where they fit naturally (see section 5).
- Pre-existing work must be disclosed; AI tools and open-source libraries are allowed.

### Role mapping for the demo login buttons

The judges expect three buttons. Stasis already has the three roles; they only need a front door.

| Button | Who it is in Stasis | Lands on |
|---|---|---|
| Admin demo login | The ISO consultant / Stasis operator who serves many clients | Client switcher, Agent page (policy + audit log), People |
| Client demo login | Dave Chen, owner of Riverside Precision Machining | Readiness map, Decisions to sign |
| Contractor / worker demo login | Maria Lopez, shop supervisor | Her inbox: "Stasis is asking Maria…" |

---

## 2. YouTube demo video — 1:55

Record from the `demo-ready` snapshot (`npm run state -- restore demo-ready`, server stopped first) so the readiness map, requests and decisions are already populated. Show the "Load the Riverside demo dump" step on an empty client first, then cut to the prepared state rather than waiting for the agent live.

About 290 words of voiceover at a calm pace. Times are targets.

### 0:00 – 0:12 · The problem
**Screen:** The customer letter file open ("all suppliers must hold ISO 9001 certification"). Then the messy demo-data folder.

> Riverside Precision Machining is a 25-person machine shop. Their biggest customer just wrote: get ISO 9001 certified by next year, or lose the contract. Everything an auditor wants to see already exists — in WhatsApp, on a whiteboard, in the supervisor's head.

### 0:12 – 0:28 · Just dump
**Screen:** Inbox. Drag files in / click "Load the Riverside demo dump". Show the list: WhatsApp export, voice memo, scrap log CSV, gauge spreadsheet, forwarded calibration certs.

> Stasis starts from that mess. Don't organize — just dump. Fourteen files: a group chat export, a voice memo, a scrap log, a gauge spreadsheet called "NEW (2)". Nobody sorts anything. Staff can also just type a sentence from their phone.

### 0:28 – 0:55 · Readiness map
**Screen:** Readiness page. Pan over the clause tiles grouped 4–10 with covered / partial / gap colors. Click **7.1.5 Monitoring and measuring resources**. Show evidence quotes with their source files, then the gauge register with CAL-07 flagged overdue and "rule applied".

> An agent reads every file and maps it to the 22 ISO 9001 clauses an auditor checks. Green is covered, amber partial, red a gap. Every claim cites a verbatim quote from a real submission — the host rejects any quote it can't find. Here it built a gauge register out of a spreadsheet and three forwarded emails, and caught that caliper CAL-07 is past its calibration date. A hard rule holds that clause at partial, whatever the model says.

### 0:55 – 1:15 · Asks the right person
**Screen:** Switch "Acting as" (or the worker login) to Maria Lopez. Her inbox shows "Stasis is asking Maria" with the reason. She types a reply or attaches a photo.

> What's missing, Stasis asks for — from the one person who'd know. Each employee has a profile: what they do, what they know, how they can answer. Maria is asked about CAL-07 because she runs inspection, and she sees why. Her answer is just another submission, so it flows straight back in.

### 1:15 – 1:32 · People still sign
**Screen:** Switch to Dave Chen. Decisions page: "Pull CAL-07 from use and send it for calibration?" and "Add the insert-every-400-parts rule to the BRK-220 setup sheet?" Click Approve.

> Decisions belong to people. Stasis found that a fix for oversize bores lives only in a chat thread, and proposes making it part of the setup sheet. Dave approves it. The agent drafts documents, but only a person can sign, make one controlled, or mark a clause not applicable. We remove the organizing, not the accountability.

### 1:32 – 1:47 · Audit-ready output, safe by design
**Screen:** Vault tree (one folder per clause, registers, controlled documents). Then the Agent page: allowlist, removed capabilities, the audit log scrolling.

> The result is an audit-ready folder that rebuilds itself after every change. And the agent is boxed in: no shell, no files, a tool allowlist, and every call — including every refusal — in an audit log.

### 1:47 – 1:55 · Close
**Screen:** Readiness map with the client switcher open (Riverside, Acme Tooling). Logo + URL + repo.

> One consultant can now run many shops at once. Stasis — ISO 9001 readiness from the mess you already have.

---

## 3. Live pitch — 2 minutes (Sun 3:45 PM, track room)

Live, so use the published site and the demo login buttons. Keep a backup: the video downloaded locally.

1. **Hook (15 s).** "Every small supplier gets this letter eventually: certify or lose us. The standard isn't the hard part. Finding the evidence is — it's scattered across chats, whiteboards and one supervisor's memory."
2. **What it is (15 s).** "Stasis: dump everything you have, and an agent turns it into clause-by-clause evidence, finds the gaps, and asks the right employee for what's missing."
3. **Live demo (60 s).** Client login (Dave) → readiness map → open 7.1.5 (quotes, CAL-07 overdue) → worker login (Maria) → her request and why → back to Dave → approve a decision → vault.
4. **Why trust it (15 s).** "Every claim cites a verbatim quote the server checks. Hard rules override the model. Only humans sign. Every tool call is logged."
5. **Close (15 s).** "Faster: no one spends weeks sorting binders. Cheaper: one consultant serves many shops, because the agent does the chasing. That's Track 3."

---

## 4. Q&A prep (3 minutes)

| Likely question | Answer |
|---|---|
| What if the AI makes things up? | Every piece of evidence must be a verbatim quote from a cited submission; the host rejects it otherwise. Hard rules then override the model (no evidence = gap; overdue gauge = partial; leadership clauses stay partial until a person approves a document). |
| Does this certify the company? | No. A certification body still audits. Stasis gets the shop ready: evidence mapped, gaps closed, documents drafted for sign-off. |
| How is it faster / cheaper? | The slow, paid part of readiness is gathering and organizing evidence and chasing people. Stasis does that continuously (a daily assessment re-checks gaps), so consultant time goes to judgment, not filing. |
| What can the agent actually do? | Only `stasis_*` tools for three job types (intake, assess, draft). Shell, files, MCP, background jobs are removed. A guard plugin denies anything off the allowlist; if an unexpected tool is registered, the host locks the agent. |
| Client data separation? | Each client is a tenant with its own store, uploads and vault. Tool calls from the agent carry no tenant; the host runs them inside the job's tenant, so the agent can't name another client. Each job is a fresh session. |
| What file types? | Text and images are read today. PDFs and audio are stored and listed but not read yet — next step. |
| Which model? Does it work offline? | Runs in DeepSeek Harness. With no API key it falls back to offline keyword heuristics, so the full flow still works. |
| Why ask specific people? | Staff profiles say what each person does and knows. The agent records why it chose someone; the person sees it, can decline, and the agent re-routes. Max three open requests per person. |
| What's next? | PDF/audio reading, real auth, mobile capture for the shop floor, export of the vault as an auditor package. |

---

## 5. Points to land for the general rubric (only where true)

- **AI Speedup / Automation:** the dump → evidence → gap → request loop; daily re-assessment; vault regenerated after every change. Manual path still exists (people form, decisions, uploads) with automation on top.
- **Client and Admin Dashboards:** client switcher (tenants), per-client roster, roles; needs the demo logins to score.
- **Worker-facing view:** Maria's inbox — work reaches the worker, the worker answers. Worth checking it is usable at phone width.
- **Doc Scanner:** image uploads are read (photo of a traveler or whiteboard). Show one photo upload if time allows.
- **Visualizations:** readiness bar + clause map grouped by PDCA.
- **Setup Simplicity:** README run steps, `.env.example`, seed demo data, offline mode, state save/restore.

---

## 6. Portal submission text (draft)

**Title:** Stasis — ISO 9001 readiness from the mess you already have

**Description (short):**
Stasis helps a small manufacturer get ready for ISO 9001 without sorting a single binder. Staff dump whatever they have: chat exports, photos of travelers, spreadsheets, emails, a sentence typed on a phone. A tightly restricted AI agent maps it to the ISO 9001 clauses an auditor checks, cites verbatim evidence for every claim, shows covered/partial/gap per clause, drafts missing documents, and asks the specific employee who would know for what's missing. Hard rules override the model, every decision and signature stays with a person, and every agent action is audit-logged. One consultant can run many client shops at once, each fully isolated.

---

## 7. Before code freeze (Sun 3:00 PM ET)

- [ ] Public deploy with the demo data loaded (and the `demo-ready` state restorable)
- [ ] Demo login buttons on the landing page: Admin, Client (Dave), Contractor/Worker (Maria)
- [ ] GitHub repo public, README updated with the live URL and demo logins; disclose that the work was built at the event
- [ ] Record the 1:55 video, upload to YouTube (unlisted or public), test the link logged out
- [ ] Submit in the portal: title, description, site URL, YouTube URL, repo URL
- [ ] Book the Saturday preliminary interview in the portal
- [ ] Download the video locally as a live-demo fallback
