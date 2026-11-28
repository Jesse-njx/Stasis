// The complete tool surface of the Stasis agent. Each tool forwards to the host and returns
// the host's answer; a refusal comes back to the model as a tool error it can read and correct.
import { defineTool } from '@deepseek-ai/dsh-tools'
import { host } from '../host.js'

export const name = 'stasis-tools'
export const inject = ['tools']

const text = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] }
const str = (description, extra = {}) => ({ type: 'string', description, ...extra })
const req = (spec) => ({ ...spec, required: true })
const list = (items, description) => ({ type: 'array', items, description })
const obj = (properties) => ({ type: 'object', additionalProperties: false, properties })

const forward = (path) => async (args) => (await host(path, args)).message

export function apply(ctx) {
  const tools = [
    defineTool({
      name: 'stasis_get_submission',
      description: 'Read the full text of one submission by id (for example E-004). Use it to check a quote or re-read a source.',
      parameters: { id: req(str('Submission id.')) },
      output: text,
      execute: forward('get_submission'),
    }),

    defineTool({
      name: 'stasis_record_artifact',
      description:
        'File what one submission contains. Call exactly once per submission you were given. Every quote must be copied verbatim from that submission; the host checks this and rejects the call if a quote is not found.',
      parameters: {
        submission_id: req(str('Id of the submission being filed.')),
        title: req(str('Short descriptive name for what this is, not the file name.')),
        kind: req(
          str('Closest category.', {
            enum: ['record', 'register', 'certificate', 'procedure', 'spoken_practice', 'customer_communication', 'supplier_document', 'internal_communication', 'planning_note', 'other'],
          }),
        ),
        summary: req(str('Two or three plain sentences: what it contains and why it matters for quality.')),
        document_date: str('ISO date (YYYY-MM-DD) of the document itself, if unambiguous.'),
        people: list(str('A person named in the submission.'), 'People named.'),
        evidence: req(
          list(
            obj({
              clause: req(str('Clause id from the catalog, for example 8.7.')),
              type: req(str('"retain" proves something was done; "maintain" describes how things are done.', { enum: ['maintain', 'retain'] })),
              strength: req(str('"strong" if an auditor would accept it as it stands; "weak" if informal, partial or indirect.', { enum: ['strong', 'weak'] })),
              quote: req(str('Verbatim excerpt from the submission, at most a few lines.')),
              at: { type: 'number', description: 'For a video or audio recording only: the second where this is heard or seen.' },
              why: req(str('One sentence on why this supports the clause.')),
            }),
            'One entry per clause this submission genuinely supports. Empty if none.',
          ),
        ),
        gauges: list(
          obj({
            gauge_id: req(str('Instrument id exactly as written.')),
            type: str('Instrument type.'),
            last_calibrated: str('ISO date, if stated.'),
            due: str('ISO date calibration is next due, if stated.'),
            cert: str('Certificate number, if stated.'),
          }),
          'Every measuring instrument listed with its dates.',
        ),
        flags: list(
          obj({
            severity: req(str('How much an auditor would care.', { enum: ['high', 'medium', 'low'] })),
            clause: req(str('Clause id.')),
            text: req(str('The concrete risk or problem visible in this submission.')),
          }),
          'Risks or problems an auditor would care about.',
        ),
        not_applicable_hints: list(str('Clause id.'), 'Clauses this submission suggests do not apply to the business at all. Usually empty.'),
      },
      output: text,
      execute: forward('record_artifact'),
    }),

    defineTool({
      name: 'stasis_set_assessments',
      description:
        'Set the readiness status of one or more clauses. A status other than "gap" needs at least one submission id that actually supports the clause. The host applies its own hard rules afterwards and may lower a status.',
      parameters: {
        assessments: req(
          list(
            obj({
              clause: req(str('Clause id.')),
              status: req(str('covered: practice and adequate proof both exist. partial: something real exists but it is thin, informal or missing its record or document. gap: nothing usable.', { enum: ['covered', 'partial', 'gap'] })),
              rationale: req(str('Two or three sentences a shop owner can follow, naming the submissions relied on.')),
              sources: list(str('Submission id.'), 'Submissions that support this status.'),
              missing: list(str('One specific missing thing.'), 'What is still absent. Empty when covered.'),
              tasks: list(
                obj({
                  title: req(str('Short imperative.')),
                  how: req(str('What to do, concretely, so someone on the floor could do it today.')),
                  who: req(str('Role: Owner, Supervisor, Operator or Office.')),
                }),
                'Next actions that close the gap with the least effort.',
              ),
            }),
            'Assessments to set.',
          ),
        ),
      },
      output: text,
      execute: forward('set_assessments'),
    }),

    defineTool({
      name: 'stasis_propose_decision',
      description:
        'Put a yes/no proposal in front of a manager. Use it for judgment calls only a person with authority can make. You cannot approve anything yourself.',
      parameters: {
        title: req(str('The proposal as a question a manager can answer yes or no.')),
        body: req(str('What was found, what approving means, in three or four sentences.')),
        clause: req(str('Clause id.')),
        sources: req(list(str('Submission id.'), 'Submissions the proposal rests on.')),
        proposes_not_applicable: { type: 'boolean', description: 'True only when the proposal is to declare this clause not applicable to the business.' },
      },
      output: text,
      execute: forward('propose_decision'),
    }),

    defineTool({
      name: 'stasis_ask_employee',
      description:
        'Ask one named member of staff for one specific piece of missing information or evidence. Their answer comes back as a new submission. Ask the person most likely to know, keep it to something they can answer in a minute, and do not repeat a question that is already open.',
      parameters: {
        to: req(str('Name of the staff member, exactly as in the roster.')),
        question: req(str('One plain question or request, for example "Is CAL-07 still used for final inspection on bench 2?" or "Please photograph the red-tag bin."')),
        why: req(str('One sentence the person will see, explaining what this is for.')),
        why_them: req(str('Which part of this person\'s profile makes them the right one to ask, for example "decides scrap or rework on rejected parts".')),
        confident: { type: 'boolean', description: 'False if no profile clearly fits and this is a best guess.' },
        clause: req(str('Clause id the answer would support.')),
      },
      output: text,
      execute: forward('ask_employee'),
    }),

    defineTool({
      name: 'stasis_look',
      description:
        'Look at a video recording or a photo. You never receive the image: the host shows the moments you name to a vision model and returns what it reports. Ask one specific question (for example "What is written on the tag on the caliper?"). For a video give the seconds to look at; for a photo leave them out.',
      parameters: {
        submission_id: req(str('Submission id of the video or photo.')),
        at_seconds: list({ type: 'number', description: 'A moment in the recording, in seconds from the start.' }, 'Moments to look at (videos only).'),
        question: req(str('What you want to know about what is visible.')),
      },
      output: text,
      execute: forward('look'),
    }),

    defineTool({
      name: 'stasis_recall_request',
      description:
        'Withdraw one of your own open questions to a staff member, so it no longer sits in their inbox. Use it when the answer has arrived another way, the question duplicates another, it went to the wrong person, or it is no longer worth their time. This cannot touch decision cards.',
      parameters: {
        id: req(str('Request id, for example R-004.')),
        reason: req(str('One sentence on why it is withdrawn. The person and the audit log will show it.')),
      },
      output: text,
      execute: forward('recall_request'),
    }),

    defineTool({
      name: 'stasis_note_about_person',
      description:
        'Suggest one fact about what a staff member does or knows, learned from a submission, so future questions reach the right person. It is a suggestion only: a person accepts or rejects it. The quote must be copied verbatim from the source.',
      parameters: {
        person: req(str('Name of the staff member, exactly as in the roster.')),
        note: req(str('One short fact, for example "Decides scrap or rework for red-bin parts."')),
        source: req(str('Submission id the fact comes from.')),
        quote: req(str('The words in that submission that show it, copied verbatim.')),
      },
      output: text,
      execute: forward('note_about_person'),
    }),

    defineTool({
      name: 'stasis_save_draft',
      description:
        'Save a draft controlled document for one clause. It stays a draft until a manager approves it. Cite the source after each statement like [E-004], and start a line with "NEEDS INPUT:" wherever the evidence does not cover what the clause requires.',
      parameters: {
        clause: req(str('Clause id.')),
        title: req(str('Document title.')),
        body: req(str('The document as plain text with short numbered sections, one page at most.')),
      },
      output: text,
      execute: forward('save_draft'),
    }),
  ]
  for (const tool of tools) ctx.tools.register(tool)
}
