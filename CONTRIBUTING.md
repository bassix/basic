# Contributing to basic

Thank you for helping improve basic. The starter is licensed under MIT; contributions are offered under the same licence. Keep the existing copyright and third-party notices when sharing a copy. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).

## Start with a small, clear change

Open an [issue on GitHub](https://github.com/bassix/basic/issues) describing the problem, who it affects and how to reproduce it. Discuss large changes and new dependencies before implementation. For a vulnerability, follow [SECURITY.md](SECURITY.md) instead of posting details publicly.

Set the project up as the [README](README.md) describes. Follow the [technology rules](plan/00-way-of-working.md#technology-rules) and, for a new screen, the [design process](plan/00-way-of-working.md#design-first-reuse-models-clean-up-1355). [AGENTS.md](AGENTS.md) and the [branch rules](plan/00-way-of-working.md#git-flow) describe how the maintainers work on their own server. For a pull request on GitHub the four steps below replace them.

## How a contribution gets into a release

GitHub holds the released versions of basic. The maintainers develop on a private server, and each release arrives on GitHub as one commit with a tag. So a pull request is never merged on GitHub itself. This happens instead:

1. Fork the repository, branch from `main` and open a pull request against `main`. A small check then runs on GitHub: formatting, static analysis and unit tests. The complete pipeline follows in step 3.
2. A maintainer reviews it. If it changes how basic behaves, we may ask you to agree on the goal in an issue first.
3. We carry an accepted change over into the development repository with you as its author. There the complete pipeline runs and a second review follows.
4. It ships with the next release. On GitHub a release is one commit, so that commit names you as co-author (`Co-Authored-By`). We close the pull request with a comment that names the version. GitHub will show it as closed, not as merged.

We cannot promise how soon we answer. Numbers such as `#1234` in the documents belong to the maintainers' own tracker. Please leave them out of a pull request, because GitHub would link them to its own issues. Rules about Gitea, bots and lanes in `AGENTS.md`, `plan/` and `docs/runbooks/` describe the maintainers' work. You need none of those tools.

## Checks and review

Run `make check-fast` while you work and `make check` before you open the pull request. In a clone from GitHub both compare your branch with `origin/main`. `make doctor` names the tools they need.

The [definition of done](plan/00-way-of-working.md#definition-of-done) says what a finished change includes: tests, checks, the pull request and QA. Do what your machine allows; the reviewer does the parts that need the maintainers' server. If you change what an admin operator sees or does, update the English chapter of the [handbook](docs/handbook/README.md) in the same pull request. English is enough: the maintainers add the six translations when they carry the change over.

## Working with AI assistance

The maintainers develop basic with AI agents: Codex, Claude Code and, for assigned tasks, Gemini (`agy`). No agent reviews its own work; [roles and review independence](plan/00-way-of-working.md#roles) and [review routing](docs/runbooks/agent-operations.md#review-independence-and-routing) have the rules.

Disclose substantial AI assistance in your pull request. You remain responsible for understanding submitted code and for having the right to contribute it. Follow the [Code of Conduct](CODE_OF_CONDUCT.md) in every project space.
