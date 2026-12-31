"""Where a log entry lies: the Python side of journal_path and journal_list in journal.sh."""
from contextlib import contextmanager, suppress
import os
import re
import stat

DATED = re.compile(r"(\d{4})(\d{2})(\d{2})-\d{6}-")
# The private folder of the log, which every reader and the job `ai-log` pass over.
STAGING = ".receipt-staging"


class Unsafe(RuntimeError):
    """A folder or a file of ours that is not a real one: nothing is read, cleaned or written there."""


@contextmanager
def real_folder(root, *parts, create=True, mode=0o700):
    """Opens root/parts one step at a time, without following a link below root, and yields the descriptor to work with
    as dir_fd. A missing folder is created with `mode`, or yields None without `create`."""
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
    try:
        path, missing = root, False
        for part in parts:
            path = path / part
            try:
                if create:
                    with suppress(FileExistsError):
                        os.mkdir(part, mode, dir_fd=fd)
                inner = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            except OSError as error:
                if isinstance(error, FileNotFoundError) and not create:
                    missing = True
                    break
                raise Unsafe(f"{path} has to be a real folder ({error.strerror}); nothing there was touched.") from error
            os.close(fd)
            fd = inner
            if os.fstat(fd).st_uid != os.getuid():
                raise Unsafe(f"{path} belongs to another user; nothing there was touched.")
        yield None if missing else fd
    finally:
        os.close(fd)


def open_file(folder, name, flags):
    """Opens a regular file in an opened folder, never a link. A missing file raises FileNotFoundError."""
    try:
        fd = os.open(name, flags | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=folder)
    except FileNotFoundError:
        raise
    except OSError as error:
        raise Unsafe(f"{name} has to be a regular file ({error.strerror}); nothing was written.") from error
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise Unsafe(f"{name} has to be a regular file; nothing was written.")
    return fd


def day_folder(log, name):
    """The day folder of a name, or None for a name without a date or behind a symbolic link."""
    date = DATED.match(name)
    if not date:
        return None
    folder = log
    for part in date.groups():
        folder = folder / part
        if os.path.islink(folder):
            return None
    return folder


def is_entry(path, dir_fd=None):
    """A regular file; a link is never an entry."""
    try:
        return stat.S_ISREG(os.lstat(path, dir_fd=dir_fd).st_mode)
    except OSError:
        return False


def entry_path(log, name):
    """An existing entry (day folder first, then the top folder), else the place where a new one belongs.
    None if the name is held by something that is no entry."""
    folder = day_folder(log, name)
    for path in ([folder / name] if folder else []) + [log / name]:
        if is_entry(path):
            return path
    date = DATED.match(name)
    if os.path.lexists(log / name) or (date and os.path.lexists(log.joinpath(*date.groups(), name))):
        return None
    return folder / name if folder else log / name


def day_entries(log, name_start):
    """The entries in both layouts whose name starts with name_start (which begins with the date), each name once."""
    folder = day_folder(log, name_start)
    found = {}
    for place in [log] + ([folder] if folder else []):
        found.update((path.name, path) for path in place.glob(f"{name_start}*.md") if is_entry(path))
    return list(found.values())
