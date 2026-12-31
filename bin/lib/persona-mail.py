"""Development-sink protocol checks: readiness after persona provisioning, the contract only on request."""

from contextlib import contextmanager
from email.parser import BytesParser
import imaplib
import ipaddress
import json
import os
import re
import smtplib
import socket
import stat
import sys
import time
from types import SimpleNamespace
import uuid

ROLES = ("admin", "editorial", "contact")
INPUT_LIMIT, RESPONSE_LIMIT, LITERAL_LIMIT = 16384, 262144, 8192
ERROR_CODES = frozenset("TARGET_REJECTED INPUT_REJECTED RESPONSE_LIMIT MALFORMED_RESPONSE "
    "SMTP_EHLO_FAILED SMTP_AUTH_FAILED SMTP_WRONG_ACCEPTED IMAP_AUTH_FAILED IMAP_WRONG_ACCEPTED "
    "IMAP_LIST_FAILED DUPLICATE_MAILBOX INBOX_UNAVAILABLE SMTP_MAIL_FAILED SMTP_RECIPIENT_FAILED "
    "SMTP_DATA_FAILED FOLDER_UNAVAILABLE IMAP_SEARCH_FAILED IMAP_FETCH_FAILED "
    "SMTP_ANONYMOUS_NOT_REJECTED SENT_UNAVAILABLE IMAP_APPEND_FAILED "
    "DUPLICATE_OR_FOREIGN_DELIVERY DELIVERY_MISSING".split())


class Failure(Exception):
    pass


def require(condition, code):
    if not condition:
        raise Failure(code)


def validate(config):
    require(config["environment"] in ("local-native", "local-docker", "dev", "stage", "e2e"), "TARGET_REJECTED")
    for protocol in ("smtp", "imap"):
        endpoint = config[protocol]
        # Bounds belong to the environment, never a restored account or registry row.
        require(endpoint == config["bounds"][protocol], "TARGET_REJECTED")
        require(set(endpoint) == {"host", "address", "port", "encryption"}, "TARGET_REJECTED")
        address = ipaddress.ip_address(endpoint["address"])
        port = endpoint["port"]
        require(type(port) is int and 1024 <= port <= 65535, "TARGET_REJECTED")
        require(endpoint["encryption"] == "none", "TARGET_REJECTED")
        # No DNS lookup: Docker callers must supply the isolated sink's numeric address.
        loopback = endpoint["host"] in ("127.0.0.1", "::1") and str(address) == endpoint["host"]
        container = (endpoint["host"] == "mailer" and address.version == 4
                     and any(address in ipaddress.ip_network(net) for net in
                             ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))
                     # The CI job service listens for SMTP on the native port 10251 (docs/ci.md).
                     and port in {"smtp": (1025, 10251), "imap": (1143,)}[protocol])
        require(loopback or container, "TARGET_REJECTED")
    require(config["smtp"] != config["imap"], "TARGET_REJECTED")
    require(set(config["personas"]) == set(ROLES), "INPUT_REJECTED")
    addresses = list(config["personas"].values())
    require(all(isinstance(a, str) and len(a) <= 254 and
                re.fullmatch(r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+", a)
                for a in addresses), "INPUT_REJECTED")
    require(len(set(a.lower() for a in addresses)) == 3, "INPUT_REJECTED")
    require(config["catch_all"] in ROLES, "INPUT_REJECTED")


class BoundedSocket:
    """Bound aggregate replies, literals and wall time, including multiline replies."""

    def __init__(self, endpoint, deadline):
        self.deadline, self.remaining, self.buffer = deadline, RESPONSE_LIMIT, b""
        family = socket.AF_INET6 if ":" in endpoint["address"] else socket.AF_INET
        self.sock = socket.socket(family, socket.SOCK_STREAM)
        try:
            self.tick()
            self.sock.connect((endpoint["address"], endpoint["port"]))
        except Exception:
            self.sock.close()
            raise

    def tick(self):
        left = self.deadline - time.monotonic()
        if left <= 0:
            raise TimeoutError()
        self.sock.settimeout(min(3, left))

    def makefile(self, *_args):
        return SimpleNamespace(read=self.read, readline=self.readline, close=lambda: None)

    def read(self, size):
        require(0 <= size <= LITERAL_LIMIT, "RESPONSE_LIMIT")
        return self.receive(size, False)

    def readline(self, size=-1):
        return self.receive(min(size, LITERAL_LIMIT + 1) if size >= 0 else LITERAL_LIMIT + 1, True)

    def receive(self, size, line):
        while len(self.buffer) < size and not (line and b"\n" in self.buffer):
            self.tick()
            chunk = self.sock.recv(4096)
            require(bool(chunk), "MALFORMED_RESPONSE")
            self.remaining -= len(chunk)
            require(self.remaining >= 0, "RESPONSE_LIMIT")
            self.buffer += chunk
        end = min(size, self.buffer.index(b"\n") + 1) if line and b"\n" in self.buffer else size
        data, self.buffer = self.buffer[:end], self.buffer[end:]
        require(len(data) <= LITERAL_LIMIT, "RESPONSE_LIMIT")
        require(not line or data.endswith(b"\r\n"), "MALFORMED_RESPONSE")
        self.tick()
        return data

    def sendall(self, data):
        self.tick()
        self.sock.sendall(data)

    def shutdown(self, *_args):
        self.sock.shutdown(socket.SHUT_RDWR)

    def close(self):
        self.sock.close()


def client_factory(protocol, endpoint, deadline):
    class SMTP(smtplib.SMTP):
        def _get_socket(self, *_args):
            return BoundedSocket(endpoint, deadline)

    class IMAP(imaplib.IMAP4):
        def _create_socket(self, *_args):
            return BoundedSocket(endpoint, deadline)

        def read(self, size):
            return self.sock.read(size)

        def readline(self):
            return self.sock.readline()

        def login(self, user, password):
            # Preserve tagged NO for the negative case; BAD remains a protocol error.
            result = self._simple_command("LOGIN", self._quote(user), self._quote(password))
            if result[0] == "OK":
                self.state = "AUTH"
            return result

    if protocol == "smtp":
        return SMTP(endpoint["address"], endpoint["port"], local_hostname="probe.basic.invalid", timeout=3)
    return IMAP(endpoint["address"], endpoint["port"], timeout=3)


@contextmanager
def session(factory, protocol, config, deadline):
    client = factory(protocol, config[protocol], deadline)
    try:
        yield client
    finally:
        # No QUIT/LOGOUT response or server error is ever printed. No IMAP CLOSE/EXPUNGE.
        if protocol == "smtp":
            client.close()
        else:
            client.shutdown()


def smtp_auth(client, address, password, good=True):
    require(client.ehlo("probe.basic.invalid")[0] == 250, "SMTP_EHLO_FAILED")
    try:
        code = client.auth("PLAIN", lambda challenge=None: "\0" + address + "\0" + password)[0]
    except smtplib.SMTPAuthenticationError as error:
        code = error.smtp_code
    require(code == (235 if good else 535), "SMTP_AUTH_FAILED" if good else "SMTP_WRONG_ACCEPTED")


def imap_auth(client, address, password, good=True):
    require(client.login(address, password)[0] == ("OK" if good else "NO"),
            "IMAP_AUTH_FAILED" if good else "IMAP_WRONG_ACCEPTED")


def folders(client):
    status, rows = client.list('""', '"*"')
    require(status == "OK" and rows and len(rows) <= 16, "IMAP_LIST_FAILED")
    names = []
    for row in rows:
        # Fail closed on literals/escaped or nested names; this fixture needs simple folders.
        match = re.fullmatch(rb'\([^\r\n]*\) (?:NIL|"[^"\r\n]*") "?([A-Za-z0-9 _/-]+)"?', row)
        require(match is not None, "MALFORMED_RESPONSE")
        names.append(match[1].decode("ascii"))
    require(len(set(n.casefold() for n in names)) == len(names), "DUPLICATE_MAILBOX")
    require("INBOX" in names, "INBOX_UNAVAILABLE")
    return names


def message(run_id):
    identifier = "<" + run_id + "." + uuid.uuid4().hex + "@basic.invalid>"
    return identifier, ("Message-ID: " + identifier + "\r\nFrom: probe@basic.invalid\r\n"
                        "Subject: Synthetic persona protocol check\r\n\r\nSynthetic check.\r\n").encode("ascii")


def send(client, recipient, body):
    require(client.mail("probe@basic.invalid")[0] == 250, "SMTP_MAIL_FAILED")
    require(client.rcpt(recipient)[0] == 250, "SMTP_RECIPIENT_FAILED")
    require(client.data(body)[0] == 250, "SMTP_DATA_FAILED")


def inspect(client, folder, identifiers):
    status, selected = client.select('"' + folder + '"', readonly=True)
    require(status == "OK", "FOLDER_UNAVAILABLE")
    require(len(selected) == 1 and isinstance(selected[0], bytes)
            and re.fullmatch(rb"[0-9]{1,10}", selected[0]), "MALFORMED_RESPONSE")
    exists = int(selected[0])
    require(exists <= 128, "RESPONSE_LIMIT")
    counts = dict.fromkeys(identifiers, 0)
    if exists == 0:
        return counts
    # Pinned smtp4dev 3.15.0 answers UID SEARCH in Sent with INBOX UIDs; UID FETCH
    # then returns no data. Measured for #1668.
    # Enumerate the selected folder by sequence, retaining each returned real UID.
    status, data = client.fetch("1:*", "(UID BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)])")
    require(status == "OK", "IMAP_FETCH_FAILED")
    require(isinstance(data, list) and len(data) <= 256, "RESPONSE_LIMIT")
    sequences, uids = set(), set()
    for item in data:
        if item == b")":
            continue
        require(isinstance(item, tuple) and len(item) == 2
                and all(isinstance(part, bytes) for part in item), "MALFORMED_RESPONSE")
        match = re.fullmatch(rb"([1-9][0-9]{0,9}) \(UID ([1-9][0-9]{0,9}) BODY\[HEADER.FIELDS \(MESSAGE-ID\)\] \{([0-9]+)\}", item[0], re.IGNORECASE)
        require(match is not None, "MALFORMED_RESPONSE")
        sequence, uid, size = map(int, match.groups())
        require(1 <= sequence <= exists and sequence not in sequences and uid not in uids
                and size == len(item[1]), "MALFORMED_RESPONSE")
        require(size <= LITERAL_LIMIT, "RESPONSE_LIMIT")
        sequences.add(sequence)
        uids.add(uid)
        headers = BytesParser().parsebytes(item[1], headersonly=True).get_all("Message-ID", [])
        for identifier in identifiers:
            counts[identifier] += sum(str(h).strip() == identifier for h in headers)
    require(len(sequences) == exists, "MALFORMED_RESPONSE")
    return counts


def run(config, secrets, operation="readiness", factory=client_factory):
    """secrets may be a lazy private-descriptor reader; validation precedes its use."""
    assertions = []
    role, check = "all", "input"
    run_id = uuid.uuid4().hex
    try:
        require(operation in ("readiness", "contract"), "INPUT_REJECTED")
        require(len(json.dumps(config)) <= INPUT_LIMIT, "INPUT_REJECTED")
        validate(config)
        secrets = secrets() if callable(secrets) else secrets
        require(set(secrets) == set(ROLES), "INPUT_REJECTED")
        for credentials in secrets.values():
            require(set(credentials) == {"smtp", "imap"} and all(
                isinstance(p, str) and 1 <= len(p) <= 256 and p.isascii()
                and all(32 <= ord(c) <= 126 for c in p) for p in credentials.values()), "INPUT_REJECTED")
        deadline = time.monotonic() + 60
        for role in ROLES:
            for protocol in ("smtp", "imap"):
                check = protocol + "_readiness"
                with session(factory, protocol, config, deadline) as client:
                    address, password = config["personas"][role], secrets[role][protocol]
                    (smtp_auth if protocol == "smtp" else imap_auth)(client, address, password)
                    if protocol == "imap":
                        require("Sent" in folders(client), "SENT_UNAVAILABLE")
                assertions.append({"role": role, "check": check, "code": "OK"})
                if operation == "contract":
                    check = protocol + "_wrong_password"
                    with session(factory, protocol, config, deadline) as client:
                        wrong = password[:-1] + ("!" if password[-1] != "!" else "?")
                        (smtp_auth if protocol == "smtp" else imap_auth)(client, address, wrong, False)
                    assertions.append({"role": role, "check": check, "code": "OK"})
        if operation == "contract":
            role, check = "all", "smtp_anonymous"
            with session(factory, "smtp", config, deadline) as client:
                require(client.ehlo("probe.basic.invalid")[0] == 250, "SMTP_EHLO_FAILED")
                code = client.mail("probe@basic.invalid")[0]
                if code == 250:
                    code = client.rcpt(config["personas"]["admin"])[0]
                if code == 250:
                    code = client.docmd("DATA")[0]
                require(code == 530, "SMTP_ANONYMOUS_NOT_REJECTED")
            assertions.append({"role": role, "check": check, "code": "OK"})
            expected = {}
            check = "smtp_delivery"
            with session(factory, "smtp", config, deadline) as client:
                smtp_auth(client, config["personas"]["admin"], secrets["admin"]["smtp"])
                for recipient_role in (*ROLES, "catch_all"):
                    identifier, body = message(run_id)
                    recipient = config["personas"].get(recipient_role, "unmatched-" + uuid.uuid4().hex + "@basic.invalid")
                    expected[identifier] = (config["catch_all"] if recipient_role == "catch_all" else recipient_role, "INBOX")
                    send(client, recipient, body)
            for role in ROLES:
                check = "sent_append"
                with session(factory, "imap", config, deadline) as client:
                    imap_auth(client, config["personas"][role], secrets[role]["imap"])
                    require("Sent" in folders(client), "SENT_UNAVAILABLE")
                    identifier, body = message(run_id)
                    expected[identifier] = (role, "Sent")
                    require(client.append('"Sent"', None, None, body)[0] == "OK", "IMAP_APPEND_FAILED")
                assertions.append({"role": role, "check": check, "code": "OK"})
            # Three bounded, read-only polls; never retry a send or APPEND.
            for attempt in range(3):
                complete = True
                for role in ROLES:
                    check = "folder_isolation"
                    with session(factory, "imap", config, deadline) as client:
                        imap_auth(client, config["personas"][role], secrets[role]["imap"])
                        listed = folders(client)
                        require("Sent" in listed, "SENT_UNAVAILABLE")
                        for folder in listed:
                            for identifier, count in inspect(client, folder, expected).items():
                                wanted = int(expected[identifier] == (role, folder))
                                require(count <= wanted, "DUPLICATE_OR_FOREIGN_DELIVERY")
                                complete = complete and count == wanted
                if complete:
                    break
                if attempt < 2:
                    time.sleep(0.25)
            require(complete, "DELIVERY_MISSING")
            assertions.extend({"role": r, "check": c, "code": "OK"} for r in ROLES
                              for c in ("inbox_isolation", "sent_fetch"))
            assertions.append({"role": config["catch_all"], "check": "catch_all", "code": "OK"})
        return {"code": "READINESS_OK" if operation == "readiness" else "CONTRACT_PROTOCOL_OK",
                "run_id": run_id,
                "transport": "socket" if factory is client_factory else "scripted", "assertions": assertions,
                "limitations": ["SERVER_MAILBOX_INVENTORY_REQUIRED", "SENT_SEARCH_RECOVERY_UNPROVEN"]}
    except Exception as error:
        code = str(error) if isinstance(error, Failure) and str(error) in ERROR_CODES else (
            "TIMEOUT" if isinstance(error, TimeoutError) else "PROTOCOL_ERROR")
        return {"code": code, "run_id": run_id,
                "assertions": assertions + [{"role": role, "check": check, "code": code}]}


def read_json(stream):
    data = stream.read(INPUT_LIMIT + 1)
    require(len(data) <= INPUT_LIMIT, "INPUT_REJECTED")
    return json.loads(data)


def prepare(config, batch):
    """Private adapter input, NOT smtp4dev settings: rendering awaits pinned-server evidence.

    Only exact recipient intent is supplied. The proven runtime adapter must retain private
    settings, reuse the built-in Default and implement a separate unmatched-only catch-all.
    """
    validate(config)
    require(isinstance(batch, list) and len(batch) == 3, "INPUT_REJECTED")
    require([entry["role"] for entry in batch] == list(ROLES), "INPUT_REJECTED")
    users = []
    for entry in batch:
        role, username, password = entry["role"], entry["username"], entry["password"]
        require(username == config["personas"][role], "INPUT_REJECTED")
        require(isinstance(password, str) and 8 <= len(password) <= 128
                and all(32 <= ord(c) <= 126 for c in password), "INPUT_REJECTED")
        users.append({"role": role, "username": username, "password": password,
                      "recipient": username})
    return {"environment": config["environment"], "users": users,
            "policy": {"capture_only": True, "authentication_required": True,
                       "catch_all": "unmatched-only", "built_in_default": "reuse"}}


def main():
    # Public config on fd 3, secrets on stdin. No path, URL, credential or raw error in output.
    try:
        require(len(sys.argv) == 2 and sys.argv[1] in ("readiness", "contract", "prepare"), "INPUT_REJECTED")
        with open(3, "rb", closefd=False) as stream:
            config = read_json(stream)
        if sys.argv[1] == "prepare":
            # fd 4 is a private pipe to the selected adapter, never stdout or an artifact.
            mode = os.fstat(4).st_mode
            require(stat.S_ISFIFO(mode) or stat.S_ISSOCK(mode), "INPUT_REJECTED")
            prepared = prepare(config, read_json(sys.stdin.buffer))
            with open(4, "w", closefd=False) as stream:
                json.dump(prepared, stream)
            result = {"code": "PREPARED", "assertions": []}
        else:
            result = run(config, lambda: read_json(sys.stdin.buffer), sys.argv[1])
    except Exception:
        result = {"code": "INPUT_REJECTED", "assertions": []}
    print(json.dumps(result))
    return 0 if result["code"] in ("PREPARED", "READINESS_OK", "CONTRACT_PROTOCOL_OK") else 1


if __name__ == "__main__":
    sys.exit(main())
