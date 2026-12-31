# Module services

A module can depend on a program outside PHP. Declare what it needs in the module entry. Supply addresses and credentials separately for each installation. The registry describes configuration only. It makes no requests, grants no permissions and never starts a service.

## Declare a service

This example adds a service to a starter module in `backend/config/project/modules.yaml`.

```yaml
modules:
    newsletter:
        services:
            archive:
                kind: external
                provider: own
                required: false
                health: /health
                ready: /ready
                timeout: 5
                links: [web, docs]
```

A starter entry in `backend/config/modules.yaml` or a project's own module can also declare a service shipped with the module. For example, under `services` use the following entry.

```yaml
render:
    kind: brought
    provider: own
    group: reports
    port: 8080
    egress: false
```

Run `bin/console debug:container --parameter=app.modules` in the deployment environment after rebuilding the container. Check the owning module and the normalized declaration. The test kernel pins starter entries to starter defaults after validating the project file.

| Field | Contract |
| --- | --- |
| Service name and optional group | A lowercase ASCII letter followed by up to 23 lowercase ASCII letters or digits. A name is unique within its module. A group identifies services deployed together. |
| `kind` | Required. Use `brought` for a service delivered with the module or `external` for a separately operated service. A project may only append external services to a starter entry. |
| `provider` | Required. Use `own` for operator control or `third_party` for another provider. A starter module with `third_party` needs a privacy declaration. A project module with `third_party` must declare `privacy: fragment` and list the host under the module’s `provider` key. Check that the disclosure covers the actual transfer before use. |
| `required` | Boolean, true by default. False means the module can operate without this service. |
| `health`, `ready` | Paths for liveness and readiness, defaulting to `/health` and `/ready`. Start with a slash. Use letters, digits, underscores or hyphens in each segment. A trailing slash is allowed. Maximum 255 bytes. |
| `timeout` | An integer from 1 through 120 seconds per call, default 5. |
| `links` | A list of distinct link names from `web`, `api`, `docs`. Empty by default. |
| `port`, `egress` | Internal listening port from 1 through 65535 (required for a brought service) and a boolean indicating outbound network need, false by default. Neither creates network access. |

## Supply addresses

Use the uppercase prefix `PROJECT_<MODULE>_<SERVICE>` for every declaration in `backend/config/project/modules.yaml`, including additions to starter modules. Use the full manifest id for `<MODULE>` so that `project_reports` stays distinct from `reports`. Starter declarations in `backend/config/modules.yaml` keep `APP_SERVICE_<MODULE>_<SERVICE>`.

- An external service reads `<PREFIX>_URL`. The example above needs `PROJECT_NEWSLETTER_ARCHIVE_URL`.
- A brought service uses `http://<module>-<service>:<port>` with underscores converted to hyphens. It has no URL key.
- Both use `<PREFIX>_LINK_<NAME>` for each declared link. The example uses `PROJECT_NEWSLETTER_ARCHIVE_LINK_WEB` and `PROJECT_NEWSLETTER_ARCHIVE_LINK_DOCS`.

Supply these keys in the backend process environment. Delivery of project keys to PHP and the worker through `.env.project` belongs to SV2. Put only trusted operator destinations here. Use HTTPS across trust boundaries. HTTP is for a protected internal network. Supply an absolute HTTP or HTTPS URL with a host, at most 2048 bytes, without credentials, backslashes, query or fragment.

`ModuleServiceRegistry::all()` includes declarations even for inactive modules. Only active modules may have their services listed, called or checked. Empty or absent values mean **not set up**. Malformed values are **configuration errors**. Inspect `missing` and `invalid` for key names. Only a complete valid set makes `configured` true. This says nothing about reachability or permission to call. Check module activation and authorization separately.

## Health and readiness contract

An unauthenticated GET on the health path returns HTTP 200 and JSON with `status`, boolean `ready` and `version`. It may include one `reason` and an integer `value`. Never redirect, perform work, load a model or return paths, secrets or diagnostic text.

| State | Allowed reason codes |
| --- | --- |
| `ok` | `queued` (number of waiting jobs) |
| `standby` | `unloaded`, `loading`, `busy` (optional minutes until free), `memory`, `maintenance`, `other` (unknown code) |
| `down` | `model_missing`, `timeout`, `refused`, `dns`, `tls`, `status` (HTTP status), `auth` (authenticated readiness only), `invalid` |

The backend determines transport, HTTP, authentication and validation failures. It maps unknown codes to `other` and discards all response content beyond the allowed code and number.

## Credentials, rotation and recovery

Issue one secret per project, environment and service. Grant only the operations the module needs. Keep management rights separate. Use `<PREFIX>_TOKEN` for both kinds, for example `PROJECT_NEWSLETTER_ARCHIVE_TOKEN`. The address registry never reads the token. Send it as `Authorization: Bearer` over a private network, VPN or TLS. Never put it in a link, log, manifest or health reply. Only the [admin response for declared services](security.md#secrets-and-logs) may disclose it to administrators.

On suspected disclosure or loss of admin access, issue a replacement, install it on the service and callers, reload workers, verify a permitted call and revoke the old credential. Confirm the old one fails. Revoke compromised access immediately. Record the time and key name only.

Inventory persistent volumes and provider exports separately from the starter database. Back up state consistently with the application, encrypt it and restrict access. Keep recovery credentials separately. Restore in isolation, replay required erasures, provision fresh credentials, verify readiness and check a sample record before enabling traffic. Document an explicit rebuild procedure for disposable services.
