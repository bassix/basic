# 5. Permissions and mail

## The situation

Two people at Alderbrook will use the admin area: the owner, and a colleague who writes posts and should see the course list without touching settings or accounts. The studio also wants the confirmation a visitor receives after an enquiry to sound like the studio.

## What basic offers

| Piece | What it does |
|---|---|
| Staff profiles | Administrator, Editorial and Contact service; fixed, and one account can hold several |
| Actions | One per operation, such as `contact.read`; a voter checks account status, action and object |
| `backend/config/project/permissions.yaml` | Gives a project action to one of the three staff profiles |
| `bin/starter-override.sh` | Copies a starter mail template into `backend/templates/project/` and records it in `.starter.lock` |
| `ContactRequestReceived` | A domain event a handler in `backend/src/Project/` can react to |

Reference: [Permissions](../../plan/90-reference/92-architecture.md#permissions) and the generated matrix in [`permissions.md`](../permissions.md); [template overrides](../extension-points/template-overrides.md); [domain events](../extension-points/domain-events.md); [Mail architecture](../../plan/90-reference/92-architecture.md#mail-architecture).

## Why we solved it this way

Most systems offer a role editor where an administrator ticks boxes. We left it out, because with free roles nobody can say what "Editor" means on a given site without opening it, and a starter update that adds an action has no safe answer to which custom roles should get it. With fixed profiles and one action per operation, the matrix is a document that tests compare against the API, and an update never grants a right silently. Mail follows the ownership rule from chapter 1. Nobody edits the starter's templates in place; an override is a copy in a project path, and the lock file remembers which starter version it was copied from.

## Example

The colleague's profile gets the course list:

```yaml
# backend/config/project/permissions.yaml
profiles:
  admin: ["project.courses.read"]
  editorial: ["project.courses.read"]
```

The confirmation mail gets Alderbrook's wording:

```sh
bin/starter-override.sh backend/templates/core/mail/contact/contact-confirmation.en.html.twig
```

The copy keeps its template name, and Twig finds `templates/project` before `templates/core`. A mail leaf contains text and partial calls only; colours and sizes come from the mail tokens of chapter 2. In the Docker development stack every mail lands in the local mail catcher, so nothing leaves the machine.

## Through the factory

This is Alderbrook's first risk package, because it touches who may see what. For such work the issue carries the invariants and the negative cases before anyone codes ("an account with only Contact service gets 403 on the course list"), and the result of each case is recorded before the review. The deep review goes to the other vendor's model, which is the rule for sign-in, mail and data. Here it costs one more round than a normal change and finds that the Editorial profile was given an action the issue never asked for.

## What we suggest

Run `php bin/console app:permissions:dump` in `backend/` after changing actions and commit `docs/project/permissions.md`; `PermissionMatrixTest` compares it. After every starter update run `bin/starter-check.sh --overrides`, which shows what changed in the starter's version of each template Alderbrook overrode. Plan around two limits: further account kinds beyond the fixed profiles are not available yet, and of the domain events only `ContactRequestReceived` exists today.

Next: [deploy and operate](06-deploy-and-operate.md).

## Mail kinds and access

Each module declares its own `mailKinds` with unique filter positions. The outbox returns the existing flat `kinds` list and `kindGroups` keyed by module id for the caller. Delivery uses only `kindGroups` for readers with `mail.outbox.read` and translates each module name and mail type. This list includes historical kinds after a module is switched off. The folder for a template follows the lowercase context name, which can differ from the module id.

Use `statusMail` to opt specific kinds into a staff audience. The permissions `mail.status.read.service` and `mail.status.read.editorial` grant status access only to the listed kinds. A new kind grants no staff access and retains no body by default. Review `retainedMail` separately.
