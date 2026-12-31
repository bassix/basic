# 6. Deploy and operate

## The situation

The site works on a laptop. Alderbrook's owner wants to click through it on a real address, accept it, and then see it live. After that somebody has to keep it running, with backups, health checks and the occasional restore.

## What basic offers

| Piece | What it does |
|---|---|
| `.gitea/workflows/cd.yml` | Deploys every push to `develop` to the Dev environment, once `DEPLOY_ENABLED_DEV` is `true` |
| `bin/deploy.sh` | Sends a committed revision to the host, which builds, backs up, migrates and checks health |
| `/api/health` | Reports `status`, `version`, `commit` and `database`; the deploy fails unless version and commit match |
| A project tag `site-vX.Y.Z` | Marks the accepted revision; tags starting with `v` stay reserved for the starter |
| `.gitea/workflows/production.yml` | Deploys that tag to production after a named person approved it, once `DEPLOY_ENABLED_PROD` is `true` |
| `bin/backup.sh`, `bin/restore.sh` | A backup before every migration, and a restore into an empty, isolated stack |

Reference: [the first deploy to Dev](../build-out-guide.md#the-first-deploy-to-dev), [Dev deployment](../cd.md), [release of a project](../build-out-guide.md#release-of-a-project), [put a build-out into production](../go-live.md), [operations](../operations.md).

## Why we solved it this way

The quick way to get a site onto a server is to copy the working directory there and restart. After that nobody knows what is running, so the deploy sends only a committed revision, the host builds images tagged with that commit, and the health check must report the same commit before the release counts. A failed step restores the previous release. Deployment is off until a repository switches it on, so a fresh build-out cannot deploy into another project's stack by accident. Production needs a person: pushing the tag only announces the release, and somebody on the list of approvers starts the deployment. The restore rehearsal, the proxy and the domain stay in a runbook, because they need the person who owns the server.

## Example

DevOps supplies host, ports and paths; the Product Owner sets the repository variables and enables last. After the next merge into `develop`:

```sh
git rev-parse --short=12 origin/develop
curl --fail 'https://<dev-origin>/api/health'
```

The two commits must be equal. The deploy seeds missing starter data but never loads Alderbrook's content set; the operator loads it once on the host ([a deployed environment](../operations.md#a-deployed-environment-dev-stage)). After acceptance the release gets its tag:

```sh
git tag -a site-v1.0.0 <accepted-main-sha> -m 'Site release 1.0.0'
git push origin refs/tags/site-v1.0.0
```

With the [production target](../cd.md#production-2142) switched on, the approver now opens **Actions > Production > Run workflow**, chooses the tag and types its name.

## Through the factory

Here the factory reaches its boundary. Hosts, runners, network and name resolution belong to the DevOps colleague, and an agent that suspects a problem there sends one message with time and symptom instead of investigating. The acceptance window needs care too: with Dev deployment on, every merge changes the preview, so the team freezes merges while the owner walks the site. The deploy result goes on the merged pull request, with run, backup reference and health commit, so it stays attached to the change it belongs to.

## What we suggest

Set `CI_JOB_IMAGE=true` and `CI_E2E_CONTENT_SET` before the first code package ([CI and its variables](../build-out-guide.md#ci-and-its-variables)), and treat a red Dev deployment as the first thing to fix. Rehearse a restore before go-live: the runbook asks for one, and it is the only proof that a backup works. If an outer TLS proxy serves the site, follow [its set-up](../operations.md#behind-an-outer-tls-proxy) and check canonical links and sign-in through the public address.

Next: [taking starter updates](07-starter-updates.md).
