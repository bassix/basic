# Supervisor: set up on a new machine

Goal: from an empty machine with Docker to a supervisor that watches the cycle and reports. You need no programming knowledge; copy each command. What the supervisor watches and how to read it: [runbook, "Supervisor of the cycle"](../runbooks/agent-operations.md#supervisor-of-the-cycle-1885). Commands are typed in a terminal, in the folder of the repository.

## 1. What you need

- A machine with Docker running (`docker info` prints a server section without an error) and a checkout of this repository.
- A Gitea account that can **only read**, with a token (step 3). Never use the token of a person or of a developer bot.
- Optional, for messages to a phone: a Nextcloud with the Talk app and shell access to it (step 7).

## 2. Create the environment file

```sh
make setup
```

This creates `.env` from `.env.dist` (it is ignored by Git and never leaves the machine). Open `.env` in a text editor. The block `Supervisor` holds the keys of this guide; the Gitea address and the repository (`GITEA_URL`, `GITEA_OWNER`, `GITEA_REPO`) are the ones of the repository already.

## 3. A token that can only read

1. In Gitea open your profile, Settings, Applications.
2. Create a token with the permissions **repository: read** and **issue: read**, nothing else.
3. Put it into `.env` as `SUPERVISOR_GITEA_TOKEN=...` (one line, no quotes). Do not paste it anywhere else.

## 4. Start it

```sh
make supervisor ARGS=up
```

The first start builds a small image (a minute) and creates the folder `docker-data/supervisor/` with `config.json` (copied from `docker/supervisor/config.example.json`), `holds.json` and `state/`. Open `docker-data/supervisor/config.json` and set:

- `po_login`: the Gitea login of the steering session; hand-off lines of everybody else without its answer are owed.
- `probes`: one `name: address` per environment to check. The machine itself is `host.docker.internal`, not `localhost`.

After a change run `make supervisor ARGS=down` and `make supervisor ARGS=up` again. Two minutes later:

```sh
make supervisor ARGS=status
```

Expected: the line `Supervisor run of <time>`, `git host: 0.xx s` and your environments with `200`. `git host: UNREACHABLE` means a wrong address or token: check step 3 and `make supervisor ARGS=logs`.

## 5. Test the message (dry run)

Messages are a dry run as long as `SUPERVISOR_NOTIFY_DRY=1` in `.env` (the default):

```sh
make supervisor ARGS="test-notify hello"
```

Expected: `dry run (not sent): hello`. Nothing was sent.

## 6. The steering session's two helpers (on the machine of the session)

A Claude session can be woken only on the machine where it runs, so these two scripts run there and not in the container:

1. Put the session's name (as `ListAgents` shows it) into `.env` as `SUPERVISOR_SESSION_NAME`.
2. Optional: mount the transcripts read-only so that the supervisor sees when the session last spoke. Set `SUPERVISOR_TRANSCRIPTS` in `.env` to the folder with the session's `*.jsonl` files and run step 4 again. Without it the session counts as idle.
3. In a terminal that stays open: `bin/supervisor-wake.sh --watch`.
4. In the session: start `bin/supervisor-wait-event.sh` as a tracked background task, and again after every wake-up.

If the supervisor runs on another machine than the session, share the folder `docker-data/supervisor/state` (a mounted network folder) and set `SUPERVISOR_DATA` on the session's machine to its parent folder.

## 7. A Nextcloud Talk bot and a conversation

On the Nextcloud server, as the user that runs `occ`. First find out which form your Talk version has:

```sh
php occ list talk
```

If the list contains `talk:bot:create`, use form A; if it has only `talk:bot:install`, use form B. In both, `--no-setup` makes a bot that moderators cannot attach to other conversations, and the bot can only send.

**Form A (`talk:bot:create`, newer versions).** It generates the bot's secret and prints it once:

```sh
php occ talk:bot:create --no-setup "<bot name>" "<description>"
```

Copy the printed secret **straight into `.env`** as `SUPERVISOR_TALK_SECRET`; do not paste it into a chat, a ticket or a file under version control. It cannot be shown again; if lost, uninstall the bot (step 8) and create it again.

**Form B (`talk:bot:install`, versions without `talk:bot:create`).** You choose the secret (40 to 128 characters). Create it on your machine and put it into `.env` first, then give the same value to the command:

```sh
openssl rand -hex 32
php occ talk:bot:install --no-setup --feature=response "<bot name>" "<secret>" "https://example.invalid/unused" "<description>"
```

The address `https://example.invalid/unused` is never called. Typing the secret into a command line leaves it in the shell history of the server: use a shell that does not record it, or clear the line afterwards.

**The conversation, the same in both forms:**

```sh
php occ talk:room:create --user "<login of the person to notify>" --owner "<login of the person to notify>" "<conversation name>"
php occ talk:bot:list
php occ talk:bot:setup <bot id from the list> <conversation token>
```

The conversation token is the last part of the conversation's address in the browser (`.../call/<token>`). Check the options of your version with `php occ talk:room:create --help` if a command refuses an option.

Then enter into `.env`: `SUPERVISOR_TALK_URL` (the Nextcloud address, `https://...`, no slash at the end), `SUPERVISOR_TALK_ROOM` (the conversation token), `SUPERVISOR_TALK_SECRET` (the secret) and `SUPERVISOR_TALK_MENTION` (the login to mention, so that the phone notifies; empty for none). Set `SUPERVISOR_NOTIFY_DRY=0`, run step 4 again and send one real test message:

```sh
make supervisor ARGS="test-notify hello"
```

Expected: `sent (HTTP 201)` and the message in the conversation. Anything else: `FAILED (...)` names the kind of error; check address, token and secret. Set `SUPERVISOR_NOTIFY_DRY=1` again to stop messages.

## 8. Stop it, remove it

- Stop: `make supervisor ARGS=down` (the files in `docker-data/supervisor/` stay). Delete the folder to remove them.
- Remove the bot: `php occ talk:bot:uninstall <bot id>`, and delete the conversation in Talk.
