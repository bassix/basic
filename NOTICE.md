# Third-party notices

basic's own code and documentation are MIT, copyright (c) 2026 Adam Ibrom; see [LICENSE](LICENSE). Third-party works keep their original licences and copyright notices. MIT does not replace those licences.

## Bundled assets

| Asset | Origin and licence | Redistribution requirement |
|---|---|---|
| Jost font, `frontend/assets/fonts/jost/` | The Jost Project Authors, copyright 2020; SIL OFL 1.1 | Keep the adjacent [OFL.txt](frontend/assets/fonts/jost/OFL.txt), including copyright and reserved-name conditions, with the font. See [fonts](docs/fonts.md) for the pinned upstream and rebuild recipe. |
| JetBrains Mono font | Fontsource package `@fontsource-variable/jetbrains-mono` 5.3.0; SIL OFL 1.1 | Keep the package's copyright and OFL text with the served `/fonts/jetbrains-mono/` files. |
| Web-agency demo photographs, `fixtures/demo/web-agency/media/` | Locally generated synthetic images released as CC0 by the project | Provenance, prompts, model and seeds remain in the sidecars and [media inventory](fixtures/demo/web-agency/media/README.md). These are not stock photographs of real people. |
| Brand marks and banners, `design/` and `frontend/apps/public/public/assets/brand/` | Project artwork under MIT | Keep the project copyright and MIT licence when redistributing substantial portions. No third-party trademark rights are granted. |
| Material Symbols Rounded SVG paths | Google LLC; `@material-symbols/svg-300` 0.48.1, Apache-2.0 | Keep [the attribution](frontend/assets/notices/NOTICE.txt) and [Apache-2.0](frontend/assets/notices/Apache-2.0.txt). Both app builds copy these to `/assets/notices/`. |
| Block illustrations, `frontend/assets/block-samples/*.svg` | Project sample drawings under MIT | Keep the project MIT notice. |
| Sample video, `frontend/assets/block-samples/workshop.mp4` | Project geometric animation under MIT, introduced with the sample drawings in commit `23eacc02d` | Keep the project MIT notice. See the [fixture record](frontend/assets/block-samples/README.md); the silent clip contains only geometric shapes and fades. |
| Visual reference screenshots in `frontend/e2e/visual/__screenshots__/` | Project captures of the starter UI | Keep the project MIT notice and any notices for embedded third-party works. |
| Illustrations in `frontend/apps/public/public/assets/starter/` and pictures of the documentation in `docs/images/` | Project artwork in light and dark variants; [how the illustrations were made](docs/overview.md#the-start-page) | Keep the project MIT notice. |
| `frontend/e2e/fixtures/forest.png`, `frontend/e2e/fixtures/lake.png`, `frontend/e2e/fixtures/sunset.png` and `docs/api/http/fixtures/media.png` | Plain colour gradients and a black square of 8 by 8 pixels, made for the tests of this project; no photograph and no work of somebody else | Keep the project MIT notice. |

## Dependencies and distributions

The authoritative versions are `backend/composer.lock` and `frontend/yarn.lock`. The [dependency inventory](docs/third-party-dependencies.md) lists locked packages across platforms with their licences and attribution. Update and review it when updating dependencies. Do not replace upstream copyright notices with the project copyright.

`bin/check/license-check.sh` checks the inventory against both lockfiles and checks installed Composer and npm dependencies. Its permissive allowlist contains MIT, BSD-2-Clause, BSD-3-Clause, Apache-2.0, ISC, 0BSD, CC0-1.0 and Unlicense. The frontend gate also checks committed font folders and records package-specific exceptions in `frontend/tools/license-lib.mjs`: OFL fonts, permissive Python-2.0, and exact build/test exceptions including MPL-2.0, CC-BY-4.0, BlueOak-1.0.0 and MIT-0. Test/build exceptions do not authorise shipping those packages as application runtime dependencies.

When redistributing source, retain upstream licence and notice files in dependencies you include. When redistributing frontend builds, retain the Angular-generated `3rdpartylicenses.txt`, `/assets/notices/` and the font licence files. When packaging server dependencies or container images, include the upstream copyright, licence and NOTICE texts, and fulfil any source-offer requirements of those components. The project MIT licence does not relicense PHP, database servers, FFmpeg or other GPL/LGPL/image-layer software; their licences are listed in [versions](docs/versions.md). The allowlist is a dependency gate, not a claim that every tool or container layer is MIT.
