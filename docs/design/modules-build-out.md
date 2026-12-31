# Project modules: a build-out brings its own modules (#1965)

Design by Fable, 2026-12-01, approved by the Product Owner on #1965 the same day. It changed [`plan/40-starter/42-modules.md`](../../plan/40-starter/42-modules.md) and was built as one pull request (section 8); what the build did differently is section 10. How to write a module: [`docs/extension-points.md`](../extension-points.md#project-modules).

The original design below predates #2130. The [current project module contract](../extension-points/project-modules.md) supersedes its privacy restrictions. Project modules that handle personal data or use third parties must declare `privacy: fragment`.

## 1. Goal and reference

A build-out adds a module of its own (API, admin pages, menu entry, texts) in build-out paths only. An administrator sees it under Modules (its own home at the foot of the sidebar) and switches it on after one confirmation, and off again without a trace. The starter needs no change per module; a starter update neither removes nor activates one.

Reference: Nextcloud apps (the administrator enables an app, its menu entry appears) and WordPress plugin pages (`add_menu_page`). Deliberately different: **compiled in** at deploy time, written and reviewed by the build-out; no installation at runtime, no marketplace, no third-party code. No sandbox either: the code is trusted; tests enforce the rules that protect the upgrade path and the promise "off has no effect".

## 2. Contract

One name gives everything: `<name>` is a lowercase letter, then up to 23 lowercase letters or digits (`services`). All places are existing build-out paths (R-41-01).

| Part | Where | Rule |
|---|---|---|
| Manifest entry | `backend/config/project/modules.yaml`, id `project_<name>` | `context`, `actions`, `routes`; optional `default`, `available`, `scheduler_tasks`; required `privacy: none`. `core`, unknown keys and the exceptions `exempt` and `always_actions` are refused: they serve privacy duties, and a module without personal data keeps nothing while it is off (#1489). |
| Code | `backend/src/Project/<Context>/` | Autowired and scanned already; `context` names it. |
| Permissions | actions `project.<name>.<verb>` in `config/project/permissions.yaml` | The container build cross-checks manifest and grants, so "off" withdraws every action. |
| API routes | `/api/admin/project/<name>/**` | One `_action` per operation; `ActionGuard` and `admin.access` apply by path. |
| Admin pages, menu entry | `frontend/libs/project/admin/index.ts` and `admin/<name>/` | Section 5; address `/admin/project/<name>`. |
| Texts | `frontend/libs/project/i18n/<lang>/admin.json` | Keys `project.<name>.*`: name, title, purpose and four of the six facts of the Modules page (the starter supplies "Third parties" and "Privacy policy" for `privacy: none`). English is required and is the fallback. |
| Privacy fragment | `content/project/legal/<locale>/modules/project_<name>.md` | R-42-07. `none` states: no personal data, nothing to third parties. `fragment` is refused at container build until #1489 can include it. |
| Tables | `backend/migrations/<engine>/project/` | Named `project_<name>_*`, created at deploy time, on or off (R-42-05). No foreign key to a starter table. |
| Scheduler, Messenger | classes in the context; tasks in `scheduler_tasks` | Each task and handler asks `ModuleGate::isActive()` first. |
| Public routes, mail | `/api/project/<name>/**`; `backend/templates/project/mail/` | Contract only until a module needs them (G2): a public part needs a `public` manifest flag and an SSR allowlist entry, own mails an opening of Core Mail's closed occasion lists. |

### Changes in plan 42

Introduction, in place of "optional capabilities are first-party **modules** that an installation can switch on or off":

> optional capabilities are **modules** that an installation can switch on or off. A module is either a *starter module* (first-party, declared in the starter's `config/modules.yaml`) or a *project module* (written by a build-out for its own installations, declared in `config/project/modules.yaml`, R-42-13). Both are compiled in at deploy time and follow this contract.

The next sentence stays word for word: no fork chain, no third-party plugin, no runtime installation, no marketplace.

> **R-42-13** A build-out never changes the starter's module manifest; a gap in a starter module becomes a starter issue (`step:starter`). It may declare **project modules** of its own in `config/project/modules.yaml`: an entry with the id `project_<name>` (`<name>`: a lowercase letter, then up to 23 lowercase letters or digits) in the format of R-42-04, never `core`, off by default. The namespace is reserved both ways: the starter ships no id, action, route or table in it, and a project module owns nothing outside it. Its code lives in `backend/src/Project/<Context>/` and `frontend/libs/project/admin/<name>/`; its actions are `project.<name>.*`, granted to the fixed profiles in `config/project/permissions.yaml` (R-41-09); its API routes lie under `/api/admin/project/<name>` (a public part under `/api/project/<name>`) and its admin pages under `/project/<name>`; its tables are named `project_<name>_*` and are created by project migrations at deploy time; its privacy fragment is `content/project/legal/<locale>/modules/project_<name>.md`. It touches build-out paths only (R-41-01). Until the privacy text can include the fragment of a project module (#1489), an entry declares `privacy: none` and the module holds no personal data; it has none of the exceptions of R-42-02, so `exempt` routes and `always_actions` are refused, and while it is off every operation it owns answers 404 and no profile keeps one of its actions. R-42-01 to R-42-08, R-42-12 and R-42-14 apply to it unchanged; an entry that breaks a rule stops the container build.

One clause each is added to R-42-04 (a project module belongs to one context under `App\Project`), R-42-07 (the fragment's project path; `privacy: none` as the one exception) and R-42-14 (the test runs over the effective manifest and skips nothing for a project module). Everything else stays.

## 3. Activation

- **Default.** Available and off, unless the entry says `default: true` (the build-out's choice, R-42-12).
- **Switch and confirmation.** Modules, with the card and dialog of the approved spec (#1488, comment 36126): name, state, one sentence, six facts; "Switch on" opens "Switch on Services?" with the facts. Confirming sends the existing `PUT /api/admin/modules/{id}` (`modules.write`, fresh password, logged); the session reloads, so menu entry and permissions follow at once.
- **Off** (equally: not available): every route answers 404 before authentication, like an unknown address; the actions leave every profile; no menu entry; the address shows "Not available", no page chunk loads; tasks and handlers do nothing. Data stays.
- **Starter updates.** Manifest, code and texts are build-out paths (`merge=ours`); the choice is a row in `module_state` that no starter migration touches; the reserved namespace rules out a starter module of the same id.

## 4. What is needed from #1488 and #1489

| Part and state | In this package |
|---|---|
| #1488 admin gating (`adminPage({ module })`, menu filter, "Not available", module state with `/api/me`): merged | Reused; it works for project ids. |
| #1488 PR 2, page Settings › Modules: spec approved, not built | **Taken in** (step 4): page, cards, facts, both dialogs with their states, toast, session reload. |
| #1488 rest (switch for starter modules, "Needs setup", "Erase personal data", blog gating): not built | Stays. A starter module shows name and state, no button. |
| #1489 (fragments in the privacy text, upgrade rule): not built | Stays. Only the manifest key `privacy` is taken in. |

No button for starter modules yet: #1489 comes first, because today the newsletter section of the privacy text disappears with the module while subscriber data is stored. The `customers` switch (#1966) and the comments switch (#1968) stay where their specs put them (Product Owner, 2026-12-01).

## 5. Admin side

- **Initial bundle.** `frontend/angular.json` enforces a 700 kB limit for the admin's initial chunks (#2593). A build-out cannot raise it. So `libs/project/admin/index.ts` holds descriptors and type imports only, and every page, the Modules page too, loads through `loadComponent`. The original measurement on 2026-12-01 was 708.78 kB before the package and 710.74 kB after it, about 1.5 kB once and 0.3 kB per module.
- **A descriptor, not routes.** The starter's `projectAdminRoutes(PROJECT_ADMIN_MODULES)` builds the routes and is spread once into the frame's children in `app.routes.ts`: path `project/<name>`, `data: adminPage({ title, layout, permission, module })`, children with `loadComponent`. So a page cannot miss its module, permission or page mode, cannot be eager and cannot collide with a starter address; the guards run before `loadComponent`.
- **Menu entry.** One home without entries, icon from `IconName`, in the work slot after the starter's optional homes (Customers) and before the foot (E-mail, Users, Settings, Modules), so the platform entries stay last (`projectAdminHomes`, #2070). No new pattern; pages use the accepted admin patterns.
- **Texts.** The admin app's loader adds the project catalogue under the key `project`: one lazy chunk per language, English as fallback.
- **Guards.** `yarn build:admin` fails when a file of `libs/project/admin/` other than `index.ts` has bytes in the initial chunk (`tools/admin-initial-check.mjs`). `projectAdminRoutes` refuses a duplicate or malformed name and a foreign permission; a spec requires each descriptor's texts; a descriptor unknown to the server stays invisible.

## 6. Security and tests

Threat: a module that quietly weakens the installation or blocks the next update. The reviewer checks the left column; the right one enforces it.

| Check | Enforced by |
|---|---|
| No starter path is changed | `starter-guard` (R-41-04); conformance run |
| No bypass of `ActionGuard`: admin data only under `/api/admin/project/<name>`, one `_action` each | `PermissionMatrixTest`: starter and project rows (`docs/project/permissions.md`), each equal to its OpenAPI export |
| Off is total, without exception: every operation in the module's namespace or of a class in its context answers 404; no profile keeps an action; tasks change nothing | `ModuleOffContractTest` over the effective manifest, not asking the gate; a fixture module in `ProbeKernel` |
| 200 with the permission, 403 without; a refused `PUT` changes no state and writes no log entry | new `ProjectModuleContractTest` |
| Name collisions: a starter id, action, route or table inside the namespace; a project id, action or route outside it | `ProjectModulesTest`, `ModuleMigrationTest`; container build |
| No CSP source (R-42-08); output from an allowlist; names and facts are translations, never markup | `starter-guard`; review; Jest for the card |
| A starter update keeps module, state and bytes | `bin/tests/build-out-simulation.test.sh`; the operator's choice in the conformance upgrade path |

Two starter defects, each reproduced by a failing test first, are fixed in step 2, because a project module trips them: an admin route of a module that is off by default makes `ActionMatrix` report "no profile grants" (the v4 AI module would hit it too), and any admin route of a build-out turns `PermissionMatrixTest` red against `docs/permissions.md` and `docs/api/openapi.json`.

## 7. Minimal example: "Services"

A read-only list from one versioned file: one endpoint, one permission, one page. The example is a tested tree of build-out paths, [`bin/build-out-conformance/module-services/`](../../bin/build-out-conformance/module-services), which the conformance run copies into a build-out; [`docs/extension-points.md`](../extension-points.md#project-modules) quotes it.

```yaml
# backend/config/project/modules.yaml
modules:
    project_services: { context: Services, actions: ['project.services.read'], routes: ['/api/admin/project/services'], privacy: none }
# backend/config/project/permissions.yaml
profiles: { admin: ['project.services.read'], editorial: ['project.services.read'] }
```

`backend/src/Project/Services/ServicesController.php` answers `GET /api/admin/project/services` (`_action: project.services.read`) with the rows of the file beside it, `services.json`, reduced to the eight published fields. `frontend/libs/project/admin/index.ts` holds the descriptor (name `services`, icon, one page with its title key, page mode, permission and `loadComponent`); the page renders the accepted list pattern with two filters. `i18n/<lang>/admin.json` holds `services.name`, `title`, `purpose` and the four facts, in English and German. Tests: `ServicesModuleTest` (404 while off, 401, 403, 200, only the published fields) and `services-page.spec.ts`.

## 8. Steps of the one pull request

| Step | Files | Lines | Risk |
|---|---|---|---|
| 1 Contract | `plan/40-starter/42-modules.md`, this file, `docs/extension-points.md` (section "Project modules" with the example of step 5), `docs/security.md`, `UPGRADING.md`, two project READMEs, `changelog.d/1965.added.md` | 260 | low |
| 2 Backend | `ModuleManifest`, `Kernel`, `ModuleGate` (`origin`), `ModuleOpenApiFactory`, `ActionMatrix`, `ProfilesAllowed`, `DumpPermissionsCommand`; tests `ModulesTest`, `ModuleOffContractTest`, `PermissionMatrixTest`, new `ProjectModuleContractTest`, `ProbeKernel` with a fixture manifest; regenerated `docs/permissions.md`, `docs/api/openapi.json` | 600 | high: authorization, deep review |
| 3 Admin extension point | new `admin-layout/project-modules.ts` and `libs/project/admin/index.ts` with specs; `app.routes.ts`, alias `@project/admin` (`tsconfig.json`, `jest.config.mjs`), `admin-translation-loader.ts`, `admin-unavailable.ts`, `tools/admin-initial-check.mjs` | 420 | medium: bundle, guard order |
| 4 Page Settings › Modules | new `libs/core/features/admin-modules/` (page, dialog, specs), `libs/core/api/admin/modules.ts` with fake and spec, `api.providers*.ts`, `app.routes.ts`, the shared facts rule of `admin-users`, `libs/core/i18n/<7>/admin.json` (220 lines), style guide features page, `e2e/native/layout-admin.spec.ts` | 1,050 | medium: size; overlaps #1847 slice 4 in `admin.json` and the routes |
| 5 Example and build-out proof | new `bin/build-out-conformance/module-services/` (section 7, texts in seven languages, tests), `bin/build-out-conformance.sh` (profile, step `build-admin`), `bin/tests/build-out-simulation.test.sh` | 620 | medium: runs nightly, so run by hand before the review |

About 2,950 lines, a coherent bundle above 13 story points: it needs an accepted forecast.

## 9. Decisions

Decided in the design: the prefix `project_`, the required `privacy` statement, the descriptor, no foreign keys into starter tables, the menu position, no button for starter modules before #1488, personal data after #1489.

Decided by the Product Owner with the approval (2026-12-01):

1. **Plan change.** Plan 42 is changed as worded in section 2.
2. **G1.** A project module may hold read-only, internal data like "Services"; money, orders and invoices wait for the commerce and business packs.
3. **Languages.** English is required for a project module, further languages are the build-out's choice. The starter's own texts of the Modules page are written in all seven languages.
4. **Reuse.** A module is copied between build-outs for now; packages are decided with the second user.

## 10. What the build did differently

- **A client for the module's API.** The lint rule forbids hand-written `/api` addresses in `libs/`, so a page calls its endpoints through `ProjectModuleApi` (`@basic/api`), which also keeps every request below the module's prefix.
- **The project catalogue is loaded by the admin app** (`apps/admin/src/app/translation-loader.ts`), not by the core loader: a core library never imports project files.
- **No style guide entry for the module card.** The page adds no component; the entry belongs to #1488, which gives the card its remaining states.
- **After the review (2026-12-01):** a project module has no exceptions (`exempt`, `always_actions`); the namespace is closed for starter actions and routes; the dialog forgets a refusal with each opening and is described by its first line (`describedBy` on `bx-dialog`); the facts rule is one mixin (`admin-layout/_facts.scss`); the example documents its endpoint in the build-out's OpenAPI export, which the project matrix is compared with.
- **The example's texts are English and German**, which shows the fallback for the other five languages.
- **`context` is checked for its form only**, not for the folder, so a test fixture can declare a module without a class folder.
