/**
 * Reporting-guideline checklists: each item is recorded as found (bound to passages the reading
 * tools issued, optionally narrowed to an exact excerpt), not found (with where the agent looked)
 * or not applicable (with why). "Not found" is not "not reported".
 *
 * Item numbers and sections follow the official checklists (read from the official files,
 * December 2026). Topics and the "look for" lines are this project's short wording, not the
 * official item text; the official checklist and its explanation paper govern. Six declarations
 * (ethics approval, consent, conflicts of interest, funding, data availability, registration)
 * follow every guideline, except those the guideline already has as items.
 */
import { CorrectableToolInput } from "./errors.ts";
import { resolveSourceSelections, type SourceReadingState } from "./source-reading.ts";

type Obj = Record<string, any>;
export const CHECKLIST_VERSION = "reporting-checklist-1";
export type Item = { id: string; section: string; topic: string; ask: string };
type Declaration = "ethics" | "consent" | "conflicts" | "funding" | "data" | "registration";
export type Guideline = { id: string; title: string; scope: string; citation: string; url: string; licence: string; covers: Declaration[]; items: Item[] };

/** Rows as "id | section | topic | ask"; an empty section continues the one before. */
function items(rows: string): Item[] {
  let section = "";
  return rows.trim().split("\n").map(row => {
    const [id, s, topic, ask] = row.split("|").map(x => x.trim());
    section = s || section;
    return { id, section, topic, ask };
  });
}

export const GUIDELINES: Record<string, Guideline> = {
  "consort-2025": {
    id: "consort-2025", title: "CONSORT 2025", scope: "randomised trials",
    citation: "Hopewell S, Chan AW, Collins GS, et al. CONSORT 2025 statement: updated guideline for reporting randomised trials. BMJ 2025;388:e081123. doi:10.1136/bmj-2024-081123",
    url: "https://www.consort-spirit.org/", licence: "CC BY 4.0", covers: ["registration", "data", "funding", "conflicts"],
    items: items(`
1a | Title and abstract | Title | Identified as a randomised trial in the title
1b | | Abstract | Structured summary of design, methods, results and conclusions
2 | Open science | Trial registration | Registry name, registration number (with URL) and date
3 | | Protocol and statistical analysis plan | Where the protocol and analysis plan can be accessed
4 | | Data sharing | Where and how de-identified participant data, code and materials can be accessed
5a | | Funding | Sources of funding and support, and the funders' role
5b | | Conflicts of interest | Authors' financial and other conflicts of interest
6 | Introduction | Background and rationale | Scientific background and rationale
7 | | Objectives | Specific objectives about benefits and harms
8 | Methods | Patient and public involvement | How patients or the public took part in design, conduct and reporting
9 | | Trial design | Type of trial, allocation ratio and framework (superiority, non-inferiority, …)
10 | | Changes to the trial | Important changes after the trial began, including unplanned outcomes or analyses, with reasons
11 | | Trial setting | Settings and locations where the trial was run
12a | | Eligibility of participants | Eligibility criteria for participants
12b | | Eligibility of sites and providers | Eligibility of sites and of those delivering the interventions, if applicable
13 | | Intervention and comparator | Intervention and comparator in enough detail to replicate, and where materials are
14 | | Outcomes | Prespecified primary and secondary outcomes: measure, metric, aggregation and time point
15 | | Harms | How harms were defined and assessed
16a | | Sample size | How the sample size was determined, with its assumptions
16b | | Interim analyses | Interim analyses and stopping guidelines
17a | | Sequence generation | Who generated the allocation sequence, and how
17b | | Type of randomisation | Type of randomisation and any restriction (stratification, blocks)
18 | | Allocation concealment | Mechanism implementing the sequence and steps to conceal it
19 | | Implementation | Whether those enrolling and assigning participants could see the sequence
20a | | Blinding | Who was blinded after assignment
20b | | Method of blinding | How blinding was achieved, and how similar the interventions were
21a | | Statistical methods | Methods comparing groups on primary and secondary outcomes, including harms
21b | | Analysis populations | Who was included in each analysis, and in which group
21c | | Missing data | How missing data were handled
21d | | Additional analyses | Subgroup and sensitivity analyses, prespecified or post hoc
22a | Results | Participant flow | Per group: numbers randomised, treated as intended and analysed (flow diagram)
22b | | Losses and exclusions | Per group: losses and exclusions after randomisation, with reasons
23a | | Recruitment | Dates of recruitment and follow-up
23b | | End of the trial | Why the trial ended or was stopped, if relevant
24a | | Intervention delivery | Interventions as actually delivered, including adherence
24b | | Concomitant care | Concomitant care in each group
25 | | Baseline data | Table of baseline characteristics per group
26 | | Numbers analysed, outcomes and estimation | Per outcome and group: numbers analysed, results, effect size and precision
27 | | Harms | All harms or unintended events in each group
28 | | Ancillary analyses | Other analyses, prespecified or post hoc
29 | Discussion | Interpretation | Interpretation consistent with the results, weighing benefits and harms
30 | | Limitations | Bias, imprecision, generalisability and multiplicity`),
  },
  "prisma-2020": {
    id: "prisma-2020", title: "PRISMA 2020", scope: "systematic reviews",
    citation: "Page MJ, McKenzie JE, Bossuyt PM, et al. The PRISMA 2020 statement: an updated guideline for reporting systematic reviews. BMJ 2021;372:n71. doi:10.1136/bmj.n71",
    url: "https://www.prisma-statement.org/prisma-2020-checklist", licence: "CC BY 4.0", covers: ["registration", "funding", "conflicts", "data"],
    items: items(`
1 | Title | Title | Identified as a systematic review
2 | Abstract | Abstract | Abstract as the PRISMA 2020 for Abstracts checklist asks
3 | Introduction | Rationale | Rationale in the context of existing knowledge
4 | | Objectives | Explicit objectives or questions
5 | Methods | Eligibility criteria | Inclusion and exclusion criteria, and how studies were grouped for synthesis
6 | | Information sources | Every source searched or consulted, and the date each was last searched
7 | | Search strategy | Full search strategies, with filters and limits
8 | | Selection process | How studies were selected: reviewers, independence, automation
9 | | Data collection process | How data were collected: reviewers, independence, confirmation, automation
10a | | Data items: outcomes | Outcomes sought and which results were collected
10b | | Data items: other variables | Other variables sought, and assumptions about missing information
11 | | Study risk of bias assessment | Risk-of-bias methods: tools, reviewers, independence
12 | | Effect measures | Effect measures for each outcome
13a | | Synthesis eligibility | How studies were chosen for each synthesis
13b | | Data preparation | Preparing data for synthesis: missing statistics, conversions
13c | | Tabulation and display | Methods to tabulate or display results
13d | | Synthesis methods | Synthesis methods and rationale; meta-analysis model and heterogeneity
13e | | Heterogeneity | Methods exploring causes of heterogeneity
13f | | Sensitivity analyses | Sensitivity analyses of the synthesised results
14 | | Reporting bias assessment | Methods for risk of bias from missing results
15 | | Certainty assessment | Methods for certainty in the body of evidence
16a | Results | Study selection | Search and selection results, ideally with a flow diagram
16b | | Excluded studies | Studies that seem eligible but were excluded, with reasons
17 | | Study characteristics | Each included study cited, with its characteristics
18 | | Risk of bias in studies | Risk-of-bias assessment for each included study
19 | | Results of individual studies | Per study: group summaries and an effect estimate with precision
20a | | Studies in each synthesis | Characteristics and risk of bias of the studies in each synthesis
20b | | Results of syntheses | Every synthesis: summary estimate, precision and heterogeneity
20c | | Heterogeneity results | Results of investigations of heterogeneity
20d | | Sensitivity results | Results of sensitivity analyses
21 | | Reporting biases | Risk of bias from missing results, for each synthesis
22 | | Certainty of evidence | Certainty of the evidence for each outcome
23a | Discussion | Interpretation | Interpretation in the context of other evidence
23b | | Limitations of the evidence | Limitations of the included evidence
23c | | Limitations of the review | Limitations of the review processes
23d | | Implications | Implications for practice, policy and research
24a | Other information | Registration | Register name and number, or that the review was not registered
24b | | Protocol | Where the protocol can be accessed, or that none was prepared
24c | | Amendments | Amendments to the registration or protocol, explained
25 | | Support | Financial or other support, and the funders' role
26 | | Competing interests | Review authors' competing interests
27 | | Availability of data, code and materials | Which forms, extracted data, code and materials are public, and where`),
  },
  strobe: {
    id: "strobe", title: "STROBE", scope: "observational studies (cohort, case-control, cross-sectional)",
    citation: "von Elm E, Altman DG, Egger M, et al. The Strengthening the Reporting of Observational Studies in Epidemiology (STROBE) statement: guidelines for reporting observational studies. BMJ 2007;335:806-8. doi:10.1136/bmj.39335.541782.AD",
    url: "https://www.strobe-statement.org/checklists/", licence: "Copyright the STROBE authors; topics here are paraphrased", covers: ["funding"],
    items: items(`
1a | Title and abstract | Study design named | The design named with a common term in the title or abstract
1b | | Abstract | An informative, balanced summary of what was done and found
2 | Introduction | Background and rationale | Scientific background and rationale
3 | | Objectives | Specific objectives and any prespecified hypotheses
4 | Methods | Study design | Key elements of the design presented early
5 | | Setting | Setting, locations and dates of recruitment, exposure, follow-up and data collection
6a | | Participants | Eligibility, sources and selection of participants (cohort: follow-up; case-control: cases and controls)
6b | | Matching | Matching criteria and numbers, for matched studies
7 | | Variables | Outcomes, exposures, predictors, confounders and effect modifiers defined
8 | | Data sources and measurement | Sources of data and methods of measurement for each variable
9 | | Bias | Efforts to address sources of bias
10 | | Study size | How the study size was arrived at
11 | | Quantitative variables | How quantitative variables were handled, and any groupings
12a | | Statistical methods | All statistical methods, including control of confounding
12b | | Subgroups and interactions | Methods for subgroups and interactions
12c | | Missing data | How missing data were addressed
12d | | Design-specific methods | Loss to follow-up (cohort), matching (case-control) or sampling strategy (cross-sectional)
12e | | Sensitivity analyses | Sensitivity analyses
13a | Results | Participants | Numbers at each stage of the study
13b | | Non-participation | Reasons for non-participation at each stage
13c | | Flow diagram | Whether a flow diagram was considered
14a | | Descriptive data | Participants' characteristics, exposures and potential confounders
14b | | Missing data by variable | Number with missing data for each variable
14c | | Follow-up time | Follow-up time summarised (cohort)
15 | | Outcome data | Outcome events or exposure summaries, as the design requires
16a | | Main results | Unadjusted and adjusted estimates with precision; which confounders and why
16b | | Category boundaries | Boundaries of categorised continuous variables
16c | | Absolute risk | Relative risks translated into absolute risk, if relevant
17 | | Other analyses | Subgroup, interaction and sensitivity analyses
18 | Discussion | Key results | Key results summarised against the objectives
19 | | Limitations | Sources of bias or imprecision, their direction and magnitude
20 | | Interpretation | A cautious interpretation: objectives, limitations, multiplicity, other evidence
21 | | Generalisability | External validity of the results
22 | Other information | Funding | Funding and the funders' role, including for any original study`),
  },
  "prisma-scr": {
    id: "prisma-scr", title: "PRISMA-ScR", scope: "scoping reviews",
    citation: "Tricco AC, Lillie E, Zarin W, et al. PRISMA Extension for Scoping Reviews (PRISMA-ScR): checklist and explanation. Ann Intern Med 2018;169(7):467-73. doi:10.7326/M18-0850",
    url: "https://www.prisma-statement.org/scoping", licence: "Copyright the PRISMA Executive; topics here are paraphrased", covers: ["registration", "funding"],
    items: items(`
1 | Title | Title | Identified as a scoping review
2 | Abstract | Structured summary | Background, objectives, eligibility, sources, charting, results and conclusions
3 | Introduction | Rationale | Rationale, and why a scoping approach suits the questions
4 | | Objectives | Explicit questions and objectives (population, concepts, context, …)
5 | Methods | Protocol and registration | Whether a protocol exists, where, and registration details
6 | | Eligibility criteria | Characteristics of sources used as eligibility criteria, with rationale
7 | | Information sources | Every information source and the date of the last search
8 | | Search | The full electronic search strategy for at least one database
9 | | Selection of sources of evidence | How sources were screened and selected
10 | | Data charting process | How data were charted: forms, independence, confirmation
11 | | Data items | Variables sought, and assumptions made
12 | | Critical appraisal of sources | Critical appraisal methods, if done
13 | | Synthesis of results | How the charted data were handled and summarised
14 | Results | Selection of sources of evidence | Numbers screened, assessed and included, with reasons (flow diagram)
15 | | Characteristics of sources | Charted characteristics of each source, with citations
16 | | Critical appraisal within sources | Critical appraisal results, if done
17 | | Results of individual sources | Charted data for each source, related to the questions
18 | | Synthesis of results | Results summarised or presented as they relate to the questions
19 | Discussion | Summary of evidence | Main results and their relevance to the questions and groups
20 | | Limitations | Limitations of the scoping review process
21 | | Conclusions | General interpretation and implications
22 | Funding | Funding | Funding of the included sources and of the review, and the funders' role`),
  },
  coreq: {
    id: "coreq", title: "COREQ", scope: "qualitative research with interviews or focus groups",
    citation: "Tong A, Sainsbury P, Craig J. Consolidated criteria for reporting qualitative research (COREQ): a 32-item checklist for interviews and focus groups. Int J Qual Health Care 2007;19(6):349-57. doi:10.1093/intqhc/mzm042",
    url: "https://www.equator-network.org/reporting-guidelines/coreq/", licence: "Copyright the authors and Oxford University Press; topics here are paraphrased", covers: [],
    items: items(`
1 | Research team and reflexivity | Interviewer or facilitator | Who conducted the interviews or focus groups
2 | | Credentials | The researchers' credentials
3 | | Occupation | Their occupation at the time of the study
4 | | Gender | The researchers' gender
5 | | Experience and training | Their experience and training
6 | | Relationship established | Whether a relationship existed before the study
7 | | Participants' knowledge of the interviewer | What participants knew about the researcher
8 | | Interviewer characteristics | The interviewer's biases, assumptions, reasons and interests
9 | Study design | Methodological orientation and theory | The methodological orientation underpinning the study
10 | | Sampling | How participants were selected
11 | | Method of approach | How participants were approached
12 | | Sample size | Number of participants
13 | | Non-participation | Refusals and drop-outs, with reasons
14 | | Setting of data collection | Where the data were collected
15 | | Presence of non-participants | Whether anyone else was present
16 | | Description of sample | Important characteristics of the sample
17 | | Interview guide | Questions or guide provided, and whether pilot tested
18 | | Repeat interviews | Whether interviews were repeated, and how many
19 | | Audio or visual recording | Whether recording was used
20 | | Field notes | Whether field notes were made
21 | | Duration | Duration of the interviews or focus groups
22 | | Data saturation | Whether data saturation was discussed
23 | | Transcripts returned | Whether transcripts were returned for comment or correction
24 | Analysis and findings | Number of data coders | How many people coded the data
25 | | Description of the coding tree | Whether a coding tree is described
26 | | Derivation of themes | Themes set in advance or derived from the data
27 | | Software | Software used to manage the data
28 | | Participant checking | Whether participants gave feedback on the findings
29 | | Quotations presented | Quotations illustrating findings, each identified
30 | | Data and findings consistent | Consistency between the data presented and the findings
31 | | Clarity of major themes | Major themes clearly presented
32 | | Clarity of minor themes | Diverse cases or minor themes described`),
  },
  srqr: {
    id: "srqr", title: "SRQR", scope: "qualitative research",
    citation: "O'Brien BC, Harris IB, Beckman TJ, Reed DA, Cook DA. Standards for reporting qualitative research: a synthesis of recommendations. Acad Med 2014;89(9):1245-51. doi:10.1097/ACM.0000000000000388",
    url: "https://resources.equator-network.org/reporting-guidelines/srqr/", licence: "Copyright the Association of American Medical Colleges; topics here are paraphrased", covers: ["ethics", "consent", "conflicts", "funding"],
    items: items(`
1 | Title and abstract | Title | The topic, identified as a qualitative study (approach or method)
2 | | Abstract | A summary of the key elements in the journal's format
3 | Introduction | Problem formulation | The problem, its significance, and relevant theory or prior work
4 | | Purpose or research question | Purpose, objectives or questions
5 | Methods | Qualitative approach and research paradigm | Approach and paradigm, with the reason for choosing them
6 | | Researcher characteristics and reflexivity | The researchers' characteristics, their possible influence, and relationship with participants
7 | | Context | Setting and salient contextual factors
8 | | Sampling strategy | How and why participants, documents or events were selected, and when sampling stopped
9 | | Ethical issues pertaining to human subjects | Ethics approval and consent, or why they were not needed
10 | | Data collection methods | Types of data, procedures, and any changes during the study
11 | | Data collection instruments and technologies | Instruments and devices used, and how they changed
12 | | Units of study | Number and characteristics of participants, documents or events
13 | | Data processing | Transcription, data management and de-identification
14 | | Data analysis | The analytic process: who identified themes and codes, and how
15 | | Techniques to enhance trustworthiness | Techniques for trustworthiness and credibility
16 | Results | Synthesis and interpretation | Main findings: interpretations, inferences and themes
17 | | Links to empirical data | Evidence supporting the findings: quotations, field notes, documents
18 | Discussion | Integration with prior work, implications, transferability and contribution | How the findings relate to prior work, and their implications and transferability
19 | | Limitations | Trustworthiness and transferability limits
20 | Other | Conflicts of interest | Possible influences on conduct and conclusions
21 | | Funding | Funding sources and the funders' role`),
  },
};

const DECLARATIONS: Array<[Declaration, string, string]> = [
  ["ethics", "Ethics approval", "Approval by an ethics committee (name, reference), or why none was needed"],
  ["consent", "Consent", "Participants' informed consent, or a waiver and its basis"],
  ["conflicts", "Conflicts of interest", "Authors' competing interests, or a statement that there are none"],
  ["funding", "Funding", "Funding sources and the funders' role, or a statement that there was none"],
  ["data", "Data availability", "Whether and where data, code and materials are available"],
  ["registration", "Registration", "Trial, protocol or review registration (registry and number), where it applies"],
];

/** The guideline's items, then the declarations it does not already have. */
export function checklistItems(guideline: Guideline): Item[] {
  return [...guideline.items, ...DECLARATIONS.filter(([key]) => !guideline.covers.includes(key))
    .map(([, topic, ask], i) => ({ id: `D${i + 1}`, section: "Declarations", topic, ask }))];
}

export const STATUSES = ["found", "not_found", "not_applicable"] as const;
export type Evidence = { selectionId: string; blockId: string; locator: string; quote: string };
export type ItemRecord = { item: string; status: (typeof STATUSES)[number]; evidence: Evidence[]; note: string; version: number };

/** What a model retypes differently: case, dashes, quotes and spaces. One source character, one token. */
const fold = (c: string) => /[‐‑‒–—―−]/.test(c) ? "-" : /[‘’‚‛′`]/.test(c) ? "'" : /[“”„‟″]/.test(c) ? '"' : /\s/.test(c) ? " " : c.toLowerCase();
function tokens(text: string) {
  const chars = [...text], folded: string[] = [], at: number[] = [];
  chars.forEach((c, i) => {
    const f = fold(c);
    if (f === " " && folded.at(-1) === " ") return;
    folded.push(f); at.push(i);
  });
  return { chars, folded, at };
}
/**
 * The excerpt as it stands in the text: matched ignoring case, dash and quote forms and runs of
 * spaces, then returned as the source's own characters, so a stored quote is always exact. The
 * first occurrence counts; null when there is none.
 */
export function locate(text: string, excerpt: string): string | null {
  const source = tokens(text), want = tokens(excerpt.trim()).folded;
  if (!want.length) return null;
  outer: for (let i = 0; i + want.length <= source.folded.length; i++) {
    for (let j = 0; j < want.length; j++) if (source.folded[i + j] !== want[j]) continue outer;
    return source.chars.slice(source.at[i], source.at[i + want.length - 1] + 1).join("");
  }
  return null;
}

/**
 * One item's record. found needs passages: selectors issued by the reading tools in this task, each
 * optionally narrowed to an excerpt copied exactly from it. not_found says where the agent looked;
 * not_applicable says why. Recording an item again replaces its record (the version counts).
 * An excerpt is matched ignoring case, dash and quote forms and spacing; the quote kept is the source's text.
 */
export function recordItem(document: Obj, reading: SourceReadingState, guideline: Guideline, previous: ItemRecord | undefined, input: Obj): ItemRecord {
  const item = checklistItems(guideline).find(i => i.id === input.item);
  if (!item) throw new CorrectableToolInput(`Unknown item ${input.item} in ${guideline.title}; use the item IDs checklist_start returned`);
  if (!STATUSES.includes(input.status)) throw new CorrectableToolInput("status must be found, not_found or not_applicable");
  const note = typeof input.note === "string" ? input.note.replace(/\s+/g, " ").trim() : "";
  const given: Obj[] = Array.isArray(input.evidence) ? input.evidence : [];
  if (input.status === "found" && !given.length) throw new CorrectableToolInput("A found item needs evidence: selection IDs from checklist_read, optionally with an exact excerpt");
  if (input.status !== "found" && given.length) throw new CorrectableToolInput("Only a found item takes evidence; say in note where you looked or why the item does not apply");
  if (input.status !== "found" && !note) throw new CorrectableToolInput(input.status === "not_found" ? "Say in note where you looked" : "Say in note why the item does not apply");
  let selections;
  try { selections = resolveSourceSelections(document, reading, given.map(e => e.selection)); }
  catch { throw new CorrectableToolInput("Use selection IDs that checklist_read issued in this checklist, each once"); }
  const evidence = selections.map((s, i) => {
    const excerpt = typeof given[i].excerpt === "string" ? given[i].excerpt.trim() : "";
    const quote = excerpt ? locate(s.quote, excerpt) : s.quote;
    if (quote === null) throw new CorrectableToolInput(`The excerpt for ${s.selectionId} must be copied from that selection's text`);
    return { selectionId: s.selectionId, blockId: s.blockId, locator: s.locator, quote };
  });
  return { item: item.id, status: input.status, evidence, note, version: (previous?.version ?? 0) + 1 };
}
