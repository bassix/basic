"""One locked publisher for hooks, wrappers and replayable GPU receipts."""
from contextlib import contextmanager, ExitStack
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

sys.dont_write_bytecode = True
from journal_paths import STAGING, Unsafe, day_entries, entry_path, is_entry, open_file, real_folder


def warn(message):
    print(f"ai-log: {message}", file=sys.stderr)


@contextmanager
def locked(state, receipt):
    """Keep the original receipt lock so concurrent replays use the same inode."""
    with ExitStack() as stack:
        try:
            state.parent.mkdir(parents=True, exist_ok=True)
            top = stack.enter_context(real_folder(state.parent, state.name))
            keys = stack.enter_context(real_folder(state.parent, state.name, "keys"))
            # On macOS concurrent first opens with O_CREAT and O_NOFOLLOW
            # can report ENOENT to the loser. Open the winner's inode.
            try:
                fd = open_file(top, ".receipt-publish.lock", os.O_CREAT | os.O_WRONLY | os.O_APPEND)
            except FileNotFoundError:
                fd = open_file(top, ".receipt-publish.lock", os.O_WRONLY | os.O_APPEND)
            stack.callback(os.close, fd)
            fcntl.flock(fd, fcntl.LOCK_EX)
        except (Unsafe, OSError) as error:
            if receipt:
                raise Unsafe(f"{error}, the receipt is not written") from error
            warn(f"state unavailable ({error}), the entry is written without a marker")
            keys = None
        yield keys


def store(folder, name, data, staging=None, top=None):
    """Rename private state, but only link a complete entry into a vacant name."""
    source = folder if staging is None else staging
    slot = f"next-{os.getpid()}-{os.urandom(8).hex()}"
    fd = os.open(slot, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600, dir_fd=source)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        if staging is None:
            os.replace(slot, name, src_dir_fd=source, dst_dir_fd=folder)
            slot = None
        else:
            os.link(slot, name, src_dir_fd=source, dst_dir_fd=folder)
            # An older writer can still claim the top name during publication.
            if top and os.path.lexists(top / name):
                if os.path.samestat(os.lstat(slot, dir_fd=source), os.lstat(name, dir_fd=folder)):
                    os.unlink(name, dir_fd=folder)
                raise FileExistsError("name already in use at the top")
    finally:
        if slot:
            os.unlink(slot, dir_fd=source)
    os.fsync(folder)


def publish_entry(log, path, data, receipt):
    with ExitStack() as stack:
        top = stack.enter_context(real_folder(log))
        try:
            staging = stack.enter_context(real_folder(log, STAGING))
            if not receipt and not os.access(".", os.W_OK | os.X_OK, dir_fd=staging):
                staging = top
        except (Unsafe, OSError):
            if receipt:
                raise
            staging = top
        parts = path.relative_to(log).parts[:-1]
        try:
            folder = stack.enter_context(real_folder(log, *parts, mode=0o777))
            if not os.access(path.parent, os.W_OK | os.X_OK):
                raise PermissionError
        except (Unsafe, OSError):
            warn(f"no day folder for {path.name}, written to the top folder")
            folder = top
            parts = ()
        store(folder, path.name, data, staging, log if parts else None)
        for depth in range(len(parts)):
            with real_folder(log, *parts[:depth]) as parent:
                os.fsync(parent)


def header_lines(entry):
    """Keep only a bounded prefix per line. Descriptions can be arbitrarily long."""
    remaining = os.fstat(entry.fileno()).st_size
    while remaining:
        line = part = entry.readline(min(4096, remaining))
        while part:
            remaining -= len(part)
            if part.endswith(b"\n"):
                yield line
                break
            part = entry.readline(min(4096, remaining))
        else:
            return


def header_of(path):
    """Read only a complete opening header, never metadata quoted in a message."""
    with os.fdopen(open_file(None, path, os.O_RDONLY), "rb") as entry:
        lines = header_lines(entry)
        if not next(lines, b"").startswith(b"#"):
            return None
        if next(lines, None) != b"\n" or next(lines, None) != b"```yaml\n":
            return None
        fields = {}
        for line in lines:
            if line == b"```\n":
                return fields
            if line.startswith(b" ") or b": " not in line:
                continue
            name, value = line.split(b": ", 1)
            if name in fields or len(fields) >= 128:
                return None
            # Never compare a truncated prefix as an identity.
            fields[name] = value[:-1] if value.endswith(b"\n") else b""
    return None


def of_message(fields, key, alias, event):
    """Only legacy receipts can prove ownership without the complete key."""
    if fields is None:
        return False
    actual = fields.get(b"event")
    if actual != event.encode() and not (actual in (b"review", b"answer") and event in ("review", "answer")):
        return False
    if b"journal_key" in fields:
        return fields[b"journal_key"] == key.encode()
    session = fields.get(b"session", b"")
    return bool(alias) and (session == alias.encode() or "gpu-" + hashlib.sha256(session).hexdigest() == alias)


def holds_message(path, key, alias, event):
    try:
        return of_message(header_of(path), key, alias, event)
    except (Unsafe, OSError):
        return False


def previous_entry(log, base, key, alias, event):
    matches = []
    for path in day_entries(log, base):
        if not re.fullmatch(re.escape(base) + r"(?:-\d+)?\.md", path.name):
            continue
        fields = header_of(path)
        if fields is None and alias:
            raise ValueError("incomplete legacy receipt requires inspection")
        if of_message(fields, key, alias, event):
            matches.append(path.name)
    if len(matches) > 1:
        raise ValueError("ambiguous entries require inspection")
    return matches[0] if matches else None


def read_state(folder, name, pattern, limit=256):
    """Missing, empty and unusable state are distinct. Never wait on a FIFO."""
    if folder is None:
        return None
    try:
        with os.fdopen(open_file(folder, name, os.O_RDONLY), "rb") as stream:
            raw = stream.read(limit + 1)
    except FileNotFoundError:
        return ""
    except (Unsafe, OSError):
        return None
    if not raw:
        return "\n"
    text = raw.removesuffix(b"\n").decode("ascii", "replace")
    return text if len(raw) <= limit and re.fullmatch(pattern, text, re.ASCII) else None


def publish(log, keys, key, base, data, alias, event, pattern, child_pair=None):
    """Record the intended name before linking. A retry verifies or repairs it."""
    log.mkdir(parents=True, exist_ok=True)
    marker = read_state(keys, key, pattern)
    if keys is not None and marker is None:
        warn("the marker cannot be used, the entry is written without it")
    target = marker
    if marker == "\n":
        if not alias:
            warn("an empty reservation was abandoned, the message is written")
        target = previous_entry(log, base, key, alias, event)
    if target:
        path = entry_path(log, target)
        if path is not None and is_entry(path) and holds_message(path, key, alias, event):
            if target != marker:
                store(keys, key, (target + "\n").encode())
            return 1, target
    if alias:
        base += "-" + key
    if not re.fullmatch(pattern, base + ".md", re.ASCII):
        raise ValueError("invalid log name")
    data = data.replace(b"```yaml\n", b"```yaml\njournal_key: " + key.encode() + b"\n", 1)
    for number in range(1, 100):
        name = base + ("" if number == 1 else f"-{number}") + ".md"
        path = entry_path(log, name)
        if path is None:
            if alias and number == 1:
                raise ValueError("receipt name is held by a link")
            continue
        if is_entry(path):
            if holds_message(path, key, alias, event):
                if marker is not None and marker != name:
                    store(keys, key, (name + "\n").encode())
                return 1, name
            continue
        if alias and number > 1:
            warn(f"{base}.md holds something else, the entry is {name}")
        if marker is not None and (name != marker or not alias):
            try:
                store(keys, key, (name + "\n").encode())
            except OSError:
                if alias:
                    raise
                warn("the marker could not be written")
        # Only a new submission advances the child. Like a marker, the pair
        # is usable only once the intended entry exists with this key.
        if child_pair:
            slots, label = child_pair
            pair = f"{label} {name} {key}\n".encode()
            for folder, field in slots:
                try:
                    store(folder, field, pair)
                    break
                except OSError:
                    continue
            else:
                warn("child pairing could not be reserved")
        try:
            publish_entry(log, path, data, alias)
        except FileExistsError:
            continue
        return 0, name
    raise ValueError("no free entry name")


def identifier(value):
    return re.sub(r"[^A-Za-z0-9._:-]", "_", str(value or ""))


def name_part(value):
    return re.sub("[^a-z0-9]+", "-", value.lower()).strip("-") or "unknown"


def transcript(path, prompt, answer):
    """Last model and per-message usage, scoped to the current Claude prompt."""
    model, current, seen = "", "", set()
    counts = dict.fromkeys(("input", "output", "cache_read", "cache_creation"), 0)
    if not is_entry(path):
        return "", ""
    try:
        with os.fdopen(open_file(None, path, os.O_RDONLY), "rb") as stream:
            for line in stream:
                row = json.loads(line)
                if not isinstance(row, dict):
                    continue
                if row.get("type") == "user" and row.get("promptId") is not None:
                    current = row["promptId"]
                if row.get("type") != "assistant" or (prompt and prompt != current):
                    continue
                msg = row.get("message") or {}
                model = msg.get("model") or model
                mid = msg.get("id")
                if mid is not None and mid not in seen:
                    seen.add(mid)
                    for field in counts:
                        metric = field + ("_input_tokens" if field.startswith("cache_") else "_tokens")
                        counts[field] += (msg.get("usage") or {}).get(metric, 0)
    except (OSError, Unsafe, ValueError, TypeError, AttributeError):
        return "", ""
    tokens = "tokens:\n" + "".join(f"  {k}: {v}\n" for k, v in counts.items()) if answer else ""
    return model, tokens


def pairing(folder, field, pattern, log, event):
    suffix = r"(?: [a-f0-9]{40}(?:[a-f0-9]{24})?)?" if event == "subagent-prompt" else ""
    value = read_state(folder, field, r"[a-z0-9-]+ " + pattern + suffix, limit=384 if suffix else 320)
    if not value or value == "\n":
        return "", ""
    label, name, *key = value.split()
    try:
        path = entry_path(log, name)
        fields = header_of(path) if path and is_entry(path) else None
        if fields and fields.get(b"event") == event.encode() and (
            not key or fields.get(b"journal_key") == key[0].encode()
        ):
            return label, name
    except (Unsafe, OSError):
        pass
    return "", ""


def child_slots(stack, log, keys, folder, session, child):
    """Only proven absence permits reading or updating a lower priority pair."""
    field = "child-" + hashlib.sha256(f"{session}|{child}".encode()).hexdigest()
    try:
        log.mkdir(parents=True, exist_ok=True)
        staging = stack.enter_context(real_folder(log, STAGING))
    except (Unsafe, OSError):
        warn("child pairing unavailable")
        return []
    slots = []
    for location in (staging, keys):
        slots.insert(0, (location, field))
        if read_state(location, field, ".*", limit=384) != "":
            return slots
    if folder is not None:
        slots.insert(0, (folder, "subagent-" + child))
    return slots


def mask(entry, sender, recipient, secrets):
    """Apply the same redaction to the full entry and separately to both name parts."""
    rule = os.environ["JOURNAL_REDACT_DEF"] + "map(. as $raw | redact | [., . != $raw])"
    output = subprocess.run(["jq", "-c", "--rawfile", "sec", secrets, rule], check=True,
                            input=json.dumps([entry, sender, recipient]).encode(), stdout=subprocess.PIPE)
    (text, changed), *names = json.loads(output.stdout)
    if changed:
        text = text.replace("\n```\n", "\nredacted: true\n```\n", 1)
    return text.encode(), "-".join("redacted" if changed else name_part(name) for name, changed in names)


def hook_message(payload, agent, event, child, anchor, kind):
    """Extract hook data and read any transcript before taking the writer lock."""
    tool = payload.get("tool_input") or {}
    model = payload.get("model")
    path = payload.get("transcript_path") or ""
    suffix = lookup = extra = ""
    answer = event.endswith("answer")
    body = payload.get("last_assistant_message" if answer else "prompt")
    if event == "prompt" and re.sub(r"\s", "", str(body)[:200]).startswith(("<agent-message", "<task-notification")):
        return
    if event == "subagent-prompt":
        if agent == "codex" and child:
            suffix = child
            extra = f"agent_id: {child}\n"
        else:
            body, model = tool.get("prompt"), tool.get("model")
            suffix = identifier(payload.get("tool_use_id"))
            extra = (f'subagent_type: {json.dumps(tool.get("subagent_type") or "general-purpose")}\n'
                     f'description: {json.dumps(tool.get("description") or "")}\n'
                     f'tool_use_id: {json.dumps(payload.get("tool_use_id") or "")}\n')
    elif event == "subagent-answer":
        suffix = lookup = child
        path = payload.get("agent_transcript_path") or ""
        meta = path.removesuffix(".jsonl") + ".meta.json"
        if agent == "claude-code" and is_entry(meta):
            try:
                with os.fdopen(open_file(None, meta, os.O_RDONLY), "rb") as stream:
                    lookup = identifier(json.load(stream).get("toolUseId"))
            except (Unsafe, OSError, ValueError):
                lookup = ""
        extra = f"agent_id: {child}\nagent_type: {json.dumps(kind)}\n"
    if (answer and agent == "claude-code") or (not answer and not model):
        last, usage = transcript(path, anchor if event == "answer" else "", answer)
        model = model or last
        extra += usage
    if body is None:
        body = "(empty)"
    elif not isinstance(body, str):
        body = json.dumps(body)
    return model, suffix, lookup, extra, body


def hook(log, state, pattern, agent, event, issue, secrets):
    payload = json.load(sys.stdin)
    session = identifier(payload.get("session_id")) or "unknown"
    anchor = identifier(payload.get("prompt_id") or payload.get("turn_id"))
    child = identifier(payload.get("agent_id"))
    kind = payload.get("agent_type") or ""
    if event == "prompt" and agent == "codex" and child:
        event = "subagent-prompt"
    peer = name_part(os.getenv("AI_LOG_PEER") or "adam")
    message = hook_message(payload, agent, event, child, anchor, kind)
    if not message:
        return
    model, suffix, lookup, extra, body = message
    os.environ["TZ"] = "Europe/Berlin"
    time.tzset()
    now = time.localtime(int(os.getenv("AI_LOG_NOW") or time.time()))
    when = time.strftime("%Y-%m-%d %H:%M:%S %Z", now)
    with locked(state, False) as keys, ExitStack() as stack:
        folder = None
        if keys is not None and session not in (".", ".."):
            try:
                folder = stack.enter_context(real_folder(state.parent, state.name, agent, session))
            except (Unsafe, OSError):
                warn("session state unavailable")
        turn = prompt = label = counter = ""
        slots = []
        if event.startswith("subagent-") and agent == "codex" and child and keys is not None:
            slots = child_slots(stack, log, keys, folder, session, child)
        sender, recipient = agent, peer
        if event != "prompt":
            if anchor:
                turn, prompt = pairing(folder, "turn-" + anchor, pattern, log, "prompt")
            if not turn:
                turn, prompt = pairing(folder, "last-prompt", pattern, log, "prompt")
        if event == "prompt":
            sender, recipient = peer, agent
            counter = "turn"
        elif event == "subagent-prompt":
            prompt = ""
            if agent == "codex" and child:
                label = name_part(kind or child[:8])
            else:
                counter = "subagent"
        elif event == "subagent-answer":
            if agent == "codex" and child:
                # With no writable reservation a readable pair can be stale.
                prompt = ""
                if any(os.access(".", os.W_OK | os.X_OK, dir_fd=fd) for fd, _ in slots):
                    label, prompt = pairing(*slots[0], pattern, log, "subagent-prompt")
                if not prompt:
                    anchor = ""
            else:
                label, prompt = pairing(folder, "subagent-" + lookup, pattern, log, "subagent-prompt")
            if not label and not kind and not (agent == "codex" and child):
                return
            if not label:
                label = "x-" + name_part(child[:8])
                extra += "mapping: unresolved\n"
            sender, recipient = "subagent-" + label, agent
        if counter:
            current = read_state(folder, counter, "[0-9]{1,15}")
            number = str(int((current or "").strip() or 0) + 1)
            if counter == "turn":
                turn = number
                if not anchor:
                    # Reserve before linking. A crash may skip a number but
                    # must never give the next submission a published key.
                    counter = ""
                    if current is None:
                        turn = ""
                    else:
                        try:
                            store(folder, "turn", (turn + "\n").encode())
                        except OSError:
                            warn("turn could not be reserved")
                            turn = ""
            else:
                label = number
        if event == "answer" and not anchor and turn:
            # A crash can leave last-prompt pointing at an older turn.
            if read_state(folder, "turn", "[0-9]{1,15}") != turn:
                turn = prompt = ""
        # A parent turn alone cannot identify a subagent message. Codex
        # also reuses the child ID across assignments in the same turn.
        subagent = event.startswith("subagent-")
        child_event = subagent and agent == "codex" and child
        needs_pair = subagent and (child_event or not suffix)
        if needs_pair and (not suffix or not anchor):
            anchor = prompt
        if not anchor and (needs_pair or (not subagent and not turn)):
            anchor = os.urandom(16).hex()
            keys = None
            if not subagent:
                folder = None
        if event == "subagent-prompt":
            recipient = "subagent-" + label
            extra += f"subagent_label: {label}\n"
        identity = f"{agent}|{session}|{anchor or turn}|{event}||{suffix}"
        # A supplied ID may also belong to the parent. Distinguish assignments
        # by content and equal replies by their paired submission. Only the
        # final key goes to disk. A Claude tool ID already names one call.
        if child_event or (event == "subagent-answer" and suffix):
            identity += json.dumps([prompt, body])
        key = subprocess.check_output(["git", "hash-object", "--stdin"], input=identity.encode()).decode().strip()
        entry = (f"# {when} · {sender} → {recipient} ({identifier(model) or 'unknown'})\n\n"
                 f"```yaml\nsession: {session}\nturn: {turn or 'null'}\nissue: {issue}\n"
                 f"event: {event}\nanswers: {prompt or 'null'}\n{extra}```\n\n{body}\n")
        data, names = mask(entry, sender, recipient, secrets)
        base = time.strftime("%Y%m%d-%H%M%S-", now) + names
        reservation = (slots, label) if slots and event == "subagent-prompt" else None
        duplicate, name = publish(log, keys, key, base, data, "", event, pattern, reservation)
        if folder is None or (child_event and event == "subagent-prompt"):
            return
        if duplicate:
            path = entry_path(log, name)
            fields = header_of(path) if path else None
            if not of_message(fields, key, "", event) or b"turn" not in fields:
                return
            turn = fields[b"turn"].decode()
            label = fields.get(b"subagent_label", b"").decode()
            if event == "prompt" and not re.fullmatch("[0-9]{1,15}", turn):
                return
            if event == "subagent-prompt" and not re.fullmatch("[a-z0-9-]+", label):
                return
        if counter:
            value = turn if counter == "turn" else label
            if value.isdecimal() and int(value) > int((current or "").strip() or 0):
                store(folder, counter, (value + "\n").encode())
        if event == "prompt":
            pair = f"{turn} {name}\n".encode()
            store(folder, "turn-" + (anchor or turn), pair)
            if not duplicate or turn == (current or "").strip() or not current:
                store(folder, "last-prompt", pair)
        elif event == "subagent-prompt" and suffix:
            store(folder, "subagent-" + suffix, f"{label} {name}\n".encode())


if __name__ == "__main__":
    try:
        if sys.argv[1] == "--hook":
            hook(Path(sys.argv[2]), Path(sys.argv[3]), *sys.argv[4:])
        else:
            log, marker, base, body, alias, event, pattern = sys.argv[1:]
            marker = Path(marker)
            with locked(marker.parent.parent, alias) as keys:
                print(*publish(Path(log), keys, marker.name, base, Path(body).read_bytes(), alias, event, pattern))
    except (Unsafe, OSError) as error:
        sys.exit(f"ERROR: {error}")
    except (ValueError, TypeError, AttributeError, OverflowError, subprocess.SubprocessError) as error:
        if sys.argv[1] == "--hook":
            sys.exit("ai-log: invalid hook data or masking failed")
        sys.exit(f"ERROR: {error}")
