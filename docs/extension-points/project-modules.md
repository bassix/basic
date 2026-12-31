# Project modules

A build-out adds modules of its own (R-42-13, [`plan/40-starter/42-modules.md`](../../plan/40-starter/42-modules.md); design and reasons: [`design/modules-build-out.md`](../design/modules-build-out.md)). A project module is compiled in like a starter module and obeys the same contract: it is available and **off** until an administrator switches it on under Modules, and while it is off its routes answer 404, its actions leave every profile and its menu entry is gone. It lives in build-out paths only, so `bin/starter-check.sh` stays green and a starter update never touches it.

Declare each module whose services you use in `requires`, for example `requires: [email, project_reports]`. Use starter or project module ids. An unknown id, a dependency cycle or a platform module requiring an optional module stops the container build. An inactive requirement makes the dependent module inactive without changing its saved choice. Activation returns HTTP 409 with `module_<id>_required` until the named module is active.

One name gives everything. The name is a lowercase letter followed by up to 23 lowercase letters or digits; the example is `services`.

| Part                 | Where                                                                            | Rule                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Manifest entry       | `backend/config/project/modules.yaml`, id `project_<name>`                       | `context`, `actions`, `routes`; optional `settings`, `public_route`, `kind` (optional only), `requires` (module ids), `default` (false), `available` (true), `scheduler_tasks`, [services](../module-services.md). Use `privacy: none` or `privacy: fragment`. `core`, unknown keys and exceptions (`exempt`, `always_actions`, `always_actions_requires`) stop the build.                      |
| Code                 | `backend/src/Project/<Context>/`                                                 | Autowired; routes and API Platform resources are found without configuration. `context` names the folder.                                                                                                                                                                                                                                                                                       |
| Permissions          | `backend/config/project/permissions.yaml`                                        | Actions `project.<name>.<verb>`. Manifest and permission file must name the same actions of the module; otherwise the container build stops.                                                                                                                                                                                                                                                    |
| API                  | `/api/admin/project/<name>/**`                                                   | Every operation declares `_action` (a write also `_fresh_password`). `bin/console app:permissions:dump` writes these operations to `docs/project/permissions.md`; commit it. The build-out's export `docs/project/api/openapi.json` names the same operations: API Platform resources are in it by themselves, a plain controller adds its operation with an OpenAPI decorator (example below). |
| Admin pages          | `frontend/libs/project/admin/index.ts` and `frontend/libs/project/admin/<name>/` | One descriptor per module; the starter builds the routes under `/admin/project/<name>` and one home in the work slot of the sidebar, after the starter's optional homes and in list order (`projectAdminHomes`, #2070).                                                                                                                                                                         |
| Texts                | `frontend/libs/project/i18n/<lang>/admin.json`                                   | Below the module's name: `name`, `purpose`, `facts.website`, `facts.admin`, `facts.mail`, `facts.data` and every page title. English is required and stands in for a language without a file; a file that exists must be complete.                                                                                                                                                              |
| Tables               | `backend/migrations/<engine>/project/`                                           | Named `project_<name>_*`, created at deploy time whether the module is on or off; no foreign key to a starter table.                                                                                                                                                                                                                                                                            |
| Scheduler, Messenger | classes of the context                                                           | List tasks in `scheduler_tasks`; every task and handler asks `ModuleGate::isActive('project_<name>')` first and returns without effect.                                                                                                                                                                                                                                                         |

`privacy: none` is the build-out's statement that the module stores no personal data and sends nothing to third parties. Use a fragment for any other module. The generated public route exposes only availability. A website page and module mail still need separate extension points.

## Project privacy sections

Run the core migrations and then `app:seed` on forward deployments. Seeding leaves confirmations intact. After old writers have stopped and the new release passes health checks, run `app:modules:clear-obsolete-confirmations` with that release, including when going back. The host deployment does this automatically. The command forgets confirmations for missing fragments and preserves the switch and its timestamp. A module activated without a fragment appears off when it gains one. Review the disclosure in Modules and switch it on again. The old choice alone cannot activate it.

Declare `privacy: fragment` for personal data or an external service. Set `personal_data: true` for personal data. List each provider host name under `provider` without a scheme, port, path or credentials. For a service with `provider: third_party` under `services`, declare a fragment and list the host under the module’s `provider` key. This declaration grants no network access. The Services example below simulates a support request in memory and contacts nobody.

Record each external service or use of personal data on the autoconfigured service class that implements it. For example, use `#[AutoconfigureTag('app.project_service', ['module' => 'project_services', 'provider' => 'support.example.org', 'personal_data' => true])]` from `Symfony\Component\DependencyInjection\Attribute`. Repeat the tag for each host. Omit the host for local processing or the flag for a provider without personal data. Each tag requires a fragment, the exact host if present and a matching personal data declaration when true. The container checks these records independently of the manifest. Review registration coverage in code because the check cannot discover an untagged service.

Write one UTF-8 Markdown file per offered language at `content/project/legal/<locale>/modules/project_<name>.md`. Start with a level two heading and explain the purpose, data, recipients and retention. Keep each file within 256 KiB. Use static Markdown without HTML, section comments or placeholders. The container compiles the files with the module. Rebuild it after a change. A missing or invalid translation stops the build and names the language. Cache warmup renders each translation with the site sanitizer and requires a visible letter or digit. A reference definition alone fails. The module gate also checks saved activations.

Register a service implementing `App\Core\Shared\Application\ProjectRetention` by its class name in `retained_probe`. Its `hasStoredData(string $module): bool` reads only the module’s own storage, including records awaiting erasure. It must work while the module is off or unavailable. Return false for a service that never stores data.

Keep the default off. In **Modules**, the confirmation shows the Markdown in the admin language, falling back to English or the first offered language, and lists the hosts. Activation requires both `confirmed: true` and `confirmPrivacy: true`. Send the displayed `disclosure.version` as `disclosureVersion` with that request. If any translation or provider changes before confirmation, activation returns 422. Reload Modules and review the current disclosure. The public policy and revision preview append the section while the switch is effective or records remain. The renderer supplies the section markers. Leave the text out of the operator revision to avoid duplication. Keep the module installed until its retention duty ends.

## Generated project modules

Run `bin/module-new.sh openinghours ./hours-example` with Bash and jq. The output directory must be new. The name becomes the project namespace. The sample behaviour and its seven translations describe Opening hours. Replace them together for another purpose.

Merge the generated entries into the two project YAML files, admin index and offered language catalogues. Copy the new admin folder and project tests. Regenerate the project permissions and API documents as in the Services example. Rebuild and activate the module under Modules. The [conformance profile](../../bin/build-out-conformance/modules.sh) uses the same generator alongside Services. No example is registered in the starter.

Use `ProjectModuleDescriptor` in the admin index. `ProjectAdminModule` remains a type alias. Keep component imports lazy. The following contributions are optional.

- Set `entry: true` on a static child page to add it below the first page. Detail routes such as `:id` stay out of navigation. The parent permission applies throughout the home. A single link stays a link until the module adds entries.
- For settings, declare both `project.<name>.read` and `project.<name>.write` and the prefix `/api/admin/project/<name>`. Use the read action on the first page. The descriptor's `settings` supplies the translated title, lazy form and `schema`. The manifest's `settings` contains the same field rules. Use `[bool, false]`, `[int, 5, 1, 10]` or `[enum, list, [list, grid]]` for a default, bounds or allowed values. Use literal values without percent signs.
- The generated Settings entry comes last and opens `/admin/project/<name>/settings`. Read and replace the complete record with `ProjectModuleApi.get` and `.put` using the segment `['settings']`. The server generates GET and PUT under the admin prefix and uses the keyed module store. Writing needs a fresh password. Turning the module off keeps its preferences.
- An `attention` loader receives the project API client and returns a count for the first entry. Supply its tone and the translation `project.<name>.attention`. A `dashboardTile` supplies a permission, slot (`overview` or `messages`), order and lazy component. Both contributions follow the switch and their permissions.
- For the generated module, list the same service names in the descriptor and manifest. Each name starts with a lowercase ASCII letter followed by up to 23 lowercase ASCII letters or digits. Names must be unique. The project manifest expands each name in a list to an optional external service operated by the owner (`kind: external`, `provider: own`, `required: false`). The manifest also accepts a [mapping of full service declarations](../module-services.md). If the descriptor lists any names for a mapping, they must match all its keys in order. The registry makes no requests. The [contract spec](../../frontend/apps/admin/src/app/project-contract.spec.ts) compares service names, schemas, public keys and granted actions.
- For a public route, include `/api/project/<name>` in `routes`. Set `public_route` in YAML and `publicRoute` in the descriptor to the name of a boolean setting. GET on that path returns only `{"available":true}` or `{"available":false}` from stored state. Never call a service in a visitor request or disclose its diagnostics (R-42-21). The generated HTTP examples exercise the settings and public routes.

See the [template](../../bin/module-template/index.ts). The server rejects a missing route prefix, a nonboolean public key or missing settings actions. All three operations return 404 while the module is off.

## Admin navigation: the module descriptor (#2070)

The sidebar is built from `AdminModuleDescriptor` (`frontend/libs/core/features/admin-layout/admin-modules.ts`), one per home: `id`, `label`, `icon`, `slot` (`work` or `foot`), `order`, an optional `module` (the home disappears while that module is off) and either `entries` (a home that opens its entries) or `opens` (a link home), never both and never neither: the type is a union and refuses both. An entry names its `title`, `route`, optional `query` (tells entries on one address apart), `permission` (`permissionV4` in the v4 content model), `contentModel`, `module`, `count` and the following two:

- `also`: further addresses that belong to the entry. A page there marks the entry `aria-current` and gives the breadcrumb step (`/content/tags` and `/content/categories` belong to Posts, `?view=segments` to the newsletter Lists). A page that knows more than its address (the editor knows the kind of its item) tells it through `AdminPageLabel.setFacts({ kind })`, which counts like a query parameter; until it has told, the home is current and no entry.
- `settings: true`: the entry is the settings of its module; the navigation orders it last in its home.

`app.routes.spec.ts` ties permission, `permissionV4`, content model and (where the route names one) module of every entry to its route. It deliberately does not tie the module of a query entry on a route that names none (Posts is `blog` on the route `/content` that every kind shares), nor the `also` addresses.

The admin app registers project homes through `PROJECT_ADMIN_HOMES`. The starter and project lists remain separate.

## Example: the module "Services"

The files below are the tree [`bin/build-out-conformance/module-services/`](../../bin/build-out-conformance/module-services); the conformance run copies it into a build-out and runs the starter's suites, the admin build and the starter guard with it. For a first module, in the root of the build-out:

1. **Copy the tree.** `cp -R bin/build-out-conformance/module-services/. .` puts every file at its place. It replaces `backend/config/project/modules.yaml`, `backend/config/project/permissions.yaml`, `frontend/libs/project/admin/index.ts` and `frontend/libs/project/i18n/en/admin.json`: if the build-out already wrote into one of them, copy the entries by hand instead.
2. **Rename.** The name appears as `project_services` (manifest), `Services` (the folder under `backend/src/Project/` and `backend/tests/Project/`, the namespace, the class names), `project.services.` (actions), `/api/admin/project/services` (routes), `services` (descriptor, the folder under `frontend/libs/project/admin/`, the key in every `admin.json`).
3. **Write the generated documents and commit them.** In `backend/`: `php bin/console app:permissions:dump` writes `docs/project/permissions.md` beside the starter's matrix, and `php -d memory_limit=512M bin/console api:openapi:export --output=../docs/project/api/openapi.json --no-debug` writes the build-out's export.
4. **Run the checks.** `PermissionMatrixTest` and `OpenApiTest` read `docs/project/api/openapi.json` only in a build-out, a tree with `.starter.lock`. In a checkout of the starter they compare with the starter's own export, so the example turns them red there.
5. **Deliver and switch on.** The manifest is compiled into the container and the pages into the admin app: build and start the stack again (`make up`; the admin alone: `corepack yarn build:admin` in `frontend/`). The module is then listed under Modules and is off; an administrator switches it on there, and the menu entry appears at once.

```yaml
# backend/config/project/modules.yaml
modules:
  project_services:
    context: Services
    actions: ["project.services.read"]
    routes: ["/api/admin/project/services"]
    privacy: fragment
    personal_data: true
    provider: [support.example.org]
    retained_probe: App\Project\Services\ServiceRetention
```

```yaml
# backend/config/project/permissions.yaml
profiles:
  admin: ["project.services.read"]
  editorial: ["project.services.read"]
```

`backend/src/Project/Services/ServicesController.php` answers `GET /api/admin/project/services` with the rows of the file beside it, `services.json`, reduced to the fields the list publishes. The route attribute carries the action:

```php
#[Route('/api/admin/project/services', name: 'project_services_list', defaults: ['_action' => 'project.services.read'], methods: ['GET'])]
```

API Platform does not know a plain controller, so `ServicesOpenApiFactory.php` beside it adds the operation to the export, the way the starter documents its own controllers (`ModuleOpenApiFactory`). `PermissionMatrixTest` fails for an operation of a module that the export `docs/project/api/openapi.json` does not name, and for a documented one without a matrix row.

The admin part is a descriptor, never a route of your own. This file belongs to the admin's initial bundle: it imports types only, and every page is reached through `loadComponent` (`yarn build:admin` fails otherwise).

```ts
// frontend/libs/project/admin/index.ts
export const PROJECT_ADMIN_MODULES: readonly ProjectAdminModule[] = [
  {
    name: "services",
    icon: "view_list",
    pages: [
      {
        path: "",
        title: "project.services.title",
        layout: "workspace",
        permission: "project.services.read",
        loadComponent: () => import("./services/services-page/services-page").then((m) => m.ServicesPage),
      },
    ],
  },
];
```

A page uses the accepted admin patterns (skill `webdesign`) and calls its endpoints through `ProjectModuleApi` of `@basic/api`, which keeps every request below the module's prefix: `inject(ProjectModuleApi).get<{ items: Service[] }>('services')`. The first page has the path `''`; further pages (`':id'`) follow in the same list.

`frontend/libs/project/i18n/en/admin.json` holds what the Modules page and the menu need, and the page's own texts beside them in the same object:

```json
{
  "services": {
    "name": "Services",
    "title": "Services",
    "purpose": "The services the agency runs, read from one file of the project.",
    "facts": {
      "website": "Nothing.",
      "admin": "The page Services, for every account that may read it.",
      "mail": "No e-mails and no scheduled work.",
      "data": "None: the list is a file of the project."
    }
  }
}
```

Register every writing route below `/api/admin/project/` (except the generated settings route), and every `project_*` table, in `backend/tests/Project/localized-writers.txt`, one per line with a reason such as `POST project/services/entries # names without translations`; `LocalizedWriterRegistryTest` is red for each one that is missing.

Checks: the starter's `ModuleOffContractTest` runs over your manifest (404 while off, no action for any profile, no effect of a task, every operation of the context under the module's prefixes); `PermissionMatrixTest` compares `docs/project/permissions.md`; `frontend/libs/project/admin/index.spec.ts` requires the texts; your own tests belong in `backend/tests/Project/<Context>/` and beside the page (`ServicesModuleTest.php`, `services-page.spec.ts` in the example).
