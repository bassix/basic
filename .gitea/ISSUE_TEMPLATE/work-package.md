---
name: "Work package"
about: "One issue per work package (plan/00-way-of-working.md)"
title: "Short name in user language"
labels: []
---

<!-- Work package template. Milestone = sprint (sprint-NN). One issue, one branch feature/<nr>-<short-name>, one PR to develop. -->

Developer first step: if the issue body and comments have no estimate, add `Story points: N` on its own line (1, 2, 3, 5, 8 or 13) and give a one-line reason.

## Goal

One sentence: what can a user or operator do afterwards that they could not before?

## Acceptance Criteria

- [ ] Criterion 1, verifiable in the browser or by command
- [ ] Criterion 2
- [ ] Criterion 3
- [ ] Admin change only: the affected chapter in `docs/handbook/` describes the new behaviour (plan/00, Definition of done, Handbook)

## Reference (UI work only)

A top site that shows the intended look (URL) and what to compare. The Product Owner checks 390, 1024 and 1440 px (layout changes also 3840 px) against it and `design/ui-checklist.md` before the merge.

## Verification Path

How QA checks the criteria on the running stack (URL, command, expected result).

## Prerequisites and Dependencies

- Plan document: `plan/…` (section), identifiers may be quoted
- Predecessor packages: #NNN or "none"
- Size: S / M / L (L is split)
