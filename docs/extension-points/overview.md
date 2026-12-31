# Overview

This document catalogues the extension points a build-out may use and the steps to add a public page; a build-out changes only the Project paths declared in [`.starter.json`](../../.starter.json), and the architecture is in [92-architecture.md](../../plan/90-reference/92-architecture.md). Paths are relative to the repository root; backend `config/project/` means `backend/config/project/`.

The starter style guide, including Build-outs, is for signed-in staff (`styleguideAccess`, #683).
A build-out may make its own style guide public through its routes in `frontend/libs/project/pages/routes.ts`.

| Extension point                                    | Where the build-out places it                                                     |
| -------------------------------------------------- | --------------------------------------------------------------------------------- |
| Contact fields and validation                      | `backend/src/Project/Contact/`                                                    |
| Contact field rendering                            | `frontend/libs/project/pages/contact.ts`                                           |
| Domain event handlers                              | `backend/src/Project/`                                                            |
| Service decoration                                 | `backend/src/Project/`                                                            |
| Twig overrides                                     | `backend/templates/project/`                                                      |
| Project configuration                              | `backend/config/project/*.yaml`                                                   |
| `pageRoutes`                                       | `frontend/libs/project/pages/routes.ts`                                           |
| `NAV_ITEMS`, `DEMO_LINKS`                          | `frontend/libs/project/site.ts`                                                   |
| Content projection                                 | `frontend/libs/project/pages/`                                                    |
| Design values                                      | `design/tokens.json`                                                              |
| Translations                                       | `frontend/libs/project/i18n/<locale>/pages.json`                                  |
| Content sets (pages, media, navigation, home page) | `fixtures/project/<set>/`                                                         |
| Block types (hero, tiles, cards, chips, downloads) | `backend/src/Project/` and `frontend/libs/project/blocks/index.ts`                |
| Continuous motion (wheel, ticker, loops)           | A `bx-motion` scene with its score in `frontend/libs/project/blocks/` or `pages/` |

If a required extension point is missing, add it to the starter through an issue labelled `step:starter` and adopt its release; do not work around the boundary in the build-out (R-41-09). Proof of these points in a test child project is scheduled for v1.1 and has not been performed; the guards cited below are existing repository tests.

Modules can [record an image origin and receive `MediaProcessed`](../media.md#import-origin-and-processing-results) on the ordinary worker.

**Not available yet:** protected-media authorization (`media.protected.read` and a Project voter), other account kinds (`backend/config/project/permissions.yaml`; `Profile` and account validation accept only `ROLE_ADMIN`, `ROLE_EDITORIAL`, `ROLE_CONTACT`, and a starter update never extends existing profiles or silently grants admin rights), `FOOTER_SLOTS`, an `.env.project` loader (do not create one; secrets belong in the ignored local environment), and the events `CommentSubmitted`, `PostPublished`, `MediaUploaded`. `App\Core\Identity\Application\PermissionCatalog` is a decoratable port, but decorating it alone adds no usable profile. `MailMessageBuilder` and `Placeholders` are final classes injected concretely and cannot be decorated; use template overrides for mail appearance and request a starter port for more.
