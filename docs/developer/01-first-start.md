# 1. First start

## The situation

Alderbrook has an empty private repository and a checkout of the starter. By the end of the day it wants its own site running locally and one small change delivered through the factory, so the factory is proven before anything important depends on it.

## What basic offers

| Piece | What it does |
|---|---|
| `bin/starter-init.sh` | Creates the build-out from a release tag: remotes, `.starter.lock`, own tokens, own start page, one commit |
| `.starter.json` | Lists the paths the build-out owns; everything else belongs to the starter |
| `make doctor`, `make setup` | Check the tools, then create `.env`, secrets, stack, migrations, agent settings and the code graph |
| `AGENTS.md`, `.agents/skills/` | The entry point and working rules every agent reads; they arrive with the starter |
| `bin/gitea-issue.sh`, `make worktree` | The first issue and the worktree in which it is built |

Procedure in full: [Create the build-out](../build-out-guide.md#create-the-build-out). Repository, bots and branch protection: [setup order for a fresh project](../setup/git-gitea.md#10-setup-order-for-a-fresh-project).

## Why we solved it this way

A build-out could be a plain fork. That works until the project edits a file the next starter release also changes, and from then on every update is a conflict to resolve by hand. We followed the child-theme model instead: the build-out owns a fixed list of paths, the starter owns the rest, and the two never touch the same file. The price is that Alderbrook cannot patch starter code; what it needs there, it asks for ([Needs for the starter](../build-out-guide.md#needs-for-the-starter)).

## Example

From a clone of the starter:

```sh
git clone https://github.com/bassix/basic.git && cd basic
bin/starter-init.sh alderbrook 'https://git.example.org/studio/alderbrook.git' \
  --tag v3.12.0 --dir ../alderbrook
cd ../alderbrook
make doctor
```

Without `--tag` the script takes the newest release. v3.12.0 is the first one on GitHub. Later releases arrive as an ordinary [starter update](07-starter-updates.md).

Init pushes nothing. Alderbrook now sets its display name in `backend/config/project/services.yaml` (`app.site_name`) and `frontend/libs/project/site.ts` (`SITE_NAME`), because setup seeds the name once and a later run will not correct it. Then:

```sh
git switch -c develop
git update-ref refs/remotes/origin/develop HEAD
make setup
make check
bin/starter-check.sh
```

`make setup` prepares a local environment and also runs `bin/agent-setup.sh`, so the agents find their skills. Once the Gitea token is in `.env`, `make graphify` builds the code graph with which they navigate. The `update-ref` line gives the checks a merge base before a remote `develop` exists; it is needed this once.

## Through the factory

This part needs a Gitea server with the bots set up ([setup order](../setup/git-gitea.md#10-setup-order-for-a-fresh-project)). Skip it if you keep only the checks.

The first issue is deliberately dull: the start page should introduce the studio in its own words. It takes the whole route anyway.

```sh
bin/gitea-issue.sh 'Start page introduces the studio' issue.md
make worktree ARGS="1 start-page-intro"
```

A change this small shows what is missing around it, such as a bot without write access, an unset CI variable or a label that does not exist. Those are cheaper to find on a change nobody is waiting for.

## What we suggest

Push `main` and `develop` only after someone has looked through the history for secrets, then protect both branches. Never copy another project's `.env`, since setup derives fresh secrets and a port block of its own. Pass `--upstream` when the starter should come from somewhere other than your clone, for example from a mirror. A worktree shares the environment of the main copy, so `make up` inside one can replace the running stack ([select a stack deliberately](../build-out-guide.md#select-a-stack-deliberately)).

Next: [an own look](02-own-look.md).
