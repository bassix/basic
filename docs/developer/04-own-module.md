# 4. An own module

## The situation

Alderbrook teaches courses, and staff keep the list in a spreadsheet. The team wants a Courses area in the admin area that behaves like the starter's own modules: listed on the Modules page, switched on by an administrator, with its own menu entry and permissions.

## What basic offers

Every module, the starter's or a project's, follows one pattern: it has one id, and that id names everything that belongs to it.

| Part | Starter module | Project module |
|---|---|---|
| Declaration | `backend/src/Core/<Context>/Module/ModuleDefinition.php`, automatically registered through `ModuleProvider` | An entry `project_<name>` in `backend/config/project/modules.yaml` |
| Backend code | `backend/src/Core/<Context>/` | `backend/src/Project/<Context>/` |
| Admin pages | `frontend/libs/core/contexts/<id>/` with `descriptor.ts` | One descriptor in `frontend/libs/project/admin/index.ts` |
| Navigation, routes, settings links | Generated from `registration` in each `frontend/libs/core/contexts/<id>/descriptor.ts` | Generated from the project's descriptors |
| Activation | Read through `ModuleGate` | The same gate, off until switched on |

The definition of the pattern is [92, Module pattern](../../plan/90-reference/92-architecture.md#module-pattern-2393). To see it in code, read the Contact module: `backend/src/Core/Contact/Module/ModuleDefinition.php` and `frontend/libs/core/contexts/contact/`. Every other module (platform and optional) has the same frontend shape under `frontend/libs/core/contexts/`. The build-out side, with every rule: [project modules](../extension-points/project-modules.md).

## Why we solved it this way

Modules used to be spread by technical layer: a route in the app's route file, a menu entry in the sidebar, a settings link elsewhere, and shared code that asked `if (id === …)` to tell modules apart. Adding a module meant finding all those places, and it was easy to miss one. Instead of patching that case by case, we had an audit list every occurrence and took the pattern from the best existing example. Now a module is declared once and the navigation is built from that declaration, so a build-out's module goes through the same mechanism as ours.

## Example

The starter ships a complete example module, Services, as a file tree ([the steps](../extension-points/project-modules.md#example-the-module-services)). Alderbrook is a fresh build-out, so it copies the tree and renames it to Courses:

> The copy overwrites files every build-out already has: `backend/config/project/modules.yaml` and `permissions.yaml`, `frontend/libs/project/admin/index.ts`, the seven `frontend/libs/project/i18n/<lang>/admin.json` files and `docs/project/permissions.md`. If your project has its own entries there, skip the copy. Add the example's entries to those files by hand and copy only the module's own folders (`backend/src/Project/Services`, `backend/tests/Project/Services`, `frontend/libs/project/admin/services`).

```sh
cp -R bin/build-out-conformance/module-services/. .   # fresh build-out only
```

```yaml
# backend/config/project/modules.yaml
modules:
  project_courses:
    context: Courses
    actions: ["project.courses.read"]
    routes: ["/api/admin/project/courses"]
    privacy: none
```

After `make up` the module appears under Modules and is off. While it is off its routes answer 404 and its menu entry is gone; the starter's `ModuleOffContractTest` checks that against Alderbrook's manifest.

## Through the factory

The Courses list is a new screen, so it has a design spec, and the spec reuses the accepted list pattern with filter and pagination. Alderbrook also takes over the rule that produced the module pattern: a refactoring across modules starts with an audit that lists every finding with file and line, from a search anyone can re-run. Code comes after the list is complete, because fixing only the cases someone remembers leaves the rest behind.

## What we suggest

Start from the example tree and let the descriptor produce routes and menu entries. A project module has admin pages only for now, with no public page and no mails of its own. If it handles personal data or uses a third party, declare `privacy: fragment` and supply a [privacy fragment in each site language](../extension-points/project-modules.md).

Next: [permissions and mail](05-permissions-and-mail.md).
