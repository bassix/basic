#!/bin/bash
# Read-only, one-screen operations snapshot (#1632); no .env, journals, prompts or command arguments are printed.
# CI uses exported GITEA_TOKEN, GITEA_URL/OWNER/REPO (same defaults as common.sh); --offline skips HTTP entirely.
# Wait reasons are inferred from live processes, lock ownership and current probes: the gate stores no wait record.
set -eu -o pipefail
case "${1:-}" in
'') [ $# -eq 0 ] || exit 2 ;;
--offline) [ $# -eq 1 ] || exit 2 ;;
*) printf 'Usage: bin/status.sh [--offline]\n' >&2; exit 2 ;;
esac
BASIC_ROOT=${BASIC_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}
export BASIC_ROOT
# shellcheck source=lib/resource-gate.sh
. "$(dirname "$0")/lib/resource-gate.sh"
resource_gate_config
STATUS_CPU=$(resource_gate_metrics cpu) || { resource_gate_warning status cpu; STATUS_CPU=unavailable; }
STATUS_MEMORY=$(resource_gate_metrics memory) || { resource_gate_warning status memory; STATUS_MEMORY=unavailable; }
STATUS_SWAP=${STATUS_MEMORY##* }
if ! resource_gate_disabled && [ "$STATUS_MEMORY" != unavailable ]; then
	resource_gate_sleep "$RESOURCE_GATE_SWAP_SAMPLE"
	STATUS_MEMORY=$(resource_gate_metrics memory) || { resource_gate_warning status memory; STATUS_MEMORY=unavailable; }
fi
STATUS_DISK=$(resource_gate_metrics disk) || { resource_gate_warning status disk; STATUS_DISK=unavailable; }
export STATUS_CPU STATUS_MEMORY STATUS_DISK STATUS_SWAP RESOURCE_GATE_DISABLED
export RESOURCE_GATE_LOAD_PER_CORE RESOURCE_GATE_MIN_MEMORY_GB RESOURCE_GATE_MIN_DISK_GB RESOURCE_GATE_CODEX_MAX
python3 - "${1:-}" <<'PY'
import collections
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import time
from urllib.parse import urlsplit


def command(*args, **kwargs):
    # Errors can echo arguments or API bodies; none are relayed to the terminal.
    try:
        result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                text=True, timeout=kwargs.pop('timeout', 3), **kwargs)
        return result.stdout if result.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired):
        return None


# The snapshot masks both credential names; CI authentication keeps its ordinary read token.
if os.environ.get('GITEA_ADMIN_TOKEN') and not os.environ.get('GITEA_BOT_TOKEN'):
    print('WARNING: GITEA_ADMIN_TOKEN is deprecated; rename it to GITEA_BOT_TOKEN and use the project bot token '
          'from DevOps. Compatibility lasts one release; the instance admin token is retired.', file=sys.stderr)

secrets = [v for k, v in os.environ.items() if v and
           (k.startswith('GITEA_TOKEN') or k.endswith('_TOKEN') or k == os.environ.get('GITEA_TOKEN_VAR'))]
width, height = shutil.get_terminal_size((100, 24))
width, height = max(40, min(width, 120)), max(12, min(height, 40))


def clean(value):
    value = str(value)
    for secret in secrets:
        value = value.replace(secret, '[redacted]')
    return re.sub(r'[^\x20-\x7e]', '?', value)


def line(value):
    value = clean(value)
    print(value if len(value) <= width else value[:width - 3] + '...')


def gib(kib):
    return f'{int(kib) / 1048576:.1f} GiB'


reasons = []
enabled = os.environ.get('RESOURCE_GATE_DISABLED') != '1'
cpu = os.environ['STATUS_CPU'].split()
memory = os.environ['STATUS_MEMORY'].split()
disk = os.environ['STATUS_DISK']
if len(cpu) == 2 and re.fullmatch(r'\d+(\.\d+)?', cpu[0]) and cpu[1].isdigit() and int(cpu[1]) > 0:
    cpu_text = f'load {cpu[0]}/{cpu[1]} cores'
    if enabled and float(cpu[0]) >= int(cpu[1]) * float(os.environ['RESOURCE_GATE_LOAD_PER_CORE']):
        reasons.append(f'load {cpu[0]}/{cpu[1]}')
else:
    cpu_text = 'load unavailable'
if len(memory) == 3:
    pressure = memory[0] if memory[0] in ('normal', 'warn', 'critical') else 'unavailable'
    available = f'{gib(memory[1])} available' if memory[1].isdigit() else 'available memory unavailable'
    memory_text = f'memory pressure {pressure}, {available}'
    if enabled and pressure in ('warn', 'critical'):
        reasons.append(f'memory pressure {memory[0]}')
    if enabled and memory[1].isdigit() and int(memory[1]) < float(os.environ['RESOURCE_GATE_MIN_MEMORY_GB']) * 1048576:
        reasons.append('low available memory')
    previous_swap = os.environ['STATUS_SWAP']
    if enabled and previous_swap.isdigit() and memory[2].isdigit() and int(memory[2]) > int(previous_swap):
        reasons.append('swap growing')
else:
    memory_text = 'memory unavailable'
if disk.isdigit():
    disk_text = f'{gib(disk)} disk free'
    if enabled and int(disk) < float(os.environ['RESOURCE_GATE_MIN_DISK_GB']) * 1048576:
        reasons.append('low free disk')
else:
    disk_text = 'disk unavailable'

root = os.environ['BASIC_ROOT']
common = command('git', '-C', root, 'rev-parse', '--path-format=absolute', '--git-common-dir')
main = Path(common.strip()).parent if common else Path(root)
trees_raw = command('git', '-C', root, 'worktree', 'list', '--porcelain', '-z')
trees = {}
if trees_raw is not None:
    current = None
    for field in trees_raw.split('\0'):
        if field.startswith('worktree '):
            current = field[9:]
            trees[current] = '(detached)'
        elif current and field.startswith('branch '):
            trees[current] = field[7:].removeprefix('refs/heads/')


def topic(path):
    return trees.get(path, Path(path).name if path else '(worktree unknown)')


def cwd(pid):
    try:
        return os.readlink(f'/proc/{pid}/cwd')
    except OSError:
        result = command('lsof', '-a', '-p', str(pid), '-d', 'cwd', '-Fn') or ''
        return next((v[1:] for v in result.splitlines() if v.startswith('n')), '')


# Arguments are inspected only in memory to identify executables and explicit worktree options.
process_raw = command('ps', '-axo', 'pid=,ppid=,pgid=,etime=,comm=,args=')
processes, wrappers, native = {}, {}, set()
groups = {}
for row in (process_raw or '').splitlines():
    parts = row.split(None, 5)
    if len(parts) != 6 or not all(v.isdigit() for v in parts[:3]):
        continue
    pid, parent = map(int, parts[:2])
    groups[pid] = int(parts[2])
    age, executable, args = parts[3:]
    processes[pid] = (parent, age, executable)
    # ps loses quoting; prompt text can contain unmatched quotes, so never shell-parse native prompts.
    prefix = args.split(None, 2)
    if Path(executable).name == 'codex' and len(prefix) > 1 and prefix[1] == 'exec':
        native.add(pid)
        continue
    try:
        argv = shlex.split(args)
    except ValueError:
        continue
    # Only an actual script invocation counts, never a prompt mentioning the wrapper.
    offset = 1 if Path(executable).name in ('bash', 'sh') else 0
    if len(argv) <= offset + 1 or Path(argv[offset]).name != 'ai-codex.sh':
        continue
    role = argv[offset + 1]
    if role not in ('develop', 'draft', 'review', 'review-pr'):
        continue
    path = ''
    if role == 'develop' and len(argv) > offset + 3:
        path = argv[offset + 3]
        # ps does not preserve argv boundaries. Match registered paths, including spaces.
        for candidate in sorted(trees, key=len, reverse=True):
            if f' {candidate} ' in args:
                path = candidate
                break
    wrappers[pid] = {'role': role, 'path': path, 'age': age}


def ancestor(pid, candidates):
    seen = set()
    while pid in processes and pid not in seen:
        seen.add(pid)
        pid = processes[pid][0]
        if pid in candidates:
            return pid
    return None


lock_root = Path(os.environ.get('AI_CODEX_LOCK_ROOT', main / '.cache/codex-worktrees'))
capacity = Path(os.environ.get('AI_CODEX_LOCK', main / '.cache/codex.lock'))
review = Path(os.environ.get('AI_CODEX_REVIEW_LOCK', main / '.cache/codex-review.lock'))
locks, stale = [], 0
lock_paths = list(lock_root.glob('*.lock')) + [capacity, review]
lock_paths += [p for p in capacity.parent.glob(capacity.name + '.*') if p.name.rsplit('.', 1)[-1].isdigit()]
for path in lock_paths:
    try:
        # Read only the wrapper's small owner record, never arbitrary journal or prompt content.
        with (path / 'owner').open() as owner:
            fields = dict(row.rstrip('\n').split('=', 1) for row in owner.read(4096).splitlines() if '=' in row)
        pid = int(fields.get('pid', '0'))
    except (OSError, ValueError, UnicodeError):
        continue
    if pid not in processes:
        stale += 1
        continue
    locks.append((path, pid, fields.get('worktree', '')))
    if pid in wrappers and fields.get('worktree'):
        wrappers[pid]['path'] = fields['worktree']

running_by_wrapper = {ancestor(pid, wrappers) for pid in native}
sleepers = {ancestor(pid, wrappers) for pid, p in processes.items() if Path(p[2]).name == 'sleep'}
ceiling = int(os.environ['RESOURCE_GATE_CODEX_MAX'])
# Match admission's native-plus-pending count across repository roots. A surviving
# worker group retains its reservation after wrapper death; stale owners consume none.
host_base = Path(os.environ.get('AI_CODEX_HOST_LOCK_ROOT', '/tmp/basic-codex-admission')) / 'capacity'
host_paths = [host_base] + [p for p in host_base.parent.glob('capacity.*') if p.name.rsplit('.', 1)[-1].isdigit()]
native_groups = {groups[pid] for pid in native}
pending = 0
host_owners = set()
for slot in host_paths:
    try:
        with (slot / 'owner').open() as owner:
            fields = dict(row.split('=', 1) for row in owner.read(4096).splitlines() if '=' in row)
        pid = int(fields.get('pid', '0'))
        group = int(fields.get('worker_pgid', '0'))
    except (OSError, ValueError, UnicodeError):
        continue
    if pid in processes or group in groups.values():
        host_owners.add(pid)
        if group not in native_groups:
            pending += 1
rows = []
for pid, wrapper in wrappers.items():
    path, role = wrapper['path'], wrapper['role']
    if not path:
        path = cwd(pid)
    reason = ''
    if pid in running_by_wrapper:
        state = 'running'
    elif pid in sleepers:
        state = 'waiting'
        if any(p.parent == lock_root and owner != pid and wt == path for p, owner, wt in locks):
            reason = 'same worktree lock'
        elif role.startswith('review') and any(p == review and owner != pid for p, owner, _ in locks):
            reason = 'review lane lock'
        elif role in ('develop', 'draft') and ceiling and (
                len(native) >= ceiling or
                pid not in host_owners and len(native) + pending >= ceiling or
                not any(owner == pid and (p == capacity or p.parent == capacity.parent) for p, owner, _ in locks) and
                sum(p == capacity or p.parent == capacity.parent and
                    p.name.startswith(capacity.name + '.') for p, _, _ in locks) >= ceiling):
            reason = f'hardware ceiling: {len(native)} exec +{pending} pending/{ceiling}'
        else:
            reason = ', '.join(reasons) or 'resource sampling/startup (no wait record)'
    else:
        state = 'starting'
    label = topic(path)
    if reason:
        label = label if len(label) <= 24 else label[:21] + '...'
        detail = f'{label} | inferred: {reason}'
    else:
        detail = f'{role} {label}'
    rows.append((state, f'{state:8} {pid:>6} {wrapper["age"]:>10} {detail}'))
for pid in sorted(native):
    if ancestor(pid, wrappers) is None:
        rows.append(('running', f'running  {pid:>6} {processes[pid][1]:>10} native {topic(cwd(pid))}'))

# Measure linked worktrees only: the main copy can contain their parent directory, which would count twice.
linked = sorted((Path(p) for p in trees if Path(p) != main), key=lambda p: len(p.parts))
size_roots = []
for path in linked:
    if not any(parent == path or parent in path.parents for parent in size_roots):
        size_roots.append(path)
size_raw = command('du', '-sk', '--', *(str(p) for p in size_roots)) if size_roots else '0\t.\n'
if trees_raw is None:
    size_raw = None
try:
    size = gib(sum(int(row.split('\t', 1)[0]) for row in size_raw.splitlines())) if size_raw else 'unavailable'
except ValueError:
    size = 'unavailable'


def ci_queue():
    if sys.argv[1:] == ['--offline']:
        return ['CI queue: offline (not queried)']
    token = os.environ.get(os.environ.get('GITEA_TOKEN_VAR', 'GITEA_TOKEN'), '')
    if not token:
        return ['CI queue: unavailable (export GITEA_TOKEN; no .env is read)']
    url = os.environ.get('GITEA_URL', '').rstrip('/')
    if not url:
        return ['CI queue: unavailable (export GITEA_URL; no .env is read)']
    owner, repo = os.environ.get('GITEA_OWNER', 'bassix'), os.environ.get('GITEA_REPO', 'basic')
    try:
        parsed = urlsplit(url)
    except ValueError:
        return ['CI queue: unavailable (invalid environment configuration)']
    if (parsed.scheme not in ('https', 'http') or not parsed.netloc or parsed.username or parsed.password or
            parsed.query or parsed.fragment or any(c in token + url for c in '\r\n') or
            not all(re.fullmatch(r'[\w.-]+', v, re.ASCII) for v in (owner, repo))):
        return ['CI queue: unavailable (invalid environment configuration)']
    deadline = time.monotonic() + 8

    def pages(path, key):
        items = []
        for page in range(1, 11):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise ValueError('deadline')
            body = command('curl', '-sS', '--fail', '--max-time', str(min(2, remaining)),
                           '-H', '@-', '-H', 'Accept: application/json',
                           f'{url}/api/v1/repos/{owner}/{repo}/actions/{path}limit=50&page={page}',
                           input=f'Authorization: token {token}\n', timeout=remaining)
            result = json.loads(body or '')
            chunk = result[key]
            if not isinstance(chunk, list) or not all(isinstance(v, dict) for v in chunk):
                raise ValueError('schema')
            items.extend(chunk)
            total = result.get('total_count')
            if len(chunk) < 50 or isinstance(total, int) and len(items) >= total:
                return items
        raise ValueError('pagination incomplete')

    try:
        active = {'queued', 'waiting', 'pending', 'requested', 'blocked', 'running', 'in_progress'}
        groups = collections.defaultdict(lambda: [0, 0])
        runs = {}
        # Ask for active Gitea states so a long completed history does not exhaust the snapshot budget.
        # Deduplicate IDs if an older server ignores filters or a run changes state between queries.
        for status in ('in_progress', 'queued', 'waiting', 'pending', 'requested'):
            for run in pages(f'runs?status={status}&', 'workflow_runs'):
                if run.get('status') not in active:
                    continue
                run_id = run['id']
                if not isinstance(run_id, int) or run_id <= 0:
                    raise ValueError('run id')
                runs[run_id] = run
        for run_id in runs:
            for job in pages(f'runs/{run_id}/jobs?', 'jobs'):
                state = job.get('status')
                if state not in active:
                    continue
                labels = job.get('labels') or job.get('runs_on') or []
                if not isinstance(labels, list) or not all(isinstance(v, str) for v in labels):
                    labels = []
                label = ','.join(sorted(set(labels))) or '(label unavailable)'
                groups[label][0 if state in ('running', 'in_progress') else 1] += 1
        if not groups:
            return ['CI queue: 0 running, 0 queued']
        lines = [f'CI {label}: {counts[0]} running, {counts[1]} queued' for label, counts in sorted(groups.items())]
        if len(lines) > 4:
            counts = list(sorted(groups.items()))[3:]
            lines = lines[:3] + [f'CI {len(counts)} more label groups: ' +
                                 f'{sum(v[0] for _, v in counts)} running, {sum(v[1] for _, v in counts)} queued']
        return lines
    except (ValueError, KeyError, TypeError):
        return ['CI queue: unavailable (API, schema or pagination incomplete)']


ci = ci_queue()
line('Status | read-only snapshot')
line(f'{cpu_text}; {disk_text}')
line(memory_text)
line(f'Worktrees: {len(trees) if trees_raw is not None else "unavailable"} registered; {size} linked trees (main excluded)')
for entry in ci:
    line(entry)
counts = collections.Counter(state for state, _ in rows)
if process_raw is None:
    line('Codex: unavailable (process list unreadable)')
else:
    line(f'Codex: {counts["running"]} running, {counts["waiting"]} waiting, {counts["starting"]} starting; {len(native)} native exec machine-wide')
line('STATE       PID        AGE ROLE / TOPIC | WAIT REASON')
if process_raw is None:
    line('Process list unavailable; Codex counts unknown')
elif not rows:
    line('No active Codex runs')
available = height - 8 - len(ci)
ordered = sorted(rows, key=lambda row: (row[0] != 'waiting', row[1]))
for _, row in ordered[:available]:
    line(row)
if len(rows) > available:
    line(f'... {len(rows) - available} more runs (included in totals)')
if stale:
    line(f'Lock records absent from process snapshot: {stale} (left untouched)')
PY
