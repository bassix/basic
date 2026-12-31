#!/bin/bash
# Synthetic credentials only: registration never contacts a runtime or real account store.
set -u
. "$(dirname "$0")/lib.sh"
account_dir="$T_DIR/accounts"
mkdir -p "$account_dir"
account_file="$account_dir/.accounts.json"
mail_env="$T_DIR/mail.env"
test_password=canary-$(openssl rand -hex 12)
printf '%s\n' 'MAILER_MAILBOX=Basic QA' 'MAILER_IMAP_USER=synthetic-imap' > "$mail_env"
printf 'MAILER_IMAP_PASSWORD=%s\n' "$test_password" >> "$mail_env"
for environment in local-docker dev stage; do
  run bash "$T_ROOT/bin/mail-accounts.sh" --environment "$environment" --env-file "$mail_env" --accounts-file "$account_file"
  assert_rc 0 "registers the $environment mailbox without touching another environment"
  case "$(cat "$T_OUT")" in
    *"$test_password"*) fail 'command output contains a password' ;;
    *) pass 'command output contains no password' ;;
  esac
done
run jq -e '.version == 1 and (.accounts | length == 3) and all(.accounts[]; .username == "synthetic-imap" and .label == "IMAP mailbox: Basic QA" and .role == "Test mail: INBOX / Sent")' "$account_file"
assert_rc 0 'the three environment accounts use the MCR schema and actual configured mailbox'
run node --input-type=module -e '
  import assert from "node:assert/strict";
  import {readFileSync} from "node:fs";
  const expectedPassword = readFileSync(3,"utf8");
  import {pathToFileURL} from "node:url";
  const {createQaAccountsRoute} = await import(pathToFileURL(process.argv[1]).href);
  const route = createQaAccountsRoute({accountsFile:process.argv[2]});
  const result = await route.handle("GET", "/api/qa-accounts");
  assert.equal(result.status,200);
  assert.equal(result.body.accounts.length,3);
  assert.ok(result.body.accounts.every(row => !("password" in row)));
  for (const row of result.body.accounts) {
    const reveal = await route.handle("POST", `/api/qa-accounts/${row.id}/reveal`);
    assert.equal(reveal.status,200);
    assert.ok(reveal.body.password === expectedPassword, "reveal matches the privately configured value");
  }
' "$T_ROOT/mcr/server/qa-accounts.mjs" "$account_file" 3< <(printf '%s' "$test_password")
assert_rc 0 'actual MCR account loader accepts all three mailboxes and explicit reveal returns their stored test password'
cp "$account_file" "$T_DIR/repeat.json"
before_backups=$(count_files "$account_dir" '.accounts.json.backup-*')
run bash "$T_ROOT/bin/mail-accounts.sh" --environment dev --env-file "$mail_env" --accounts-file "$account_file"
assert_rc 0 'repeat registration retains the stable identifier'
assert_contains "$T_OUT" 'metadata' 'legacy registration reports metadata only'
assert_not_contains "$T_OUT" 'readiness' 'legacy registration claims no protocol readiness'
run cmp "$T_DIR/repeat.json" "$account_file"
assert_rc 0 'repeat registration is byte-stable'
assert_eq "$before_backups" "$(count_files "$account_dir" '.accounts.json.backup-*')" 'a no-op creates no backup'
run jq -e '.accounts | length == 3' "$account_file"
assert_rc 0 'repeat registration creates no duplicate'
run python3 -c 'import pathlib,stat,sys; p=pathlib.Path(sys.argv[1]); assert stat.S_IMODE(p.stat().st_mode)==0o600; b=list(p.parent.glob(".accounts.json.backup-*")); assert b and all(stat.S_IMODE(x.stat().st_mode)==0o600 for x in b)' "$account_file"
assert_rc 0 'account file and preserved backups stay owner-only'
run bash "$T_ROOT/bin/mail-accounts.sh" --environment prod --env-file "$mail_env" --accounts-file "$account_file"
assert_rc 2 'production accounts are not registered'
# Rotation belongs to provisioning and never to production (#2057).
run bash "$T_ROOT/bin/mail-accounts.sh" --operation check --rotate --opt-in --environment dev --accounts-file "$account_file" --runtime docker:basic-dev_php --env-file "$mail_env"
assert_rc 2 '--rotate is refused for the check operation'
cp "$account_file" "$T_DIR/rotate-before.json"
run bash "$T_ROOT/bin/mail-accounts.sh" --rotate --environment dev --env-file "$mail_env" --accounts-file "$account_file"
assert_rc 2 '--rotate without --operation is refused, the legacy registration does not run'
run cmp "$T_DIR/rotate-before.json" "$account_file"
assert_rc 0 'and the registry is untouched'
run bash "$T_ROOT/bin/mail-accounts.sh" --operation provision --rotate --opt-in --environment prod --accounts-file "$account_file" --runtime docker:basic_php --env-file "$mail_env"
assert_rc 2 'a production rotation is refused'
cp "$account_file" "$T_DIR/before.json"
chmod 644 "$account_file"
run bash "$T_ROOT/bin/mail-accounts.sh" --environment dev --env-file "$mail_env" --accounts-file "$account_file"
assert_rc 1 'loose existing permissions are refused'
run cmp "$T_DIR/before.json" "$account_file"
assert_rc 0 'a refusal preserves the existing account data'
chmod 600 "$account_file"
rm "$account_file"
ln -s "$T_DIR/before.json" "$account_file"
run bash "$T_ROOT/bin/mail-accounts.sh" --environment dev --env-file "$mail_env" --accounts-file "$account_file"
assert_rc 1 'a symlink is never followed or replaced'
rm "$account_file"
ln "$T_DIR/before.json" "$account_file"
run bash "$T_ROOT/bin/mail-accounts.sh" --environment dev --env-file "$mail_env" --accounts-file "$account_file"
assert_rc 1 'a hardlink is never read or replaced'
run cmp "$T_DIR/before.json" "$account_file"
assert_rc 0 'a hardlink refusal preserves its target'
rm "$account_file"
for invalid in schema size; do
  case "$invalid" in
    schema) printf '%s' '{"version":2,"accounts":[]}' > "$account_file" ;;
    size) python3 -c 'print(" " * 65537, end="")' > "$account_file" ;;
  esac
  chmod 600 "$account_file"
  cp "$account_file" "$T_DIR/invalid.json"
  run bash "$T_ROOT/bin/mail-accounts.sh" --environment dev --env-file "$mail_env" --accounts-file "$account_file"
  assert_rc 1 "invalid $invalid is refused by the shared reader"
  run cmp "$T_DIR/invalid.json" "$account_file"
  assert_rc 0 "invalid $invalid content stays unchanged"
done
cp "$T_DIR/before.json" "$account_file"
printf '' > "$account_file.lock"
run bash "$T_ROOT/bin/mail-accounts.sh" --environment dev --env-file "$mail_env" --accounts-file "$account_file"
assert_rc 1 'lock contention refuses metadata registration'
assert_contains "$T_ERR" 'another registry update' 'lock refusal explicitly permits retry'
assert_not_contains "$T_ERR" "$test_password" 'error output contains no password'
rm "$account_file.lock"
run bash "$T_ROOT/bin/mail-accounts.sh" --environment dev --env-file "$mail_env" --accounts-file "$account_file"
assert_rc 0 'metadata registration can retry after the other writer finishes'

# All registry writers reject nonmail collisions, and signals clean only owned files.
run node --input-type=module - "$T_ROOT/mcr/server/qa-registry.mjs" "$T_DIR" <<'JS'
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const moduleUrl = pathToFileURL(process.argv[2]).href;
const { registerMailAccount } = await import(moduleUrl);
const directory = `${process.argv[3]}/registry-safety`;
await mkdir(directory);
const registry = `${directory}/.accounts.json`;
const original = JSON.stringify({ version: 1, accounts: [{ id: "mail-imap-dev", environment: "dev",
  role: "role_admin", label: "Protected operator", username: "owner@example.invalid", password: "synthetic-application-canary" }] });
await writeFile(registry, original, { mode: 0o600 });
await assert.rejects(registerMailAccount({ registry, environment: "dev", username: "mailbox",
  password: "synthetic-mailbox-canary", mailbox: "Default" }), /collides with a nonmail account/);
assert.equal(await readFile(registry, "utf8"), original);
assert.deepEqual(await readdir(directory), [".accounts.json"]);
const secondDirectory = `${directory}/parallel`;
await mkdir(secondDirectory);
const secondRegistry = `${secondDirectory}/.accounts.json`;
await writeFile(secondRegistry, original, { mode: 0o600 });
for (const signal of ["SIGINT", "SIGTERM"]) {
  // Pause a real atomic update after its private temp file has been written,
  // before rename. Both signals must preserve the old registry and permit retry.
  const source = `
    import fs from "node:fs/promises";
    import { syncBuiltinESMExports } from "node:module";
    fs.rename = async () => { console.log("TEMP_READY"); await new Promise(() => {}); };
    syncBuiltinESMExports();
    const { registerMailAccount } = await import(${JSON.stringify(moduleUrl)});
    setInterval(() => {}, 1000);
    await Promise.all([${JSON.stringify(registry)}, ${JSON.stringify(secondRegistry)}].map(registry =>
      registerMailAccount({ registry, environment: "stage",
        username: "synthetic-stage", password: "synthetic-mailbox-canary", mailbox: "Default" })));
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", source], { stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const exited = once(child, "exit");
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("registry signal fixture timed out")), 5000);
      child.stdout.on("data", chunk => {
        output += chunk;
        if (output.split("TEMP_READY").length === 3) { clearTimeout(timer); resolve(); }
      });
      child.once("error", error => { clearTimeout(timer); reject(error); });
      child.once("exit", () => { clearTimeout(timer); reject(new Error("registry signal fixture exited early")); });
    });
    assert.equal((await readdir(directory)).filter(name => name.endsWith(".tmp")).length, 1);
    child.kill(signal);
    assert.deepEqual(await exited, [signal === "SIGINT" ? 130 : 143, null]);
    for (const [file, dir] of [[registry, directory], [secondRegistry, secondDirectory]]) {
      assert.equal(await readFile(file, "utf8"), original);
      assert.ok((await readdir(dir)).every(name => name === ".accounts.json" || name === "parallel" || name.includes(".backup-")));
    }
    assert.ok(!output.includes("synthetic-mailbox-canary"));
  } finally { child.kill("SIGKILL"); await exited; }
}
await registerMailAccount({ registry, environment: "stage", username: "synthetic-stage",
  password: "synthetic-mailbox-canary", mailbox: "Default" });
assert.equal(JSON.parse(await readFile(registry, "utf8")).accounts.length, 2);
JS
assert_rc 0 'legacy collision refusal and interrupted atomic writes preserve records and allow retry'

# Persona operations are explicit and remain disconnected from legacy setup.
run bash "$T_ROOT/bin/mail-accounts.sh" --operation provision --environment dev --accounts-file "$account_file" --runtime docker:basic-dev_php
assert_rc 2 'persona provisioning requires explicit opt-in'
run bash "$T_ROOT/bin/mail-accounts.sh" --operation provision --opt-in --environment dev --accounts-file "$account_file" --runtime docker:basic-stage_php
assert_rc 2 'persona operation preserves environment and container binding'
assert_contains "$T_ERR" 'container basic-stage_php does not belong to environment dev' 'wrong container reports the binding refusal'
cp "$account_file" "$T_DIR/prior-personas.json"
run bash "$T_ROOT/bin/mail-accounts.sh" --operation provision --opt-in --environment dev --accounts-file "$account_file" --runtime docker:basic-dev_php
assert_rc 2 'provisioning names where the stack keeps its settings'
assert_contains "$T_ERR" '--env-file is required' 'a missing environment file or SSH target is visible'
for target in '--installation /usr/local/lib/example-deploy' '--ssh deploy.example.org --installation relative/dir' '--ssh deploy.example.org --installation /a --stack-dir /b' '--ssh deploy.example.org' '--stack-dir /srv/services/basic-dev' '--ssh deploy.example.org --stack-dir relative/dir' '--ssh bad;host --stack-dir /srv/basic-dev'; do
  # shellcheck disable=SC2086 # the target words are the test input
  run bash "$T_ROOT/bin/mail-accounts.sh" --operation provision --opt-in --environment dev --accounts-file "$account_file" --runtime docker:basic-dev_php $target
  assert_rc 2 "an incomplete or unsafe SSH target ($target) is refused"
done
run bash "$T_ROOT/bin/mail-accounts.sh" --operation provision --opt-in --environment local-docker \
  --accounts-file "$account_file" --runtime docker:basic_php --ssh deploy.example.org --stack-dir /srv/basic
assert_rc 2 'the SSH target is for dev and stage hosts only'
run cmp "$T_DIR/prior-personas.json" "$account_file"
assert_rc 0 'refused provisioning leaves the anonymous installation unchanged'
mkdir "$T_DIR/forwarder"
cat > "$T_DIR/forwarder/node" <<'SH'
#!/bin/bash
printf '%s\n' "$@"
SH
chmod +x "$T_DIR/forwarder/node"
for operation in provision check; do
  run env PATH="$T_DIR/forwarder:$PATH" bash "$T_ROOT/bin/mail-accounts.sh" --operation "$operation" --opt-in \
    --environment local-native --accounts-file "$account_file" --runtime native
  assert_rc 0 'persona wrapper forwards explicit context without reading environment secrets'
  for argument in --persona-operation "$operation" --opt-in --environment local-native --registry "$account_file" --runtime native; do
    assert_contains "$T_OUT" "$argument" 'persona argument is forwarded to the shared role tool'
  done
  assert_not_contains "$T_OUT" "$test_password" 'no credential is forwarded in argv'
done
run env PATH="$T_DIR/forwarder:$PATH" bash "$T_ROOT/bin/mail-accounts.sh" --operation provision --opt-in \
  --environment local-docker --accounts-file "$account_file" --runtime docker:basic_php --env-file "$mail_env"
for argument in --env-file "$mail_env"; do
  assert_contains "$T_OUT" "$argument" 'the environment file is forwarded as an absolute path'
done
run env PATH="$T_DIR/forwarder:$PATH" bash "$T_ROOT/bin/mail-accounts.sh" --operation provision --opt-in \
  --environment dev --accounts-file "$account_file" --runtime docker:basic-dev_php --ssh deploy.example.org --stack-dir /srv/services/basic-dev
for argument in --ssh deploy.example.org --stack-dir /srv/services/basic-dev; do
  assert_contains "$T_OUT" "$argument" 'the CD host target is forwarded'
done
assert_not_contains "$T_OUT" '--env-file' 'an SSH target never forwards a local environment file'

# Scripted clients and byte streams only: no listening server, Docker or network.
run python3 -B - "$T_ROOT/bin/lib/persona-mail.py" <<'PY'
import base64
from contextlib import redirect_stderr, redirect_stdout
import copy
import importlib.util
import io
import json
import sys
import time
import unittest
from unittest.mock import patch
from types import SimpleNamespace

spec = importlib.util.spec_from_file_location("persona_mail", sys.argv[1])
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)
CANARY = "synthetic-protocol-secret-canary"
CONFIG = {"environment": "dev", "smtp": {"host": "127.0.0.1", "address": "127.0.0.1", "port": 10226,
           "encryption": "none"}, "imap": {"host": "127.0.0.1", "address": "127.0.0.1", "port": 10227,
           "encryption": "none"}, "personas": dict(zip(p.ROLES, ("owner@example.invalid",
           "editor+qa@example.invalid", "contact-form@example.invalid"))), "catch_all": "admin"}
CONFIG["bounds"] = {key: copy.deepcopy(CONFIG[key]) for key in ("smtp", "imap")}
SECRETS = {r: {proto: CANARY + "-" + r + "-" + proto for proto in ("smtp", "imap")} for r in p.ROLES}


class Fixture:
    def __init__(self, fault=None):
        self.fault, self.calls, self.messages, self.sent, self.appended = fault, [], {}, [], []
        self.store = {(r, f): [] for r in p.ROLES for f in ("INBOX", "Sent")}

    def __call__(self, protocol, endpoint, deadline):
        self.calls.append(protocol)
        if self.fault == "timeout":
            raise TimeoutError(CANARY)
        return Client(self)


class Client:
    def __init__(self, fixture):
        self.f, self.role, self.folder = fixture, None, None

    def close(self): pass
    def shutdown(self): pass
    def ehlo(self, name): return 250, b"AUTH PLAIN"

    def auth(self, mechanism, callback):
        _, address, password = callback().split("\0")
        self.role = next(r for r, a in CONFIG["personas"].items() if a == address)
        return (235 if password == SECRETS[self.role]["smtp"] or self.f.fault == "smtp_wrong" else 535), b"redacted"

    def login(self, address, password):
        self.role = next(r for r, a in CONFIG["personas"].items() if a == address)
        return ("OK" if password == SECRETS[self.role]["imap"] or self.f.fault == "imap_wrong" else "NO"), []

    def list(self, *args):
        names = [b'() "/" "INBOX"', b'() "/" "Sent"', b'() "/" "Default"']
        if self.f.fault == "sent": names.pop(1)
        if self.f.fault == "duplicate_default": names.append(names[-1])
        return ("NO" if self.f.fault == "list" else "OK"), names

    def mail(self, sender):
        return (530 if self.role is None and self.f.fault != "anonymous" else 250), b"redacted"

    def rcpt(self, recipient):
        self.recipient = recipient
        return 250, b"redacted"

    def docmd(self, command): return 354, b"redacted"

    def data(self, body):
        self.f.sent.append(body)
        role = next((r for r, a in CONFIG["personas"].items() if a == self.recipient), CONFIG["catch_all"])
        if self.f.fault != "missing": self.f.store[(role, "INBOX")].append(body)
        if self.f.fault == "duplicate": self.f.store[(role, "INBOX")].append(body)
        if self.f.fault == "foreign": self.f.store[("contact", "INBOX")].append(body)
        return 250, b"redacted"

    def append(self, folder, flags, date, body):
        self.f.appended.append(body)
        if self.f.fault != "append": self.f.store[(self.role, "Sent")].append(body)
        if self.f.fault == "mixed_folders": self.f.store[(self.role, "INBOX")].append(body)
        return ("NO" if self.f.fault == "append" else "OK"), []

    def select(self, folder, readonly):
        assert readonly
        self.folder = folder.strip('"')
        return "OK", [str(len(self.f.store.get((self.role, self.folder), []))).encode()]

    def uid(self, command, *args):
        # Recorded pinned-server defect: SEARCH always enumerates INBOX, even in Sent.
        messages = self.f.store.get((self.role, "INBOX"), [])
        if command == "SEARCH":
            return "OK", [b" ".join(str(i + 1).encode() for i in range(len(messages)))]
        return "OK", [None]

    def fetch(self, sequence, fields):
        assert sequence == "1:*" and fields == "(UID BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)])"
        messages = self.f.store.get((self.role, self.folder), [])
        data = []
        for i, body in enumerate(messages):
            uid = i + (5 if self.folder == "Sent" else 1)
            prefix = f"{i + 1} (UID {uid} BODY[HEADER.FIELDS (MESSAGE-ID)] {{{len(body)}}}".encode()
            data.extend(((prefix, body), b")"))
        return "OK", data


class Wire:
    def __init__(self, reply): self.reply, self.writes, self.connected = reply, [], []
    def settimeout(self, timeout): assert 0 < timeout <= 3
    def connect(self, target): self.connected.append(target)
    def recv(self, size):
        data, self.reply = self.reply[:min(size, 19)], self.reply[min(size, 19):]
        return data
    def sendall(self, data): self.writes.append(data)
    def close(self): pass
    def shutdown(self, how): pass


class ProtocolTests(unittest.TestCase):
    def setUp(self):
        for name in ("getfqdn", "gethostname", "gethostbyname", "gethostbyname_ex",
                     "gethostbyaddr", "getaddrinfo", "getnameinfo"):
            patcher = patch.object(p.socket, name,
                side_effect=AssertionError("DNS lookup is forbidden in scripted transports"))
            resolver = patcher.start()
            self.addCleanup(patcher.stop)
            self.addCleanup(resolver.assert_not_called)

    def result(self, fault=None, operation="contract"):
        fixture = Fixture(fault)
        result = p.run(CONFIG, SECRETS, operation, fixture)
        output = json.dumps(result)
        forbidden_values = [CANARY, CANARY[::-1], *CONFIG["personas"].values()]
        for role in p.ROLES:
            for secret in SECRETS[role].values():
                forbidden_values.extend((base64.b64encode(secret.encode()).decode(),
                    base64.b64encode(("\0" + CONFIG["personas"][role] + "\0" + secret).encode()).decode()))
        for forbidden in forbidden_values:
            self.assertNotIn(forbidden, output)
        return fixture, result

    def test_readiness_never_sends_or_appends(self):
        fixture, result = self.result(operation="readiness")
        self.assertEqual("READINESS_OK", result["code"])
        self.assertEqual((6, [], []), (len(fixture.calls), fixture.sent, fixture.appended))

    def test_pinned_sent_uid_search_transcript_uses_selected_sequence_and_real_uid(self):
        # Redacted protocol shape from issue #1668/comment39624, Admin Sent:
        # EXISTS 1, UID SEARCH => 1 4, UID FETCH 1/4 => OK with no data,
        # sequence FETCH 1:* => the actual Sent message, UID 5.
        greeting = b"* OK fixture\r\n* CAPABILITY IMAP4rev1\r\nT0 OK capability\r\nT1 OK login\r\n"
        selected = b"* 1 EXISTS\r\nT2 OK [READ-ONLY] selected\r\n"
        old = Wire(greeting + selected + b"* SEARCH 1 4\r\nT3 OK search\r\nT4 OK fetch\r\nT5 OK fetch\r\n")
        with patch.object(p.socket, "socket", return_value=old), patch.object(p.imaplib, "Int2AP", return_value=b"T"):
            with p.session(p.client_factory, "imap", CONFIG, time.monotonic() + 5) as client:
                p.imap_auth(client, "owner@example.invalid", CANARY)
                self.assertEqual(("OK", [b"1"]), client.select('"Sent"', readonly=True))
                self.assertEqual(("OK", [b"1 4"]), client.uid("SEARCH", None, "ALL"))
                for uid in (b"1", b"4"):
                    _, data = client.uid("FETCH", uid, "(BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)])")
                    with self.assertRaisesRegex(p.Failure, "MALFORMED_RESPONSE"):
                        p.require(len([x for x in data if isinstance(x, tuple)]) == 1, "MALFORMED_RESPONSE")
        header = b"Message-ID: <recorded-sent@basic.invalid>\r\n\r\n"
        response = b"* 1 FETCH (UID 5 BODY[HEADER.FIELDS (MESSAGE-ID)] {" + str(len(header)).encode() + b"}\r\n" + header + b")\r\nT3 OK fetch\r\n"
        wire = Wire(greeting + selected + response)
        with patch.object(p.socket, "socket", return_value=wire), patch.object(p.imaplib, "Int2AP", return_value=b"T"):
            with p.session(p.client_factory, "imap", CONFIG, time.monotonic() + 5) as client:
                p.imap_auth(client, "owner@example.invalid", CANARY)
                self.assertEqual({"<recorded-sent@basic.invalid>": 1, "<inbox@basic.invalid>": 0},
                                 p.inspect(client, "Sent", ["<recorded-sent@basic.invalid>", "<inbox@basic.invalid>"]))
        self.assertTrue(any(b"FETCH 1:* (UID BODY.PEEK" in command for command in wire.writes))
        self.assertFalse(any(b"UID SEARCH" in command for command in wire.writes))

    def test_real_folder_mixing_still_fails_the_contract(self):
        self.assertEqual("DUPLICATE_OR_FOREIGN_DELIVERY", self.result("mixed_folders")[1]["code"])

    def test_selected_folder_and_fetch_bounds_remain_enforced(self):
        header = b"Message-ID: <fixture@basic.invalid>\r\n\r\n"
        prefix = f"1 (UID 5 BODY[HEADER.FIELDS (MESSAGE-ID)] {{{len(header)}}}".encode()
        for exists, data, code in ((b"129", [], "RESPONSE_LIMIT"),
                                   (b"1", [None], "MALFORMED_RESPONSE"),
                                   (b"2", [(prefix, header), (prefix, header)], "MALFORMED_RESPONSE"),
                                   (b"2", [(prefix, header)], "MALFORMED_RESPONSE"),
                                   (b"1", [(prefix, b"truncated")], "MALFORMED_RESPONSE")):
            with self.subTest(exists=exists, code=code):
                client = SimpleNamespace(select=lambda *a, **kw: ("OK", [exists]),
                                         fetch=lambda *a: ("OK", data))
                with self.assertRaisesRegex(p.Failure, code): p.inspect(client, "Sent", [])

    def test_preparation_is_private_intent_not_unproven_smtp4dev_settings(self):
        batch = [{"role": role, "username": CONFIG["personas"][role],
                  "password": SECRETS[role]["smtp"]} for role in p.ROLES]
        prepared = p.prepare(CONFIG, batch)
        self.assertEqual([a["username"] for a in batch], [a["recipient"] for a in prepared["users"]])
        self.assertEqual(3, len(prepared["users"]))
        self.assertEqual({"capture_only": True, "authentication_required": True,
                          "catch_all": "unmatched-only", "built_in_default": "reuse"}, prepared["policy"])
        self.assertNotIn("ServerOptions", json.dumps(prepared))
        for invalid in (batch[:2], batch + [batch[0]], [batch[0], batch[0], batch[2]],
                        [{**a, "username": "canonical@example.invalid"} for a in batch],
                        [{**a, "password": CANARY + "\n"} for a in batch]):
            with self.assertRaises(p.Failure): p.prepare(CONFIG, invalid)
        public, private = io.StringIO(), io.StringIO()
        class PrivatePipe(io.StringIO):
            def close(self): self.flush()
        private = PrivatePipe()
        def descriptor(fd, *args, **kwargs):
            self.assertIn(fd, (3, 4))
            return io.BytesIO(json.dumps(CONFIG).encode()) if fd == 3 else private
        for mode in (p.stat.S_IFIFO, p.stat.S_IFSOCK):
            public.seek(0); public.truncate()
            private.seek(0); private.truncate()
            with patch.object(p.sys, "argv", ["persona-mail", "prepare"]), \
                 patch.object(p.sys, "stdin", SimpleNamespace(buffer=io.BytesIO(json.dumps(batch).encode()))), \
                 patch.object(p.os, "fstat", return_value=SimpleNamespace(st_mode=mode)) as fstat, \
                 patch("builtins.open", side_effect=descriptor), redirect_stdout(public):
                self.assertEqual(0, p.main())
                fstat.assert_called_once_with(4)
            self.assertNotIn(CANARY, public.getvalue())
            self.assertEqual(prepared, json.loads(private.getvalue()))

    def test_prepare_refuses_non_pipe_output_without_writing_secrets(self):
        for mode in (p.stat.S_IFREG, p.stat.S_IFCHR, p.stat.S_IFDIR):
            public = io.StringIO()
            with patch.object(p.sys, "argv", ["persona-mail", "prepare"]), \
                 patch.object(p.os, "fstat", return_value=SimpleNamespace(st_mode=mode)) as fstat, \
                 patch("builtins.open", return_value=io.BytesIO(json.dumps(CONFIG).encode())) as descriptor, \
                 patch.object(p, "prepare") as prepare, redirect_stdout(public):
                self.assertEqual(1, p.main())
                fstat.assert_called_once_with(4)
                descriptor.assert_called_once_with(3, "rb", closefd=False)
                prepare.assert_not_called()
        self.assertNotIn(CANARY, public.getvalue())
        self.assertEqual("INPUT_REJECTED", json.loads(public.getvalue())["code"])

    def test_readiness_rejects_missing_sent_without_synthetic_messages(self):
        fixture, result = self.result(fault="sent", operation="readiness")
        self.assertEqual("SENT_UNAVAILABLE", result["code"])
        self.assertEqual(([], []), (fixture.sent, fixture.appended))

    def test_explicit_contract_isolated_inbox_sent_and_catch_all(self):
        fixture, result = self.result()
        self.assertEqual("CONTRACT_PROTOCOL_OK", result["code"])
        self.assertEqual("scripted", result["transport"])
        self.assertIn("SERVER_MAILBOX_INVENTORY_REQUIRED", result["limitations"])
        self.assertEqual((4, 3), (len(fixture.sent), len(fixture.appended)))
        self.assertEqual(7, len({body.split(b"\r\n")[0] for body in fixture.sent + fixture.appended}))
        self.assertTrue(all(body.startswith(("Message-ID: <" + result["run_id"] + ".").encode())
                            for body in fixture.sent + fixture.appended))
        self.assertEqual(2, len(fixture.store[("admin", "INBOX")]))

    def test_failures_are_fixed_redacted_codes(self):
        for fault, code in {"smtp_wrong": "SMTP_WRONG_ACCEPTED", "imap_wrong": "IMAP_WRONG_ACCEPTED",
                            "anonymous": "SMTP_ANONYMOUS_NOT_REJECTED", "list": "IMAP_LIST_FAILED",
                            "sent": "SENT_UNAVAILABLE", "append": "IMAP_APPEND_FAILED",
                            "duplicate_default": "DUPLICATE_MAILBOX", "missing": "DELIVERY_MISSING",
                            "duplicate": "DUPLICATE_OR_FOREIGN_DELIVERY", "foreign": "DUPLICATE_OR_FOREIGN_DELIVERY",
                            "timeout": "TIMEOUT"}.items():
            with self.subTest(fault=fault): self.assertEqual(code, self.result(fault)[1]["code"])

    def test_rejected_targets_never_read_secrets_or_connect(self):
        for key, value in (("environment", "prod"), ("host", "smtp.foreign.invalid"),
                           ("address", "8.8.8.8"), ("port", 25), ("port", 30226), ("encryption", "tls")):
            def forbidden(*args): self.fail("rejected target crossed the private boundary")
            for update_bounds in (False, True):
                if update_bounds and key == "port" and value == 30226: continue
                config = copy.deepcopy(CONFIG)
                (config if key == "environment" else config["smtp"])[key] = value
                if update_bounds: config["bounds"]["smtp"] = copy.deepcopy(config["smtp"])
                self.assertEqual("TARGET_REJECTED", p.run(config, forbidden, factory=forbidden)["code"])

    def test_container_sinks_admit_only_their_listener_ports(self):
        # A Compose sink listens on 1025/1143; the CI job service keeps SMTP on the native 10251 (#1668).
        def endpoint(port): return {"host": "mailer", "address": "172.22.0.4", "port": port, "encryption": "none"}
        for smtp, imap, admitted in ((1025, 1143, True), (10251, 1143, True), (10252, 1143, False),
                                     (1025, 10254, False), (10251, 10254, False)):
            with self.subTest(smtp=smtp, imap=imap):
                config = copy.deepcopy(CONFIG)
                config.update(smtp=endpoint(smtp), imap=endpoint(imap), bounds={"smtp": endpoint(smtp), "imap": endpoint(imap)})
                if admitted: p.validate(config)
                else:
                    with self.assertRaises(p.Failure): p.validate(config)

    def test_bounded_private_input(self):
        with self.assertRaises(p.Failure): p.read_json(io.BytesIO(b" " * (p.INPUT_LIMIT + 1)))
        for value in (CANARY + "\r\n", "x" * 257, ""):
            secrets = copy.deepcopy(SECRETS)
            secrets["admin"]["smtp"] = value
            self.assertEqual("INPUT_REJECTED", p.run(CONFIG, secrets, factory=Fixture())["code"])
        for address in ("injected@example.invalid\r\nBcc: other@example.invalid", "x" * 255):
            config = copy.deepcopy(CONFIG)
            config["personas"]["admin"] = address
            fixture = Fixture()
            self.assertEqual("INPUT_REJECTED", p.run(config, SECRETS, factory=fixture)["code"])
            self.assertEqual([], fixture.calls)

    def test_real_clients_use_scripted_bytes_not_sockets(self):
        smtp = b"220 fixture\r\n250-fixture\r\n250 AUTH PLAIN\r\n"
        for reply, good in ((b"235 accepted\r\n", True), (b"535 rejected\r\n", False)):
            wire = Wire(smtp + reply)
            with patch.object(p.socket, "socket", return_value=wire):
                with p.session(p.client_factory, "smtp", CONFIG, time.monotonic() + 5) as client:
                    p.smtp_auth(client, CONFIG["personas"]["admin"], CANARY, good)
            self.assertTrue(any(line.startswith(b"AUTH PLAIN ") for line in wire.writes))
        greeting = b"* OK fixture\r\n* CAPABILITY IMAP4rev1\r\nT0 OK capability\r\n"
        for reply, good in ((b"T1 OK login\r\n", True), (b"T1 NO denied\r\n", False)):
            wire = Wire(greeting + reply + b'* LIST () "/" "INBOX"\r\nT2 OK list\r\n')
            with patch.object(p.socket, "socket", return_value=wire), patch.object(p.imaplib, "Int2AP", return_value=b"T"):
                with p.session(p.client_factory, "imap", CONFIG, time.monotonic() + 5) as client:
                    p.imap_auth(client, "admin@example.invalid", CANARY, good)
                    if good: self.assertEqual(["INBOX"], p.folders(client))

    def test_malformed_and_oversized_wire_responses(self):
        for reply, code in ((b"bad greeting\n", "MALFORMED_RESPONSE"),
                            (b"x" * (p.LITERAL_LIMIT + 1), "RESPONSE_LIMIT")):
            with patch.object(p.socket, "socket", return_value=Wire(reply)):
                with self.assertRaises(p.Failure) as caught:
                    p.client_factory("smtp", CONFIG["smtp"], time.monotonic() + 5)
                self.assertEqual(code, str(caught.exception))
        with patch.object(p.socket, "socket", return_value=Wire(b"220 fixture\r\n")), \
             patch.object(p, "RESPONSE_LIMIT", 4):
            with self.assertRaises(p.Failure):
                p.client_factory("smtp", CONFIG["smtp"], time.monotonic() + 5)
        with patch.object(p.socket, "socket", return_value=Wire(b"")):
            with self.assertRaises(TimeoutError):
                p.client_factory("smtp", CONFIG["smtp"], time.monotonic() - 1)
            bounded = p.BoundedSocket(CONFIG["imap"], time.monotonic() + 5)
            with self.assertRaises(p.Failure): bounded.read(p.LITERAL_LIMIT + 1)
            bounded.close()

    def test_tagged_login_and_list_failures(self):
        greeting = b"* OK fixture\r\n* CAPABILITY IMAP4rev1\r\nT0 OK capability\r\n"
        for reply, code in ((b"T1 NO denied\r\n", "IMAP_AUTH_FAILED"),
                            (b"T1 OK login\r\nT2 NO denied\r\n", "IMAP_LIST_FAILED"),
                            (b"T1 BAD malformed\r\n", "PROTOCOL_ERROR")):
            wire = Wire(greeting + reply)
            def factory(protocol, endpoint, deadline):
                return Client(Fixture()) if protocol == "smtp" else p.client_factory(protocol, endpoint, deadline)
            with patch.object(p.socket, "socket", return_value=wire), patch.object(p.imaplib, "Int2AP", return_value=b"T"):
                self.assertEqual(code, p.run(CONFIG, SECRETS, factory=factory)["code"])

    def test_cli_redacts_invalid_secrets_and_arguments(self):
        for argument, data in (("readiness", CANARY.encode()), (CANARY, b"{}")):
            stdout, stderr = io.StringIO(), io.StringIO()
            with patch.object(p.sys, "argv", ["persona-mail", argument]), \
                 patch.object(p.sys, "stdin", SimpleNamespace(buffer=io.BytesIO(data))), \
                 patch("builtins.open", return_value=io.BytesIO(json.dumps(CONFIG).encode())), \
                 redirect_stdout(stdout), redirect_stderr(stderr):
                self.assertEqual(1, p.main())
            self.assertNotIn(CANARY, stdout.getvalue() + stderr.getvalue())
            self.assertEqual("", stderr.getvalue())

    def test_unavailable_server_cannot_report_contract_success(self):
        with patch.object(p.socket, "socket", side_effect=OSError(CANARY)):
            result = p.run(CONFIG, SECRETS, operation="contract")
        self.assertEqual("PROTOCOL_ERROR", result["code"])
        self.assertNotIn(CANARY, json.dumps(result))
        with patch.object(p.socket, "socket", side_effect=p.Failure(CANARY)):
            result = p.run(CONFIG, SECRETS)
        self.assertEqual("PROTOCOL_ERROR", result["code"])


unittest.main(argv=["persona-mail"], verbosity=1)
PY
assert_rc 0 'offline persona protocol contracts and bounded scripted transports pass'
assert_not_contains "$T_OUT" 'synthetic-protocol-secret-canary' 'protocol stdout never contains the secret canary'
assert_not_contains "$T_ERR" 'synthetic-protocol-secret-canary' 'protocol stderr never contains the secret canary'
finish
