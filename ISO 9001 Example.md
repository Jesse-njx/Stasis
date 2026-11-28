# ISO 9001 Example

A primer on ISO 9001, written for the Stasis hackathon project. The prompt: *"Help a small manufacturer get ready for ISO 9001 certification faster and at a fraction of today's cost, by any means you can imagine."*

The official standard text is paid. Everything below is a paraphrase plus a fictional worked example. A free partial preview is at https://www.iso.org/obp

---

## Part 1: What the standard looks like

ISO 9001:2015 has 10 clauses. Clauses 1–3 cover scope, references and terms, and contain no requirements. **The requirements are in clauses 4–10**, and their order follows a PDCA (Plan–Do–Check–Act) cycle.

| Clause | Name | Plain meaning | What a small factory typically shows |
|---|---|---|---|
| **4** | Context of the organization | Who you are, who your customers are, what the QMS covers | One-page scope statement, list of interested parties |
| **5** | Leadership | The owner must actually take responsibility | Quality policy, roles and responsibilities |
| **6** | Planning | Think through risks and set goals | Risk register, quality objectives (e.g. "returns < 1%") |
| **7** | Support | People, equipment, gauges, training, document control | Training records, gauge calibration records, document versioning |
| **8** | Operation | Everything from order to delivery | Contract review, supplier evaluation, work instructions, inspection records, nonconforming product handling |
| **9** | Performance evaluation | Check how well it is working | Customer satisfaction, internal audit reports, management review minutes |
| **10** | Improvement | Fix problems at the root | Corrective action records (problem, root cause, action, effectiveness check) |

**Key concept: "documented information"** comes in two kinds:

- **Maintain** (documents): describe *how* to do things, e.g. procedures, work instructions, the policy.
- **Retain** (records): prove it *was done*, e.g. inspection sheets, calibration certificates, training sign-offs.

An auditor compares these two against the shop floor and checks that **what is said, what is written, and what is done all match**.

---

## Part 2: A fictional worked example

### Background

**Riverside Precision Machining**

- 25 employees, CNC machining of aluminum and steel parts for automotive suppliers.
- A customer letter: "From next year, all suppliers must hold ISO 9001 certification."
- Today: the owner, Dave, does everything; the shop supervisor, Maria, is very experienced, but most processes exist only in her head.

### Example 1: Quality Policy (Clause 5.2)

The shortest document in the whole QMS, usually one paragraph:

> **Riverside Precision Machining — Quality Policy**
>
> We make machined parts that meet our customers' drawings, on time, every time. We do this by checking our work at every stage, keeping our measuring equipment accurate, training our people, and learning from every mistake. We comply with all customer and legal requirements and continually improve our quality management system.
>
> — Dave Chen, Owner, 2026-03-01

**How the auditor checks it:** stops a random operator on the floor and asks what the quality policy means to them. They don't need to recite it, but they should be able to say something like "make it right, ship it on time, report mistakes."

### Example 2: A procedure (Clause 8.7 — Control of nonconforming outputs)

A "maintain" document describing what to do when a part is bad:

> **PROC-08 — Control of Nonconforming Parts** (Rev. B, approved by D. Chen)
>
> 1. **Identify**: Any operator who finds a part out of tolerance attaches a red tag and records the part number, quantity, and defect.
> 2. **Segregate**: Tagged parts go to the red bin next to the inspection bench. They must not be shipped.
> 3. **Decide**: Within 2 working days, the Shop Supervisor decides: *rework*, *scrap*, or *use-as-is* (customer written approval required for use-as-is).
> 4. **Record**: The decision is logged on the Nonconformance Log (FORM-08A).
> 5. **Escalate**: If the same defect occurs 3 times in a month, or a customer is affected, open a Corrective Action (PROC-10).

### Example 3: The matching record (a "retain" record)

**FORM-08A — Nonconformance Log**

| NCR # | Date | Part # | Qty | Defect | Found by | Disposition | Approved | Closed |
|---|---|---|---|---|---|---|---|---|
| 26-014 | 04-02 | BRK-220 | 12 | Bore Ø 0.03 mm oversize | J. Ortiz | Scrap | M. Lopez | 04-03 |
| 26-015 | 04-09 | BRK-220 | 8 | Bore Ø 0.02 mm oversize | J. Ortiz | Scrap → CAR-26-03 opened | M. Lopez | 04-10 |

### Example 4: Gauge calibration record (Clause 7.1.5)

Almost always checked in a manufacturing audit:

| Gauge ID | Type | Range | Last calibrated | Due | Result | Cert # |
|---|---|---|---|---|---|---|
| MIC-03 | Micrometer | 0–25 mm | 2026-01-15 | 2027-01-15 | Pass | LAB-77812 |
| CAL-07 | Caliper | 0–150 mm | 2025-09-10 | **2026-09-10** | — | — |
| BG-11 | Bore gauge | 18–35 mm | 2026-02-20 | 2027-02-20 | Pass | LAB-77950 |

CAL-07 is **overdue**. If it is still in use on the floor, the auditor raises a nonconformity.

### Example 5: A corrective action (Clause 10.2)

Following Example 3, the same defect keeps recurring, so a corrective action is opened:

> **CAR-26-03**
>
> - **Problem**: BRK-220 bore oversize, 20 parts scrapped in 2 weeks.
> - **Root cause** (5 Whys): Boring bar insert worn → no tool-life limit set → operators change inserts "when it looks bad."
> - **Action**: Set tool-life limit of 400 parts in CNC program; added insert change to the job's work instruction WI-BRK-220 Rev. C.
> - **Effectiveness check** (2026-05-15): 0 oversize defects in 1,800 parts. **Closed.**

This is a complete ISO loop: **find the problem → record it → disposition → root cause → change the process → verify it worked.**

### Example 6: How the certification audit actually runs

1. **Stage 1 audit** (about 1 day): mostly document review — is the system complete and is the factory ready for the main audit?
2. **Stage 2 audit** (about 2–3 days for a 25-person shop): on site — interviews with the owner and staff, record sampling, shop-floor observation.
3. **Outcomes**:
   - **Major nonconformity**: a requirement is missing or ineffective as a whole (e.g. no internal audit ever done). Must be fixed before the certificate is issued.
   - **Minor nonconformity**: an isolated lapse (e.g. CAL-07 overdue). A correction plan is enough.
   - **Observation**: improvement suggestion.
4. After certification: a surveillance audit every year, recertification every 3 years.

A typical audit exchange:

> **Auditor**: "This caliper on bench 2, CAL-07. Can I see its calibration record?"
> **Maria**: "Uh… it should be in the binder."
> **Auditor**: *(checks)* "It was due in September. Is it still used for final inspection?"
> → **Minor NC: 7.1.5.2, measuring equipment used past calibration due date.**

---

## Part 3: How this connects to the "brain dump" idea

Before hiring any consultant, Riverside already has a lot of raw material:

| Messy stuff already in the factory | What the AI should turn it into | Clause |
|---|---|---|
| Photos of red tags and the scrap bin | Evidence for PROC-08 and FORM-08A | 8.7 |
| Emailed PDF certificates from the calibration lab | Calibration register + due-date alerts (flags CAL-07 as overdue) | 7.1.5 |
| Maria saying "we change the insert when it wears out" | Draft work instruction + risk flag (no tool-life limit) | 8.5.1, 6.1 |
| Customer complaint emails | Customer feedback record + corrective action trigger | 9.1.2, 10.2 |
| Supplier invoices and delivery notes | Approved supplier list | 8.4 |
| Photo of a training sign-in sheet | Competence records | 7.2 |
| **Nothing at all** | Red gap: "no internal audit or management review has ever been done" | 9.2, 9.3 |

The last row matters most: **the system must not only organize what exists, it must clearly say what is missing.**
