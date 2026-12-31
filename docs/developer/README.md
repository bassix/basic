# Developer path

This path is for a team that builds its own website on basic. It follows one project from the first clone to go-live and the first starter update, and gives the reason behind each solution along the way.

Procedures, contracts and rules stay where they are: the [build-out guide](../build-out-guide.md) for procedures, the [extension points](../extension-points.md) for contracts, [`plan/00-way-of-working.md`](../../plan/00-way-of-working.md) for rules. The path only puts them in a reading order, and each chapter links the reference it stands on.

## The running example

Alderbrook Pottery is a fictional studio that teaches courses and wants a website in several languages, with an admin area its staff can use. Its team is one person who decides and the AI software factory that came with the starter. Every chapter continues this project. Hosts such as `git.example.org` are placeholders.

## The arc

The factory comes first because everything after it is built with it. The project then grows in the order a real one does.

| Chapter | What Alderbrook has afterwards |
|---|---|
| [Prologue: how basic is built](00-how-basic-is-built.md) | A picture of the factory and of its own role in it |
| [1. First start](01-first-start.md) | A running build-out and a factory that has delivered its first change |
| [2. An own look](02-own-look.md) | Its colours and typeface, readable in light and dark |
| [3. Pages and content](03-pages-and-content.md) | Its own pages, navigation and a content set |
| [4. An own module](04-own-module.md) | A Courses module in the admin area |
| [5. Permissions and mail](05-permissions-and-mail.md) | Staff who see only what they may, and mail in its own voice |
| [6. Deploy and operate](06-deploy-and-operate.md) | A Dev preview, a release tag and a live site |
| [7. Taking starter updates](07-starter-updates.md) | The next starter release, merged without conflict |
| [8. Running the factory long term](08-running-the-factory.md) | A weekly rhythm it can afford |

## Before you start

You need Git and either Docker or the native tools that [development](../development.md) lists. `make dev-native ARGS="--check"` names what is missing and installs nothing. Start from the newest release.

## What this path adds

The procedures for a build-out existed, spread over the guides. Four needs had no page of their own:

| Gap | Now in |
|---|---|
| No reading order from first clone to go-live | this page and the arc above |
| No reasons: why the starter solves things the way it does | the "Why we solved it this way" part of every chapter |
| How to build an own module on the module pattern | [chapter 4](04-own-module.md) |
| How to work with the factory on an own project | the [prologue](00-how-basic-is-built.md), [chapter 1](01-first-start.md) and [chapter 8](08-running-the-factory.md) |

## How to read it

Read the prologue and chapter 1 in order. After that, each chapter stands on its own.

Every chapter has the same six parts: the situation Alderbrook is in, what basic offers for it, why we solved it this way and which alternative we turned down, an example with a real command or file from this repository, what was special about the step as factory work, and what we suggest, pitfalls included. The prologue has *What it costs* in the fifth place.

Terms follow the [product glossary](../../plan/90-reference/94-product-glossary.md): the *starter* is this repository, a *build-out* is a project derived from it, a *module* is what the operator sees on the Modules page.
