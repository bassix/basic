"""Fresh native Codex execution with host-verified metadata, no inherited context."""
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys


sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from factory_stop import check

if __name__ == "__main__":
    check()

def require(ok, message):
    if not ok:
        raise ValueError(message)


class PolicyRefusal(ValueError):
    """An otherwise native execution violates the independent-session policy."""


def metadata(events, rollouts, requested, authors, cwd, codex_session=False):
    sessions = [e.get('thread_id') for e in events if e.get('type') == 'thread.started']
    require(len(sessions) == 1 and re.fullmatch(r'[0-9a-f-]{36}', sessions[0] or ''), 'Missing native session identity')
    require(any(e.get('type') == 'turn.completed' for e in events), 'Incomplete reviewer turn')
    require(not any(e.get('type') in ('error', 'turn.failed') for e in events), 'Reviewer execution failed')
    require(not any(e.get('item', {}).get('type') not in (None, 'agent_message', 'reasoning') for e in events), 'Unexpected reviewer tool activity')
    metas = [e['payload'] for e in rollouts if e.get('type') == 'session_meta']
    turns = [e['payload'] for e in rollouts if e.get('type') == 'turn_context']
    require(len(metas) == 1 and metas[0].get('id') == sessions[0], 'Native session mismatch')
    require(turns and all(t.get('model') == requested and t.get('cwd') == str(cwd) for t in turns), 'Actual model or work directory differs from requested')
    require(all(t.get('sandbox_policy', {}).get('type') == 'read-only' and t.get('approval_policy') == 'never' for t in turns), 'Read-only sandbox or noninteractive approval policy missing')
    require(not any(e.get('type') == 'response_item' and e.get('payload', {}).get('type') in ('function_call', 'custom_tool_call') for e in rollouts), 'Reviewer called a tool')
    if codex_session and any(a['session'] == sessions[0] for a in authors):
        raise PolicyRefusal('Author and reviewer sessions are not independent')
    require(all((codex_session or a['model'] != requested) and a['session'] != sessions[0] for a in authors), 'Author and reviewer are not independent')
    return {'session': sessions[0], 'actual_model': requested, 'requested_model': requested}


def run(work, native_home, authors_file, exclude='', codex_session=False):
    authors = json.loads(authors_file.read_text())['authors']
    catalog = json.loads((native_home / 'models_cache.json').read_text())['models']
    excluded = {a['model'] for a in authors} | {exclude}
    review_models = ('gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra')
    candidates = [m for name in review_models for m in catalog if m.get('slug') == name and name not in excluded]
    if codex_session:
        # Only explicitly comparable models may substitute for a registered source author.
        author_models = {a['model'] for a in authors}
        def same_or_higher_class(slug):
            can_review_standard = slug in review_models or slug == 'gpt-6.2-astra'
            return all(slug == author or (can_review_standard and author in review_models) for author in author_models)
        available = [m for m in catalog if re.fullmatch(r'gpt-[0-9][a-z0-9.-]+', m.get('slug', '')) and m.get('supported_reasoning_levels')]
        candidates = [m for m in candidates if m in available and same_or_higher_class(m['slug'])]
        if not candidates:
            candidates = [m for m in available if m['slug'] in author_models and m['slug'] != exclude and same_or_higher_class(m['slug'])]
    require(candidates, 'No independently available concrete model in native catalog')
    model = candidates[0]
    levels = {e['effort'] for e in model['supported_reasoning_levels']}
    effort = next(e for e in ('ultra', 'max', 'xhigh', 'high', 'medium', 'low') if e in levels)
    home, codex_home, cwd = work / 'home', work / 'codex', work / 'empty'
    for directory in (home, codex_home, cwd, work / 'tmp'):
        directory.mkdir(mode=0o700)
    # Only native authentication is copied. No user config, skills, MCP, rules,
    # repository checkout, .env, Gitea credentials or author session is exposed.
    shutil.copyfile(native_home / 'auth.json', codex_home / 'auth.json')
    (codex_home / 'auth.json').chmod(0o600)
    command = [os.environ.get('CODEX_BIN', 'codex'), '--no-daemon', 'exec', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '--sandbox', 'read-only', '--json', '-C', str(cwd), '-m', model['slug'], '-c', 'model_reasoning_effort=' + effort, '-c', 'project_doc_max_bytes=0', '-c', 'web_search=disabled', '-c', 'approval_policy=never', '-c', 'suppress_unstable_features_warning=true']
    for feature in ('shell_tool', 'unified_exec', 'multi_agent', 'apps', 'plugins', 'hooks', 'view_image', 'computer_use', 'browser_use', 'image_generation', 'artifact', 'goals', 'sleep_tool', 'skill_search'):
        command += ['--disable', feature]
    command += ['--enable', 'skip_host_skill_discovery', '--output-schema', str(work / 'schema.json'), '-o', str(work / 'answer.json'), '-']
    environment = {'PATH': os.environ['PATH'], 'HOME': str(home), 'CODEX_HOME': str(codex_home), 'TMPDIR': str(work / 'tmp')}
    def interrupted(_signum, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, interrupted)
    with (work / 'prompt.md').open() as prompt, (work / 'events.jsonl').open('w') as events, (work / 'stderr').open('w') as errors:
        check()
        process = subprocess.Popen(command, cwd=cwd, env=environment, stdin=prompt, stdout=events, stderr=errors, start_new_session=True)
        try:
            code = process.wait(timeout=1800)
        except (subprocess.TimeoutExpired, KeyboardInterrupt):
            os.killpg(process.pid, signal.SIGTERM)
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
            raise ValueError('Independent reviewer timed out or was interrupted') from None
    require(code == 0, 'Independent reviewer CLI failed; no verdict published')
    events = [json.loads(line) for line in (work / 'events.jsonl').read_text().splitlines()]
    rollouts = list((codex_home / 'sessions').rglob('rollout-*.jsonl'))
    require(len(rollouts) == 1, 'Expected one fresh native rollout')
    lines = [json.loads(line) for line in rollouts[0].read_text().splitlines()]
    proof = metadata(events, lines, model['slug'], authors, cwd, codex_session)
    require(all(e['payload'].get('effort') == effort for e in lines if e.get('type') == 'turn_context'), 'Actual reasoning effort differs from requested')
    proof.update(reasoning_effort=effort, cli='native codex exec', sandbox='read-only', tools='disabled')
    (work / 'execution.json').write_text(json.dumps(proof))


if __name__ == '__main__':
    try:
        run(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve(), sys.argv[4] if len(sys.argv) > 4 else '', len(sys.argv) > 5 and sys.argv[5] == '1')
    except PolicyRefusal as error:
        print(f'ERROR: {error}', file=sys.stderr)
        sys.exit(5)
    except (ValueError, OSError, KeyError, StopIteration) as error:
        print(f'ERROR: {error}', file=sys.stderr)
        sys.exit(1)
