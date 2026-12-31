"""The work of bin/ai-log-sort.sh: preview, backup check, manifest, rename, comparison."""
import argparse
from collections import Counter
from contextlib import suppress
from datetime import datetime
import fcntl
import fnmatch
import hashlib
import os
from pathlib import Path
import re
import stat
import sys
import time

sys.dont_write_bytecode = True
from journal_paths import DATED, STAGING, Unsafe, day_folder, entry_path, is_entry, open_file, real_folder

TOP_FILES = ("README.md", "ollama-crew.jsonl")
OWN = (STAGING, ".DS_Store")
CONFLICT = "the same name is already in its day folder"
LINKED = "its day folder is a symbolic link"
BLOCKED = "a file is in the way of its day folder"
SHOWN = 50


def dated(name, pattern):
    """A log name by the pattern of the repository, with a real date."""
    try:
        datetime.strptime(name[:15], "%Y%m%d-%H%M%S")
    except ValueError:
        return False
    return bool(pattern.fullmatch(name))


def same_file(source, target, source_fd=None, target_fd=None):
    """One regular file under both names: a move that was interrupted between link and unlink."""
    try:
        found = os.stat(source, dir_fd=source_fd, follow_symlinks=False)
        return stat.S_ISREG(found.st_mode) and os.path.samestat(found, os.lstat(target, dir_fd=target_fd))
    except OSError:
        return False


def day_of(log, name, create=True):
    """The opened day folder of a name."""
    return real_folder(log, *DATED.match(name).groups(), create=create, mode=0o777)


def blocked(log, folder):
    """A file where a folder of the day has to be."""
    return any(os.path.lexists(part) and not os.path.isdir(part) for part in (folder, *folder.parents) if log in part.parents)


def scan(log, pattern):
    moves, stays = [], {}

    def stay(reason, name):
        stays.setdefault(reason, []).append(name)

    with os.scandir(log) as entries:
        for entry in sorted(entries, key=lambda item: item.name):
            name = entry.name
            if name in OWN:
                continue
            if name in TOP_FILES:
                stay("belongs at the top", name)
            elif entry.is_symlink():
                stay("symbolic link", name)
            elif entry.is_dir():
                if not re.fullmatch(r"\d{4}", name):
                    stay("foreign folder", name)
            elif not entry.is_file(follow_symlinks=False) or not dated(name, pattern):
                stay("foreign file or name without a date", name)
            else:
                folder = day_folder(log, name)
                if folder is None:
                    stay(LINKED, name)
                elif blocked(log, folder):
                    stay(BLOCKED, name)
                elif os.path.lexists(folder / name) and not same_file(log / name, folder / name):
                    stay(CONFLICT, name)
                else:
                    moves.append(name)
    return moves, stays


def digest(path, dir_fd=None):
    """Size and SHA-256 of a regular file; a link is not followed."""
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dir_fd)
    with os.fdopen(fd, "rb") as stream:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise OSError("not a regular file")
        checksum, size = hashlib.sha256(), 0
        while chunk := stream.read(1 << 20):
            checksum.update(chunk)
            size += len(chunk)
    return size, checksum.hexdigest()


def listed(names):
    more = f" and {len(names) - SHOWN} more" if len(names) > SHOWN else ""
    return ", ".join(repr(name) if not name.isprintable() else name for name in names[:SHOWN]) + more


def report(log, moves, stays):
    print(f"Log folder: {log}")
    if moves:
        print("Files to move into their day folders, per month:")
        for month, count in sorted(Counter(f"{name[:4]}-{name[4:6]}" for name in moves).items()):
            print(f"  {month}: {count}")
    print(f"To move: {len(moves)}")
    for reason, names in stays.items():
        print(f"Stays, {reason} ({len(names)}): {listed(names)}")


def check_backup(log, backup, moves):
    """Every file to move has a copy with the same content in the backup, at its top or in its day folder.
    Returns size and checksum of each, as compared."""
    real, source = backup.resolve(), log.resolve()
    if not backup.is_dir() or real == source or source in real.parents:
        sys.exit(f"ERROR: --backup {backup} is not a folder outside of {log}. Nothing was moved.")
    sums, missing = {}, []
    for name in moves:
        try:
            sums[name] = digest(log / name)
            copy = entry_path(backup, name)
            good = (copy is not None and is_entry(copy) and not os.path.samefile(copy, log / name)
                    and digest(copy) == sums[name])
        except OSError:
            good = False
        if not good:
            missing.append(name)
    if missing:
        sys.exit(f"ERROR: the backup does not hold {len(missing)} of {len(moves)} files with the same content: "
                 f"{listed(missing)}\nPass the folder of a fresh copy of the log folder. Nothing was moved.")
    return sums


def write_manifest(state, moves, sums):
    """The manifest appears complete or not at all: a draft is written, flushed and then given its name.
    state is the opened state folder."""
    name = f"manifest-{time.strftime('%Y%m%d-%H%M%S')}-{os.getpid()}.tsv"
    draft = name + ".tmp"
    with os.fdopen(open_file(state, draft, os.O_CREAT | os.O_EXCL | os.O_WRONLY), "w", encoding="utf-8") as stream:
        for entry in moves:
            size, checksum = sums[entry]
            stream.write(f"{entry}\t{size}\t{checksum}\n")
        stream.flush()
        os.fsync(stream.fileno())
    os.link(draft, name, src_dir_fd=state, dst_dir_fd=state)
    os.unlink(draft, dir_fd=state)
    os.fsync(state)
    return name


def settle(log, folder, run, name, day):
    """Drop a staged name that is a second name of the file in its day folder. A regular file that is not goes back to
    the top; anything else, or a top name that is taken again, stays staged: nothing is deleted that has no second name.
    True if it was the second name. folder and day are the opened run and day folders, day is None if missing."""
    staged, top = log / STAGING / run / name, log / name
    if not is_entry(name, dir_fd=folder):
        print(f"Kept: {staged} is not a regular file.", file=sys.stderr)
        return False
    if day is not None and same_file(name, name, folder, day):
        os.unlink(name, dir_fd=folder)
        return True
    try:
        # A run that stopped between this link and the unlink has left the top name in place already.
        if not same_file(name, top, folder):
            os.link(name, top, src_dir_fd=folder, follow_symlinks=False)
    except OSError as error:
        print(f"Kept: {staged} is not the file in the day folder and cannot go back to {top} ({error.strerror}).",
              file=sys.stderr)
        return False
    os.unlink(name, dir_fd=folder)
    print(f"Put back: {name} was replaced while moving; the new file is at the top again.", file=sys.stderr)
    return False


def held(folder, name):
    """Anything, also a link, has the name in the opened folder."""
    try:
        os.stat(name, dir_fd=folder, follow_symlinks=False)
    except FileNotFoundError:
        return False
    return True


MADE = set()  # run folders created by this process, the only folders it removes


def retire(log, name, day, run):
    """Drop the top name of a file that is linked in its day folder. Others can write that name, so it is never unlinked:
    it is renamed into the private folder of this run, which takes exactly what stands there, and judged there."""
    with real_folder(log, STAGING) as staging, suppress(FileExistsError):
        os.mkdir(run, 0o700, dir_fd=staging)
        MADE.add(run)
    with real_folder(log, STAGING, run) as folder:
        if held(folder, name):
            print(f"Kept: {log / STAGING / run / name} holds an earlier file of this run; {name} stays at the top.",
                  file=sys.stderr)
            return False
        os.rename(log / name, name, dst_dir_fd=folder)
        return settle(log, folder, run, name, day)


def left_over(log):
    """The names left in the run folders of earlier runs. All folders are checked before anything in them is touched."""
    runs, staged = [], []
    with real_folder(log, STAGING, create=False) as staging:
        if staging is not None:
            runs = sorted(name for name in os.listdir(staging) if name.startswith("sort-"))
    for run in runs:
        with real_folder(log, STAGING, run, create=False) as folder:
            if folder is not None:
                staged += [(run, name) for name in sorted(os.listdir(folder))]
    return staged


def remove_empty(log, run):
    if run not in MADE:
        return
    with real_folder(log, STAGING, create=False) as staging:
        if staging is not None:
            with suppress(OSError):
                os.rmdir(run, dir_fd=staging)


def settle_left_over(log, pattern):
    """Settle what an earlier run left, by the same rule, if the scan would take the name and it is a regular file.
    Returns the paths that stay staged."""
    kept = []
    for run, name in left_over(log):
        with real_folder(log, STAGING, run, create=False) as folder:
            if folder is None:
                continue
            if dated(name, pattern) and is_entry(name, dir_fd=folder):
                try:
                    with day_of(log, name, create=False) as day:
                        settle(log, folder, run, name, day)
                except Unsafe as error:
                    print(f"Kept: {log / STAGING / run / name}: {error}", file=sys.stderr)
            if held(folder, name):
                kept.append(log / STAGING / run / name)
    return kept


def differences(log, manifest, moved, run, pattern):
    """The files of a manifest that are not where they belong with the size and checksum of before. After a move that is
    the day folder; a file of an interrupted earlier run may also still be at the top. manifest holds its lines."""
    wrong, count = [], 0
    for line in manifest:
        name = line.split("\t")[0]
        count += 1
        # What is not a log name is foreign content and is not printed.
        shown = name if dated(name, pattern) else f"line {count}"
        try:
            _, size, checksum = line.split("\t")
            if not dated(name, pattern):
                raise ValueError("not a log name")
            expected, top = (int(size), checksum), log / name
            with day_of(log, name, create=False) as day:
                if day is not None and same_file(top, name, target_fd=day):
                    retire(log, name, day, run)
                if day is not None and held(day, name):
                    good = (is_entry(name, dir_fd=day) and digest(name, dir_fd=day) == expected
                            and not os.path.lexists(top))
                else:
                    good = not moved and is_entry(top) and digest(top) == expected
        except (OSError, TypeError, ValueError, Unsafe):
            good = False
        if not good:
            wrong.append(shown)
    return wrong, count


def compare(log, state, manifest, run, pattern, moved=False):
    with os.fdopen(open_file(state, manifest, os.O_RDONLY), encoding="utf-8", errors="replace") as stream:
        lines = stream.read().splitlines()
    wrong, count = differences(log, lines, moved, run, pattern)
    if wrong:
        what = "were not moved or differ from" if moved else "differ from"
        sys.exit(f"ERROR: {len(wrong)} of {count} files {what} {manifest}: {listed(wrong)}\n"
                 "Compare them with the backup. The manifest stays open; move it away once they are settled.")
    verified = manifest.removesuffix(".tsv") + ".verified"
    try:
        os.link(manifest, verified, src_dir_fd=state, dst_dir_fd=state, follow_symlinks=False)
    except FileExistsError:
        # The same file under both names: a run stopped between this link and the unlink.
        if not same_file(manifest, verified, state, state):
            sys.exit(f"ERROR: {verified} is already there; {manifest} stays open.")
    os.unlink(manifest, dir_fd=state)
    return count


def move(log, moves, run):
    """Link into the day folder, then retire the old name: a link never replaces a file, a rename would."""
    days = set()
    for name in moves:
        source = log / name
        try:
            with day_of(log, name) as day:
                try:
                    os.link(source, name, dst_dir_fd=day, follow_symlinks=False)
                except FileExistsError:
                    if not same_file(source, name, target_fd=day):
                        print(f"Not moved: {name} (another file is at the target)", file=sys.stderr)
                        continue
                if retire(log, name, day, run):
                    days.add(DATED.match(name).groups())
        except Unsafe as error:
            print(f"Not moved: {name}: {error}", file=sys.stderr)
        except OSError as error:
            print(f"Not moved: {name} ({error.strerror})", file=sys.stderr)
    for parts in sorted({parts[:depth] for parts in days for depth in range(len(parts) + 1)}):
        with real_folder(log, *parts, create=False) as folder:
            if folder is not None:
                os.fsync(folder)


def main():
    parser = argparse.ArgumentParser(prog="bin/ai-log-sort.sh", description="Sort ai-log/ into day folders.")
    parser.add_argument("log", type=Path, help=argparse.SUPPRESS)
    parser.add_argument("state", type=Path, help=argparse.SUPPRESS)
    parser.add_argument("pattern", help=argparse.SUPPRESS)
    parser.add_argument("--apply", action="store_true", help="move the files (default: preview)")
    parser.add_argument("--backup", type=Path, help="fresh copy of the log folder, needed with --apply")
    args = parser.parse_args()
    log, state = args.log, args.state
    if not log.is_dir():
        sys.exit(f"ERROR: log folder missing: {log}")
    if args.apply and not args.backup:
        parser.error("--apply needs --backup <folder>")

    pattern = re.compile(args.pattern, re.ASCII)
    try:
        sort(log, state, args, pattern)
    except (Unsafe, OSError) as error:
        sys.exit(f"ERROR: {error}")


def sort(log, state, args, pattern):
    if not args.apply:
        staged = [str(log / STAGING / run / name) for run, name in left_over(log)]
        moves, stays = scan(log, pattern)
        report(log, moves, stays)
        if staged:
            print(f"Left in the staging of an earlier run ({len(staged)}), settled by the next --apply: {listed(staged)}")
        print("Preview only, nothing was changed. Move with --apply --backup <folder>.")
        return
    state.parent.mkdir(parents=True, exist_ok=True)
    with real_folder(state.parent, state.name) as folder:
        with os.fdopen(open_file(folder, "lock", os.O_CREAT | os.O_WRONLY | os.O_APPEND), "a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                sys.exit("ERROR: another run is sorting. Nothing was moved.")
            apply(log, state, folder, args.backup, pattern)


def apply(log, state, folder, backup, pattern):
    """All decisions are taken here, under the lock. folder is the opened state folder."""
    # A draft was never published, so nothing was moved under it. Its name is unique, so it stays.
    if drafts := sorted(fnmatch.filter(os.listdir(folder), "manifest-*.tsv.tmp")):
        print(f"Unpublished drafts left in {state}: {listed(drafts)}")
    kept = settle_left_over(log, pattern)
    moves, stays = scan(log, pattern)
    unfinished = sorted(fnmatch.filter(os.listdir(folder), "manifest-*.tsv"))
    run = f"sort-{time.strftime('%Y%m%d-%H%M%S')}-{os.getpid()}"
    try:
        if unfinished:
            # An interrupted run is compared first: its files are at the top or in their day folders. The list of
            # what to move is taken again afterwards, because this finishes some of them.
            if moves:
                check_backup(log, backup, moves)
            for manifest in unfinished:
                print(f"Earlier run compared: {compare(log, folder, manifest, run, pattern)} files as before.")
            moves, stays = scan(log, pattern)
        report(log, moves, stays)
        if moves:
            sums = check_backup(log, backup, moves)
            manifest = write_manifest(folder, moves, sums)
            move(log, moves, run)
            count = compare(log, folder, manifest, run, pattern, moved=True)
            print(f"Moved and compared: {count} files, number, size and checksum as before.")
            print(f"Manifest: {state / manifest.removesuffix('.tsv')}.verified")
        elif not unfinished:
            print("Nothing to sort.")
    finally:
        remove_empty(log, run)
    left = sum(len(stays.get(reason, [])) for reason in (CONFLICT, LINKED, BLOCKED))
    if left:
        sys.exit(f"ERROR: {left} log files could not be moved, see above; settle them by hand.")
    if kept:
        sys.exit(f"ERROR: {len(kept)} files stay in the staging folder: {listed(list(map(str, kept)))}\nSettle them by hand.")


if __name__ == "__main__":
    main()
