# Project configuration

`backend/src/Kernel.php::configureContainer` imports `backend/config/project/*.yaml` after packages and services, so ordinary Symfony configuration and service definitions (for example `parameters:` in `backend/config/project/services.yaml`) can be supplied there. The Kernel import and `backend/config/services.yaml` guard load order and discovery.
