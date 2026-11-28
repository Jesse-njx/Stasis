// Clause catalog for a small manufacturer.
// Every description here is our own paraphrase; the standard's text is not reproduced.

export type Clause = {
  id: string;
  group: string; // top-level clause number, "4".."10"
  title: string;
  plain: string; // what it means in shop-floor language
  expects: string; // what an auditor typically wants to see
  docType: "maintain" | "retain" | "both";
  // A human with authority must decide this; evidence alone can never fully cover it.
  needsLeadership?: boolean;
  // How to close the gap when nothing is found.
  task: { title: string; how: string };
  // Offline-mode keyword hints (case-insensitive). Not used when the AI is available.
  kw: string[];
  // Offline-mode hints that the clause may not apply to this business.
  naHint?: string[];
};

export const GROUPS: Record<string, string> = {
  "4": "Context",
  "5": "Leadership",
  "6": "Planning",
  "7": "Support",
  "8": "Operation",
  "9": "Performance evaluation",
  "10": "Improvement",
};

export const CLAUSES: Clause[] = [
  {
    id: "4.1",
    group: "4",
    title: "Context and interested parties",
    plain: "Who you are, who depends on you, and what they expect from you.",
    expects: "A short list of customers, regulators and other parties with what each one requires.",
    docType: "maintain",
    task: {
      title: "List who depends on the shop and what they require",
      how: "Forward the latest requirement letters or supplier manuals from your top three customers. Stasis will draft the list.",
    },
    kw: ["interested part", "suppliers must hold", "supplier (quality )?manual", "customer requirement"],
  },
  {
    id: "4.3",
    group: "4",
    title: "Scope of the QMS",
    plain: "Which sites, products and activities the quality system covers.",
    expects: "A one-page scope statement, including anything declared not applicable and why.",
    docType: "maintain",
    needsLeadership: true,
    task: {
      title: "Confirm the scope statement",
      how: "Generate the draft scope from what has been dumped, then have the owner approve it.",
    },
    kw: ["scope of (the )?(qms|quality)", "scope statement"],
  },
  {
    id: "5.2",
    group: "5",
    title: "Quality policy",
    plain: "A short statement from the top of what quality means here.",
    expects: "A signed, dated policy that people on the floor can explain in their own words.",
    docType: "maintain",
    needsLeadership: true,
    task: {
      title: "Write and sign the quality policy",
      how: "Generate a draft from how the owner already talks about quality, then have the owner approve it.",
    },
    kw: ["quality policy"],
  },
  {
    id: "5.3",
    group: "5",
    title: "Roles and responsibilities",
    plain: "Who is responsible for what, and who can decide.",
    expects: "An org chart or a table of roles with authorities (who can release, scrap, approve).",
    docType: "maintain",
    task: {
      title: "Record who decides what",
      how: "Record a one-minute voice note: who can scrap parts, who releases shipments, who approves suppliers.",
    },
    kw: ["org chart", "responsib", "supervisor (decides|signs)", "only .{0,30} can (sign|approve|release)"],
  },
  {
    id: "6.1",
    group: "6",
    title: "Risks and opportunities",
    plain: "What could go wrong with quality, and what you do about it.",
    expects: "A short risk list with an action against each item.",
    docType: "maintain",
    task: {
      title: "Start a risk list",
      how: "Have the supervisor name the three things most likely to cause a bad shipment. Stasis adds risks it spots in the dump.",
    },
    kw: ["\\brisk", "single source", "only .{0,30} knows how", "backup plan"],
  },
  {
    id: "6.2",
    group: "6",
    title: "Quality objectives",
    plain: "Measurable goals for quality, and whether you are hitting them.",
    expects: "A few numeric targets (returns, on-time delivery, scrap) with current results.",
    docType: "both",
    needsLeadership: true,
    task: {
      title: "Set measurable quality objectives",
      how: "Have the owner pick two or three numeric targets and approve them.",
    },
    kw: ["objective", "\\btarget", "\\bgoal", "on[- ]time (delivery )?(above|over|at least|>)", "(under|below|<) ?\\d+ ?%"],
  },
  {
    id: "7.1.3",
    group: "7",
    title: "Infrastructure and maintenance",
    plain: "Machines and equipment are kept in working order.",
    expects: "Maintenance schedule and records of what was done.",
    docType: "retain",
    task: {
      title: "Capture machine maintenance",
      how: "Photograph the maintenance whiteboard or logbook each week and dump it.",
    },
    kw: ["maintenance", "coolant", "spindle", "way lube", "serviced", "\\bPM\\b"],
  },
  {
    id: "7.1.5",
    group: "7",
    title: "Measuring equipment and calibration",
    plain: "Gauges used to accept parts are calibrated and in date.",
    expects: "A gauge register with last and next calibration dates, plus certificates.",
    docType: "retain",
    task: {
      title: "Build the gauge register",
      how: "Dump the gauge list and forward calibration certificates from the lab.",
    },
    kw: ["calibrat", "gau?ge", "micrometer", "caliper", "cert(ificate)? ?(no|#)"],
  },
  {
    id: "7.2",
    group: "7",
    title: "Competence and training",
    plain: "People doing the work are trained for it, and you can show it.",
    expects: "Training records or a skills matrix per person.",
    docType: "retain",
    task: {
      title: "Capture training records",
      how: "Photograph sign-in sheets and certificates. A list of who can run which machine also counts.",
    },
    kw: ["training", "sign[- ]?in", "trained", "skills matrix", "apprentice"],
  },
  {
    id: "7.3",
    group: "7",
    title: "Awareness",
    plain: "People know the quality policy and how their job affects quality.",
    expects: "Evidence the policy was communicated: toolbox talks, postings, induction records.",
    docType: "retain",
    task: {
      title: "Communicate the policy on the floor",
      how: "After the policy is approved, hold a five-minute toolbox talk and photograph the sign-in sheet.",
    },
    kw: ["toolbox talk", "policy (was )?(posted|explained|covered)", "induction"],
  },
  {
    id: "7.5",
    group: "7",
    title: "Control of documents and records",
    plain: "Documents have revisions and approvals; old versions are not in use.",
    expects: "Revision status on procedures and drawings, and a way to find current versions.",
    docType: "both",
    task: {
      title: "Show revision control",
      how: "Dump any procedure, drawing or form that carries a revision letter or approval signature.",
    },
    kw: ["\\brev\\.? ?[A-Z0-9]\\b", "revision", "approved by", "obsolete", "superseded"],
  },
  {
    id: "8.2",
    group: "8",
    title: "Customer requirements and order review",
    plain: "You check that you can meet an order before you accept it.",
    expects: "Purchase orders with a visible review or confirmation, including drawing revision.",
    docType: "retain",
    task: {
      title: "Capture order reviews",
      how: "Forward purchase orders together with your reply confirming price, date and drawing revision.",
    },
    kw: ["purchase order", "\\bPO ?#? ?\\d", "order confirm", "we confirm", "quote", "drawing rev"],
  },
  {
    id: "8.3",
    group: "8",
    title: "Design and development",
    plain: "If you design products, the design work is controlled.",
    expects: "Design plans, reviews and change records. Build-to-print shops usually declare this not applicable.",
    docType: "both",
    task: {
      title: "Decide whether design applies",
      how: "If every part is made to a customer drawing, the owner can declare this not applicable in the scope.",
    },
    kw: ["design review", "we design", "design change", "design verification"],
    naHint: ["build[- ]to[- ]print", "customer(-| )supplied drawing", "(to|per|against) (the )?customer'?s? drawing", "per drawing"],
  },
  {
    id: "8.4",
    group: "8",
    title: "Suppliers and outsourced work",
    plain: "You choose suppliers on purpose and check what they send.",
    expects: "An approved supplier list, receiving checks, material certificates.",
    docType: "retain",
    task: {
      title: "Build the approved supplier list",
      how: "Dump recent invoices, delivery notes and material certificates. Stasis compiles the list for approval.",
    },
    kw: ["supplier", "delivery note", "invoice", "material cert", "mill cert", "received by"],
  },
  {
    id: "8.5.1",
    group: "8",
    title: "Control of production",
    plain: "The job is run in a defined way: instructions, setup checks, the right tools.",
    expects: "Work instructions or setup sheets, first-piece checks, tool-life rules.",
    docType: "both",
    task: {
      title: "Capture how jobs are actually run",
      how: "Record the supervisor walking through one repeat job from setup to final check.",
    },
    kw: ["work instruction", "setup sheet", "first[- ](piece|article|off)", "tool[- ]life", "\\binsert", "cnc program"],
  },
  {
    id: "8.5.2",
    group: "8",
    title: "Identification and traceability",
    plain: "You can tell what a part is, which job it belongs to and which material it came from.",
    expects: "Job numbers on travelers and tags, heat or lot numbers linked to jobs.",
    docType: "retain",
    task: {
      title: "Show traceability on one job",
      how: "Photograph a job traveler and the material tag for the same job.",
    },
    kw: ["\\bheat ?(no|number|#)", "\\blot ?(no|number|#)", "traceab", "\\bjob ?(no\\.?|#)? ?\\d", "traveler"],
  },
  {
    id: "8.6",
    group: "8",
    title: "Release of products",
    plain: "Parts are checked and someone authorised releases them before shipping.",
    expects: "Final inspection records showing results and who released the lot.",
    docType: "retain",
    task: {
      title: "Capture final inspection sign-off",
      how: "Photograph the final inspection sheet for each shipment, with the inspector's name.",
    },
    kw: ["final inspection", "inspected by", "released by", "ok to ship", "inspection (sheet|report|result)"],
  },
  {
    id: "8.7",
    group: "8",
    title: "Nonconforming product",
    plain: "Bad parts are marked, kept apart and dealt with on purpose.",
    expects: "A nonconformance log: what, how many, who decided, scrap or rework or use-as-is.",
    docType: "both",
    task: {
      title: "Start a nonconformance log",
      how: "Photograph the red-tag area and the next red tag. Stasis turns each one into a log entry.",
    },
    kw: ["red[- ]tag", "scrap", "nonconform", "reject", "rework", "out of tol", "oversize", "undersize"],
  },
  {
    id: "9.1.2",
    group: "9",
    title: "Customer satisfaction",
    plain: "You know what customers think of you, including complaints.",
    expects: "Complaint records, scorecards, or other feedback, and what you did with it.",
    docType: "retain",
    task: {
      title: "Capture customer feedback",
      how: "Forward complaint emails and any supplier scorecards customers send you.",
    },
    kw: ["complain", "scorecard", "customer feedback", "not acceptable", "line[- ]down", "\\b8D\\b"],
  },
  {
    id: "9.2",
    group: "9",
    title: "Internal audit",
    plain: "You audit your own system on a schedule and record what you find.",
    expects: "An audit plan and at least one completed internal audit report.",
    docType: "retain",
    task: {
      title: "Run a first internal audit",
      how: "Schedule one day. Stasis generates the checklist from the clause map; record findings by voice note.",
    },
    kw: ["internal audit"],
  },
  {
    id: "9.3",
    group: "9",
    title: "Management review",
    plain: "The owner reviews how the quality system is doing and decides what to change.",
    expects: "Minutes of a review meeting with inputs, decisions and actions.",
    docType: "retain",
    needsLeadership: true,
    task: {
      title: "Hold a management review",
      how: "Book one hour with the owner. Stasis prepares the agenda and data from this map; dump the notes afterward.",
    },
    kw: ["management review"],
  },
  {
    id: "10.2",
    group: "10",
    title: "Corrective action",
    plain: "When a problem repeats or reaches a customer, you find the root cause and fix it for good.",
    expects: "Corrective action records: problem, root cause, action, check that it worked.",
    docType: "retain",
    task: {
      title: "Open a corrective action for a repeat problem",
      how: "Pick the most repeated defect in the log and record why it keeps happening and what will change.",
    },
    kw: ["root cause", "corrective action", "5 ?whys", "\\bCAR[- ]\\d", "effectiveness"],
  },
];

export const CLAUSE_IDS = CLAUSES.map((c) => c.id) as [string, ...string[]];
export const clauseById = (id: string) => CLAUSES.find((c) => c.id === id);
