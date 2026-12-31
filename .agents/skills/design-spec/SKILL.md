---
name: design-spec
description: Designer workflow of basic - write the design spec a new screen needs before implementation, run the design challenge (two designers, one brief) for larger new areas, pass the approval gate and hand over to the developer. Use when an issue adds a new screen or area to the website, the admin area or the e-mails and has no approved spec yet, when briefing a designer agent, when judging two specs, or when an implementation deviates from its spec. Not for the visual rules themselves (see webdesign) or the Angular implementation (see frontend).
---

# design-spec

Decision #1355 (2026-11-17): design first; since #1554 comment 37490 a spec is mandatory only for new screens. The stakeholder's review of that day found the same defects on many screens (hint text narrower than its page, tiles of unequal height, actions that look like plain text, a second editor beside the accepted one); each cost a round after implementation. A spec is cheaper than a round.

A spec is judged against `design/principles.md`, `design/ui-checklist.md` and the skill `webdesign` (pattern table, reuse lookup). Template: [`template.md`](template.md).

## What a change needs

| Change | Needs |
|---|---|
| New screen or area | Full spec; a design challenge for a larger new area |
| Change or fix inside an existing screen (field, column, state, action, a hint taking the page width) | No spec: reuse the accepted patterns (skill `webdesign`); a new pattern needs the designer's reason; the review and the QA walk judge it against `design/principles.md` and `design/ui-checklist.md` |

The spec is as long as a developer needs to build without guessing, no longer (effort rule #581).

## Procedure

1. **Read** the issue and open the screens it names in the running application at 390, 1024 and 1440 px; never design from memory. A missing goal or acceptance criterion is a `Question:` on the issue.
2. **Reuse lookup** (skill `webdesign`, "Reuse before invent"): for every need, find the accepted component or pattern first and name it. A new pattern is the exception and carries its reason.
3. **Write the spec** from the template. Every section is filled or says "not affected" with the reason. Values are tokens and roles, components are selectors (`bx-table`), texts are final English copy.
4. **Design challenge** where the table asks for one (below).
5. **Post** the spec as one comment on the issue; first line `PO action: approve the design spec`. Do not open it with `Ready for approval:`: on a work issue the review dispatcher reads that line as the hand-off of a PR (`bin/review-dispatch.sh`). Reference screenshots and sketches go to a folder outside the repository, never into `.cache` or Git.
6. **Approval gate**: the Product Owner approves by adding `Design spec (approved): <link to the comment>` to the issue body. Neither the designer nor the developer of the issue approves. Nothing is implemented before that line exists.
7. **Hand-over**: the developer brief links the approved comment and names the skills `frontend` and `webdesign`.
8. **Deviation**: a state, width or component the spec does not cover goes back to the designer as `Question:` on the issue; the designer updates the spec comment and the Product Owner confirms. A developer never invents a layout.
9. **After the build** the spec is the reference for the review and for the QA walk in the browser (`design/ui-checklist.md`); a difference is a defect of the PR, not a new decision.

## Design challenge

Two designers get the same brief and neither sees the other's spec: the designer agent (model Fable) and Codex.

1. **Brief**: one file with the issue text (Codex gets no Gitea token and reads only the repository), the screens, the constraints and the template. Its first line reads: "Design challenge: answer with one complete design spec that follows the template; no verdicts."
2. **Codex**: `AI_CODEX_OUT=<folder>/spec-codex.md bin/ai-codex.sh draft <folder>/brief.md design/principles.md design/ui-checklist.md .agents/skills/webdesign/SKILL.md .agents/skills/design-spec/template.md`. The run is read-only and takes one of the two machine-wide Codex slots itself; keep one free for the build-out lane.
3. **Judge**: the Product Owner, or a reviewer that wrote neither spec, marks both against the same list: the seven principles, the `design/ui-checklist.md` items that apply, patterns reused against patterns invented, states covered, effort to build. The better spec wins; the designer may take single good parts from the other one.
4. **Record**: one comment on the issue with the winner, at most three reasons and what was taken from the other spec. Then steps 5 to 9 above; the designer agent owns the winning spec from here.
5. At most one revision each. If both specs fail the list, the brief was unclear: fix the issue first.
