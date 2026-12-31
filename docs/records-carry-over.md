# Records of a live site survive a rebuild

v4.0.0 starts with a new, empty database. Pages, posts and media come from the content set of the project. This guide moves everything that visitors and staff entered: enquiries, subscriptions with their consent, accounts, statistics, settings and more. Two commands do it. The first one writes one encrypted file on the old installation, the second one reads it on the new one.

You need a shell on the host with Git, Docker and `jq`, the content set of the project, a maintenance window and disk space for a second copy of the site. Until the site is open again, one command block brings the old site back, see [Go back](#go-back). [Rehearse the move](#rehearse-the-move) before you do it for real; that also tells you how long the window has to be.

## Customer numbers and recovery

For a v3.11 update, use migrations. The commands below are for the v4 rebuild. Existing database customers
travel once, including all people, functions, contact owners, postal defaults and the main contact.
A converted Customer profile keeps its number. If an existing person already represents that account,
the database customer keeps its own number. The other number stays reserved without its former owner.
Resolve collisions using the [directory report](api/customer-administration.md#customer-numbers) before export.

The encrypted file carries the counter, current and retired reservations and corrections for surviving owners.
Import requires a fresh register. A dry run rolls back even the allocations made by insert triggers.
Older files without numbers keep those allocations. An interrupted or repeated import into a populated
target is refused. Rebuild a fresh target before retrying. Never empty the register on a live installation.

A backup restores the database as a whole, including triggers. Keep the latest register, counter and
correction history securely with the recovery material at write freeze. Keep the target offline.
Use the latest live account erasure ledger with `bin/restore.sh --account-ledger` and the other required
ledgers. On a manual restore run `app:account:replay-erasures` with that ledger. A person erasure removes
their function and personal details. A company keeps its number and the oldest remaining person takes over.

Before reopening, compare the restored register with the latest trusted copy by issued value and typed
owner. In a single transaction reserve every later number missing from the snapshot with null origin
and owner. For a surviving owner with a later correction, retire the former assignment first, restore
the latest assignment and its correction history, then advance the counter to the greater of the two
values. Never restore an erased owner or assign a retired value. If the latest copy is unavailable,
the ledgers are incomplete or an owner conflicts, keep writes stopped and recover the missing history.
The restore command replays erasures. It cannot infer numbers issued after the snapshot.

Both queries must return no rows. Also check that the counter has exactly one row with singleton 1 and
that every issued value from the latest copy is still reserved.

```sql
SELECT c.id FROM customer c
LEFT JOIN customer_number n ON n.origin = 'record' AND n.owner_id = c.id
WHERE n.issued IS NULL;

SELECT u.id FROM app_user u
LEFT JOIN customer_number n ON n.origin = 'legacy' AND n.owner_id = u.id
WHERE CONCAT('', u.profiles) LIKE '%"ROLE_CUSTOMER"%' AND n.issued IS NULL;
```

## What moves

| Moves | Comes from the content set | Does not move |
|---|---|---|
| Enquiries with conversation, notes and attachments, also from Trash and Spam | Pages, posts, categories, navigation, media | Sessions and remembered devices: everybody signs in again |
| Newsletter subscribers with every consent event, lists, segments, newsletters and their recipients | | Open invitation and password links: send them again |
| Staff accounts with password, roles and status | | Passwords of the customer accounts of v3, see [Tell your customers](#tell-your-customers) |
| Customers as persons with their address book; whom you invited arrives as invited | | Sign-ups that were never confirmed |
| Comments | | Former addresses of categories and tags |
| Outbox with stored mails, blocked addresses, mail account | | The log files in `var/log`, the security log among them |
| Statistics | | |
| Settings, operator record, active modules, legal texts written in the admin area | | |
| Former addresses of pages, posts and Groups that redirect today | | |
| The three erasure logs | | |

Good to know:

- Settings of the live site win over the settings in the content set. Only the home page comes from the set. The picture for shared links moves if the set contains it.
- The text of pages and posts is content. If a page was edited in the admin area, bring the change into the content set first. For a post, preserve the `teaserCaption` value from each API translation in the corresponding language file header. Leave the private media library caption out. The export prints the number of pages, posts and media, so you can compare.
- The public file name of a medium belongs to the content as well. A name that somebody typed in the admin area survives only when the content set has it as `fileName`, see [Speaking names in public addresses](media.md#speaking-names-in-public-addresses-2596). Every medium gets a new id in the rebuild, and the id is a part of its address. A link from another website straight to a picture or a document stops working.
- Comments and redirects find their page by its address in the same language. If the listing of a post has another name in the content set, the last part of the address decides, as long as only one post has it. The address of today decides first, then the former ones. The output names every address of today and every former one for which the new site has no page and no Group. A comment without a page stays in the admin area.
- A scheduled newsletter arrives as a draft. Schedule it again.
- Each transferred Customer profile without an existing person arrives as a private customer with one person. The person keeps the id of the old account and the customer gets one of its own, so a saved link to the page of a customer in the administration stops working. A file that v3.9 wrote can still be imported.
- A customer whose account was deactivated or in the trash arrives in the trash. A sign-up that was never confirmed stays behind, also from the trash. That person can sign up again.
- A customer whom staff invited arrives with name, address and the date of the invitation. The old link no longer works: send the invitation again. The output counts them. If the person was in the trash, they arrive there.
- Where the module `customer_account` was made available before the move, its accounts move as they are: state, password and dates. These customers sign in with their old password. Their sessions, remembered devices and open links stay behind like all others, so whoever was invited and has not accepted yet needs the invitation again.
- If the address of an account already belonged to a customer, the customer keeps the own name, language and default addresses. A missing default address comes from the account. The import lists what was different in the account, so that you can enter it by hand.
- If that customer is a company, the old account belongs to one of its persons and changes nothing for the company. Its addresses arrive in the address book of the company as if staff had entered them: nobody of the company sees them before you share them, and none becomes a default. If the old account was blocked or in the trash, this person arrives with a deactivated account and cannot register again; reactivate and invite them if they should come back. An account of the customer area that the person already has stays as it is. The import names every such company.
- What stays behind is named with its number. The export lists it, and a loss that you accept stands in its result once more. The import names customers who arrive in the trash because their old account was blocked or because they were in the trash already, and copies for the Sent folder that no longer leave. For settings, operator, modules, lists and the mail account it names the columns in which the live site replaced a value of the seed or the content set.
- Every new installation gets one newsletter list. If it was deleted on the live site, the import removes it again and says so. Other lists and settings that the live site does not have stay as the rebuild wrote them, and the import names them.
- An address that is erased or unsubscribed stays so.
- The statistics keep their numbers. If a path in the file still names a person, the import writes `:token` in that place and adds the numbers that become one.
- The mail account moves too. In a rehearsal keep the workers stopped until a test mail transport is confirmed. Otherwise the copy reads the real mailbox.

## Before the day

1. Update the live site to the last v3 release (v3.9.0 or later).
2. Take these three values from the old `.env` into the `.env` of the new installation: `SECRETS_KEY`, `NEWSLETTER_SECRET`, `APP_SECRET`. On the same host with the same file there is nothing to do. Without them the file does not open, and unsubscribe links in newsletters already sent would stop working.
3. Look at what would move. This changes nothing:

   ```sh
   make exec ARGS="php php bin/console app:records:export --dry-run"
   ```

   You see: a table with the number of rows, a second table for the tables that are not copied row by row, the tables that stay behind, and lines that start with `Before the export:` if something has to be done first.

   Otherwise: follow the text of these lines. Tables of your project are listed by name, see [Tables of a project](#tables-of-a-project).

4. Choose the content set for the new site. You can use a starter set such as `web-agency` without editing its files or changing its receipt. In step 8 load the content with `--no-activity --no-accounts`. This skips sample enquiries, mail, subscribers, campaigns, customers and comments, and leaves room for the original accounts. In step 9 import the records from the old site.
5. Decide how your customers get back in, see [Tell your customers](#tell-your-customers).
6. Only if you change from SQLite or PostgreSQL to MariaDB: MariaDB compares e-mail addresses without case and accents, so `müller@example.org` and `muller@example.org` are one address for it. The import then stops and names both subscribers. A rehearsal on MariaDB shows it while you can still decide on the old site which one stays.

## Move the site

Run all commands on the host in the folder of the installation, and use one shell for all of them. Replace these names in every block:

- For `<set>`, use the folder name under `fixtures/project/` or `fixtures/demo/`, for example `web-agency`.
- `<stack>`: `APP_NAME` from the `.env`.
- `<tag>`: the tag of your project with v4.0.0.
- `<copy>`: the name of the copy that you make in step 4, for example `<stack>-back`. Folder, stack and images get this name. After you went back once, take a new one.

The blocks check these names before they change anything. A value of the `.env` that is also exported in your shell wins over the file and could lead the copy to the folders of the site, so the blocks that build a stack or delete something drop such values first. A block that prints `Nothing was changed` or `Nothing was deleted` met something it did not expect: read the reason, and do not go on with the next block.

1. **Close the site.** Put the outer proxy into maintenance, so that no visitor and no editor writes anything. It stays closed until step 11. Let the proxy pass requests from your own address if it can: you need the admin area in step 10, and earlier if a newsletter has to be paused.
2. **Let the worker finish, then stop it.** Repeat the first command until it shows no `Before the export:` line, apart from losses you accept (a file that is really gone, a table of the project you do not need). Then run the second one:

   ```sh
   make exec ARGS="php php bin/console app:records:export --dry-run"
   bash -e -c '. bin/_docker.sh --mode prod; dc stop worker media-worker'
   ```

3. **Make a backup** and copy it to another machine as described in [Back up, switch and observe](go-live.md#back-up-switch-and-observe):

   ```sh
   bin/backup.sh --container
   ```

   You see: `backup: wrote` with the path of the archive.

4. **Prepare the way back.** You restore the backup once into a second installation of the old release, in the folder `../<copy>`. This proves that the backup is good, and the copy is the old site if you need it again. If you move to a new host, skip this step: the old host is your way back.

   ```sh
   bash -e -c '
     unset APP_NAME IMAGE_TAG IMAGE_REPOSITORY MEDIA_VOLUME_PATH MAIL_VOLUME_PATH SQLITE_PATH DB DOCKER_MODE DOCKER_ENV_FILE DOCKER_LIST_ROOT
     stop() { echo "$1 Nothing was changed." >&2; exit 1; }
     grep -qx "APP_NAME=<stack>" .env || stop "This folder is not the installation <stack>."
     for key in IMAGE_TAG MEDIA_VOLUME_PATH MAIL_VOLUME_PATH; do
       grep -q "^$key=" .env || stop "The .env has no line that begins with $key=, add it as in .env.dist."
     done
     [ ! -e "../<copy>" ] || stop "The folder ../<copy> exists already."
     used=$(docker ps -aq --filter "label=com.docker.compose.project=<copy>")
     used=$used$(docker volume ls -q --filter "label=com.docker.compose.project=<copy>")
     [ -z "$used" ] || stop "Docker has a stack <copy> already."
     git worktree add --detach "../<copy>" HEAD
     mkdir -p "../<copy>/docker-data"
     if [ -e "../<copy>/.env" ] || [ -L "../<copy>/.env" ]; then mv "../<copy>/.env" "../<copy>/.env.$(date +%Y%m%d-%H%M%S)"; fi
     umask 077
     set -C
     sed -e "s|^APP_NAME=.*|APP_NAME=<copy>|" -e "s|^IMAGE_TAG=.*|IMAGE_TAG=<copy>|" \
       -e "s|^MEDIA_VOLUME_PATH=.*|MEDIA_VOLUME_PATH=./docker-data/media|" \
       -e "s|^MAIL_VOLUME_PATH=.*|MAIL_VOLUME_PATH=./docker-data/mail|" .env > "../<copy>/.env"
     docker exec <stack>_php cat "<archive of step 3>" > "../<copy>/docker-data/backup.tar.gz"
     docker exec <stack>_php sh -c "rm -f var/data/<copy>-deletions.jsonl
       php bin/mail-lock.php var/mail --export-deletions var/data/<copy>-deletions.jsonl" > "../<copy>/docker-data/deletions.sha256"
     docker exec <stack>_php cat var/data/<copy>-deletions.jsonl > "../<copy>/docker-data/deletions.jsonl"
     docker exec <stack>_php rm var/data/<copy>-deletions.jsonl
     echo "The copy is prepared."
   '
   ```

   For a site with newsletter subscribers, also copy the closed source's `var/mail/newsletter-erasures.jsonl` privately to `docker-data/newsletter-erasures.jsonl` in the copy. Copy `newsletter-withdrawals.jsonl` beside it when present. Compute the [combined digest](newsletter.md#erasure-ledger-and-restore) on the source. Replace `--newsletter-ledger archive-only` below with `--newsletter-ledger docker-data/newsletter-erasures.jsonl --newsletter-sha256 <first field of the source output>`. Stop if that evidence is unavailable.

   You see: `The copy is prepared.` If no enquiry was ever deleted for good, there is no log of deleted enquiries yet. The block then takes an empty list and says so in one sentence. If you know that some were deleted, the log is lost: find it first.

   ```sh
   bash -e -c '
     unset APP_NAME IMAGE_TAG IMAGE_REPOSITORY MEDIA_VOLUME_PATH MAIL_VOLUME_PATH SQLITE_PATH DB DOCKER_MODE DOCKER_ENV_FILE DOCKER_LIST_ROOT
     stop() { echo "$1 Nothing was changed." >&2; exit 1; }
     cd "../<copy>"
     . bin/_docker.sh --mode prod
     [ "$(env_get APP_NAME)" = "<copy>" ] || stop "This is not the copy."
     [ "$(env_get IMAGE_TAG)" = "<copy>" ] || stop "The copy has no image tag of its own."
     [ "$MEDIA_VOLUME_PATH:$MAIL_VOLUME_PATH" = "$PWD/./docker-data/media:$PWD/./docker-data/mail" ] || stop "The copy uses other folders than its own."
     RESOURCE_GATE_DISABLED=1 make build
     targets=(php)
     case "$DB" in mariadb|postgres) targets+=("$DB") ;; esac
     dc up -d --no-build --wait --wait-timeout 180 "${targets[@]}"
     DOCKER_ENV_FILE="$PWD/.env" bin/restore.sh docker-data/backup.tar.gz --target <copy> \
       --deletion-log docker-data/deletions.jsonl --deletion-sha256 "$(cat docker-data/deletions.sha256)" \
       --newsletter-ledger archive-only --account-ledger archive-only
     dc stop
     touch docker-data/restored
     echo "The copy is ready."
   '
   ```

   You see: `restore: OK into project <copy>` and `The copy is ready.` The two warnings about `archive-only` are right here, because nobody was erased since the backup.

   Otherwise: stop here. The backup or the copy is not good, and without it there is no way back. Nothing on the old site was changed. Solve it, [remove the copy](#remove-the-copy) and repeat this step. If it takes too long, start the workers again (`bash -e -c '. bin/_docker.sh --mode prod; dc start worker media-worker'`) and open the site.

5. **Write the records:**

   ```sh
   make exec ARGS="php php bin/console app:records:export"
   ```

   You see: the tables with the numbers, `Records written`, and below it the path of the file on a line of its own. The command has read the whole file once more before it says so. Keep the output, you need the path and compare the numbers later.

   Only a path below `Records written` is a complete file. If the command was stopped, its file ends in `.part`: export again, step 13 deletes the rest.

   Otherwise: `No file was written.` and above it the reason. Nothing was changed. See [If the export refuses](#if-the-export-refuses).

6. **Start the new release without website and workers.** Only PHP and the database run, so nobody can open the site in this state. The database is still the old one, and nothing touches it yet.

   ```sh
   git fetch origin --tags && git switch --detach "<tag>" && bin/env-check.sh --sync .env
   ```

   Now read the upgrade note of the release and change the values of the `.env` that it names. Then:

   ```sh
   export APP_VERSION="<tag>"
   export APP_COMMIT="$(git rev-parse --short=12 HEAD)"
   bash -e -c '
     unset APP_NAME IMAGE_TAG IMAGE_REPOSITORY MEDIA_VOLUME_PATH MAIL_VOLUME_PATH SQLITE_PATH DB DOCKER_MODE DOCKER_ENV_FILE DOCKER_LIST_ROOT
     stop() { echo "$1 Nothing was changed." >&2; exit 1; }
     grep -qx "APP_NAME=<stack>" .env || stop "This folder is not the installation <stack>."
     [ "$(git rev-parse HEAD)" = "$(git rev-parse "<tag>^{commit}")" ] || stop "The release <tag> is not checked out."
     RESOURCE_GATE_DISABLED=1 make build
     . bin/_docker.sh --mode prod
     docker_bind_volumes
     dc stop caddy nginx node worker media-worker
     targets=(php)
     case "$DB" in mariadb|postgres) targets+=("$DB") ;; esac
     dc up -d --no-build --wait --wait-timeout 180 "${targets[@]}"
   '
   make ps
   ```

   You see: `make ps` lists PHP and the database as healthy, and no worker. On a new host, [copy the file](#a-new-host) now. Do not run `make up` before step 11. It starts the workers.

   Otherwise: [go back](#go-back).

7. **Let the new release read the whole file, before anything is deleted.** It imports the records into an empty scratch database beside the real one and rolls everything back:

   ```sh
   bash -e -c '
     . bin/_docker.sh --mode prod
     scratch() { dc exec -T -e DB=sqlite -e SQLITE_PATH=var/data/carry-over/scratch.sqlite php docker-entrypoint.sh "$@"; }
     address=$(scratch printenv DATABASE_URL)
     case "$address" in sqlite:*/carry-over/scratch.sqlite) ;; *) echo "This is not the scratch database. Nothing was changed." >&2; exit 1 ;; esac
     scratch php bin/console doctrine:migrations:migrate --no-interaction --quiet
     scratch php bin/console app:records:import "<path of step 5>" --dry-run
   '
   docker exec <stack>_php sh -c 'rm -f var/data/carry-over/scratch.sqlite*'
   ```

   You see: the numbers of step 5 in both columns, apart from `module_state` and `module_settings` as in step 9, and `Dry run: everything was rolled back.` The scratch database has no pages, so the output lists every address of today and every former one as one without a page. That is normal here and not in step 9.

   Otherwise: `Nothing was imported.` and above it the reason, see [If the import refuses](#if-the-import-refuses). If you cannot solve it, [go back](#go-back). The old data is untouched.

8. **Rebuild with your content set. This deletes the old database, the media and the stored mails.** The command prints what goes, names the project and waits for you to type its name:

   ```sh
   bash -e -c '
     unset APP_NAME IMAGE_TAG IMAGE_REPOSITORY MEDIA_VOLUME_PATH MAIL_VOLUME_PATH SQLITE_PATH DB DOCKER_MODE DOCKER_ENV_FILE DOCKER_LIST_ROOT
     stop() { echo "$1 Nothing was changed." >&2; exit 1; }
     grep -qx "APP_NAME=<stack>" .env || stop "This folder is not the installation <stack>."
     [ "$(docker exec <stack>_php printenv APP_VERSION)" = "<tag>" ] || stop "The release <tag> does not run, see step 6."
     docker exec <stack>_php test -s "<path of step 5>" || stop "The record file is not there, see step 5."
     [ -e "../<copy>/docker-data/restored" ] || stop "There is no finished copy, see step 4."
     up=$(docker ps --filter "label=com.docker.compose.project=<stack>" --format "{{.Names}}")
     case "$up" in *_nginx*|*_worker*|*_media*worker*) stop "The website or a worker runs, see step 6." ;; esac
     bin/demo.sh --set "<set>" --fresh --environment production --no-activity --no-accounts --force --ask
   '
   ```

   On a new host leave out the line with `restored`: there the old host is your way back.

   Only with PostgreSQL and tables of your project outside the schema `public`: the rebuild empties `public` and nothing else. Drop your schema yourself before this step, or your migrations and the import meet the old tables.

   Compare the project, the database and the folders with your installation before you answer. From here on the way back is the copy of step 4.

   You see: `BACKUP` with the path of one more backup, `Fresh environment ready.` and the result of the content set. The rebuild keeps the volume with the record file and the three erasure logs. Do not create an administrator, the old accounts come back in the next step. Change nothing else in the new installation either: the import replaces only what the rebuild itself wrote, and refuses when it finds more. A row that stands exactly as the rebuild wrote it counts as untouched, also when somebody changed it in between and put it back.

   Otherwise: the message names the step that failed. The record file is still there, so you can repeat this step, or [go back](#go-back). If you come back to this step after step 10, stop the website first: `bash -e -c '. bin/_docker.sh --mode prod; dc stop caddy nginx node'`.

9. **Rehearse the import, then import.** Take the path that step 5 printed:

   ```sh
   make exec ARGS="php php bin/console app:records:import <path of step 5> --dry-run"
   make exec ARGS="php php bin/console app:records:import <path of step 5>"
   ```

   You see: the release and the time of the file, a table with `In the file` and `Written`, the redirects that found their page, the addresses without a page, how many invited customers need a new invitation, and `Records imported.`

   Compare three things. The time belongs to the export of step 5; it is UTC, one or two hours behind the clock in Germany. `In the file` shows the numbers of step 5. `Written` equals `In the file` in every line except `module_state` and `module_settings`, where settings of a module that the new release does not have are left out and named below the table.

   Keep the list of names, if there is one, for the staff who look after the customers. It is personal data: do not put it into a ticket or a chat.

   Otherwise: `Nothing was imported.` and above it the reason. The import is all or nothing, so you can repeat it after the cause is gone. If you read `It is not known whether the records are in.` instead, see [If an import was interrupted](#if-an-import-was-interrupted). See [If the import refuses](#if-the-import-refuses), or [go back](#go-back). If an erasure log could not be replayed, the records are complete; run the printed command before you start a worker.

10. **Start the website and check it,** still closed for the public. Do this only after `Records imported.`:

    ```sh
    bash -e -c '. bin/_docker.sh --mode prod; dc up -d --no-build --wait --wait-timeout 180 node nginx caddy'
    ```

    The maintenance page of the outer proxy would answer you too. Let the proxy pass your own address, or ask the private origin as in [Check the network and the proxy](go-live.md#check-the-network-and-the-proxy).

    - Sign in with an old password. Open an enquiry with an attachment, a subscriber with the consent history and the settings.
    - Open one of the old addresses that redirect.
    - If the site has customers, open `Modules` and switch on `Customer area`. It is a module of its own in v4.0.0 and off in every new installation. Without it customers can neither register nor sign in, and the link in your letter leads nowhere.

    Otherwise: [go back](#go-back), or repair it now. Nobody has used the new site yet.

11. **Start the workers and open the site.** Use the command in [Back up, switch and observe](go-live.md#back-up-switch-and-observe). From here on new records exist only in the new site.
12. **Tell your customers** that they need a new password and send the invitations again, see [below](#tell-your-customers).
13. **Clean up** when the new site is accepted. The record files hold personal data, and so can the scratch database of step 7 if the computer stopped there. This block names the files and deletes them:

    ```sh
    docker exec <stack>_php sh -c 'cd var/data/carry-over && ls -A && rm -f ./*.bxr ./*.bxr.part ./scratch.sqlite*'
    ```

    If you made a copy in step 4, [remove it](#remove-the-copy) too. Then delete the last backups of the old release that your retention rule no longer needs.

    The commands `app:records:export` and `app:records:import` never delete the record file by themselves. The option `--delete-file` of the import does it at once. The path that you give the import may lead through a link: the import resolves it once, prints it as `Record file:`, reads that file and deletes no other one.

## Go back

Until step 11 nobody has used the new site, so nothing is lost when you go back.

**Before the site is open (steps 5 to 10).** Stop the installation and start the copy of step 4. It has the same address and ports. `make down` keeps all volumes, and it frees the network that both need:

```sh
bash -e -c '
  unset APP_NAME IMAGE_TAG IMAGE_REPOSITORY MEDIA_VOLUME_PATH MAIL_VOLUME_PATH SQLITE_PATH DB DOCKER_MODE DOCKER_ENV_FILE DOCKER_LIST_ROOT
  stop() { echo "$1 Nothing was changed." >&2; exit 1; }
  grep -qx "APP_NAME=<stack>" .env || stop "This folder is not the installation <stack>."
  grep -qx "APP_NAME=<copy>" "../<copy>/.env" || stop "There is no copy in ../<copy>."
  [ -e "../<copy>/docker-data/restored" ] || stop "The copy was never finished, see step 4."
  make down
  cd "../<copy>"
  export APP_VERSION="$(git describe --tags --always)"
  . bin/_docker.sh --mode prod
  dc up -d --no-build --wait --wait-timeout 180
' && cd "../<copy>" && unset APP_VERSION APP_COMMIT && make ps
```

You see: all services healthy. Check the site through the proxy with your own address, then end the maintenance. The old site now runs from the folder `../<copy>`, with its workers. Its containers begin with `<copy>`, so correct the jobs of the host that name a container, such as backup and monitoring.

Leave the folder of the failed move where it is, also when you know the reason: the copy is a Git worktree of it and does not work without it. It still holds the old records. When a later attempt is accepted, its containers, its volumes and the files in its `docker-data` have to go as well.

For the next attempt the folder `../<copy>` is the installation. Go into it and start again with step 1. `<stack>` is now the name that was `<copy>` before, and `<copy>` is a new name.

If the outer proxy checks the certificate of Caddy, give it the one of the copy: `make caddy-trust` in the folder `../<copy>` writes it to `docker-data/caddy/root.crt`.

Otherwise: `make ps` names the service. The backup of step 3 is still on the other machine, and [the restore](operations.md#restore-into-an-empty-isolated-stack-p40-e9) brings it into any empty stack.

If you moved to a new host, run `make down` there, start the old one with `RESOURCE_GATE_DISABLED=1 make up` and point the proxy back to it.

**After the site is open (from step 11).** Enquiries, sign-ups, comments and everything the staff did since then exist only in the new site. Repair the new site if you can. If you have to go back, close the site, write down what came in since the opening (the lists in the admin area are sorted by date), then use the block above and enter it by hand. The block keeps the data of the stopped installation. Do not delete it before that is done. Persons who were erased in the new site have to be erased in the old one again.

## Rehearse the move

Do it with a copy, on the same host or another one, and with the same user of the host as on the day. If the media and mail folders lie below the installation (`./docker-data`, the default), step 8 reads them on the host. A user who may not read them gets a refusal before anything is deleted, and it is better to meet it here.

1. Make the copy as in steps 3 and 4, without closing the site and without stopping its workers. Take a name such as `<stack>-try` for `<copy>`. Records that arrive in the meantime are missing in the copy, which does not matter.
2. The live site keeps running beside it, so give the copy ports and a network of its own in `../<copy>/.env`: `NGINX_PORT`, `CADDY_PORT`, `EDGE_SUBNET`, `EDGE_CADDY_ADDR` and `EDGE_NGINX_ADDR`. The comments in the file say what they are.
3. Go into the folder of the copy. From here `<stack>` is the name of the copy in every block, so no block can touch the live site. Start PHP and the database:

   ```sh
   bash -e -c '
     unset APP_NAME IMAGE_TAG IMAGE_REPOSITORY MEDIA_VOLUME_PATH MAIL_VOLUME_PATH SQLITE_PATH DB DOCKER_MODE DOCKER_ENV_FILE DOCKER_LIST_ROOT
     grep -qx "APP_NAME=<stack>" .env || { echo "This folder is not <stack>. Nothing was changed." >&2; exit 1; }
     . bin/_docker.sh --mode prod
     targets=(php)
     case "$DB" in mariadb|postgres) targets+=("$DB") ;; esac
     dc up -d --no-build --wait --wait-timeout 180 "${targets[@]}"
   '
   ```

4. Run steps 5 to 10. In step 8 leave out the line with `restored`, because the live site is untouched. Never start the workers: the mail account moves too, and the copy would read the real mailbox and answer in the name of the site. If the export refuses because mails or jobs wait, accept that here with the printed `--accept=…`.
5. Note how long it took and which former addresses have no page or Group.
6. Go back into the folder of the live site. `<stack>` and `<copy>` are the names of step 1 again. Stop the copy with `(cd "../<copy>" && make down)`, then [remove it](#remove-the-copy). The day itself begins with a fresh one.

## Remove the copy

This deletes the database, the media, the mails and the folder of the copy. Do it after a rehearsal, before you repeat step 4, or when the new site is accepted. If you moved to a new host without step 4, there is no copy, and nothing to do here.

Run it in the folder of the site that stays:

```sh
bash -e -c '
  unset APP_NAME IMAGE_TAG IMAGE_REPOSITORY MEDIA_VOLUME_PATH MAIL_VOLUME_PATH SQLITE_PATH DB DOCKER_MODE DOCKER_ENV_FILE DOCKER_LIST_ROOT
  stop() { echo "$1 Nothing was deleted." >&2; exit 1; }
  grep -qx "APP_NAME=<stack>" .env || stop "This folder is not the installation <stack>."
  up=$(docker ps --filter "label=com.docker.compose.project=<stack>" --format "{{.Names}}")
  case "$up" in *_nginx*) ;; *) stop "The website of <stack> does not run, so the copy may be the only good one." ;; esac
  up=$(docker ps --filter "label=com.docker.compose.project=<copy>" --format "{{.Names}}")
  case "$up" in *_nginx*|*_worker*|*_media*worker*) stop "The website or a worker of <copy> runs." ;; esac
  site=$PWD
  cd "../<copy>"
  . bin/_docker.sh --mode prod
  [ "$(env_get APP_NAME)" = "<copy>" ] || stop "The folder ../<copy> belongs to another stack."
  volumes=()
  for part in media mail; do
    target=$(docker volume inspect --format "{{.Options.device}}" "<copy>_$part" 2> /dev/null) || continue
    [ "$target" = "$PWD/./docker-data/$part" ] || stop "The volume <copy>_$part leads to a folder outside the copy."
    volumes+=(-v "<copy>_$part:/data/$part")
  done
  dc stop
  if [ "${#volumes[@]}" -gt 0 ]; then
    docker run --rm --user root --network none --entrypoint "" "${volumes[@]}" \
      "$(env_get IMAGE_REPOSITORY basic)/php:<copy>" find /data -mindepth 2 -delete
  fi
  bin/docker-down.sh --mode prod --volumes
  cd "$site"
  git worktree remove --force "../<copy>"
  echo "The copy is gone."
'
```

You see: `The copy is gone.` The container empties the media and mail folders, because they belong to its user and not to yours.

Otherwise: each line runs only after the one before it, so the message names the first thing that failed. The site itself was not touched. You can run the block again. If a volume leads to a folder outside the copy, the copy was not made with step 4: find out whose folder it is before you delete anything by hand.

## A new host

The file lies in the data volume of the old host. Copy it between step 6 and step 7, and only over an encrypted connection. Do steps 1 to 3 and 5 on the old host, without step 4, and everything from step 6 on the new one.

1. On the old host, copy the file out of the container into a private folder and print its checksum:

   ```sh
   (umask 077; docker exec <stack>_php cat '<path of step 5>' > ./records.bxr)
   docker exec <stack>_php sha256sum '<path of step 5>'
   ```

2. Move `records.bxr` to the new host, for example with `scp`.
3. On the new host, write it into the container. In this way it belongs to the user of the container and only that user can read it:

   ```sh
   docker exec -i <stack>_php sh -c 'umask 077; mkdir -p var/data/carry-over; cat > var/data/carry-over/records.bxr' < ./records.bxr
   docker exec <stack>_php sha256sum var/data/carry-over/records.bxr
   ```

   You see: the same checksum as on the old host. The path for steps 7 and 9 is `/var/www/html/backend/var/data/carry-over/records.bxr`.

   Otherwise: copy the file again. An import of a damaged copy is refused and changes nothing.

4. Only with SQLite: run `make migrate` once on the new host before step 8. The rebuild wants a database that it can back up, and a new host has none yet.
5. Delete `records.bxr` in both private folders.

The old host stays as it is, with website and workers stopped, until the new site is accepted. Its worker would read the same mailbox as the new one, and both would answer.

The file brings the erasure logs and the private files of enquiries and mails. Private files that your project keeps anywhere else are not in it: copy them yourself, or declare them, see [Tables of a project](#tables-of-a-project). `var/log` stays on the old host, with the security log in it. Keep a copy if your rules ask for one.

## Tell your customers

Customers keep their name, their addresses and their comments. They lose their password, because the customer area of v4.0.0 is a new sign-in. The export prints how many customers there are and how the registration of the site is set. Nobody gets a mail about it from the system, so the message has to come from you.

1. Switch on the module `Customer area` (step 10). Choose how they get back in, in `Customers › Settings › Customer registration`:
   - `Open`: customers register again with the same address and find their addresses there.
   - `Invitation only`: this is the default. Nobody can register without an invitation. Invite the customers from the list, or change the setting to `Open`.
   - `Closed`: nobody can register. Change it if customers should come back.

   Customers whom you had invited before the move stand in the list as invited. Send them the invitation again; they do not get the message below.
2. Send the message after the site is open again. The addresses are in the list `Customers`. Send single mails or use blind copy, so that nobody sees the address of another customer.
3. Keep the message to the account. With an offer in it, it becomes advertising and needs a consent.

Text in English, for the setting `Open`:

> Subject: Please set a new password for your account at [name of the site]
>
> Hello,
>
> our website has been rebuilt. Your account needs a new password. Your name and your addresses are still there.
>
> Please register once at [address of the registration page] with the e-mail address to which we sent this message. You then get a mail with a link. Open it and choose a password.
>
> Your old password no longer works. You do not have to do anything if you no longer need the account.
>
> If you have questions, reply to this mail.
>
> [name of the operator]

Text in German:

> Betreff: Bitte legen Sie ein neues Passwort für Ihr Konto bei [Name der Website] fest
>
> Guten Tag,
>
> wir haben unsere Website neu aufgebaut. Für Ihr Konto brauchen Sie deshalb ein neues Passwort. Ihr Name und Ihre Adressen sind weiterhin gespeichert.
>
> Registrieren Sie sich bitte einmal unter [Adresse der Registrierung], und zwar mit der E-Mail-Adresse, an die diese Nachricht ging. Sie bekommen dann eine E-Mail mit einem Link. Öffnen Sie ihn und wählen Sie ein Passwort.
>
> Das alte Passwort funktioniert nicht mehr. Wenn Sie das Konto nicht mehr brauchen, müssen Sie nichts tun.
>
> Bei Fragen antworten Sie einfach auf diese E-Mail.
>
> [Name des Betreibers]

With `Invitation only`, write instead that an invitation with a link follows in a second mail: "You will get an invitation with a link in a separate mail." / "Sie bekommen in einer weiteren E-Mail eine Einladung mit einem Link."

## If the export refuses

The admin area is closed for you too since step 1. Let the proxy pass your own address if a row below sends you there.

| Text | What to do |
|---|---|
| Mails or jobs still wait | Start the worker with `bash -e -c '. bin/_docker.sh --mode prod; dc start worker'` and let it finish. If a mail can never leave, look at it in the Outbox of the admin area, then accept the loss with the printed `--accept=…`. It arrives as cancelled and is never sent. |
| A newsletter is being sent | Start the worker as above and let it finish, or pause the newsletter in the admin area. |
| Private mail files wait for their deletion | `make exec ARGS="php php bin/console app:mail:drain-erasures"` |
| A deletion of an enquiry has no known outcome | `make exec ARGS="php php bin/console app:contact:reconcile-deletions"` |
| A path of the storage is refused: a link, no file, no folder, another user, a second name, not readable, open to others | See [If a path of the storage is refused](#if-a-path-of-the-storage-is-refused). `--accept=missing-files` does not help here. |
| A backup or a worker holds the mail storage | Wait until the backup is done, or stop the workers as in step 2. The command waits a while by itself before it gives up. |
| Private files are not in the storage | The list names the store and the id of each file. Many of them mean that the volume is not mounted or was restored without its files: repair that first. Single files that are really gone can be accepted with `--accept=missing-files`. Their enquiry or mail moves without the file, and the import names them once more. |
| Tables or columns of the project are not declared | Each one is named with the number of rows that hold a value. See [Tables of a project](#tables-of-a-project), or accept the loss with `--accept=project-tables` or `--accept=project-columns`. |
| A declaration names what this database does not have | A table or a column of a declaration does not exist. Run the migrations of your project, or correct the declaration. |
| A value cannot travel without a change | The type in the declaration does not fit the value, for example `int` for `12.50`, `time` for a time with fractions of a second or `text` for bytes. The message names table, row and column. Take a type that fits, see [Tables of a project](#tables-of-a-project). |
| There is no room for the record file, or its folder cannot be written | Make room in the data volume and export again. The unfinished file is gone. |
| The export stopped at a table and a row, or at another place | The database reported an error there, or the code that reads this table did. The row is counted in the order of the primary key. The same place and the SQLSTATE stand in the security log. The content of the row is never printed. If the connection was lost, export again. |

## If the import refuses

| Text | What to do |
|---|---|
| This installation already holds records | The message names each table and the number of rows. An account was created, or the content set brought invented records: `contact_request`, `newsletter_subscriber` and `newsletter_campaign` come from `activity.json` and `campaigns.json`, `customer` and `customer_registration` from `customers.json`, `post_comment` from a receipt that begins with `demo-`. With `settings`, `operators`, `module_state`, `module_settings`, `mail_account`, `newsletter_list` or `mail_newsletter_hold` somebody changed or added something after the rebuild. With `insights_daily` somebody visited the new site, or the set brought invented visits. A table of your project counts too, see [Tables of a project](#tables-of-a-project). If an earlier import ended without `Records imported.`, for example because the computer stopped, the records can be in already: see [If an import was interrupted](#if-an-import-was-interrupted). Nothing was changed. Keep a copy of any records you need. The option `--no-activity` skips samples on load and cannot remove existing records. Check the cause before you rebuild with both `--no-activity` and `--no-accounts` (step 8) and import again. |
| Written with another SECRETS_KEY, or a host key differs | Take the values over from the old `.env` and run the block with `dc up -d` of step 6 again. A restart alone is not enough, because a container keeps the values it was created with. |
| The record file cannot be read | The path is wrong, or the file belongs to another user. [Copy it](#a-new-host) as described. |
| Damaged or incomplete | Copy the file again and compare the checksum of both copies. The export has read its own file completely, so the damage came later. |
| Format version, a table this release does not know, or different columns | The file comes from a newer or a changed release. Use the export and the import of the releases named in the upgrade note. |
| Two rows have the same `email` | Two subscribers, customers or staff accounts have one address for this database. MariaDB compares without case and accents, so `müller@example.org` and `muller@example.org` are one address for it. SQLite and PostgreSQL keep them apart. The message names both ids. Decide on the old site which one stays and export again; if the old site is stopped, [go back](#go-back) first. |
| Another file with the same name is already in the storage | A private file on this host has other content than the one in the record file. The import does not overwrite it. Move it away and import again. |
| A path of the storage is refused: a link, no file, no folder, another user, a second name, not readable, open to others | See [If a path of the storage is refused](#if-a-path-of-the-storage-is-refused). |
| A private file cannot be opened, or it is no regular file | Something in the storage changed while the command ran. Look at the path and start again. |
| A private file cannot be written, or there is no room for the erasure log | Make room in the volume that the message names and import again. |
| A backup or a worker holds the mail storage | Wait until the backup is done, or stop the workers. The command waits a while by itself before it gives up. |
| It is not known whether the records are in | The database did not confirm the end of the import. See [If an import was interrupted](#if-an-import-was-interrupted). |
| An erasure log does not belong to the record file | The mail volume belongs to another installation. Check the path and the volume before you go on. |
| One id names two records | Two of these have the same id and are not the same person: a staff account, a customer, a person, an account of the customer area, an old customer account, a registration. The erasure log, comments and mails name only the id, so the data of one would reach the other or be erased with it. The import stops at the first such id, and the message names it with both records. Nothing was changed, and a dry run says the same. The application gives no id twice, so somebody changed the database by hand. Correct it on the old site and export again. |
| The records do not fit together | The rows arrived, but together they break a rule of the customers: a private customer without exactly one person, a main person of somebody else or none, a contact detail that names a person of somebody else, a default address from another book, or a row without its owner. The message names the rule and the ids. Nothing was changed, and a dry run says the same. The administration writes no such records, so somebody changed the database by hand, or the import has a fault. Correct the named records on the old site and export again; if they look right there, report it. The ceilings are 50 people and 100 contact details across owners. Several references can name a main person because every old account names its person, and the first one counts. |
| The import stopped at the erasure of persons whom the account log names | The application refuses `account-erasures.jsonl` in the mail folder, because a line is cut or changed. Everything was rolled back. Repair it as described in [A damaged list of erasures](operations.md#a-damaged-list-of-erasures) and import again. |
| The import stopped at a table and a row | The message names the table, the number of the row in the file and the SQLSTATE of the database, for example `23000` for a value that must be unique. The same stands in the security log. Everything was rolled back, and files that the import had written are gone; if one could not be removed, the message names it, and the next import accepts it. If the computer stopped in the middle, the next complete import takes the unfinished files away. Report it with this text; it holds no personal data. If the site has to be open again before there is an answer, [go back](#go-back). |

## If an import was interrupted

All records go in with one commit. If the computer stops before it, nothing is in, and you simply import again.

If you read `It is not known whether the records are in.`, the connection to the database was lost while it finished the import. All records are in, or none, and no private file was removed. Import the same file again. If it goes through, everything is done. If it says `This installation already holds records`, they are all in, and the next paragraph applies.

If it stops after the commit, the records are complete, but enquiries and subscribers that were erased after the export are back until the erasure logs were replayed. You notice it when the next import says `This installation already holds records` with the numbers of the record file. Keep the workers and the website stopped and run these three commands, each as often as you like. Then go on after step 9. The dry run before the import has printed the same list of names and addresses.

```sh
make exec ARGS="php php bin/console app:contact:replay-deletions var/mail/deletions.jsonl"
make exec ARGS="php php bin/console app:newsletter:replay-erasures var/mail/newsletter-erasures.jsonl"
make exec ARGS="php php bin/console app:account:replay-erasures var/mail/account-erasures.jsonl"
```

If the connection to the database was lost during one of these commands, the next one can wait some minutes for a lock that ends by itself. A log that does not exist needs no command. If you are not sure, rebuild (step 8) and import again: the record file stays until you delete it.

## If a path of the storage is refused

Both commands look at the storage before they write anything, `--dry-run` too: mail folder, lock file, the three erasure logs, both stores with every folder and file, `var/data/carry-over` and, for the import, the record file. Every file has to be a real file with one name, every folder a real folder, and all of them belong to the user of the PHP container. The message names the path. Nothing was changed.

| Text | What to do |
|---|---|
| A link lies where a private file or folder belongs | Nothing behind the link was read. Find out who put it there and why, then put the real file or folder in its place. The erasure logs say who was erased, so check such a log before you go on, for the enquiries with `make exec ARGS="php php bin/console app:contact:validate-deletions <path of the log>"`. |
| This is no file, but a private file belongs here | A folder or a pipe has the name of a private file. Look at it, move it away and put the right file there. |
| This private file has a second name (a hard link) | What the site writes into the file or erases from it would reach the other name too, or stay there. If the path has the form `.mail-<id>-…`, a mail worker was interrupted: stop the workers and remove that name, the mail beside it stays. Otherwise look for the other name with `find <folder> -inum <number>`, the number comes from `ls -i <path>`. Often it is a backup made with hard links: copy the file, and put the copy in the place of the path. |
| This belongs to another user | You ran the command as another user than the PHP container, or files were copied as `root`. See [who owns the storage](operations.md#persistent-volume-ownership-and-modes-775). |
| Cannot be read or written, or is open to others | The message names the mode to set: 600 for a file, 700 for a folder. |

## The file and who may use it

- The file holds personal data of everybody who ever wrote to the site. Only somebody with a shell in the PHP container can create or read it. There is no button and no address for it.
- It is encrypted with a key of its own, which is sealed with `SECRETS_KEY`. Without that key nobody can open it. A changed or shortened file is refused.
- The folder is open only to the user of the container. Never put the file into a ticket, a chat or the repository.
- Output and log contain counts, names of tables and stores, ids, addresses of pages and keys of media, lists and settings, never an e-mail address or a text. One list of the import holds names: accounts whose address already belonged to a customer with another name. It goes to the screen only, never into a log.

**What the import trusts.** Only `app:records:export` writes this file, sealed with the key of the operator, and a changed or shortened one is refused. Whoever could write another file holds the key and the database already. So the import takes the rows for the state of one installation, with everything the application guarantees there: every id is a UUID that the program made, a mail record has one owner, a comment of a guest names no account, a hidden address lies in the address book of its person. The import still refuses a file with one id for two records or with customers that do not fit together. These checks protect from a mistake in our own translation, not from a file made by hand.

## Erased stays erased

Persons who were erased before the export are not in the file. The three erasure logs move with it, because an older backup can still be restored. If the new installation already has a log, one log has to be the beginning of the other, and the longer one counts. This is the rule of [the restore](operations.md#restore-into-an-empty-isolated-stack-p40-e9).

A person who was erased after the export is erased again, as long as the log on the mail volume was kept. Customers are removed inside the import, with their addresses, their account and with their name on comments, and the output counts them. Of a company only the erased person goes; the company stays. Their mails, enquiries, subscribers and staff follow when the logs are replayed right after the import.

Somebody who was staff and customer in one account becomes two in the move: the staff account keeps the id, the customer gets one of their own. From then on nothing links the two. If the staff account is deleted later, the customer stays, also when the log is replayed after a restore. To erase the person, delete both.

What the move brings of an old customer account, and how a deletion reaches it. Every customer has two ids: one of the customer who buys, and one of the person. Each line holds for an account that becomes a new private customer and for one whose address already belonged to a person: the old account then goes to that person, and a line in the log about either of the two counts for both. If the person belongs to a company, only the person goes and the company stays. If the log names the customer, all its persons go.

| Of the old account | In the move | Erased after the export, with the log | Deleted on the new installation |
|---|---|---|---|
| Name, address, language (`customer_person`) | A new person keeps the id of the account, a known one the own id and data | Removed inside the import | Goes |
| The customer (`customer`) | A new one gets an id of its own, a known one keeps it | A private customer is removed inside the import; a company stays, with the next person as the main one | A private customer goes; a company stays |
| Contact details (`customer_contact`) | An old account has none. Those of a known person come along | Removed inside the import, those of the company stay | Go, those of the company stay |
| Address book (`customer_address`) | Under the id of the customer. In the book of a company nobody of the company sees these addresses before staff share them | Removed inside the import, also from the book of a company | Goes with a private customer. In the book of a company nothing says whose an address is: look for the name there, as the dialog of the deletion says |
| Account of the customer area, also an invited one (`customer_account`) | Under the id of the person | Removed inside the import | Goes with the person |
| Comments (`post_comment`) | Under the id of the person | The text stays, name and id are removed inside the import | The text stays, name and id go |
| Mails that name the account (`mail_intent`), with delivery reports, copies and the stored file | Under the id of the person | Emptied by the replay after the import, file and reports too | Emptied with the person |
| Mails about a password, which name nobody; only a private link leads to them (`reset_mail_record`) | The link comes under the id of the person | Emptied by the replay, the link goes | Emptied with the person, the link goes |
| Blocked addresses (`mail_suppression`) | As they are | The block stays without the address, unless somebody else has it | The same |
| Sessions, devices, open links, password requests, registrations | Do not move | Nothing is there | Nothing is there |
| Subscriptions and enquiries with the same address | No link to an account | Have their own deletion and their own log | Have their own deletion and their own log |

`RecordsCarryOverErasureTest` runs these cases and then looks for the person in every column of every table and in the mail files. A new table in the record file or a new column for an owner fails there until somebody has said how a deletion reaches it.

One thing has no customer: a sign-up that was never confirmed stays behind, but its mails come along. A line in the log still empties them. Otherwise they go by the limits of the outbox like every mail without an owner, the content after 90 days and the address after 365.

## Tables of a project

The starter does not know the tables of a build-out (`migrations/*/project`). Declare them like our modules do: a class that implements `App\Core\Shared\Application\Records\CarriedRecords` is found by itself.

```php
final readonly class CarriedBookings implements CarriedRecords
{
    public function tables(): array
    {
        return [
            new RecordTable('Bookings', 'project_booking', 'id name email seats:int paid:bool created_at:time extra:json'),
        ];
    }
}
```

The columns are an allow list with these types:

| Type | For |
|---|---|
| `text` (default), `single` | Text in UTF-8, and everything that has no type of its own: a date, an amount such as `12.50`, a time with fractions of a second or with a time zone. |
| `int`, `bool` | Whole numbers and yes or no. |
| `time` | Date and time in whole seconds without a time zone, as `2031-03-01 10:00:00`. |
| `json` | JSON; the text stays as the database holds it. |
| `binary` | Bytes that are no text, for example the UUID types of Doctrine and Symfony on MariaDB and SQLite. In `source` they are the raw bytes, in `adapt` Base64, with `text:` before it if the database holds the bytes as text. SQLite can hold both in one column, so a `source` there selects `typeof(id) AS "id:class"` as well. |

The column itself can have another type than its declaration, for example `bool` for a flag in a text or number column that holds `1` and `0`. A value that would not be the same afterwards is refused with table, row and column, in the dry run as well: `true` in a text column declared as `bool`, `12.00` as `int`.

Columns that you added to a table of the starter do not travel. The export names each one with its table and the number of values, and stops. Move these values with your own means, or accept the loss with `--accept=project-columns`. Data that has to travel belongs into a table of your own.

A column of your own table that the declaration misses is named and stops the export in the same way. To leave it behind on purpose, name it in `leaves` with the reason: the export prints the number of values and the reason, and goes on.

A column that is empty, or that has its plain default in every row, loses nothing and is not named, and a generated column is computed again. An empty field beside a default is a value too, because a new row would get the default. Next to a default that is no plain number and no text in quotes, for example the current time or `false`, every row counts.

The list is part of the file format. If you add a column after the live site has written its file, name it in `since` with the value for the older rows: `since: ['paid' => false]`. If you leave out rows with `source`, say why in `differs`; the export prints both numbers. If a column of text is unique, write `single` as its type, for example `email:single`: then two values that MariaDB takes for one are refused with both ids.

If one of your rows becomes rows of several tables in a later version, declare the tables as the database has them and translate the old rows with `earlier`: it gets a row of the file and returns a list of `[table, row]` in the order they are written, or `null` for a row that is not older. The starter does this for the customers of v3.9, which were one row each and are a customer with a person now (`CarriedCustomers`).

A table has to be empty in the new installation, unless `replaces` names the columns by which an existing row gives way. Even then only rows give way that `app:seed` or a content set wrote; each of them has a receipt in `fixture_load`. Write such rows of your own with a `Seeder`, not in a migration, or the import takes them for records and refuses. That holds for a table without a declaration as well: rows that `app:seed` or a content set wrote are no obstacle, every other row stops the import.

The table can have any name. If it lies outside the schema of the connection (PostgreSQL), write `schema.table`; both commands name it like that too. A view holds no rows of its own and needs no declaration. The numbers of a generated column of type `int` go on after the last row of the file. On PostgreSQL the sequence has to belong to the column (`IDENTITY`, `SERIAL`), stand in its default or have the name `<table>_<column>_seq`, as Doctrine gives it. Several tables can share one sequence. A sequence that is further already stays where it is.

`adapt` changes a row on its way in, for example when it names a page or a medium: `$references->get(RecordReferences::PAGE, $id)` and `get(RecordReferences::MEDIA, $id)` give the new id. A row that brings or names a customer, a person or an account enters the id with `$references->owners->enter(IdKind::Person, $id)`, so that a file with one id for two records is refused. Who an old customer account is today says `$references->personOf($id)`, once all rows are in (`JoinsRecords`). Obstacles, erasure logs and private files have interfaces of their own in the same namespace. Private files travel only from a store that implements `RecordFiles`.

The test `RecordsCarryOverTest::testEveryTableAndEveryColumnIsClassified` fails when a table or a column is missing. Extend it in your project or write your own round trip.
