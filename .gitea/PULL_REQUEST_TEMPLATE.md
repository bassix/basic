<!-- markdownlint-disable-file MD041 -->
<!-- Template for PRs to main; Evidence and Security tables are enforced there by bin/pr-merge.sh. Stay under 30 lines. -->
<!-- PRs to develop use the short form in .agents/skills/git/SKILL.md, Pull request and review. -->

## Goal

One sentence: what can the product do after this PR? Refs #NNN

## Changes

Two to five bullet points: what changes, what deliberately does not.

## Evidence

Table `| AK | Evidence | Result |` with one row per acceptance criterion (AK) of the issue (`bin/pr-merge.sh` checks this).

- `make check` green (date, commit)
- Review: findings fixed or rejected with a one-sentence reason

## Security

Required by `bin/pr-merge.sh`: `### Threats`, `### Countermeasures` and the table `| Security-R | Test | Evidence |` (skill `security`). If not affected: one row "n/a because ...".
