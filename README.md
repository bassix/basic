# basic

basic is a finished website with an admin area, an API and a database, made as the start of a larger project. It is built with Symfony and API Platform on PHP 8.5, Angular 22 with server-side rendering, MariaDB, PostgreSQL or SQLite, and Docker Compose. You give it your name, your look and your content, and you build what is still missing. The repository also holds the rules, roles and checks with which AI agents develop the project. We call that part the software factory.

It runs on your own server with Docker and needs no cloud service. It counts visits without cookies and without recognising anyone.

![What visitors and your team use, and what carries both: the public website and the admin area share one design system and ask one API. Pages, media and e-mail are always there; blog, comments, contact, newsletter, customers and statistics are modules you choose. The database lies below.](docs/images/description/parts.svg)

## What is inside

| Part | What you can do with it |
|---|---|
| [Public website](docs/description/public-website.md) | Publish pages in up to seven languages. The server sends finished pages, so search engines and slow phones get the text at once. |
| [Admin area](docs/description/admin-area.md) | Write pages, answer contact requests, send newsletters and manage accounts. A handbook in seven languages explains every area. |
| [Modules](docs/description/modules.md) | Switch the blog, contact, newsletter, customer list and statistics on or off, add comments after a preparation, and write modules of your own. |
| [Backend and API](docs/description/backend.md) | Build your own functions on Symfony and API Platform, with permissions, background jobs and three databases to choose from. |
| [Design system](docs/description/design-system.md) | Change colours and typeface in one file. Website, admin area and e-mails follow, in light and dark. |
| [Software factory](docs/description/factory.md) | Let AI agents plan, build and check changes under written rules, or keep only the checks and develop as you are used to. |
| [Operation](docs/description/operation.md) | Start, back up and update the installation with a few commands. |

[The overview](docs/overview.md) suggests where to begin, whether you decide about a project or write its code.

## Three steps to a running site

You need Docker with Compose, Git and GNU Make, and about 8 GB of free memory and 50 GB of free disk space.

```bash
# 1. Get the newest release
git clone https://github.com/bassix/basic.git && cd basic

# 2. Create the settings, build and start everything, load the first content
make setup

# 3. Create the first account for the admin area; the first "php" names the container
make exec ARGS="php php bin/console app:admin:create you@example.com"
```

Step 2 downloads about 1.3 GB the first time and builds everything, so it takes a while. It ends with the addresses and the command of step 3. If memory or disk space is short, it stops at once, says what is missing and names the command that starts anyway. The settings are made for your own computer: every e-mail ends in a local mailbox. For a server follow [going live](docs/go-live.md). Step 3 prints the password once.

Run `make caddy-trust ARGS="--install"` so that your browser accepts the local certificate. On Linux the command prints the two steps you have to run yourself. Then open `https://localhost:10210` for the website and `https://localhost:10210/admin/` for the admin area.

The start page you see first explains the project. A project created with `bin/starter-init.sh` shows its own page instead. More commands and addresses are [below](#commands-and-addresses).

## From the starter to your own project

Many websites need the same groundwork: a contact form that keeps spam out, legal pages, several languages, sign-in, e-mail delivery, media. basic keeps this groundwork in the **starter**, which is this repository. Your project is a **build-out**, a copy with an area of its own for design values, pages, texts, modules and settings.

![Two paths. The starter goes from version 1 to version 2 and version 3. Your project is created from version 1, grows, and later takes over version 3. Version 2 may be skipped. No new version overwrites what you changed in colours, pages and texts.](docs/images/description/project.svg)

The starter and your project never change the same file. That is why a later version arrives with one command, `bin/starter-update.sh vX.Y.Z`, and leaves your own work alone. [Your own project](docs/description/own-project.md) shows what belongs to you, and the [contract](plan/40-starter/41-build-out.md) states it exactly.

## How a change is made

A person decides what gets built. AI agents plan it, build it and check it, and no agent reviews its own work. Tests run for every change, and nothing is merged while one of them fails.

![The way of a change in six steps. The client decides, the product owner plans, the development with AI builds, a change proposal follows, four checks examine it, the merge rule takes in what is approved, and a release comes out every week. It extends the website foundation your project stands on.](docs/images/description/factory.svg)

[The software factory](docs/description/factory.md) follows one change from the wish to the release.

## What basic leaves out

There is no shop, no website builder and no hosting of several clients in one installation. Nothing is installed from the admin area while the site runs: a module of your own is code in your project that you build and deploy. Sign-in has no second factor. An area in which your customers sign in is still being built and not ready for use. The [product scope](plan/90-reference/91-product.md#non-goals) has the full list with the limits of each decision.

The website has no AI features for visitors or editors, and running it needs no account with an AI vendor. AI agents are used only to develop basic.

## Commands and addresses

```bash
make up         # start the stack again later, with the mode stored in .env
make down       # stop it and keep the data
make doctor     # for development: names missing tools and settings
make graphify   # for work with agents: the code graph, after every checkout and pull
```

| Address | Content |
|---|---|
| `https://localhost:10210` | Website via Caddy with local CA (`make caddy-trust ARGS="--install"` once) |
| `https://localhost:10210/admin/` | Admin area; the first account comes from `app:admin:create`, see above |
| `http://127.0.0.1:10225` | smtp4dev web UI, catches every mail of the Docker dev environment |
| `/api/health` | Readiness, deployed `version` and `commit` |

```bash
DB=sqlite make up      # or DB=postgres; default mariadb
make dev               # bind mounts, frontend watch, host ports
make dev-native        # without Docker: symfony serve, ng serve, smtp4dev, worker
make check-fast        # checks of changed files in seconds
make check             # full jobs of the touched areas, as CI
make demo ARGS="--set web-agency"     # demo content with pictures and a blog
```

Running the website needs no Gitea server. It belongs to the software factory, and `make doctor` lists the tools of the factory as `SKIPPED` while `GITEA_URL` in `.env` is empty. Development without Docker needs PHP 8.5 with `pdo_sqlite`, `intl`, `gd`, `sodium`, `imap`, Composer 2, Node 24, `symfony`, `vips`, `ffmpeg`. Ports follow the scheme `1NN00` to `1NN99` per project; basic is number 02 ([`docs/docker.md`](docs/docker.md)).

## Documentation

| You want to | Read |
|---|---|
| Understand what basic contains and how the parts fit | [Overview](docs/overview.md) and the chapters in [`docs/description/`](docs/description/) |
| Run the website day to day | [Operator handbook](docs/handbook/README.md), in seven languages |
| Build your own project, chapter by chapter | [Developer path](docs/developer/README.md) |
| Look up a step from the first setup to updates | [Build-out guide](docs/build-out-guide.md) |
| Extend something | [Extension points](docs/extension-points.md) |
| Develop on this repository | [Development](docs/development.md), [`CONTRIBUTING.md`](CONTRIBUTING.md), [`AGENTS.md`](AGENTS.md), [way of working](plan/00-way-of-working.md), skills in [`.agents/skills/`](.agents/skills/) |
| Read the architecture and design decisions | [Architecture](plan/90-reference/92-architecture.md), [design system](plan/90-reference/93-design-system.md) |
| Operate, check and release | [Operations](docs/operations.md), [CI](docs/ci.md), [release](docs/release.md) |
| Check the security rules or report a weakness | [Security](docs/security.md), [`SECURITY.md`](SECURITY.md) |
| See the state of the customer area, still being built | [Customer account](docs/customer-account.md) |
| See releases and plans | [Plan](plan/README.md), [product scope](plan/90-reference/91-product.md) |
| Watch agents and pipelines | [Control room](mcr/README.md) |

The templates for legal notice, privacy policy and terms are placeholders with your details filled in. They are not legal advice, so have them reviewed before you publish.

## Development and contributions

GitHub holds the released versions, one commit and one tag for each. The maintainers develop on a private server, so this repository shows no work in progress and no history between two releases. Numbers such as `#1234` in the documents and in the changelog refer to the issue tracker on that server. They do not match the issues on GitHub.

Report bugs and ask questions in the [issues](https://github.com/bassix/basic/issues). Report a security problem privately, as [SECURITY.md](SECURITY.md) says. Pull requests are welcome. They are not merged on GitHub but ship with the next release; [CONTRIBUTING.md](CONTRIBUTING.md) explains the way.

## License

MIT, see [`LICENSE`](LICENSE). Third-party works retain their licences; see [NOTICE.md](NOTICE.md). Contributions follow [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities through [SECURITY.md](SECURITY.md).
