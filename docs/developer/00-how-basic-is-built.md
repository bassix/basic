# Prologue: how basic is built

## The situation

Before Alderbrook clones anything, it should know what it is getting: basic is two things in one repository: a website foundation and the AI software factory that builds it. Almost every line of the foundation was written by an agent, checked by a different agent and accepted by a person who looked at the result in a browser. A build-out inherits that way of working along with the code.

## What basic offers

The factory is a small set of roles with fixed duties. [The software factory](../description/factory.md) has the picture of the flow.

| Role | Who | What they do |
|---|---|---|
| Stakeholder | a human | Decides on proposal and accepts each release once, by looking at it |
| Product Owner | a steering agent session | Plans, writes issues with acceptance criteria, accepts work |
| Developer | an agent, one issue in its own worktree | Builds the change with tests and opens the pull request |
| Reviewer | an agent that neither wrote nor steered the change | Reports findings by severity |
| QA | an agent that did not write the change | Walks the user path in the browser before the issue closes |

Around the roles stand the checks (`make check-fast`, `make check`, CI on the exact head), a merge rule and a weekly release. Full definitions: [Roles](../../plan/00-way-of-working.md#roles) and [Definition of done](../../plan/00-way-of-working.md#definition-of-done).

## Why we solved it this way

The simpler set-up is one capable agent that writes, checks and merges its own work, with a human approving each merge. We dropped both halves. An agent reviewing its own change confirms its own assumptions, so the reviewer must be a separate session and preferably another vendor's model. A human in the merge path becomes the bottleneck of a factory that can produce several pull requests an hour. So the human moved to the two places where judgement counts: deciding what gets built and looking at the released result.

## Example

A one-line fix and a feature take the same route:

```sh
make worktree ARGS="<issue> <short-name>"   # a worktree and branch for one issue
make check-fast                             # changed files, about 30 seconds
make check                                  # full jobs of the touched areas, as CI runs them
bin/pr-automerge.sh <pr>                    # merge once the review approved and CI is green
```

Between the last two lines an independent review reads the whole change. After the merge a QA agent opens the running site and walks the path a user would take.

## What it costs

The factory spends tokens and time on every change: a brief, a review, a full pipeline run, a merge. The frame costs the same for either, which is why [small items are bundled](../../plan/00-way-of-working.md#size-of-issues-and-pull-requests-infrastructure) into packages worth their frame. Review rounds are the second cost. Two early pull requests of ours took seven and eight rounds because the same defect was patched again and again; since then a finding that returns is a reason to rebuild that part. The third is process itself, which grows one reasonable rule at a time. The sentence at the top of our rules is there to stop it: product first, process only as much as the product currently needs.

## What we suggest

From chapter 1 on, Alderbrook runs this same factory for its own website, with its human as the stakeholder and a steering session as its Product Owner. Even its first change goes through issue, worktree, review and QA walk. [Chapter 8](08-running-the-factory.md) comes back to what that takes over months.
