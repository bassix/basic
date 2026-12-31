# 7. Taking starter updates

## The situation

Alderbrook has been live for a few weeks when the starter publishes a new release with a security fix and a better media picker. The team wants both without re-doing its own work, and without a weekend of merge conflicts.

## What basic offers

| Piece | What it does |
|---|---|
| `bin/starter-update.sh vX.Y.Z` | Merges the release tag; build-out paths keep the project's bytes |
| `.starter.lock` | Records the adopted tag and commit, and each overridden template |
| `bin/starter-check.sh` | Fails when anything outside the build-out paths changed since the adopted tag |
| `bin/starter-check.sh --overrides` | Shows what the release changed in templates the project overrode |
| [`UPGRADING.md`](../../UPGRADING.md) | The notes of every release that asks a build-out to do something |

Reference: [updating the starter](../build-out-guide.md#updating-the-starter) and the full procedure with its rollback boundary in [adopt a starter release](../../UPGRADING.md#adopt-a-starter-release).

## Why we solved it this way

The alternatives were cherry-picking fixes into the project or shipping the starter as packages. Cherry-picks lose the history, and after a few of them nobody can say which starter version a site runs. Packages for the backend and the frontend would give clean versions but freeze today's boundaries; we will look at that again once a second build-out exists. So an update is one Git merge of a tag, and it stays free of conflicts because of the rule from chapter 1: the two sides never own the same file. The updater compares three ways. A build-out path the project never modified is taken from the release and reported; a path both sides changed stops the update unless the team confirms that its version stays.

## Example

```sh
git fetch origin
git worktree add '.cache/worktrees/<update-issue>' -b starter/update-vX.Y.Z origin/develop
cd '.cache/worktrees/<update-issue>'
bin/starter-update.sh vX.Y.Z
bin/frontend.sh tokens:build
bin/starter-check.sh --overrides
bin/starter-check.sh
```

The script opens no pull request and pushes nothing. Its report lists each path as taken, kept or conflicting, and that report goes into the pull request body.

## Through the factory

An update is the one pull request the reviewer does not read in full. The incoming starter history was already reviewed upstream, so the reviewer checks the report, the project's own changes and that the tag merged cleanly. It also merges with a merge commit, never a squash, because the starter's commits must stay ancestors of the build-out for the next update to work. The feature auto-merge helper is the wrong tool here ([approval and merge of an update](../build-out-guide.md#approval-and-merge-of-an-update)).

## What we suggest

Read the notes of every release between the old and the new tag, including the ones Alderbrook skips. Be careful with the stack: the updater runs `make migrate` after the merge on whichever stack the checkout's environment selects, so a throwaway worktree can migrate the main copy's database ([migration safety](../build-out-guide.md#migration-safety-and-post-steps)). `--keep-build-out` keeps Alderbrook's file and drops the release's change to it, which still has to be ported by hand. If a required check is red after the update, compare it with the pristine tag before changing anything ([when a required check is red](../build-out-guide.md#when-a-required-check-is-red)).

Next: [running the factory long term](08-running-the-factory.md).
