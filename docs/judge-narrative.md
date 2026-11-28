# Stasis: how to explain the design to judges

Companion to `demo-script.md` and `pitch-script.md`. Those say what to do on stage. This one says how to describe each design choice so a judge hears a decision, not a feature.

Every explanation follows one pattern: **the constraint, the choice, the proof on screen.** Say the constraint in the user's words, the choice in one sentence, then point at something the judge can see.

## The thesis

> Every other quality tool starts by asking you to get organized. A 25-person machine shop that could get organized would not need the tool. Stasis starts from the mess.

## The hook (the non-obvious point)

> The shop is not missing a quality system. It has one. It is just written in a group chat. The fix for oversize bores exists, people follow it, and it lives in a WhatsApp thread. An auditor calls that a gap. We call it evidence nobody has filed yet.

Say it when the decision "add the insert-every-400-parts rule to the setup sheet" is on screen. It reframes the product from "AI writes your documents" to "AI finds the system you already run".

The designed laugh stays: the spreadsheet named "gauges NEW (2)". Pause after it.

## Design choices, and how to say them

| Choice | Say this | Point at |
|---|---|---|
| Intake takes anything, unsorted | "Don't organize. Just dump. Sorting is the work we are removing." | The inbox with the chat export, the voice memo, the spreadsheet |
| Every claim must cite a verbatim quote the server finds in a real file | "The agent cannot say a clause is covered. It can only show you the sentence that covers it, and the server checks the sentence is really there." | A clause's evidence quotes with file names |
| Hard rules override the model | "The model has an opinion. The rule has the last word. An overdue gauge holds the clause at partial no matter how the model feels about it." | CAL-07 flagged, "rule applied" |
| Missing evidence is requested from the one person who would know, with the reason shown | "It does not email the whole shop. It asks Maria, because Maria runs inspection, and it tells her that is why." | Maria's inbox |
| A person can decline and the request is re-routed; at most three open requests each | "It is designed for people who have a machine running behind them." | The request card |
| Only people sign, make a document controlled, or mark a clause not applicable | "We remove the organizing, not the accountability." | Dave approving a decision |
| The agent has an allowlist of tools, no shell, no files, and every call and refusal is logged | "The agent is boxed in, and the box is on screen. You can read everything it tried to do, including what it was refused." | The Agent page audit log |
| Each client is a separate tenant and the agent cannot name another one | "The agent never learns that another client exists." | The client switcher |
| The vault rebuilds after every change | "The audit folder is an output, not a chore." | The vault tree by clause |

## The boundary, in one line

In the style that won this host's last event: **"The agent reads and asks. Rules decide the status. People sign."**

| Automatic | Suggested | Needs a person |
|---|---|---|
| Reading submissions, mapping quotes to clauses, applying hard rules, rebuilding the vault, logging every tool call | Draft documents, proposed decisions, who to ask and why | Approving a decision, signing, making a document controlled, marking a clause not applicable, answering a request |

## Faster and cheaper, said precisely

The track is "Audit-Ready, Faster". Do not give a percentage; we have not measured one. Say where the time goes:

> "Readiness is slow for two reasons: collecting evidence, and chasing people for what is missing. Both are clerical. Stasis does both continuously, so the consultant's hours go to judgment. That is why one consultant can carry several shops."

## Rubric walk (say one sentence per item while clicking)

| Item | Sentence |
|---|---|
| Dashboard | "Twenty-two clauses, grouped the way an auditor walks them. Green, amber, red." |
| Client and admin dashboards | "The consultant sees every client. The owner sees his shop. The supervisor sees only what she is asked." |
| Worker view | "This is Maria's whole product: one question, and why it is hers." |
| Automation | "Nobody pressed 'assess'. The gap produced the request." |
| AI speedup | "Fourteen unsorted files became a clause map with quotes. The person's job starts at the decision." |
| Doc scanner | "A photo of a traveler is a submission like any other." |
| Report | "The vault: one folder per clause, registers, controlled documents." |
| Setup | "One command, seeded demo data, and it runs with no API key on keyword rules." |

## At the table (Saturday preliminary assessment)

Judges come to the table, so there is no stage and no slides. Have the product open on the readiness map before they arrive. Order: one sentence, open 7.1.5, show CAL-07, switch to Maria, approve as Dave. Then stop and let them click. Ask them one question back: "Which part would you want to see break?" It signals confidence and tells you what they care about.

## Close with a pilot, not a vision

> "Next step is small. Thirty days with one consultant and two of their shops: every file goes in here, and we count the hours they spend collecting evidence against their last readiness project."

Do not claim a customer. Say "we would like to".

## Words to use and words to avoid

Use: ready, evidence, gap, asks, signs, boxed in.
Avoid: certified, compliant, guarantees, replaces the consultant, autonomous. Stasis prepares a shop for an audit. A certification body still audits.

## If a judge pushes

| Push | Answer |
|---|---|
| "The agent runtime is someone else's." | "Yes, an open-source harness, and the README says so. What we built is everything that makes it safe to point at a client's files: the tool allowlist, the quote check, the hard rules, tenant isolation and the audit log." |
| "What if the model is wrong?" | "Then the quote check fails and the claim is dropped, or a hard rule overrides it, or a person declines to sign. There are three places it gets caught and none of them is the model." |
| "It does not read scanned PDFs." | "Correct. It refuses them and suggests a photo, because a refusal is safer than a misread calibration date." |
| "Why would a shop trust this with their chats?" | "Each client is isolated, the agent has no file or network access of its own, and every action is in a log the owner can read." |
