#!/usr/bin/env python3
"""Synthetic native CLI for isolation/provenance tests, never a real reviewer."""
import json
import os
from pathlib import Path
import sys
root = Path(__file__).resolve().parent.parent
mode = json.loads((root / 'native-mode.json').read_text())
args = sys.argv[1:]
model = args[args.index('-m') + 1]
cwd = args[args.index('-C') + 1]
answer = Path(args[args.index('-o') + 1])
session = mode.get('session', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' if model == 'gpt-6.1-terra' else 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee')
with (root / 'model.calls').open('a') as calls:
    calls.write('native ' + model + '\n')
assert not any(k for k in os.environ if any(s in k for s in ('GITEA', 'TOKEN', 'SECRET', 'PASSWORD')))
assert args[args.index('--sandbox') + 1] == 'read-only'
assert '--ignore-user-config' in args and '--ignore-rules' in args
assert not list(Path(cwd).iterdir())
assert root not in Path(cwd).parents
assert not (Path(os.environ['HOME']) / '.codex').exists()
prompt = sys.stdin.read()
assert 'private-test-token' not in prompt
(root / 'native-invoked').write_text(model)
(root / 'native.prompt').write_text(prompt)
answer.write_text(json.dumps(mode.get('answer', {'verdict':'APPROVED','summary':'Synthetic verdict; no real source approval.','blocker_ids':[]})))
print(json.dumps({'type':'thread.started','thread_id':session}))
print(json.dumps({'type':'turn.completed'}))
roll = Path(os.environ['CODEX_HOME']) / 'sessions'
roll.mkdir()
items = [
    {'type':'session_meta','payload':{'id':session}},
    {'type':'turn_context','payload':{'model':mode.get('actual_model',model),'cwd':cwd,'approval_policy':mode.get('approval_policy','never'),'effort': next(args[i + 1].split('=', 1)[1] for i, value in enumerate(args) if value == '-c' and args[i + 1].startswith('model_reasoning_effort=')),'sandbox_policy':{'type':mode.get('sandbox','read-only')}}},
]
if mode.get('tool'):
    items.append({'type':'response_item','payload':{'type':'function_call','name':'exec_command'}})
(roll / ('rollout-' + session + '.jsonl')).write_text('\n'.join(json.dumps(x) for x in items))
if mode.get("freeze"):
    import subprocess
    (root / "before-freeze").write_bytes((root / "api.calls").read_bytes())
    subprocess.run([root / "bin/factory-stop.sh", "on", "during review"], check=True)
sys.exit(mode.get('exit',0))
