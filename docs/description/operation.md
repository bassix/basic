# Operation

basic runs on one server with Docker. This chapter names the services, shows where the data is and how a new version gets there. The exact steps are in [operations](../operations.md).

## What runs on the server

![The browser reaches Caddy, the encrypted entrance, and then nginx. nginx delivers the admin area and passes the rest to Node, which renders the website, or to PHP, which is the API and hands out the pictures. Node asks PHP for its data. In the background one worker sends e-mails and runs planned tasks, another converts pictures. PHP and the workers use the database.](../images/description/stack.svg)

E-mails leave through the mail account you enter in the admin area. During development they end in a local mailbox instead, so no test reaches a real person.

If your server already has an entrance for encrypted connections, basic can stand [behind it](../operations.md#behind-an-outer-tls-proxy).

## Starting

| Command | What it does |
|---|---|
| `make doctor` | Says which tools are missing |
| `make setup` | Prepares your own computer: configuration, secrets, images, start, database |
| `make up` | Starts everything in the mode of the configuration |
| `make dev` | Starts the development mode, in which changes show at once |
| `make dev-native` | The same without Docker |
| `make down` | Stops everything and keeps the data |

[Docker](../docker.md) describes the modes and how to choose a database.

## Data and backup

Your data is in three places: the database, the media folder and the files of sent e-mails. `bin/backup.sh` puts all three into one archive and then checks it. The archive is made while the website keeps running.

A backup also runs before every change of the tables. If it fails, the update stops. The archives stay on the same server at first. Copy them to another place yourself, because the starter does not do that yet. [Restoring](../operations.md#restore-into-an-empty-isolated-stack-p40-e9) is described step by step and is worth trying once before you need it.

## A new version of your website

Once you allow it, each accepted change goes to a development address by itself. The deployment builds the services on that server, makes a backup, changes the tables and switches over. Then it asks the new version for its number. If the answer is wrong or missing, the previous version comes back.

Version 4.0.0 is different: it creates the database anew. A site that is already live first writes its enquiries, subscribers, accounts and settings into a file and reads them back afterwards. [Records of a live site survive a rebuild](../records-carry-over.md) has the steps.

[Deployment](../cd.md) covers the development and the test environment. The step to the public website is done by a person who follows the [runbook for going live](../go-live.md). It also settles what has to be ready before the first visitor: domain, e-mail, legal texts, backup and monitoring.

## Watching it

`/api/health` answers whether the database and the queue of waiting tasks are well, and which version runs. The admin area shows failed e-mails and the state of the system on its dashboard. Logs go to the usual output of the containers and contain no personal texts. An alarm by e-mail or phone is not part of basic, so use the monitoring you already have.

## Data protection

Everything stays on your server. The [checklist for data protection](../privacy-operations.md) covers questions from people about their data, erasure and how long each kind is kept. It is written for the person responsible and is not legal advice.
