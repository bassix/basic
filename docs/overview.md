# Overview

This page is the entry to the description of basic. It says what the parts are and where each one is explained. The chapters are written for people who meet the project for the first time.

![What visitors and your team use, and what carries both: the public website and the admin area share one design system and ask one API. Pages, media and e-mail are always there; blog, comments, contact, newsletter, customers and statistics are modules you choose. The database lies below.](images/description/parts.svg)

## Where to begin

**You decide about a project.** Read the [public website](description/public-website.md), the [admin area](description/admin-area.md) and the [modules](description/modules.md). They describe what visitors and your team can do, without code. Then [your own project](description/own-project.md) shows what it takes to make basic yours.

**You develop.** Start with the [backend and API](description/backend.md) and the [design system](description/design-system.md). Every chapter ends with the places where you extend that part. After that, the [developer path](developer/README.md) builds a complete example.

**You operate the server.** [Operation](description/operation.md) names the services, the backup and the way to a new version.

**You want to know how AI is used here.** [The software factory](description/factory.md) follows one change from the wish to the release.

## The chapters

| Chapter | Question it answers |
|---|---|
| [The software factory](description/factory.md) | Who builds a change, who checks it, and what stops a bad one? |
| [The public website](description/public-website.md) | What do visitors get, and how do pages reach them? |
| [The admin area](description/admin-area.md) | What can the team do, and who may do what? |
| [The modules](description/modules.md) | Which functions are there, and how do they switch on and off? |
| [Backend and API](description/backend.md) | How is the code divided, and where does yours go? |
| [The design system](description/design-system.md) | How does one file change the look of everything? |
| [Operation](description/operation.md) | What runs on the server, and how do backup and updates work? |
| [Your own project](description/own-project.md) | What belongs to you, and how do new versions arrive? |

## The start page

The start page of the plain starter tells the same story in short. `bin/starter-init.sh` sets `STARTER_PRESENTATION` in `frontend/libs/project/site.ts` to `false`, so a build-out keeps its own start page. It also removes the articles and pictures of the presentation, which `presentationPaths` in `.starter.json` lists. In the plain starter the page also steps aside as soon as the installation has a home of its own: designate a home page in the admin area, edit and republish the seeded one, or load a demo set, and your home is shown (`home.starter` of `GET /api/site`).

The diagrams of these pages are drawn from their labels (`frontend/libs/core/pages-default/starter-pictures/`), so there is no picture file to update. The six illustrations in `frontend/apps/public/public/assets/starter/` were made for this project with an AI image tool from a written description, without a picture of somebody else as a model.

The pictures of this description are drawn by `frontend/tools/description-pictures.mjs` with the code of the website diagrams. Run `node tools/description-pictures.mjs` in `frontend/` after you change one.
