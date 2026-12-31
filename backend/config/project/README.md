# config/project

YAML files in this directory are loaded after all starter configuration (`config/packages/`, `config/services.yaml`),
so the build-out can override service definitions and parameters without touching starter files.

Container configuration belongs here, with three data-file exceptions skipped by the Kernel (`Kernel::PROJECT_DATA_FILES`):
`media-keys.yaml` (read by `YamlMediaKeys`), `modules.yaml` (deploy-time availability and defaults of the starter's modules,
and the declaration of the build-out's own modules, `project_<name>`), and `permissions.yaml`
(project-only actions for the fixed profiles, among them the actions of those modules). Modules and permissions are validated when the container builds.
Any new data file needs an entry in that list. See `docs/extension-points.md` for the data shapes.
