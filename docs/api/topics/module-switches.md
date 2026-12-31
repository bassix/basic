# Module switches

`GET /api/admin/modules` requires `modules.read`; `PUT /api/admin/modules/{id}` requires
`modules.write`, an allowed Origin, JSON and a fresh password for remembered sessions. Both are
`no-store`. Every switch requires `{active: boolean, confirmed: true}`, and
activating Comments requires `confirmPrivacy: true`. Unknown or unavailable modules return 404.

A refused prerequisite returns 409 RFC 9457 `application/problem+json` with a fixed `code`, without
changing any module state:

| Code                               | Failed prerequisite                                      |
| ---------------------------------- | -------------------------------------------------------- |
| `module_core`                      | The platform module cannot be switched.                  |
| `module_content_model_v4_required` | Activation requires content model v4.                    |
| `module_<id>_required`             | Activate the named module first (Blog for Comments).      |
| `module_active_dependants`         | Switching off requires consent for the listed dependants. |

The `dependants` array lists active direct and indirect module ids. To switch them all off atomically,
repeat the confirmed request with `cascade: true`. Switching the prerequisite back on leaves those choices off.

The Comments module currently requires both content model v4 and Blog; the model is checked first. All modules
use the same refusal mechanism and shared admin dialog. The dialog translates known codes in seven languages.
It shows the generic refusal for active dependants and unrecognised prerequisites and offers no cascade yet.
