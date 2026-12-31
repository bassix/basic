#!/bin/bash
# Native advisory lease/export/cutoff boundary. Synthetic files only; no application database or Docker.
set -eu
. "$(dirname "$0")/lib.sh"
python3 - "$T_ROOT" "$T_DIR" <<'PY'
import fcntl
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

repo, work = Path(sys.argv[1]), Path(sys.argv[2]).resolve() # a link in the path of the storage is refused, and a Mac has one there
php = shutil.which('php')
source_code = (repo / 'backend/bin/mail-lock.php').read_text()
# Stop the real exporter in the middle of copying, while its real flock is held.
shim = '''namespace ExportBoundary;
use \\RuntimeException;
use \\Throwable;
function stream_copy_to_stream($input, $output, $length) {
    if (getenv("EXPORT_COPY_FAIL")) {
        $bytes = stream_get_contents($input);
        $bytes = getenv("EXPORT_COPY_FAIL") === "short"
            ? substr($bytes, 0, strpos($bytes, "\\n", strpos($bytes, "\\n") + 1) + 1)
            : str_replace("000000000002", "000000000003", $bytes);
        return fwrite($output, $bytes);
    }
    $first = \\stream_copy_to_stream($input, $output, 64);
    file_put_contents(getenv("EXPORT_ENTERED"), "mid-copy");
    $deadline = microtime(true) + 10;
    while (!file_exists(getenv("EXPORT_RELEASE"))) {
        if (microtime(true) > $deadline) throw new \\RuntimeException("test barrier timed out");
        usleep(1000);
    }
    return $first + \\stream_copy_to_stream($input, $output, $length - $first);
}
function scandir($path) { return getenv("EXPORT_UNREADABLE") ? false : \\scandir($path); }
function fsync($stream) {
    $path = stream_get_meta_data($stream)["uri"];
    $failure = getenv("EXPORT_SYNC_FAIL");
    if (($failure === "file" && $path === getenv("EXPORT_DEST"))
        || ($failure === "directory" && $path === realpath(dirname(getenv("EXPORT_DEST"))))) return false;
    return \\fsync($stream);
}
'''
shim_path = work / 'export-boundary.php'
shim_path.write_text(source_code.replace('declare(strict_types=1);', 'declare(strict_types=1);\n' + shim))
original = b''.join((f'{{"id":"01952120-4589-7000-8000-{i:012d}","at":"2026-11-10T00:00:00+00:00","op":"01952120-4589-7000-9000-{i:012d}","state":"pending"}}\n' + f'{{"op":"01952120-4589-7000-9000-{i:012d}","state":"committed"}}\n').encode() for i in (1, 2))
expected = hashlib.sha256(original).hexdigest()
checks = 0

def check(condition, message):
    global checks
    assert condition, message
    checks += 1
    print('  ok  ' + message)

def await_file(path, process):
    deadline = time.monotonic() + 5
    while not path.exists():
        assert process.poll() is None, process.communicate()
        assert time.monotonic() < deadline, 'capture did not reach barrier'
        time.sleep(.005)

for mutation in ('truncate', 'replace', 'append'):
    root = work / mutation
    root.mkdir(mode=0o700)
    journal = root / 'deletions.jsonl'
    journal.write_bytes(original)
    journal.chmod(0o600)
    dest, entered, release = (root / name for name in ('export.jsonl', 'entered', 'release'))
    env = dict(os.environ, EXPORT_ENTERED=str(entered), EXPORT_RELEASE=str(release), EXPORT_DEST=str(dest), EXPORT_SYNC_FAIL='none')
    proc = subprocess.Popen([php, str(shim_path), str(root), '--export-deletions', str(dest)], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    await_file(entered, proc)
    lock = (root / '.snapshot.lock').open('r+')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        check(True, mutation + ' writer is excluded DURING export capture by the real shared lease')
    else:
        raise AssertionError('export did not hold the journal writer lease')
    check(journal.read_bytes() == original, mutation + ' cannot change the source before cutoff')
    release.touch()
    stdout, stderr = proc.communicate(timeout=5)
    check(proc.returncode == 0 and stdout.decode().strip() == expected, mutation + ' complete export seal is acknowledged')
    check(dest.read_bytes() == original, mutation + ' export includes BOTH committed deletions')
    check(journal.read_bytes() == original, mutation + ' exporter leaves original unchanged')
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    if mutation == 'truncate':
        journal.write_bytes(original.splitlines(keepends=True)[0])
    elif mutation == 'replace':
        replacement = root / 'replacement'
        replacement.write_bytes(b'')
        replacement.replace(journal)
    else:
        with journal.open('ab') as output:
            output.write(b'post-cutoff-operation\n')
    fcntl.flock(lock, fcntl.LOCK_UN)
    lock.close()
    check(dest.read_bytes() == original and hashlib.sha256(journal.read_bytes()).hexdigest() != expected, mutation + ' after release is explicitly outside the sealed cutoff')

# Export must wait for a writer already holding the SAME live lock before it reads any byte.
root = work / 'prior-writer'
root.mkdir()
journal = root / 'deletions.jsonl'
journal.write_bytes(original[:len(original)//2]); journal.chmod(0o600)
lock = (root / '.snapshot.lock').open('w')
fcntl.flock(lock, fcntl.LOCK_EX)
dest = root / 'export.jsonl'
proc = subprocess.Popen([php, str(repo / 'backend/bin/mail-lock.php'), str(root), '--export-deletions', str(dest)], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
time.sleep(.15)
check(not dest.exists() and proc.poll() is None, 'an in-flight writer excludes export before capture')
journal.write_bytes(original)
fcntl.flock(lock, fcntl.LOCK_UN); lock.close()
stdout, stderr = proc.communicate(timeout=5)
check(proc.returncode == 0 and stdout.decode().strip() == expected and dest.read_bytes() == original, 'the operation completed before lock acquisition is included in the cutoff')

for failure in ('short', 'corrupt'):
    dest = root / ('copy-failed-' + failure)
    env = dict(os.environ, EXPORT_COPY_FAIL=failure)
    result = subprocess.run([php, str(shim_path), str(root), '--export-deletions', str(dest)], env=env, capture_output=True)
    check(result.returncode != 0 and result.stdout == b'', failure + ' source copy cannot publish a trusted seal')
    check(journal.read_bytes() == original, failure + ' source copy leaves original bytes intact')

for failure in ('file', 'directory'):
    dest = root / ('failed-' + failure)
    entered, release = root / ('entered-' + failure), root / ('release-' + failure)
    release.touch()
    env = dict(os.environ, EXPORT_ENTERED=str(entered), EXPORT_RELEASE=str(release), EXPORT_DEST=str(dest), EXPORT_SYNC_FAIL=failure)
    result = subprocess.run([php, str(shim_path), str(root), '--export-deletions', str(dest)], env=env, capture_output=True)
    check(result.returncode != 0 and result.stdout == b'', failure + ' sync failure publishes no trusted seal')
    check(journal.read_bytes() == original, failure + ' sync failure leaves the source intact')
result = subprocess.run([php, str(repo / 'backend/bin/mail-lock.php'), str(root), '--export-deletions', str(root / 'export.jsonl')], capture_output=True)
check(result.returncode != 0 and result.stdout == b'', 'an existing export is never overwritten or resealed')
check((root / 'export.jsonl').read_bytes() == original, 'existing sealed bytes are preserved')
# An installation on which no enquiry was ever deleted has no journal. Its export is empty and sealed like any other. Everything that is not certainly
# "no journal" stays refused, and nothing appears under its name.
def fresh_export(name, prepare, script=repo / 'backend/bin/mail-lock.php', **variables):
    storage = work / name
    storage.mkdir()
    prepare(storage)
    target = work / (name + '.export')
    return storage, target, subprocess.run([php, str(script), str(storage), '--export-deletions', str(target)], env=dict(os.environ, **variables), capture_output=True, timeout=20)

storage, dest, result = fresh_export('never-deleted', lambda storage: ((storage / 'newsletter-erasures.jsonl').write_text('x'), (storage / '.snapshot.lock').touch()))
check(result.returncode == 0 and result.stdout.decode().strip() == hashlib.sha256(b'').hexdigest(), 'without a journal the export succeeds with the checksum of an empty list')
check(dest.is_file() and dest.read_bytes() == b'' and dest.stat().st_mode & 0o777 == 0o600, 'the export is empty and private')
check(b'no contact enquiry has been deleted' in result.stderr and b'if you know of a deleted one, stop' in result.stderr and result.stderr.count(b'\n') == 1, 'one sentence says what this means and when to stop')
check(str(storage).encode() in result.stderr, 'and names the storage, so that a wrong path is noticed')
check(b'0 deletions, from ' in result.stderr, 'with the number')
check(not os.path.lexists(storage / 'deletions.jsonl'), 'the live journal is not created')
def export(root, target):
    return subprocess.run([php, str(repo / 'backend/bin/mail-lock.php'), str(root), '--export-deletions', str(target)], capture_output=True, timeout=40)
def refused(result, target, said, message):
    check(result.returncode == 1 and result.stdout == b'' and said in result.stderr and not os.path.lexists(target), message)
# The wrong folder has no journal either. An empty export from there would bring back every enquiry that was deleted since the backup.
behind = work / 'behind'; behind.mkdir(); (behind / 'inner').mkdir()
(work / 'linked').symlink_to(behind); (work / 'nowhere-root').symlink_to(work / 'gone')
dest = work / 'linked.export'
for used in (False, True):
    if used:
        (behind / '.snapshot.lock').touch(); (behind / 'inner/.snapshot.lock').touch()
    before = sorted(str(path) for path in behind.rglob('*'))
    for root in (str(work / 'linked'), str(work / 'linked') + '/', str(work / 'linked/inner'), str(work / 'linked/./inner/..')):
        refused(export(root, dest), dest, b'is a link, and an export from the wrong folder', f'{root[len(str(work)):]}: a link in the path of the storage is refused' + (', also to one that is in use' if used else ''))
    check(before == sorted(str(path) for path in behind.rglob('*')), 'and nothing appears behind it, no lock either')
result = export(work / 'linked', dest)
check(f'The path leads to {behind}. '.encode() in result.stderr, 'the message has the path without the link')
result = export(behind, dest)
check(result.returncode == 0 and str(behind).encode() in result.stderr, 'which is taken'); dest.unlink()
refused(export(work / 'nowhere-root', dest), dest, b'The link leads nowhere', 'a link to nothing is refused as well')
unused = work / 'unused'; unused.mkdir()
for turn in ('first', 'second'):
    refused(export(unused, dest), dest, b'was never used as a mail storage', f'a folder without the lock file, as under a disk that is not mounted, is refused, {turn} call')
check(list(unused.iterdir()) == [], 'and stays empty')
for kind in ('link', 'folder'):
    root, other = work / f'exchanged-{kind}', work / f'other-{kind}'
    root.mkdir(); other.mkdir(); (root / 'deletions.jsonl').write_bytes(original); (root / 'deletions.jsonl').chmod(0o600)
    lock = (root / '.snapshot.lock').open('w'); (other / '.snapshot.lock').touch()
    fcntl.flock(lock, fcntl.LOCK_EX)
    proc = subprocess.Popen([php, str(repo / 'backend/bin/mail-lock.php'), str(root), '--export-deletions', str(dest)], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    time.sleep(.5)
    check(proc.poll() is None, f'control: the export waits, {kind}')
    root.rename(work / f'former-{kind}')
    root.symlink_to(other) if kind == 'link' else other.rename(root)
    fcntl.flock(lock, fcntl.LOCK_UN); lock.close()
    stdout, stderr = proc.communicate(timeout=20)
    check(proc.returncode == 1 and stdout == b'' and (b'is a link' in stderr or b'was exchanged during the export' in stderr) and not dest.exists(), f'a storage that is exchanged for a {kind} while the export waits is refused')
storage, dest, result = fresh_export('emptied', lambda storage: ((storage / 'deletions.jsonl').touch(0o600), (storage / '.snapshot.lock').touch()))
check(result.returncode == 0 and b'0 deletions, from ' in result.stderr and b'its deletion journal has no entry' in result.stderr and b'stop' in result.stderr, 'a journal without an entry, as after a restore, is exported with a sentence of its own')
storage, dest, result = fresh_export('counted', lambda storage: ((storage / 'deletions.jsonl').write_bytes(original), (storage / 'deletions.jsonl').chmod(0o600)))
lines = original.count(b'\n')
check(result.returncode == 0 and f'exported {lines // 2} deletions ({lines} lines), from {storage}/deletions.jsonl'.encode() in result.stderr, 'an export says how many deletions it has and where they are from')
storage, dest = work / 'never-deleted', work / 'never-deleted.export'
again = subprocess.run([php, str(repo / 'backend/bin/mail-lock.php'), str(storage), '--export-deletions', str(dest)], capture_output=True)
check(again.returncode != 0 and again.stdout == b'', 'an existing export is not overwritten by an empty one either')

elsewhere = work / 'elsewhere'
elsewhere.write_bytes(original); elsewhere.chmod(0o600)
def readable(storage):
    (storage / 'deletions.jsonl').write_bytes(original)
    (storage / 'deletions.jsonl').chmod(0o644)
for name, prepare in {
    'a link to a file': lambda storage: (storage / 'deletions.jsonl').symlink_to(elsewhere),
    'a link to nothing': lambda storage: (storage / 'deletions.jsonl').symlink_to(work / 'nowhere'),
    'a folder': lambda storage: (storage / 'deletions.jsonl').mkdir(),
    'a pipe': lambda storage: os.mkfifo(storage / 'deletions.jsonl'),
    'a journal that others can read': readable,
}.items():
    storage, dest, result = fresh_export(name.replace(' ', '-'), prepare)
    check(result.returncode == 1 and result.stdout == b'' and b'private live deletion journal is required' in result.stderr and not dest.exists(), name + ' in the place of the journal is refused, not taken for none')
storage, dest, result = fresh_export('unreadable', lambda storage: None, shim_path, EXPORT_UNREADABLE='1')
check(result.returncode == 1 and result.stdout == b'' and b'cannot be read' in result.stderr and not dest.exists(), 'a listing that fails is not an empty one')
if os.geteuid() != 0:
    storage, dest, result = fresh_export('no-right-to-list', lambda storage: storage.chmod(0o300))
    storage.chmod(0o700)
    check(result.returncode == 1 and result.stdout == b'' and b'cannot be read' in result.stderr and not dest.exists(), 'nor is a storage that this account may not list')
dest = work / 'mistyped.export'
result = subprocess.run([php, str(repo / 'backend/bin/mail-lock.php'), str(work / 'mistyped'), '--export-deletions', str(dest)], capture_output=True)
check(result.returncode == 1 and result.stdout == b'' and b'there is no mail storage at' in result.stderr and not dest.exists() and not (work / 'mistyped').exists(), 'a mistyped path is refused and not created')
# A power failure cuts the line that is being written, and the application writes the next entry right behind the cut. The repair takes out the cut piece only.
def entry(i, state='pending'):
    operation = f'"op":"01952120-4589-7000-9000-{i:012d}","state":"{state}"}}\n'
    return (f'{{"id":"01952120-4589-7000-8000-{i:012d}","at":"2026-11-10T00:00:00+00:00",' + operation if state == 'pending' else '{' + operation).encode()
def repair(name, content, prepare=lambda storage: None, listed='deletions.jsonl'):
    storage = work / name
    storage.mkdir()
    (storage / listed).write_bytes(content); (storage / listed).chmod(0o600)
    prepare(storage)
    former = work / (name + '.former')
    return storage / listed, former, subprocess.run([php, str(repo / 'backend/bin/mail-lock.php'), str(storage), '--repair-list', listed, str(former)], capture_output=True, timeout=40)

cut = entry(2)[:70]
for name, before, after in (
    ('cut-at-the-end', entry(1) + cut, entry(1)),
    ('only-the-line-end-is-missing', entry(1) + entry(2)[:-1], entry(1) + entry(2)),
    ('written-on-behind-a-missing-line-end', entry(1)[:-1] + entry(2) + entry(3), entry(1) + entry(2) + entry(3)),
    ('a-cut-and-a-missing-line-end', cut + entry(1)[:-1] + entry(2) + entry(3)[:-1], entry(1) + entry(2) + entry(3)),
    ('written-on-behind-the-cut', entry(1) + cut + entry(3) + entry(4), entry(1) + entry(3) + entry(4)),
    ('cut-twice', cut + cut + entry(3), entry(3)),
    ('empty-lines', b'\n' + entry(1) + b'\n\n' + entry(3), entry(1) + entry(3)),
    ('zeros-instead-of-the-line', entry(1) + b'\0' * 90 + entry(3), entry(1) + entry(3)),
    ('nothing-but-a-cut-line', cut, b''),
):
    journal, former, result = repair(name, before)
    check(result.returncode == 0 and journal.read_bytes() == after, name + ': every whole entry stays, and nothing else')
    check(former.read_bytes() == before and former.stat().st_mode & 0o777 == 0o600 and journal.stat().st_mode & 0o777 == 0o600, name + ': the former list is kept, both are private')
    check(sorted(path.name for path in journal.parent.iterdir()) == ['.snapshot.lock', 'deletions.jsonl'], name + ': nothing else stays in the storage')
check(b'taken out, line 1: {"id":"01952120-4589-7000-8000-000000000002"' in result.stdout, 'the output holds what was taken out')
journal, former, result = repair('told', entry(1) + entry(2)[:-1])
check(b'kept, line 2: an entry that had lost only its line end' in result.stdout and b'taken out' not in result.stdout, 'and says when an entry got its line end back')
journal, former, result = repair('newsletter', b'{"id":"a","at":"b"}\n{"id":"c', listed='newsletter-erasures.jsonl')
check(result.returncode == 0 and journal.read_bytes() == b'{"id":"a","at":"b"}\n' and b'line 2: {"id":"c' in result.stdout, 'the other lists are repaired as well')
proof = b'{"id":"a","at":"b","withdrawn":"c"}'
journal, former, result = repair('withdrawals', proof, listed='newsletter-withdrawals.jsonl')
check(result.returncode == 0 and journal.read_bytes() == proof + b'\n' and former.read_bytes() == proof, 'repair retains the withdrawal and the original bytes')
journal, former, result = repair('leftover', entry(1) + cut, lambda storage: (storage / '.repaired-list').write_bytes(b'half'))
check(result.returncode == 0 and journal.read_bytes() == entry(1), 'what a killed run has left does not matter')

def taken(storage):
    (work / (storage.name + '.former')).write_bytes(b'kept before')
def linked(storage):
    (storage / 'deletions.jsonl').unlink(); (storage / 'deletions.jsonl').symlink_to(elsewhere)
for name, content, prepare, words in (
    ('damaged-in-another-way', entry(1) + b'{"id":"x"\n' + entry(3) + cut, lambda storage: None, b'Line 2 of deletions.jsonl holds no whole entry'),
    ('damaged-behind-an-entry', entry(1) + entry(2)[:-1] + b'x\n' + cut, lambda storage: None, b'Line 2 of deletions.jsonl holds no whole entry'),
    ('former-list-exists', entry(1) + cut, taken, b'cannot be kept'),
    ('a-link', b'', linked, b'There is no private list'),
    ('something-in-the-way', entry(1) + cut, lambda storage: (storage / '.repaired-list').symlink_to(elsewhere), b'is in the way and not from this command'),
    ('a-folder-in-the-way', entry(1) + cut, lambda storage: (storage / '.repaired-list').mkdir(), b'is in the way and not from this command'),
):
    journal, former, result = repair(name, content, prepare)
    check(result.returncode == 1 and words in result.stderr and result.stdout == b'', name + ': the repair stops and says why')
    check(name == 'a-link' and elsewhere.read_bytes() == original or journal.read_bytes() == content, name + ': and changes nothing')
    check(former.read_bytes() == b'kept before' if prepare is taken else not former.exists(), name + ': no other file is written over or left')
check(os.path.islink(work / 'something-in-the-way/.repaired-list') and (work / 'a-folder-in-the-way/.repaired-list').is_dir(), 'what somebody else has put there stays')
journal, former, result = repair('whole-list', original)
check(result.returncode == 0 and b'nothing was changed' in result.stdout and journal.read_bytes() == original and not former.exists(), 'a whole list stays as it is')
# The site is open: an entry that is written while somebody repairs the list must not be lost. The writer has the lock, and the repair reads after it.
storage = work / 'open-site'
storage.mkdir()
journal = storage / 'deletions.jsonl'
journal.write_bytes(entry(1) + cut); journal.chmod(0o600)
lock = (storage / '.snapshot.lock').open('w')
fcntl.flock(lock, fcntl.LOCK_EX)
proc = subprocess.Popen([php, str(repo / 'backend/bin/mail-lock.php'), str(storage), '--repair-list', 'deletions.jsonl', str(work / 'open-site.former')], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
time.sleep(.15)
check(proc.poll() is None and journal.read_bytes() == entry(1) + cut, 'the repair waits for a writer')
with journal.open('ab') as output:
    output.write(entry(3))
fcntl.flock(lock, fcntl.LOCK_UN); lock.close()
proc.communicate(timeout=5)
check(proc.returncode == 0 and journal.read_bytes() == entry(1) + entry(3), 'and keeps the entry that was written meanwhile')
result = subprocess.run([php, str(repo / 'backend/bin/mail-lock.php'), str(storage), '--repair-list', 'deletions.jsonl'], capture_output=True)
check(result.returncode == 2 and b'Usage' in result.stderr, 'without a place for the former list it explains itself')
root = work / 'prior-writer'
# Backup/restore retain the existing lease protocol without export arguments.
proc = subprocess.Popen([php, str(repo / 'backend/bin/mail-lock.php'), str(root)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
check(proc.stdout.readline() == b'locked\n', 'ordinary Mail lease protocol still acknowledges acquisition')
lock = (root / '.snapshot.lock').open('r+')
try:
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    check(True, 'ordinary lease excludes journal writers until release')
else:
    raise AssertionError('ordinary Mail lease was not held')
stdout, stderr = proc.communicate(b'release\n', timeout=5)
check(proc.returncode == 0, 'ordinary lease releases successfully')
fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
lock.close()
print(f'{checks} native export assertions passed')
PY
