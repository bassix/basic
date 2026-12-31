# Backend and API

The backend is one Symfony application that is divided into areas, for example Contact, Media or Newsletter. Website and admin area reach it only through its API. This chapter shows how the code is divided and where yours goes. The [architecture reference](../../plan/90-reference/92-architecture.md) has the contracts in full.

## How one area is built

![One area of the backend with four layers. Presentation leads to application, application leads to domain. Infrastructure leads to application and domain. Another area reaches only the application layer, through its published contracts.](../images/description/backend.svg)

Take the contact form. **Presentation** receives the request and checks whether it is allowed. **Application** holds the use case: accept a message, store it, tell the team. **Domain** knows the rules, for example which states a request can have. **Infrastructure** writes to the database and hands the e-mail over.

An area may use another one only through the contracts the other has published. A check on every change enforces this and stops when a dependency is not on the list. You can therefore read one area without knowing the rest.

## The API

- **Description.** Every operation is in [`docs/api/openapi.json`](../api/openapi.json). A test compares the description with the code.
- **Errors.** They have one format, with a text and, for a form, the field that is wrong.
- **Permissions.** Each operation of the admin area names exactly one action, such as `contact.read`. The [permission table](../permissions.md) is generated from the code.
- **Two people at once.** If somebody else saved the same text in the meantime, the API refuses the second save and says so. Nothing is overwritten without notice.

## Work in the background

Whatever takes time does not hold up a visitor. Sending e-mails, planned tasks and the conversion of pictures run in workers of their own. The order for an e-mail is stored together with the record it belongs to, so a crash in between does not lose it.

## Three databases

MariaDB, PostgreSQL and SQLite are supported equally. SQLite is meant for small websites that want one service less. Every change of the tables exists for all three, and the tests run on them. You choose with `DB=mariadb`, `DB=postgres` or `DB=sqlite`.

## Security

The [security rules](../security.md) are written as requirements with tests. Some examples: a session ends when its rights are withdrawn. A change from a foreign website is refused before its content is read. Logs contain no passwords, tokens or message texts. Certain steps, such as deleting for good, ask for the password again.

## Where your code goes

Your code has its own places, and the starter never writes there.

| You want | Place | Guide |
|---|---|---|
| An area of your own with API, tables and tasks | `backend/src/Project/<Area>/`, `backend/config/project/`, `backend/migrations/<engine>/project/` | [Project modules](../extension-points/project-modules.md) |
| To react when something happens | A handler in `backend/src/Project/` | [Domain events](../extension-points/domain-events.md) |
| To change how a service of the starter behaves | A decorator in `backend/src/Project/` | [Service decoration](../extension-points/service-decoration.md) |
| Other settings | `backend/config/project/*.yaml` | [Project configuration](../extension-points/project-configuration.md) |
| Other e-mails | `backend/templates/project/` | [Template overrides](../extension-points/template-overrides.md) |
| An address on the website that the backend must not take | A reserved path | [Reserving backend paths](../extension-points/reserving-backend-paths-for-frontend-routes.md) |

The [overview of the extension points](../extension-points/overview.md) also names what is not available yet.
