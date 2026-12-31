# 8. Running the factory long term

## The situation

The launch is over and the work has changed. Alderbrook has a backlog of small wishes, a starter that releases regularly and a limited token budget. The team has to keep building for a year without the process eating the product.

## What basic offers

| Piece | What it does |
|---|---|
| The weekly release train | Plan on Tuesday evening, develop Wednesday to Friday, cut a release every Tuesday from the newest green `develop` |
| Model by task | Strong models for steering, design and deep review; cheaper ones for leads, QA walks and mechanical checks |
| `make status` | A read-only operations snapshot on one screen |
| `make tidy` | Syncs `develop` and `main`, removes merged branches and their worktrees |
| `bin/factory-stop.sh on "<reason>"` | Stops new factory work in every worktree; approved green heads still merge |

Reference: [Weekly release train](../../plan/00-way-of-working.md#weekly-release-train-1554), [Effort and Scrum](../../plan/00-way-of-working.md#effort-and-scrum-581), the model table under [Design first](../../plan/00-way-of-working.md#design-first-reuse-models-clean-up-1355), [Lean tests](../../plan/00-way-of-working.md#lean-tests-1064), the starter's [release procedure](../release.md) and our [lessons](../../plan/01-lessons.md).

## Why we solved it this way

We could release whenever a feature is ready. In practice "ready" keeps moving, a release then carries a month of changes, and the stakeholder's review of it takes a day. With the train the day is fixed, and whatever is merged and green goes out. Unfinished work stays switched off or waits a week, which is cheap. The Product Owner paces the token budget the same way, from one planning evening to the next, so the release work at the end of the week is never what gets squeezed.

## Example

A week at Alderbrook, once it has settled:

```sh
make status                                   # Tuesday evening: what is merged, what is red
make worktree ARGS="<issue> <short-name>"     # Wednesday to Friday: one worktree per issue
make tidy ARGS=--dry-run                      # after merges: preview the clean-up, then run it
```

A build-out's release is its own `site-vX.Y.Z` tag from chapter 6. Alderbrook does not need one every week; what it takes from the train is the fixed planning evening and the habit of shipping what is done.

## Through the factory

No single step stands out here. These are our lessons from running the factory, in the order they hurt.

- Every agent asks before and during a task whether the effort is worth it. Gold plating looks like diligence in a pull request.
- A change request extends what exists. One once came back with features removed that nobody had asked to remove; since then a brief lists what is there today and says that it stays.
- A refactoring across modules starts with a complete list of findings, and code follows (chapter 4).
- Fewer tests can be progress: a test earns its place by protecting something no other test protects. A pull request pipeline over five minutes gets refactored.
- A finding that returns means rebuild. After three formal review rounds the Product Owner stops and decides whether to split, replace or approve with a follow-up.
- Worktrees are removed with every merge. Our `.cache` had grown past 50 GB and blocked backups before that became a habit.

## What we suggest

The stakeholder decides on proposals and looks at releases, and nothing inside a package waits for them. Record every decision on its issue the same day, because a session loses its memory at a restart and the issue is what the next one reads. Count pull requests against the pipeline before starting parallel work; ours carries about three merges an hour. When a rule stops helping the product, change it in the [way of working](../../plan/00-way-of-working.md) and write down why.

Back to the [overview of the path](README.md).
