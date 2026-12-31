# Your own project

You do not change basic itself. You create a project from it, a **build-out**, that belongs to you and has its own history. This chapter shows how the two stay separate and how new versions reach you.

![Two paths. The starter goes from version 1 to version 2 and version 3. Your project is created from version 1, grows, and later takes over version 3. Version 2 may be skipped. No new version overwrites what you changed in colours, pages and texts.](../images/description/project.svg)

## Creating it

```bash
bin/starter-init.sh <name> <address of your empty repository>
```

The command takes a released version, enters your name and creates the project in a folder on your computer. It notes the address of your repository but sends nothing there. The first push is yours. The start page that explains basic is no longer part of it. The project remembers which version it came from, and later updates rely on that.

[Chapter 1 of the developer path](../developer/01-first-start.md) goes through it with an example. The [build-out guide](../build-out-guide.md#create-the-build-out) has the complete procedure.

## What belongs to you

| Yours | Place |
|---|---|
| Colours, typeface, spacing | `design/tokens.json` |
| Pages, blocks and components in code | `frontend/libs/project/` |
| Words on the screen | `frontend/libs/project/i18n/` |
| Your own functions and tables | `backend/src/Project/`, `backend/migrations/<engine>/project/` |
| Settings and modules | `backend/config/project/` |
| E-mail templates | `backend/templates/project/` |
| Legal texts and content sets | `content/project/`, `fixtures/project/` |
| Notes and documents | `docs/project/`, `README.md` |

Everything else belongs to the starter. [`.starter.json`](../../.starter.json) lists the places, and `bin/starter-check.sh` tells you when a file outside them has changed.

Text, pictures and settings that your team enters in the admin area are data. They are in your database and media folder, and an update of the starter does not replace them.

## Taking over a new version

```bash
bin/starter-update.sh vX.Y.Z
```

You decide when, and you may skip versions. The command brings the new version in and keeps your places as they are. If both sides changed the same place, it stops and names it. [`UPGRADING.md`](../../UPGRADING.md) says for each version whether you have to do something.

Try the new version on a development address first. [Chapter 7](../developer/07-starter-updates.md) shows an update from start to finish.

## When something is missing

Look at the [extension points](../extension-points.md) first. Each names a place, a contract and an example. If none fits, ask for a new one in the starter instead of changing its code. Your change would otherwise get in the way of every later update. The [build-out guide](../build-out-guide.md#needs-for-the-starter) describes how to ask.

## The path from here

1. [A look of your own](../developer/02-own-look.md)
2. [Pages and content](../developer/03-pages-and-content.md)
3. [A module of your own](../developer/04-own-module.md)
4. [Permissions and e-mail](../developer/05-permissions-and-mail.md)
5. [Deployment and operation](../developer/06-deploy-and-operate.md)
