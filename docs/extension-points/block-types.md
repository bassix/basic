# Block types

A page is an ordered list of blocks from a closed catalog (plan 32). The starter ships seven types: `text`, `image`, `gallery` (2 to 24 library images, each with alt text and caption per language), `textImage`, `quote`, `cta` and `embed`; a build-out adds its own types, for example a hero, a tile grid, feature cards, chips or download cards. The starter ships one working example, `x-demo` (`backend/src/Project/Content/DemoBlock.php`, `frontend/libs/project/blocks/demo-block/demo-block.ts`, registered in `frontend/libs/project/blocks/index.ts`, shown in the style guide under Page blocks); copy it for the first project type and delete it when the project has its own. Editors fill the texts in the admin; they never choose layout or styling, and a type has no free HTML, CSS or nesting.

Backend: a class in `backend/src/Project/` that implements `App\Core\Content\Application\Blocks\BlockType` (extend `AbstractBlockType`) is tagged `app.block_type` automatically. The name must be `x-<name>` (the container refuses a core name, a duplicate or any other name). `fields()` is the typed schema; a field is shared by all languages or translated per language:

| Field      | Value                                                                                                                                                                                                                                           | Limit                                                                |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `plain`    | one line of text, shown escaped                                                                                                                                                                                                                 | `max` characters, no control characters                              |
| `markdown` | Markdown, rendered and sanitised by the blog pipeline (R-95-71)                                                                                                                                                                                 | `max` characters (default 20,000)                                    |
| `link`     | `/path` or `https://`, nothing else (R-32-61)                                                                                                                                                                                                   | 2,048 characters                                                     |
| `media`    | the id of a public, ready image                                                                                                                                                                                                                 | checked on write and again on read                                   |
| `embed`    | the player address of a video of an allowlisted provider: `https://www.youtube-nocookie.com/embed/<id>` or `https://player.vimeo.com/video/<number>`, nothing else (`BlockEmbed`); refused on write with `invalid_embed`, dropped again on read | 200 characters                                                       |
| `document` | the key of a released document of the media library                                                                                                                                                                                             | checked on write and again on read                                   |
| `page`     | the id of a managed Page of the Pages structure (a Group has no id here); the public value is `{ href, title }` in the language of the visitor, `null` while the Page is not public in it                                                       | checked on write (an unknown id is `invalid_page`), resolved on read |
| `choice`   | one value of a closed list (the first is the default); a field named `variant` is delivered as `block.variant`                                                                                                                                  | the list                                                             |
| `items`    | a bounded list of flat records of the kinds above (no nesting), shared or per language as a whole                                                                                                                                               | `max` records                                                        |

```php
namespace App\Project\Content;

use App\Core\Content\Application\Blocks\AbstractBlockType;
use App\Core\Content\Domain\BlockField;

final class HeroBlock extends AbstractBlockType
{
    public function name(): string
    {
        return 'x-hero';
    }

    public function fields(): array
    {
        return [
            BlockField::plain('heading', 80, translated: true, required: true),
            BlockField::markdown('lead', 300),
            BlockField::media('image'),
            BlockField::link('href'),
            BlockField::plain('label', 40, translated: true),
            BlockField::choice('variant', ['light', 'dark']),
        ];
    }
}
```

Use `BlockField::link('source', external: true)` for HTTPS-only destinations (including an uppercase scheme). The default still accepts site paths and HTTPS. Empty optional links stay empty; add `required: true` when a destination is mandatory. The constraint is included as `external: true` in the admin block-type catalog, so the editor validates and explains it. Admin writes and content-set loads enforce the same field rule; the global link sanitizers remain unchanged.

`BlockField::width()` offers a type the shared choice `width` (`normal`, `wide`), like the core types `text`, `gallery` and `textImage`: a wide block sits in the wide content column of a managed page. A frame the type declares in its registration wins over it. The field is optional and `normal` is never stored, so adding it needs no new schema version and marks no published page as changed.

The server validates every write against this schema and answers 422 with the path and a code (`unknown_type`, `unknown_field`, `required`, `too_long`, `too_many`, `invalid_link`, `invalid_media`, `invalid`). Unknown types are refused, never stored or rendered raw. A block is public in a language only when its required values exist there. Public output is a positive allowlist: exactly the declared fields, Markdown as `{html}`, media as renditions, links re-checked. When a schema changes, raise `version()` and convert old data in `upgrade($from, $data)`; a stored block of a type that is no longer registered, or of a newer version, is kept untouched and never dropped by a save.

Frontend: one standalone component per type with a `block` input, registered lazily through `loadComponent` in `frontend/libs/project/blocks/index.ts`, including blocks above the fold. Keep the component import inside the loader, as in the primary example below. Read `block.fields` with `blockText`, `blockHtml`, `blockImage` and `blockPage` (the `{ href, title }` of a `page` field, `null` while the Page is not public), take every link through `blockHref`, render Markdown only through `bx-rich-text` and use design-system parts and tokens; no inline style, no `[innerHTML]`, no animation of its own (see Continuous motion).

```ts
import { type EnvironmentProviders } from "@angular/core";
import { type BlockRegistration, provideBlockComponents } from "@basic/components";

const blocks: Record<string, BlockRegistration> = {
  "x-hero": {
    loadComponent: () => import("./hero-block").then((m) => m.HeroBlock),
    labelKey: "project.blocks.hero.label",
    descriptionKey: "project.blocks.hero.description",
  },
};

export const projectBlockProviders: EnvironmentProviders[] = [provideBlockComponents(blocks)];
```

`BlockRegistration` is exported from `@basic/components`: an object with `loadComponent: () => Promise<Type<BlockComponent>>`, that loader function directly, or an eager `Type<BlockComponent>`. As an alternative, an eager registration still works: import `HeroBlock` at the top of the file and pass `{ 'x-hero': HeroBlock }` to `provideBlockComponents`. Names must still start with `x-`; a core type cannot be replaced, and an optional frame must be registered in the same call as its component.

An object registration may declare `labelKey` and the optional `descriptionKey` in the project's admin catalogue (`libs/project/i18n/<lang>/admin.json`, below `project.` at runtime). Menus and content summaries use the label; without a translated label they show the type id. Loading metadata never loads the renderer. The public catalogue (`pages.json`) is loaded lazily inside admin previews for the previewed language, independently of the admin language and its texts. Contents and Pages share the preview: Contents requires `content.write`, Pages requires `page.write`, and the shared endpoint requires `content.read` plus either write permission.

The renderer loads only types used by its blocks, in parallel. A managed page loads the lazy components of its blocks before it shows, so the head and the blocks appear together. A successful loader runs once per type and registry; concurrent renderers share its promise and subsequent renderers reuse the component. SSR waits through Angular `PendingTasks`, so the response already contains the complete block HTML, even above the fold. In the browser the first pass waits for all required components before claiming its ordered server views; pending tasks delay hydration cleanup so those DOM nodes are reused without empty sections or a layout shift. Later input changes keep existing blocks visible, with `bx-skeleton` for each loading type and `bx-error-state` for a failed type. A loader that throws or rejects logs once; its type is omitted in SSR and the first hydration pass, and the same renderer never requests it again, even across editor changes. A new renderer can retry. Unknown types still render nothing and warn once.

`frontend/angular.json` and its bundle budgets belong to the starter; a build-out cannot raise them. Lazy registration keeps project block code out of the public initial chunk and is the extension point for keeping `ng build public` within that budget. A build-out can run `yarn check:public-initial` in `frontend/` to see which of its blocks still sit in the initial chunk; this opt-in check writes its build and stats to `dist/public-initial/`. It does not run automatically during ordinary builds. The website warns at 860 kB and fails above 955 kB. The starter includes `text` and `image` in the initial bundle. The server records the lazy types it rendered so the browser can load them before hydration.

After `app:content:upgrade --commit` (see the upgrade runbook in `docs/operations.md`) every migrated page is a list of core `text` blocks; a project block type is added to a migrated page in the editor beside them, it never replaces the migrated text, and a build-out frontend that rendered `bodyHtml` keeps working during the compatibility window because the API serves `bodyHtml` next to `blocks` through v2.3.x (removal no earlier than v3.0.0, announced one release ahead, #936). The component registry above is all a build-out needs to render its own types; the upgrade never creates a project type.

Blocks are written with the content of a page (`blocks` in the body of `PUT /api/admin/blog/posts/{id}` and in `content` of the pages API; omitted means unchanged, a list replaces the set) and read in the same shape, with `unavailable: true` on a block this code cannot handle. Tests of a type live in `backend/tests/Project/**` and `frontend/libs/project/**`. The block editor of the content editor (`bx-block-editor`, #1341) generates the form of every registered type from `GET /api/admin/block-types`: `plain` as a line input, `markdown` as a text area, `link` as a URL input that checks the link rule while typing, `media` and `document` with the media picker, `embed` as a URL input that checks the allowlist while typing, `page` as a select of the Pages that have a place in the structure, `choice` as a select and `items` as a bounded list of records. A project type needs no editor code; its field labels fall back to the field name, or use the Transloco keys `admin.blocks.types.<type>`, `admin.blocks.field.<field>`, `admin.blocks.option.<value>` and, where a value needs another name in one field, `admin.blocks.fieldOption.<field>.<value>`. The embed block renders a sandboxed frame (`allow-scripts allow-same-origin allow-presentation`, `referrerpolicy="strict-origin-when-cross-origin"` because YouTube refuses playback without a referrer, lazy); the site must list the provider origins `https://www.youtube-nocookie.com` and `https://player.vimeo.com` in `CSP_FRAME_SRC` (`.env.dist`), until then (the default is empty, `frame-src 'none'`) every embed stays blocked and shows an empty frame with a link to the video below it, so the operator has to list both origins before a video plays; a build-out that needs another provider asks for a decision, it does not extend the allowlist on its own. The core types are listed in the style guide (Components > Data > Page blocks); the style guide entry of a project type (R-93-23) is not part of it yet.
