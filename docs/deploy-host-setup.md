# Host set-up for deployments: one key, one line, the host does the rest (#2069, #2095)

The deployment job sends the host one line: `deploy dev <commit>`, `deploy stage <commit> <vX.Y.Z>` or `deploy prod <commit> <site-vX.Y.Z>`. The host fetches this commit from the Git server itself, checks where it comes from and deploys it. The key of the job opens no shell, sends no file and names no path. The deployment itself is described in [cd.md](cd.md).

Three parts work together:

| Part | Runs as | Does |
|---|---|---|
| `bin/deploy-receive.sh` | the deployment account, as the forced command of the key | checks the characters of the request and passes the line on |
| one `sudo` rule | | lets the account start exactly one program, without arguments |
| `bin/deploy-root.sh` | root | fetches the commit, checks its origin, creates the release from its own copy and starts it |

Everything below is done by the **administrator of the host**, never by a deployment. All names are documentation values: account `deploy-acme`, host `host.example.test`, runner network `203.0.113.0/24`, stack `acme-dev`, installation `example-deploy`. Replace them with your own. Steps 1 to 9 ran on 2026-12-24 on an empty server, a virtual machine with Ubuntu 26.04. The scripts are tested with stand-ins for `sudo` and the Docker daemon, so check the result of every step.

No server to try this on? [A trial server in a virtual machine](setup/trial-server.md) gives you an empty one on your own computer.

## What the host needs

- Bash, Git 2.32 or newer, tar, `flock`, curl, `sudo`, GNU find and coreutils
- the system's Docker daemon with Compose and Buildx supporting `docker buildx du --verbose` and `docker buildx prune --filter id=`, usable by root
- `jq` for a restore, and `perl` for [the copy of the backup outside the host](operations.md#a-copy-outside-the-host-2626); the small `perl-base`, which every Debian and Ubuntu has, is enough
- Node.js and Python 3 only for the [persona mailboxes](docker.md#persona-provisioning-chain-1668)
- HTTPS access to the Git server
- 8 GB of memory at least when the host builds the images itself, and a swap file of 4 GB beside it

In the rehearsal of 2026-12-24 (four processors, 8 GB) a build beside the running stack left between 215 and about 1000 MiB of memory free without swap. With 4 GB of swap at least 784 MiB stayed free, and up to 950 MiB of the swap were in use. Before the first deployment look first, as root, whether the host has swap already and whether the name `/swapfile` is free:

```sh
swapon --show
ls -ld /swapfile
grep -i swap /etc/fstab
```

The first and the third line print nothing, and the second one says `No such file or directory`. **Stop if anything else comes,** also if `/swapfile` is a link. The host then has swap already, which may be enough, or the name belongs to something else, and `mkswap` would destroy what is in it. For another file change the name in every line below.

Then make the file. Each command runs only if the one before it has worked. The first one refuses a name that exists, and the line in `/etc/fstab` is written only when the swap is in use, and only once:

```sh
(umask 077; set -o noclobber; : > /swapfile) &&
  fallocate -l 4G /swapfile &&
  mkswap /swapfile &&
  swapon /swapfile &&
  { grep -q '^/swapfile ' /etc/fstab || printf '%s\n' '/swapfile none swap sw 0 0' >> /etc/fstab; }
```

`swapon --show` now names the file. If the block stops with `cannot overwrite existing file`, something has the name after all; leave it. If it stops later, the message names the command. The file is then the one that you have just made: remove it with `rm /swapfile` and start again when the cause is gone. The rehearsal ran the same commands one after the other, without the look and the conditions.

The deployment account needs no Docker access, is in no privileged group and owns no file of the stack. Rootless Docker is not needed.

## Files, owners and who may change them

| Path | Owner and mode | Content |
|---|---|---|
| `/usr/local/lib/example-deploy/` with `deploy-receive.sh`, `deploy-root.sh`, `deploy-admin.sh`, `lib/` (five files) and an empty `home/` | `root:root`, 755 (files 755 or 644) | the installed scripts |
| `/etc/example-deploy/deploy-acme/dev.conf`, `stage.conf` | `root:root`, 644 (directories 755) | what the account may deploy, one file per environment |
| `/etc/example-deploy/acme.credentials` | `root:root`, 600 | the read credential of the repository, only if it is private |
| `/etc/example-deploy/authorized_keys/deploy-acme` | `root:root`, 644 | the key line |
| `/etc/sudoers.d/example-deploy` | `root:root`, 440 | the `sudo` rule |
| `/var/lib/example-deploy/` | `root:root`, 755 | the mirror of the repository, the lock and the marks of the created releases, below it one directory per stack (created by the script) |
| `/srv/example-deploy/acme-dev` with `.env`, `releases/`, `tmp/` | `root:root`, 750 (`.env` 600) | the stack |
| `/srv/example-deploy/acme-dev/docker-data` | the users of the containers | media and mail; leave the owners as they are |

The name of the installation directory decides the two others: scripts in `/usr/local/lib/<name>` read `/etc/<name>` and write `/var/lib/<name>`.

`deploy-root.sh` refuses to work when one of these paths, or a directory above it, is a link, belongs to somebody else or can be written by others. A group may read the stack directory, for example `root:operators` with mode 750.

The same holds for everything a deployment writes in the stack directory: `logs/` and `.backup-copies` (closed to others), `caddy/`, `.deploy-networks`, `.work-lock`, `.deploy-maintenance`, `.deploy-environment` and `.deploy-first`. What lies there must be a real directory or a file with one name only, made by a deployment. A link would let root write somewhere else. The message `... is not what a deployment makes there` names the place and the reason; nothing was changed. Look at it, move it away and start again.

## Step 1: the deployment account

One account serves dev and stage of a project, because both workflows use the same key. **Production needs an account and a key of its own.** If an account has a `prod.conf` beside another one, every request is refused.

```sh
sudo install -d -o root -g root -m 755 /var/lib/example-deploy /var/lib/example-deploy/home-acme /srv/example-deploy
sudo adduser --disabled-password --gecos 'Deployment acme' --home /var/lib/example-deploy/home-acme --no-create-home --shell /bin/sh deploy-acme
id deploy-acme
```

`id` must not name `sudo`, `wheel` or `docker`. The group of the account itself is right, and so is `users`, which newer versions of `adduser` add. Its home belongs to root and is empty, so the account cannot leave start-up files there. No container may run with the same user id.

## Step 2: install the scripts

Repeat this step to update the installed scripts. It replaces the scripts for every stack of this installation. The configurations, credentials, keys, stack files and running containers stay as they are.

Install from a release tag, never from a branch. As long as no tag has these scripts, take one fixed commit of the protected `develop` or `main`, write it down and repeat this step with the first tag. On your own machine, in a checkout of the starter at the tag you adopted:

```sh
files=(bin/deploy-receive.sh bin/deploy-root.sh bin/lib/deploy-alphabets.sh bin/lib/deploy-target.sh bin/lib/env-value.sh bin/lib/fs-probe.sh bin/lib/deploy-root-config.sh)
cat "${files[@]}" | sha256sum
sha256sum bin/deploy-admin.sh
ssh admin@host.example.test 'umask 077 && mkdir ~/deploy-install'
scp "${files[@]}" bin/deploy-admin.sh admin@host.example.test:deploy-install/
```

Write down both checksums. On the host compare them before anything is installed, and stop if it differs:

```sh
cd ~/deploy-install
cat deploy-receive.sh deploy-root.sh deploy-alphabets.sh deploy-target.sh env-value.sh fs-probe.sh deploy-root-config.sh | sha256sum
sha256sum deploy-admin.sh
dir=/usr/local/lib/example-deploy
sudo install -d -o root -g root -m 755 $dir $dir/lib $dir/home /etc/example-deploy /etc/example-deploy/deploy-acme /etc/example-deploy/authorized_keys
sudo install -o root -g root -m 755 deploy-receive.sh deploy-root.sh deploy-admin.sh $dir/
sudo install -o root -g root -m 644 deploy-alphabets.sh deploy-target.sh env-value.sh fs-probe.sh deploy-root-config.sh $dir/lib/
cd ~ && rm -r ~/deploy-install
```

## Step 3: what the account may deploy

Create `/etc/example-deploy/deploy-acme/dev.conf` with `sudoedit`, which opens an editor. One `KEY=value` per line, read as data and never run. A key twice or an unknown key is refused.

```ini
ENV=dev
STACK=acme-dev
BASE=/srv/example-deploy/acme-dev
URL=https://192.0.2.10:10310
REPOSITORY_URL=https://git.example.test/acme/site.git
NGINX_PORT=10300
CADDY_PORT=10310
KEEP=3
REPOSITORY=acme/site
```

The name of the file and `ENV` must agree: `dev.conf`, `stage.conf` or `prod.conf`. The values equal the repository variables of [cd.md](cd.md#configuration). The file on the host decides; a request has no say. For production `URL` is an address that Caddy itself serves, for example `https://127.0.0.1:30210` ([cd.md](cd.md#production-2142)).

`deploy-admin.sh` is for you and not for the pipeline: it shows what a stack is doing, repeats a deployment, goes back to a former release, [restores a deployment backup](operations.md#after-a-failed-migration-put-the-backup-back) and moves an old stack. For restore install `jq` and update the installed scripts together, including `lib/deploy-root-config.sh` so a deployment cannot interrupt recovery. No `sudo` rule names it.

Optional keys: `CREDENTIALS=` (step 4), in `prod.conf` only `PRODUCTION_SHARES_HOST=yes` ([cd.md](cd.md#set-it-up-once)), and `PATH=`, the directories in which programs are found. Each must be absolute, owned by root and closed to others. The default is `/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`.

```sh
sudo chmod 644 /etc/example-deploy/deploy-acme/dev.conf && ls -l /etc/example-deploy/deploy-acme
```

## Step 4: the read credential (private repositories only)

Create an access token on the Git server that can **only read this one repository**. Gitea cannot limit a token to a repository, so it needs a restricted user of its own there, with read access to this repository only, and a token with the scope `read:repository`. One token per repository and host, so that it can be withdrawn alone. Create the file empty and closed first:

```sh
sudo sh -eu -c '
  file=/etc/example-deploy/acme.credentials
  if [ -e "$file" ] || [ -L "$file" ]; then
    echo "Keep the existing credential or move it aside before repeating this step." >&2
    exit 1
  fi
  umask 077
  set -C
  : > "$file"
'
```

Only if you just created the file, write exactly two lines into it with `sudoedit`:

```text
username=<name of the user>
password=<token>
```

For the new empty file only, without an editor, run this block, paste the token and press Enter. The token is not shown and is in no command line:

```sh
IFS= read -rs token && printf 'username=%s\npassword=%s\n' '<name of the user>' "$token" |
  sudo sh -eu -c '
    file=/etc/example-deploy/acme.credentials
    if [ -L "$file" ] || [ ! -f "$file" ] || [ -s "$file" ]; then
      echo "Keep existing credentials and repeat this step only with a new empty file." >&2
      exit 1
    fi
    cat >> "$file"
  '
unset token
```

Then add `CREDENTIALS=/etc/example-deploy/acme.credentials` to the configuration. The script gives the credential to Git for the host of `REPOSITORY_URL` only. It appears in no argument, log or release.

**Rotate it:** create the new token, replace the second line, run a deployment, withdraw the old token. While the token is wrong a deployment ends with `cannot fetch from the Git server` and changes nothing.

## Step 5: the stack directory

`acme-dev.env` is the private host environment of [cd.md, set up a Dev environment](cd.md#set-up-a-dev-environment-from-scratch) step 1. Copy it from your machine:

```sh
ssh admin@host.example.test '
  if [ -e ~/acme-dev.env ] || [ -L ~/acme-dev.env ]; then
    echo "Keep the existing upload or move it aside before copying again." >&2
    exit 1
  fi
  umask 077 && set -C && cat > ~/acme-dev.env
' < ~/private/acme-dev.env
```

On the host install it and delete the copy in your home:

```sh
sudo sh -eu -c '
  dir=/srv/example-deploy/acme-dev
  if [ -L "$dir" ] || [ -e "$dir/.env" ] || [ -L "$dir/.env" ]; then
    echo "Keep the existing stack settings or link, or move them aside before repeating this step." >&2
    exit 1
  fi
  install -d -o root -g root -m 750 "$dir"
  umask 077
  tmp=$(mktemp "$dir/.settings.XXXXXXXX")
  trap "rm -f -- $tmp" EXIT
  cat > "$tmp"
  ln -T "$tmp" "$dir/.env"
' < ~/acme-dev.env &&
  rm ~/acme-dev.env
```

The file must have mode 600; one that others can read is refused. `MEDIA_VOLUME_PATH` and `MAIL_VOLUME_PATH` are best relative (`./docker-data/media`, `./docker-data/mail`). Only the first deployment makes the two folders. If one is missing later, for example because its disk is not mounted, the deployment stops: the site would run without its files, and every backup would be made without them. For a new place make the folder yourself and move the files there. An empty folder at the place of a disk that is not mounted is not noticed. For an absolute path every directory above the folder must belong to root and be closed to others, because root creates and mounts it.

`APP_NAME` and `IMAGE_REPOSITORY` must equal the stack name. [cd.md](cd.md#host-layout-and-tls) has a complete example that fits the values of step 3. A second stack on the same host needs ports of its own, also for the mail catcher ([the three keys](cd.md#host-layout-and-tls)).

## Step 6: the sudo rule

Write with `sudo visudo -f /etc/sudoers.d/example-deploy`, which opens an editor:

```text
Defaults:deploy-acme env_reset
deploy-acme ALL=(root) NOPASSWD:NOSETENV: /usr/local/lib/example-deploy/deploy-root.sh ""
```

Without the empty string at the end, `sudo` allows any argument. `NOSETENV` keeps sudo's environment restrictions in force. An exception such as `env_keep+=BASH_ENV` can still preserve a variable. Give the account no other rule.

```sh
sudo chmod 440 /etc/sudoers.d/example-deploy
sudo visudo -c
sudo -l -U deploy-acme
```

`visudo -c` says `parsed OK`, on some systems only for `/etc/sudoers`. The last command lists this one program and nothing else.

## Step 7: sshd takes the keys from a file the account cannot write

Add to `/etc/ssh/sshd_config` (the `Match` block last; or a file in `/etc/ssh/sshd_config.d/`):

```text
PermitUserEnvironment no

Match User deploy-acme
    AuthorizedKeysFile /etc/example-deploy/authorized_keys/%u
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    DisableForwarding yes
    PermitTTY no
    PermitUserRC no
```

```sh
sudo sshd -t && sudo systemctl reload ssh
sudo sshd -T -C user=deploy-acme,host=runner.example.test,addr=203.0.113.5 | grep -E '^(permituserrc|permituserenvironment|disableforwarding|permittty|authorizedkeysfile|passwordauthentication) '
```

`sshd -t` prints nothing when the file is valid (the service is called `sshd` on some systems). The second command shows what applies to the account: `permituserrc no`, `permituserenvironment no`, `disableforwarding yes`, `permittty no`, `authorizedkeysfile /etc/example-deploy/authorized_keys/%u` and `passwordauthentication no`.

## Step 8: the key and its line

On your machine, without a passphrase because the job uses it unattended:

```sh
ssh-keygen -t ed25519 -N '' -C 'acme-ci' -f ./acme-ci
```

Write one line as root into `/etc/example-deploy/authorized_keys/deploy-acme`, with the public part from `acme-ci.pub`, and set the file to `root:root`, 644:

```text
restrict,from="203.0.113.0/24",command="/usr/local/lib/example-deploy/deploy-receive.sh" ssh-ed25519 AAAAC3Nza...example acme-ci
```

| Option | What it does |
|---|---|
| `restrict` | switches off terminal, forwarding and user rc files |
| `from="203.0.113.0/24"` | the key works only from the runner hosts; addresses or networks, separated by commas |
| `command="..."` | sshd runs this program, whatever the client asks for. The client's text arrives as data. **No argument follows:** the former set-up named a configuration file here, and the script refuses that now |

The credential owner stores the private key as the repository secret `DEPLOY_SSH_PRIVATE_KEY` (production: `DEPLOY_SSH_PRIVATE_KEY_PROD`), never in a chat or a commit, and deletes the local copy.

## Step 9: test it

From an address that `from=` allows:

```sh
ssh -i ./acme-ci deploy-acme@host.example.test hello
```

```text
basic-deploy-receive protocol=2
bound env=dev stack=acme-dev
files-sha256 <64 hex characters>
```

One `bound` line per configured environment. The checksum equals the one of step 2. It names the installed version and is no proof: a replaced script could print any value, so check the files on the host when in doubt.

Each of these must print `refused` and fail. Without a terminal, ssh prints `Pseudo-terminal will not be allocated ...` before the second refusal:

```sh
ssh -i ./acme-ci deploy-acme@host.example.test id
ssh -i ./acme-ci deploy-acme@host.example.test
ssh -i ./acme-ci deploy-acme@host.example.test 'hello; id'
ssh -i ./acme-ci deploy-acme@host.example.test "deploy dev $(printf 'a%.0s' $(seq 1 40))"
```

The last one is a commit that the repository does not know. It needs the Git server, so it also proves the read credential: `cannot fetch from the Git server` means that step 4 is not right yet.

## Step 10: deploy

Set the variables of [cd.md](cd.md#configuration) and run the deployment job. Its log ends with `Deployed <commit> (...)`. Lines with `WARNING` before that are normal, because the build of the images prints many of them. Then set the repository variable `DEPLOY_REQUIRE_FORCED_COMMAND=true`.

## Move an existing stack to this set-up

This is for a stack that was deployed through a general shell, or through the entry point of v3.8.0 or older (protocol 1). Such stacks usually lie in `/home/<user>/services/<stack>` and belong to a user who also signs in there. Dev and stage keep working that way until v4.0.0, with a warning in the job. With v4.0.0 their deployments end red; the running site stays as it is.

Plan an hour. **The site is down from step 6 until the deployment in step 7 has finished.** Dev and stage of a project use the same key, so move both in one go. The script is tested with a copy of this layout and stand-ins for Docker, power failures included; it has not moved a real host yet. If you are not in a hurry, wait until the release notes of a later release say that it has. Do dev and stage first, and try it on a copy of the machine if you can.

1. **Deploy once the old way.** Merge and release this change, and let dev and stage deploy it with the warning in the log. A runner with older scripts does not know the new entry point, so a hotfix from an older `main` would fail after the move.
2. **Stop deployments** (set `DEPLOY_ENABLED_DEV` and `DEPLOY_ENABLED_STAGE` to `false`). Make a backup of each stack with `bin/backup.sh --container` and copy it to another machine.
3. **A new account and a new key** for the project (steps 1 and 8). Never use a login of a person: this set-up takes away its terminal, its own keys, its password and its Docker access.
4. **Install the scripts** (step 2). If another project on this host already uses an installation with older scripts, choose a new name for the directory; both can stand side by side.
5. **Write both configurations together**, `dev.conf` and `stage.conf` (step 3), with a new place below a directory of root, for example `BASE=/srv/example-deploy/acme-dev`. Then the read credential, the `sudo` rule and the sshd block (steps 4, 6 and 7). A place below `/home/<user>` is refused, because its owner could exchange the directory.
6. **Move each stack:**

   ```sh
   sudo /usr/local/lib/example-deploy/deploy-admin.sh dev acme-dev adopt /home/user/services/acme-dev
   sudo /usr/local/lib/example-deploy/deploy-admin.sh stage acme-stage adopt /home/user/services/acme-stage
   ```

   The script first waits for a running deployment, then checks everything and changes nothing if something does not fit. The former directory belonged to somebody else, and root is about to change what lies in it. So the script stops when it finds a link other than `current`, a device, a pipe, a file named `.adopted-from` or a file that has a second name outside the directory. It lists them; move them away and type the command again. It looks a second time when only root can still get in. Then it asks for the name of the stack, stops the containers, moves the directory and gives it to root. The files of media and mail keep their owners. The volumes `<stack>_media` and `<stack>_mail` are only names for the two folders, and they hold the old place. The script removes such a name only if it really points into the old directory and the folder there holds files. The volume of the database is never touched.

   Two more things stop it. A disk or folder of its own that is mounted inside the former directory: mount it outside first, name that place in the `.env` and deploy once. And when no container of the stack runs in the Docker of root, the script asks for the word `stopped` as well. That is right after an interrupted move. If the site still answers, it runs under another project name or in another Docker: stop it there first, because what it writes during the move is lost.

   If both places lie on one file system, the directory is only renamed. Otherwise the script copies it. It removes the former one only when the copy is complete and written to the disk; from then on a file named `.moved-to` in the former directory says that files are missing there, so never copy that one back. The copy grows in `<new place>.part`. If something that the script has not made lies there, it stops before the site goes down and leaves it alone. The new disk therefore needs room for the media, the mails and the releases; the script checks that before it asks. The end of the connection does not stop the script. After a power failure or a kill, at whatever step, run the same command again: it goes on from there, and once everything is done it says that nothing is left to do.
7. **Test and deploy.** Do step 9. Then switch the variables back to `true` and run the deployment job for each stack at once. The script creates the running release again from its own mirror before it uses it. Its commit must be in the history of the repository; otherwise the script says so and changes nothing.
8. **Finish.** Look at the site, a picture and an old mail in the outbox. Set `DEPLOY_REQUIRE_FORCED_COMMAND=true`. Then remove what nobody uses any more: the former key line, the former configuration, the Docker access of the former login, a rootless daemon.

**If step 7 fails,** the files are complete in the new place and the backup of step 2 is on another machine. Read the message, correct the cause and run the job again. To return to the old way for the time being, stop the containers, move the directory back, give it to its former owner, let `current` name the old place again and see [Going back](#going-back).

### Give the directory to root

Only if the stack already lies below a directory of root and does not have to move. Name its own place as the former directory. The script makes the same checks, and the site keeps running:

```sh
sudo /usr/local/lib/example-deploy/deploy-admin.sh dev acme-dev adopt /srv/example-deploy/acme-dev
```

## Updating the entry point

The release notes and [UPGRADING.md](../UPGRADING.md) say when one of the installed files changed. The update is the administrator's work and never part of a deployment: repeat step 2 with the new tag, compare the checksum with the `hello` request of step 9 and run one deployment.

## Rotating the key, and after a suspected compromise

1. Generate a new pair and add its line below the old one.
2. Replace the repository secret and rerun the deployment job.
3. Remove the old line. A `hello` with the old key must print `Permission denied`.
4. Delete the private key files from your machine.

A stolen key can do what the last section lists: ask for a deployment that the rules allow anyway. It leaves nothing behind on the host. If you suspect more than the key, for example the host or the Git server, compare the installed files with the checksum of step 2 and rotate the read credential and the secrets of the `.env` as well. Rotate the key when somebody with access to the secret leaves, and at least once a year.

## Going back

For dev and stage only, and only for one release: unset `DEPLOY_REQUIRE_FORCED_COMMAND` and restore the former key line. A general shell also needs the former owner of the stack directory and Docker access for the account, which gives the key control over the host. Do it to recover, then fix the cause. Production has no way back to an older set-up.

## Operator access is separate

The deployment key serves only the deployment. The operator tools (`bin/demo.sh`, `bin/ensure-role-accounts.sh`, `bin/mail-accounts.sh`, `DOCKER_HOST=ssh://<user>@<host>`, backups, logs) use the operator's own access: a personal key on a personal account. Do **not** give the deployment key a shell to make a tool work, and do not add an operator's key to the deployment account.

The `.env` of the stack belongs to root here. The one operator tool that changes it, `bin/mail-accounts.sh` for the [persona mailboxes](docker.md#persona-provisioning-chain-1668) of dev and stage, reaches it through a script of its own. Nobody signs in as root for it. Set it up only where you use these mailboxes:

1. Install `bin/deploy-persona.sh` beside the other scripts, like them from the release tag: `sudo install -o root -g root -m 755 deploy-persona.sh /usr/local/lib/example-deploy/`. Compare its `sha256sum` before and after, because the `hello` request does not include it.
2. Write the stacks this person may change into `/etc/example-deploy/operators/<login>`, one name per line, `root:root`, 644 (directory 755). Production is refused even if it is listed.
3. Add one rule with `sudo visudo -f /etc/sudoers.d/example-deploy-persona`:

   ```text
   Defaults:anna env_reset
   anna ALL=(root) NOPASSWD:NOSETENV: /usr/local/lib/example-deploy/deploy-persona.sh ""
   ```

4. Call the tool with `--ssh <host> --installation /usr/local/lib/example-deploy` instead of `--stack-dir`.

The script takes one line from standard input, starts the tool of the running release and adds or changes the persona keys only. It accepts only a release that the deployment created itself, so deploy once with this set-up first.

Access to the system's Docker daemon equals administrator rights as well; give it to named persons only.

## What the rules hold, and what they do not

**A key holder can** ask for the deployment of the commit that the rules name: the head of `develop` (dev), or the newest release tag on `main` (stage, production). A request for a commit that already runs does nothing: no backup, no lock on uploads. Only a deployment that failed can be repeated. Each repetition makes a backup, but production keeps every backup of the last 14 days, so the good ones stay; dev and stage keep the newest five (`BACKUP_KEEP` and `BACKUP_KEEP_DAYS` in the `.env`, [operations.md](operations.md#backup-before-every-migration-r-23-25-r-94-06)). To put one back, follow [these steps](operations.md#after-a-failed-migration-put-the-backup-back). A second request is refused while one runs. If an administrator went back from a release, the key does not bring it back.

**A key holder cannot** open a shell, send a file, choose a stack, path, address, version or repository, deploy a branch or an older release, read the `.env`, the backups or the read credential, or change the scripts, the configuration or the key file.

**What stays open, stated plainly:** the host trusts what the Git server names. A release's files are as trustworthy as the merge gates of the Git server. A malicious commit that was merged runs with its own Compose files on the system's Docker daemon, and with those it can control the host. The script does not search Compose files for dangerous settings: such a list is never complete and would promise more than it holds. Protect `main`, `develop` and both tag patterns, `v*` for stage and `site-v*` for production: whoever can push such a tag can stop stage or name another commit of `main`, and review what is merged ([security.md](security.md#deployment-access-r-95-90-2069), R-95-92).
