# Project

Build-out area of a concrete website: own contexts, extensions and overrides live here.
The content-set loader (`app:fixtures`, `bin/demo.sh`) lives in `App\Core\Fixtures` since #1024; a build-out supplies data under `fixtures/project/`, not code here. A leftover `Demo/` folder of an older starter is not registered and can be deleted. `App\Core\*` never imports `App\Project\*`; `App\Project\*` may use `App\Core\*`.

A module of the build-out (R-42-13) is one folder here, named by the `context` of its entry in `config/project/modules.yaml`;
the contract and a complete example: `docs/extension-points.md`, "Project modules".
