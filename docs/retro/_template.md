# Retrospective issue #{{issue}}

Created on {{created}} with `bin/ai-retro.sh {{issue}}`. The figures come from `ai-log/` (all entries with `issue: {{issue}}`) and are not edited by hand. Claude Code fills in the fields from "Attempts" on when closing the issue: every `OPEN` line is replaced, "none" is a valid answer, a leftover `OPEN` is not.

## Figures

- Sessions: {{sessions}}
- Agents involved: {{agents}}
- Reviews (Codex): {{reviews}}
- Review rounds (`review-pr`): {{review_rounds}}
- Wait time for the human: {{wait_human}}

Wait time for the human: sum of the gaps between the last answer to `adam` and his next prompt in the same issue; the first prompt does not count.

### Prompts per sender

{{prompts_by_sender}}

### Tokens per agent

{{tokens}}

## Attempts

- Count: OPEN (attempts until the green result: restarts, discarded approaches, fix rounds)
- Course: OPEN (one sentence per attempt; after the third clean attempt `plan/00-way-of-working.md`, section "Handling failed attempts", applies)

## Rework

- What: OPEN (reworked file, function or decision; "none" if nothing had to be reworked)
- Why: OPEN (finding from review or test, error in the plan, error in own code)

## Misunderstandings

- Prompt quote: OPEN (file name in `ai-log/` and the literal sentence; "none" if nothing was misunderstood)
- Misreading: OPEN (how the sentence was understood and what was meant)

## Cause

OPEN: Why did the rework or misunderstanding happen (unclear requirement, missing context, wrong assumption, tooling error)? One cause per case.

## Lesson

OPEN: What will be done differently next time? "none" if there was nothing to learn.

## Follow-up

OPEN: Plan document and line into which the lesson is incorporated (or `plan/01-lessons.md`), with the pull request number; "none" if the lesson is "none".

> Note (R-10-12): If the lesson is anything other than "none", it MUST be adopted into `plan/01-lessons.md` or incorporated into the affected plan document, via pull request, before the issue is closed. The plan is corrected, not commented.
