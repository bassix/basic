"""Atomic Codex lock reclamation, worker publication and host admission."""

import datetime
from contextlib import contextmanager
import errno
import fcntl
import os
from pathlib import Path
import stat
import subprocess
import sys


def alive(identity, group=False):
    if not identity.isascii() or not identity.isdigit() or not 0 < int(identity) <= 2147483647:
        return True  # Unknown owners are never reclaimed.
    try:
        (os.killpg if group else os.kill)(int(identity), 0)
    except OSError as error:
        return error.errno != errno.ESRCH
    return True


def validate(fd, directory=False, private=False):
    metadata = os.fstat(fd)
    expected = stat.S_ISDIR if directory else stat.S_ISREG
    forbidden = 0o077 if private else 0o022
    if (not expected(metadata.st_mode) or metadata.st_uid != os.geteuid()
            or metadata.st_mode & forbidden or (not directory and metadata.st_nlink != 1)):
        raise PermissionError("Unsafe Codex admission directory or file")


@contextmanager
def directory(path, parent=None, create=False, private=False):
    if create:
        try:
            os.mkdir(path, mode=0o700, dir_fd=parent)
        except FileExistsError:
            pass
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
    try:
        validate(fd, directory=True, private=private)
        yield fd
    finally:
        os.close(fd)


@contextmanager
def protected_file(parent, name, flags, create=False):
    # Exclusive creation never follows a pre-existing owner/guard, including a hard link.
    safe_flags = flags | os.O_NOFOLLOW | os.O_NONBLOCK
    if create:
        try:
            fd = os.open(name, safe_flags | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=parent)
        except FileExistsError:
            if flags & os.O_EXCL:
                raise
            fd = os.open(name, safe_flags, dir_fd=parent)
    else:
        fd = os.open(name, safe_flags, dir_fd=parent)
    try:
        validate(fd)
        with os.fdopen(fd, "a" if flags & os.O_WRONLY else "r", closefd=False) as output:
            yield output
    finally:
        os.close(fd)


def fields(slot):
    try:
        with protected_file(slot, "owner", os.O_RDONLY) as owner:
            return dict(line.split("=", 1) for line in owner.read().splitlines() if "=" in line)
    except FileNotFoundError:
        return {}


def reclaim(parent, name, label):
    try:
        with directory(name, parent=parent) as slot:
            owner = fields(slot)
            if not alive(owner.get("pid", "")) and (
                "worker_pgid" not in owner or not alive(owner["worker_pgid"], group=True)
            ):
                os.unlink("owner", dir_fd=slot)
                os.rmdir(name, dir_fd=parent)
                print(f"Reclaimed Codex lock {label}: owner PID {owner['pid']} is not running", file=sys.stderr)
                return None
            return owner
    except FileNotFoundError:
        return None


def native_groups():
    try:
        processes = subprocess.check_output(
            ["ps", "-axo", "pgid=,comm=,args="], text=True, stderr=subprocess.DEVNULL
        )
        if not processes.strip():
            raise ValueError("empty process snapshot")
        groups = []
        for line in processes.splitlines():
            parts = line.split(None, 2)
            if len(parts) != 3:
                raise ValueError("incomplete process record")
            pgid, command, args = parts
            if not pgid.isascii() or not pgid.isdigit():
                raise ValueError("invalid process group")
            argv = args.split(None, 2)
            if Path(command).name == "codex" and len(argv) > 1 and argv[1] == "exec":
                groups.append(pgid)
        return groups
    except (OSError, subprocess.CalledProcessError, ValueError):
        print(
            "WARNING: resource gate codex host process probe unavailable or invalid; enforcing reservations",
            file=sys.stderr,
        )
        return []


def acquire(base, slots, role, worktree, pid, host):
    base = Path(base)
    base.parent.parent.mkdir(parents=True, exist_ok=True)
    # The host root lives in sticky /tmp: only its owner may traverse it. Refuse an
    # unsafe existing root rather than chmod it and trust attacker-supplied contents.
    with directory(base.parent, create=True, private=host) as parent, protected_file(
        parent, base.name + ".guard", os.O_RDWR, create=True
    ) as guard:
        fcntl.flock(guard, fcntl.LOCK_EX)
        candidates = [base.name if n == 1 else f"{base.name}.{n}" for n in range(1, int(slots) + 1)]
        # Include reservations made under a higher override, too.
        existing = [base.name] + [name for name in os.listdir(parent)
                                  if name.startswith(base.name + ".") and name[len(base.name) + 1:].isdigit()]
        reservations = []
        for slot in existing:
            owner = reclaim(parent, slot, base.parent / slot)
            if owner is not None:
                reservations.append(owner)
        if host:
            # Hold the host guard across the process snapshot and pending-start reservation.
            # A registered worker already present in ps consumes its reservation only once.
            groups = native_groups()
            pending = sum(owner.get("worker_pgid") not in groups for owner in reservations)
            if len(groups) + pending >= int(slots):
                return 2
        for slot in candidates:
            try:
                os.mkdir(slot, mode=0o700, dir_fd=parent)
            except FileExistsError:
                continue
            started = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            with directory(slot, parent=parent) as slot_fd, protected_file(
                slot_fd, "owner", os.O_WRONLY | os.O_EXCL, create=True
            ) as output:
                output.write(f"pid={pid}\nstarted={started}\nrole={role}\nworktree={worktree}\nguard={base}.guard\n")
            print(base.parent / slot)
            return 0
    return 2


def activate(pid, locks, command):
    # Job control has already made this process the worker's group leader. Publish the
    # group before exec, under each acquisition guard. A reclaimed/missing lock or dead
    # wrapper aborts startup, closing the fork/publication race after wrapper SIGKILL.
    for raw in locks:
        if not raw:
            continue
        slot = Path(raw)
        with directory(slot.parent) as parent:
            with directory(slot.name, parent=parent) as slot_fd:
                guard_path = fields(slot_fd).get("guard")
            allowed = {str(slot) + ".guard"}
            if slot.suffix[1:].isdigit():
                allowed.add(str(slot.with_suffix("")) + ".guard")
            if guard_path not in allowed:
                return 1
            with protected_file(parent, Path(guard_path).name, os.O_RDWR) as guard:
                fcntl.flock(guard, fcntl.LOCK_EX)
                with directory(slot.name, parent=parent) as slot_fd:
                    owner = fields(slot_fd)
                    if owner.get("pid") != pid or not alive(pid):
                        return 1
                    with protected_file(slot_fd, "owner", os.O_WRONLY | os.O_APPEND) as output:
                        output.write(f"worker_pgid={os.getpgrp()}\n")
    os.execvp(command[0], command)


if __name__ == "__main__":
    if sys.argv[1] == "acquire":
        sys.exit(acquire(*sys.argv[2:7], host=sys.argv[7:] == ["host"]))
    separator = sys.argv.index("--", 3)
    sys.exit(activate(sys.argv[2], sys.argv[3:separator], sys.argv[separator + 1:]))
