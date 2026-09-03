# Build the "Interview Copilot" Claude Skill

Paste this whole file into Claude Code as your first message in a fresh session. It is written *to* Claude, not to a human — it's a build spec for a Claude Skill, not the skill itself. Claude Code should scaffold, test, and package a real `interview-copilot/` skill folder from it.

If a `skill-creator` skill is available in this environment, use its draft → test → iterate → package loop. Everything below is the "capture intent" input that loop needs — you shouldn't have to re-interview me from scratch.

---

## 1. What this skill is

**Name:** `interview-copilot`

**One-line purpose:** A personal interview-prep copilot that builds a knowledge base from a candidate's resume, a job posting, and public company/LinkedIn info, then runs any of ~10 categories of interview-prep work (company research, story building, answer scripting, mock interviews, and questions to ask the interviewer) — always grounded in that candidate's real background, never generic advice.

**Who uses it:** one person, prepping for their own interviews. Not a recruiting/HR tool.

---

## 2. Design principle: knowledge base first, workflows second

Every one of the ~22 use cases below needs the same underlying facts: who the candidate is, what the job is, what the company is, who's interviewing them. If the skill asks for this piecemeal on every single request, it re-asks the same questions 20 times and answers drift out of sync with each other (e.g. the STAR stories reference a different resume version than the "why this company" answer). So:

- **First turn of a new interview thread:** run intake (Section 4) before doing any prep work, unless the user has already pasted everything needed for the specific thing they're asking for.
- **Every subsequent request in that thread:** pull from the knowledge base already gathered. Never re-ask for the company name or resume twice in the same thread.
- **New company/role mentioned mid-thread:** treat it as a new knowledge base, re-run the relevant parts of intake.

This is the "dynamic insertion" you asked about. Claude Skills aren't a templating engine — there's no `{{company_name}}` variable that gets mechanically substituted. Instead: the reference docs (Section 6) are written with placeholder markers like `[COMPANY]`, `[ROLE]`, `[CANDIDATE BACKGROUND]`, `[INTERVIEWER]`, and the *instruction* to the model is always "pull this from the knowledge base gathered during intake, don't ask the user to repeat it, don't invent it if it's missing — ask instead." That's the mechanism.

---

## 3. Where the knowledge base lives

Detect the environment and adapt:

- **Claude Code / filesystem available:** create `interview-prep/<company-slug>-<role-slug>/knowledge/` with separate files: `resume.md`, `job-posting.md`, `company-brief.md`, `linkedin-candidate.md`, `interviewers.md`, `logistics.md`. This lets the candidate come back days later and resume without re-pasting anything, and lets you (Claude) grep/reference specific files instead of holding everything in context at once.
- **claude.ai chat / no filesystem:** keep the same structure conceptually, just as clearly-labeled sections held in conversation context. Recap what you've gathered so far if the thread gets long.
- **Uploaded resume/JD files:** if the candidate uploads a `.docx` or `.pdf` instead of pasting text, use the existing `docx`/`pdf` skills to extract the text before filing it into the knowledge base — don't ask them to re-paste as plain text.

---

## 4. Intake script (runs at the start of a new interview thread)

Ask in batches, not as one 15-field form — and skip anything the user already gave you unprompted. Reasonable defaults over blocking: if something is genuinely optional (interviewer name, specific concerns), ask once and move on if they don't have it.

**Batch 1 — the target (always required before any workflow):**
1. Company name
2. Role title
3. Job posting (paste text, or a link to fetch)
4. Company website / careers page link if not obvious from search

**Batch 2 — the candidate (required for anything answer-building, story-building, or resume-referencing):**
5. Resume (paste or upload)
6. LinkedIn public profile URL (optional but useful for cross-referencing career narrative)
7. Anything they want flagged as sensitive going in — career gap, layoff, job-hopping, career change, overqualified/underqualified — so it gets handled proactively rather than caught off guard in Section 13's territory

**Batch 3 — logistics (ask once, keep on file):**
8. Interview stage (phone screen / first round / panel / final round)
9. Interview format if known (behavioral, case/technical, panel, take-home)
10. Interviewer name(s) and title(s), if known
11. Target date, so urgency and depth of prep can be calibrated

Once gathered, do the Section 1–2 research work (company + role analysis) automatically and proactively — don't wait for the user to separately invoke it. That's the foundation everything else builds on, per the workflow note the candidate gave: run the deep company analysis and role-specific research as soon as intake is done, surface a short "here's your interview-ready briefing" summary, then ask what they want to work on next (stories, specific answers, mock interview, questions to ask).

---

## 5. Skill folder structure

```
interview-copilot/
├── SKILL.md                          — router: intake logic, trigger table, shared quality bars
└── references/
    ├── research-playbooks.md         — workflows 1–5  (company, role, interviewer, industry, product)
    ├── answer-builders.md            — workflows 6–13 (STAR, TMAY, weakness, why-us, why-leaving,
    │                                                     technical/case, salary, difficult questions)
    ├── practice-and-evaluation.md    — workflows 14–17 (behavioral drill, STAR evaluator, mock
    │                                                     interview, situational practice)
    ├── candidate-questions.md        — workflows 18–22 (culture fit, strategic Qs, red-flag
    │                                                     detection, final round, underdog framing)
    └── question-taxonomy.md          — the reverse-engineered framework, Section 7 below —
                                         load this whenever a question comes in that isn't a clean
                                         match for one of the 22 named workflows
└── assets/
    ├── interview-brief-template.md   — output shape for the Section-1/2 research briefing
    └── star-story-template.md        — output shape for a single STAR story
```

Keep `SKILL.md` itself under ~400 lines. It should never contain the full text of all 22 workflows — that's what `references/` is for. `SKILL.md`'s job is: run intake, know which reference file covers which request, and hold the handful of quality bars that apply across *all* of them (Section 8) so they're stated once, not 22 times.

---

## 6. Converting the 22 workflows into reference docs

I'm giving you the source material for all 22 as a compact spec table, not full prose — expand each row into a proper prompt-instruction inside its grouped reference file, in the skill's own voice (imperative, explains *why*, not a wall of MUSTs). Preserve every concrete constraint (word counts, time limits, "swap test", etc.) — those aren't decoration, they're what makes the output usable in an actual spoken interview.

| # | Workflow | Reference file | Requires from KB | Output shape |
|---|---|---|---|---|
| 1 | Deep Company Analysis | research-playbooks.md | company, role | 7-point briefing (what they do in plain language, business model, last 6–12mo news, competitors, challenges/opportunities, culture signals, milestones) + 3 non-obvious insights to reference in-interview |
| 2 | Role-Specific Company Research | research-playbooks.md | company, role, job posting, resume | why the role exists, 90-day/12-month success picture, must-have vs nice-to-have parsed from the posting, likely gaps in current applicant pool, red flags in the posting, top 3 things from *this* candidate's background to lead with |
| 3 | Interviewer Research | research-playbooks.md | interviewer name/title, company | background/career path, likely passions, what they probably value in a candidate, 2–3 tailored questions, genuine common ground — framed as "informed conversation" not "stalking" |
| 4 | Industry Context Briefing | research-playbooks.md | industry, role, candidate's industry background | 3 biggest current trends, 2026 challenges, non-obvious terminology/frameworks, recent shifts, 2–3yr outlook — must read as informed opinion, not hype |
| 5 | Product/Service Deep Dive | research-playbooks.md | company, product, role | plain-language explainer, strengths/weaknesses from reviews (G2/Reddit/etc.), pricing & segments, competitive map, 2–3 respectfully-framed improvement ideas ("opportunity," never "here's what's wrong"), technical stack if relevant |
| 6 | STAR Story Builder | answer-builders.md | resume, up to 5 raw experiences from candidate | full S/T/A/R per story, "I" not "we" in Action, measurable Result, which common questions each story answers, <300 words / <2min spoken |
| 7 | "Tell Me About Yourself" Script | answer-builders.md | resume, role | 60–90s script: hook, 3–4 sentence arc, connect to role, authentic close — deliver 3 variants (leadership/impact, technical depth, growth mindset) |
| 8 | Weakness Answer Builder | answer-builders.md | candidate's real stated weaknesses | acknowledge → small real example (learning moment, not disaster) → specific active fix → evidence of improvement, <45s, no fake strengths-as-weaknesses |
| 9 | "Why This Company?" Answer Builder | answer-builders.md | company brief, role, resume | specific opening hook → genuine mission/product connection → skills-to-needs → concrete contribution — must fail the "swap test" if you replace the company name and it still works generically |
| 10 | "Why Are You Leaving?" Answer Builder | answer-builders.md | candidate's actual situation | truthful, forward-focused, <30s, never badmouths past employer, transitions into why this role — give phone-screen and in-person versions |
| 11 | Technical/Case Answer Framework | answer-builders.md | role type, domain | reusable structured-thinking framework, clarifying questions to ask first, common traps, how to think out loud, good-vs-great bar, 3 practice problems w/ walkthroughs |
| 12 | Salary Expectations Answer | answer-builders.md | current/target comp if shared, market data if available | scripts for: can't-be-asked states, can-be-asked states, early-process deflection, late-process answer, negotiating against a lowball first offer — note the psychology behind each, not just the words |
| 13 | Difficult Questions Prep | answer-builders.md | flagged sensitivities from intake (gaps, hopping, over/underqualified, career change, fired/laid off) | per situation: likely question, the real fear behind it, confident direct answer, positive pivot, and what NOT to say |
| 14 | Behavioral Question Drill | practice-and-evaluation.md | role, company type | 15 questions across 5 competencies (3 each), each with hidden evaluation criteria, what a strong answer includes, a weak-answer trap, and the likely follow-up probe |
| 15 | STAR Answer Evaluator | practice-and-evaluation.md | a draft answer from the candidate | score S/T/A/R individually (context vs bloat, "I" vs "we", specificity, believability of Result), flag if it runs over 2 minutes, check it actually answers the question asked, then rewrite tightened — keep their real facts and voice |
| 16 | Mock Interview Simulation | practice-and-evaluation.md | full knowledge base + chosen style (friendly/structured/stress) | one question at a time; after each answer give a 1–10 score, what worked, what's missing, an improved rewrite, then the next question — push back like a real interviewer would, notice vagueness and dodging |
| 17 | Situational Interview Practice | practice-and-evaluation.md | role, team/company context | 5 "what would you do if" scenarios (with real tension/competing priorities), what's being tested, a structuring framework, what a strong answer hits, the common trap — then run one live as practice |
| 18 | Culture Fit Question Prep | candidate-questions.md | company's stated values, candidate background | per value: the question that tests it, a real story that demonstrates it, how to tie it to *this* company's specific culture (not generic teamwork platitudes), what not to say — plus 3 "culture add" questions |
| 19 | Strategic Questions for Your Interviewer | candidate-questions.md | interviewer role, interview stage | 8 questions across role/team/challenges/growth (2 each), each with why it's smart, what to listen for (green/red flags), and a likely follow-up — must not read like a "top 10 questions" listicle |
| 20 | Red Flag Detection Questions | candidate-questions.md | role, company, candidate's specific concerns | 5 diplomatically-phrased questions surfacing turnover/workload/psych-safety/autonomy/financial-stability — each with what a good vs evasive answer sounds like |
| 21 | Final Round Questions | candidate-questions.md | everything learned in earlier rounds | 5 questions that reference specific earlier conversations, show strategic thinking, help the candidate's own decision, and land a strong final impression |
| 22 | Underdog Positioning Questions | candidate-questions.md | candidate's specific gap + specific strength | 4 questions that surface transferable strength, show the gap is already being addressed, reframe the "weakness" as an asset, and demonstrate self-awareness without groveling |

---

## 7. Reverse-engineered HR question taxonomy (the generalizable part)

Build `references/question-taxonomy.md` from this. The 22 workflows above are the named, common cases — but a real interview will throw curveballs that don't map cleanly to any of them. This taxonomy is what lets the skill handle *any* HR question well, not just the 22 anticipated ones: when a question comes in that isn't a clean match, classify it into one of these buckets and apply the matching framework.

**A. Motivation / origin questions** *(why us, why this role, why leaving, why now, why a career change)*
Framework: specific concrete hook (not "great culture") → genuine connection to something the candidate actually cares about → evidence their skills meet a real, current need → forward-looking close. Test: if you swap in a competitor's name and it still reads fine, it's too generic — rewrite until it only works for this company. Never badmouth a past employer, even truthfully.

**B. Self-narrative questions** *("tell me about yourself," "walk me through your resume")*
Framework: hook, not chronology → 3–4 sentence arc showing progression and relevance, not a full history → explicit bridge to what this role needs → authentic (not generic) enthusiasm close. 60–90 seconds spoken.

**C. Behavioral / past-performance questions** *(STAR territory — leadership, conflict, failure, initiative, teamwork)*
Framework: Situation (2–3 sentences, enough for a stranger to follow) → Task (the candidate's specific responsibility, not the team's) → Action (3–5 concrete "I" actions) → Result (measurable, believable). Under 2 minutes / ~300 words spoken. If the interviewer's question doesn't map to a pre-built story, help the candidate pick the closest-fitting one from their bank and adapt it live rather than building from scratch under pressure.

**D. Situational / hypothetical questions** *("what would you do if…")*
Framework: ask a clarifying question or two before answering (signals judgment, not indecision) → name the structuring approach out loud → walk the trade-offs → state a decision → check it against the stated priorities. The trap to flag: candidates who answer too fast without acknowledging the ambiguity.

**E. Self-assessment / vulnerability questions** *(weakness, biggest failure, toughest feedback received, conflict with a manager)*
Framework: honest one-sentence acknowledgment → a real but non-catastrophic example → the specific, active thing they did about it → evidence it's actually improved. Never a strength-disguised-as-weakness. Keep under ~45 seconds — this should sound self-aware, not like a confession.

**F. Background-scrutiny questions** *(gaps, job-hopping, overqualified, underqualified, fired/laid off, industry switch)*
Framework: name the real fear behind the question first (that's what determines the right answer) → direct, confident, non-defensive answer that addresses that fear → pivot to a concrete positive about the candidacy. Flag explicitly what NOT to say — the version that confirms the interviewer's worry.

**G. Technical / case / problem-solving questions**
Framework: reusable structured approach for the domain → clarifying questions before diving in → visible think-aloud process (interviewers grade process as much as the answer) → name common traps in that domain. Good vs. great: good answers arrive at a defensible solution; great answers also state assumptions, trade-offs, and what they'd check next.

**H. Compensation & logistics questions**
Framework depends entirely on *when* asked and *what's legally askable* in the candidate's jurisdiction — never give a single canned number-response. Early in process: defer with a researched range, not silence. Late in process, after a lowball: anchor on market data and value delivered, not just "I was hoping for more." Always give the actual words to say, plus the reasoning behind them.

**I. Culture & values questions**
Framework: map the question to the company's *actual stated* value (not a generic one) → a real story that demonstrates it → an explicit tie-back to that company's specific version of the value. Also proactively generate "culture add" angles — what distinct perspective the candidate brings that the existing team likely lacks — since "culture fit" alone is a weak signal.

**J. Candidate's own questions to the interviewer**
Framework varies by interview stage (early rounds: role/team/expectations; later rounds: strategy, growth, and things that help the candidate's own decision; final round: reference something specific from earlier conversations). Every generated question needs three things: why it's smart (what it signals), what to listen for in the answer (green vs. red flags), and a natural follow-up. Never generate a question that reads like it came from a generic listicle.

---

## 8. Quality bars — state these once in SKILL.md, apply everywhere

- Ground every answer in the *real* resume/background gathered at intake. Never invent achievements, metrics, or experience the candidate didn't provide.
- Distinguish clearly between researched fact (cite it) and reasonable inference (label it as such) — especially for company/interviewer research, where confidently wrong "insights" are worse than none.
- Respect spoken time limits as hard constraints, not suggestions (2 min for STAR, 45s for weakness, 30s for why-leaving, 60–90s for tell-me-about-yourself) — these exist because real interviews are timed by attention, not by word count.
- Never let the candidate badmouth a past employer or manager in a generated answer, even when their real situation would justify it.
- Apply the "swap test" to any "why us" content: if a competitor's name could be substituted in without the answer changing, rewrite it.
- Frame product/company critique as "opportunity," never "what's wrong" — this is advice *about the candidate's framing*, said directly to them, not a softening of your own feedback to them.
- Don't run the full intake again mid-thread. Reference what's already known; only ask for what's still missing for the specific request.

---

## 9. Suggested SKILL.md frontmatter

```yaml
---
name: interview-copilot
description: >
  End-to-end interview-preparation copilot: builds a knowledge base from the
  candidate's resume, a job posting, and public company/LinkedIn research, then
  produces company and role research briefings, STAR stories, scripted answers
  (tell-me-about-yourself, weaknesses, why-this-company, why-leaving, salary,
  technical/case frameworks), behavioral question drills, full mock interviews,
  and strategic questions to ask the interviewer. Use this whenever the user
  mentions prepping for an interview, pastes a job posting alongside a company
  name, asks for a STAR story, wants a mock interview, needs help with a
  specific interview question (behavioral, situational, technical, salary,
  weakness, "why us"), or wants questions to ask an interviewer — even if they
  don't use the word "skill" or name this capability directly.
---
```

---

## 10. Build steps for you (Claude Code)

1. Scaffold the folder structure in Section 5.
2. Write `SKILL.md`: intake logic (Section 4), the trigger table (Section 6, condensed to file+section references, not full text), the quality bars (Section 8), and the frontmatter (Section 9).
3. Expand Section 6's table rows into the 4 grouped `references/*.md` files, in the skill's voice — instructive and explaining *why*, not a wall of ALWAYS/NEVER.
4. Write `references/question-taxonomy.md` from Section 7 — this is the fallback for anything that doesn't cleanly match one of the 22.
5. Write the two `assets/` templates (interview-brief output shape, STAR story output shape).
6. Draft 3 realistic test prompts before running anything, and check them with me:
   - *"I've got a final-round interview at [company] for a [role] next week. Here's the JD: [paste]. Here's my resume: [paste]. Get me ready."*
   - *"Give me a mock interview for a Staff Engineer role at a Series B startup, structured and a bit challenging."*
   - *"Help me answer 'why are you leaving' — I got laid off three months ago and I'm nervous about how that sounds."*
7. Run them, show me the outputs, and iterate based on what I flag — don't assume it's right on the first pass.
8. Package the finished skill when I confirm it's good.
