#!/bin/bash
# The API collection stays complete (AK-32-09): every operation of docs/api/openapi.json, plus sign-in, sign-out and the
# session, has a request in docs/api/http, the runner names every file, and no credential is versioned.
set -u
. "$(dirname "$0")/lib.sh"
repo=$T_ROOT
collection="$repo/docs/api/http"
missing=$(python3 - "$repo/docs/api/openapi.json" "$collection" <<'PY'
import glob, json, re, sys
spec, root = sys.argv[1:3]
wanted = {(m.upper(), p) for p, ops in json.load(open(spec))["paths"].items() for m in ops if m in ("get", "post", "put", "patch", "delete")}
wanted |= {("POST", "/api/login"), ("POST", "/api/logout"), ("GET", "/api/session")}
have = set()
for name in glob.glob(root + "/**/*.http", recursive=True):
    for method, path in re.findall(r"(?m)^(GET|POST|PUT|PATCH|DELETE) \{\{base\}\}(\S+)", open(name).read()):
        have.add((method, re.sub(r"\{\{[^}]+\}\}", "*", path.split("?")[0])))
def covered(op):
    pattern = "^" + re.sub(r"\\\{[^}]+\\\}", r"[^/]+", re.escape(op[1])) + "$"
    return any(m == op[0] and re.match(pattern, re.sub(r"\*", "x", p)) for m, p in have)
print(" ".join(f"{m}:{p}" for m, p in sorted(wanted) if not covered((m, p))))
PY
)
[ -z "$missing" ] && pass 'every operation has a request in the collection' || fail "no request for: $missing"
unlisted=$(cd "$collection" && for file in */*.http; do grep -q "$file" "$repo/bin/http-check.sh" || printf '%s ' "$file"; done)
[ -z "$unlisted" ] && pass 'the runner names every file' || fail "not in bin/http-check.sh: $unlisted"
[ -z "$(git -C "$repo" ls-files docs/api/http/http-client.private.env.json)" ] && pass 'the private environment file is not versioned' || fail 'private environment file is versioned'
git -C "$repo" check-ignore -q docs/api/http/http-client.private.env.json && pass 'the private environment file is ignored' || fail 'private environment file is not ignored'
python3 -c "import json,sys; d=json.load(open(sys.argv[1])); sys.exit(any(v.get('password') != 'set-the-password-here' for v in d.values()))" "$collection/http-client.private.env.json.dist" && pass 'the template holds no password' || fail 'the template holds a password'

run python3 - "$collection" <<'PY'
from pathlib import Path
import re, sys

errors = []
for path in Path(sys.argv[1]).glob('*/*.http'):
    text = path.read_text()
    names = re.findall(r'client\.test\("([^"\n]+)"', text)
    if len(names) != len(re.findall(r'client\.test\s*\(', text)):
        errors.append(f'{path.name}: every test must have a literal tagged name')
    for name in names:
        if not re.match(r'^\[(smoke|write|negative|budget|replay)\] \S', name):
            errors.append(f'{path.name}: invalid group: {name}')
        for result in ('PASS', 'FAIL'):
            if f'HTTP-CHECK {result} {name}"' not in text:
                errors.append(f'{path.name}: missing {result} marker for {name}')
    sections = re.split(r'(?m)^### ', text)[1:]
    for i, section in enumerate(sections):
        scripts = '\n'.join(re.findall(r'>\s*\{%([\s\S]*?)%\}', section))
        tags = re.findall(r'client\.test\("\[([^]]+)\]', scripts)
        if '429' in scripts and any(tag != 'budget' for tag in tags):
            errors.append(f'{path.name}: 429 outside budget: {section.splitlines()[0]}')
        if any(tag in ('negative', 'replay') for tag in tags) and re.search(r'response.status[^;\n]*\|\|', scripts):
            errors.append(f'{path.name}: refusal/replay status must be exact')
        if 'write' not in tags:
            continue
        if not re.search(r'(?m)^GET \{\{base\}\}', text):
            errors.append(f'{path.name}: write chain has no read-back GET')
        if re.search(r'(?m)^(PUT|PATCH|POST|DELETE) ', section):
            # A later mutation cannot stand in for the GET proving this write.
            following = []
            for candidate in sections[i+1:]:
                if re.search(r'(?m)^(PUT|PATCH|POST|DELETE) ', candidate):
                    break
                following.append(candidate)
            if not re.search(r'(?m)^GET \{\{base\}\}', '\n'.join(following)):
                errors.append(f'{path.name}: no GET after {section.splitlines()[0]}')
            if not re.search(r'response.status === 20[0-9]', scripts) or '||' in scripts:
                errors.append(f'{path.name}: write must require an exact success status')
    for section in sections:
        for script in re.findall(r'>\s*\{%([\s\S]*?)%\}', section):
            if '"[negative]' not in script:
                continue
            if re.search(r'(?m)^GET \{\{base\}\}/media/', section):
                required = ['String(response.body ?? "") === ""', 'cache.includes("private")', 'cache.includes("no-store")']
                if any(value not in script for value in required):
                    errors.append(f'{path.name}: unavailable public bytes must check empty body and private/no-store')
            elif 'response.body.type === "about:blank"' not in script:
                errors.append(f'{path.name}: negative case must check the problem type')
print('\n'.join(errors))
sys.exit(bool(errors))
PY
if [ "$T_RC" -eq 0 ]; then pass 'all cases are tagged, exact, reported and write chains read back'; else fail 'HTTP case contracts' "$(cat "$T_OUT")"; fi

run node - "$collection" <<'JS'
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = process.argv[2];
for (const folder of ['admin', 'auth', 'public']) {
    for (const file of fs.readdirSync(path.join(root, folder)).filter(f => f.endsWith('.http'))) {
        const text = fs.readFileSync(path.join(root, folder, file), 'utf8');
        for (const [, code] of text.matchAll(/[<>]\s*\{%([\s\S]*?)%\}/g)) new vm.Script(code, { filename: file });
    }
}
const operator = fs.readFileSync(path.join(root, 'admin/operator.http'), 'utf8');
const section = operator.split('### [write] Save controlled operator change')[1].split('### ')[0];
const script = section.match(/>\s*\{%([\s\S]*?)%\}/)[1];
function execute(status, legalName) {
    let cases = 0;
    const client = {
        test: (name, check) => { cases++; check(); },
        assert: (condition, message) => { if (!condition) throw new Error(message); },
        log: () => {},
        global: { get: key => { if (key !== 'operator_changed') throw new Error(key); return JSON.stringify({ legalName: 'QA controlled name' }); } },
    };
    vm.runInNewContext(script, { client, response: { status, body: { legalName } } });
    if (cases !== 1) throw new Error('expected the operator save test');
}
execute(200, 'QA controlled name');
for (const [status, name] of [[422, 'QA controlled name'], [200, 'unchanged name']]) {
    let failed = false;
    try { execute(status, name); } catch { failed = true; }
    if (!failed) throw new Error(`operator save incorrectly passed ${status}, ${name}`);
}
const subscribers = fs.readFileSync(path.join(root, 'admin/newsletter-subscribers.http'), 'utf8');
const bulkSection = subscribers.split('### [negative] Bulk assignment requires explicit confirmation of consent')[1].split('### ')[0];
const bulkScript = bulkSection.match(/>\s*\{%([\s\S]*?)%\}/)[1];
for (const [status, type, field, expected] of [
    [422, 'about:blank', 'consentConfirmed', true],
    [200, 'about:blank', 'consentConfirmed', false],
    [422, 'unexpected', 'consentConfirmed', false],
    [422, 'about:blank', 'list', false],
]) {
    let cases = 0;
    let passed = true;
    const client = {
        test: (name, check) => { cases++; check(); },
        assert: condition => { if (!condition) throw new Error('assertion failed'); },
        log: () => {},
    };
    const response = { status, body: { type, violations: [{ field }] } };
    try { vm.runInNewContext(bulkScript, { client, response }); } catch { passed = false; }
    if (cases !== 1 || passed !== expected) throw new Error('incorrect bulk consent assertion result');
}
const media = fs.readFileSync(path.join(root, 'admin/media.http'), 'utf8');
const campaigns = fs.readFileSync(path.join(root, 'admin/newsletter-campaigns.http'), 'utf8');
for (const [section, subject, greeting, literal] of [
    ['The sample-name preview of one language', 'Preview Ada Lovelace {{7*7}}', 'Hello Ada Lovelace,', '{{subscriber.firstName}} {{ "x"|raw }}'],
    ['The no-name preview uses the fallback without a gap', 'Hello, Hello dear reader,', 'Hello, Hello dear reader,', ''],
]) {
    const script = campaigns.split('### [smoke] ' + section)[1].split('### ')[0].match(/>\s*\{%([\s\S]*?)%\}/)[1];
    const body = { subject, html: `<p>${greeting}</p> /newsletter/unsubscribe/test`, text: `${greeting} ${literal} /en/newsletter/preferences/test` };
    function checkPreview(response, expected) {
        let cases = 0;
        let passed = true;
        const client = {
            test: (name, check) => { cases++; check(); },
            assert: condition => { if (!condition) throw new Error('assertion failed'); },
            log: () => {},
        };
        try { vm.runInNewContext(script, { client, response }); } catch { passed = false; }
        if (cases !== 1 || passed !== expected) throw new Error('incorrect campaign preview assertion: ' + section);
    }
    checkPreview({ status: 200, body }, true);
    checkPreview({ status: 403, body }, false);
    for (const field of ['subject', 'html', 'text']) {
        checkPreview({ status: 200, body: { ...body, [field]: 'Hello {{name|dear reader}},' } }, false);
    }
}
const assertions = [...media.matchAll(/>\s*\{%([\s\S]*?)%\}/g)].map(match => match[1]);
const named = new Map(assertions.map(script => [script.match(/client\.test\("([^"\n]+)"/)[1], script]));
if (assertions.length !== 33 || named.size !== 33) throw new Error('expected thirty-three distinct media operation assertions');
function mediaScript(name) {
    const script = named.get(name);
    if (!script) throw new Error('missing media assertion: ' + name);
    return script;
}
const scripts = [
    '[smoke] The admin media list answers even when empty',
    '[write] Upload a synthetic image',
    '[write] Poll the uploaded image',
    '[write] Delete only the uploaded image',
    '[write] The deleted upload is not found',
    '[negative] Missing media detail is not found',
    '[negative] Missing media usages are not found',
    '[negative] Missing media cannot be patched',
    '[negative] Missing media cannot be deleted',
    '[negative] The deleted original is not found',
    '[negative] The deleted private preview is not found',
    '[negative] The deleted image cannot be released',
    '[negative] The deleted public preview has no bytes',
    '[negative] The deleted synthetic image cannot be regenerated',
].map(mediaScript);
const uploadId = '019a58ab-cdef-7000-8000-abcdefabcdef';
const globals = new Map([['media_upload_id', uploadId]]);
function checkMedia(script, response, expected) {
    let cases = 0;
    let passed = true;
    const client = {
        test: (name, check) => { cases++; check(); },
        assert: condition => { if (!condition) throw new Error('assertion failed'); },
        log: () => {},
        global: { get: key => globals.get(key), set: (key, value) => globals.set(key, value) },
    };
    try { vm.runInNewContext(script, { client, response }); } catch { passed = false; }
    if (cases !== 1 || passed !== expected) throw new Error('incorrect media assertion result');
}
for (const total of [0, 1, 21]) {
    checkMedia(scripts[0], { status: 200, body: { items: Array(Math.min(total, 20)).fill({}), total, page: 1, pages: Math.max(1, Math.ceil(total / 20)) } }, true);
}
checkMedia(scripts[0], { status: 200, body: { items: [], total: 1, page: 1, pages: 1 } }, false);
checkMedia(scripts[0], { status: 200, body: { items: [], total: 0, page: 1, pages: 0 } }, false);
checkMedia(scripts[0], { status: 403, body: {} }, false);
const uploaded = { id: uploadId, kind: 'image', trashed: false, width: 0, height: 0, variants: [], alt: {}, title: {}, version: 1, key: null, status: 'processing', caption: {}, filename: 'qa-media.png', originalBytes: 90, mime: 'image/png', uploadedAt: '2026-11-08T00:00:00+00:00', folderId: null, formerFolderName: null, releaseState: 'protected', releaseRevision: 0, releaseCurrent: false, regeneration: null, publicUrl: null, originalUrl: '/api/admin/media/' + uploadId + '/original' };
const headers = { valueOf: () => '/api/admin/media/' + uploadId };
checkMedia(scripts[1], { status: 202, body: uploaded, headers }, true);
checkMedia(scripts[1], { status: 200, body: uploaded, headers }, false);
checkMedia(scripts[1], { status: 202, body: uploaded, headers: { valueOf: () => '/wrong-location' } }, false);
for (const status of ['processing', 'ready']) {
    checkMedia(scripts[2], { status: 200, body: { ...uploaded, status } }, true);
}
checkMedia(scripts[2], { status: 200, body: { ...uploaded, status: 'failed', error: { code: 'disk_full' } } }, true);
checkMedia(scripts[2], { status: 200, body: { ...uploaded, status: 'failed', error: { code: '/private/exception' } } }, false);
const { formerFolderName, ...withoutFormerFolder } = uploaded;
checkMedia(scripts[2], { status: 200, body: withoutFormerFolder }, false);
checkMedia(scripts[2], { status: 200, body: { ...uploaded, original: '/private/file' } }, false);
checkMedia(scripts[2], { status: 200, body: { ...uploaded, id: 'another-upload' } }, false);
checkMedia(scripts[2], { status: 404, body: uploaded }, false);
checkMedia(scripts[2], { status: 200, body: { ...uploaded, publicUrl: '/media/leaked.webp' } }, false);
checkMedia(scripts[2], { status: 200, body: { ...uploaded, releaseState: 'public' } }, false);
checkMedia(scripts[2], { status: 200, body: { ...uploaded, variants: [{ url: '/media/leaked.webp' }] } }, false);
for (const [mutation, readBack, trashed] of [
    ['Trash only the uploaded image', 'Read back the trashed upload', true],
    ['Restore only the uploaded image', 'Read back the protected restored upload', false],
    ['Trash the restored upload', 'Read back the upload before permanent deletion', true],
]) {
    const write = mediaScript('[write] ' + mutation);
    const read = mediaScript('[write] ' + readBack);
    const body = { ...uploaded, version: 2, trashed };
    globals.set('media_upload_version', 1);
    checkMedia(write, { status: 200, body }, true);
    if (globals.get('media_upload_version') !== 2) throw new Error('lifecycle version was not retained');
    checkMedia(read, { status: 200, body }, true);
    for (const patch of [{ id: 'another-upload' }, { trashed: !trashed }, { releaseState: 'public' }, { version: 1 }, { version: undefined }]) {
        globals.set('media_upload_version', 1);
        checkMedia(write, { status: 200, body: { ...body, ...patch } }, false);
        globals.set('media_upload_version', 2);
        checkMedia(read, { status: 200, body: { ...body, ...patch } }, false);
    }
    for (const status of [202, 204, 401, 403, 404, 409, 422, 429, 500]) {
        checkMedia(write, { status, body }, false);
        checkMedia(read, { status, body }, false);
    }
}
for (let index = 9; index < 14; index++) {
    const body = index === 12 ? '' : { type: 'about:blank' };
    const headers = { valueOf: () => 'private, no-store' };
    checkMedia(scripts[index], { status: 404, body, headers }, true);
    checkMedia(scripts[index], { status: 404, body: index === 12 ? 'private-path' : { type: 'unexpected' }, headers }, false);
    checkMedia(scripts[index], { status: 404, body, headers: { valueOf: () => 'public, max-age=3600' } }, false);
    for (const status of [200, 204, 401, 403, 415, 422, 429, 500]) {
        checkMedia(scripts[index], { status, body, headers }, false);
    }
}
checkMedia(scripts[3], { status: 204 }, true);
checkMedia(scripts[3], { status: 200 }, false);
// The owned recursive walk must prove the subtree and trash state, not merely accept success codes.
const folderId = '019a58ab-cdef-7000-8000-abcdefabcdea';
const childId = '019a58ab-cdef-7000-8000-abcdefabcdeb';
const assetId = '019a58ab-cdef-7000-8000-abcdefabcdec';
globals.set('folder_delete_name', 'HTTP recursive fixture');
const recursiveCases = [
    ['Create the recursive deletion fixture folder', 201, { id: folderId, name: 'HTTP recursive fixture' }],
    ['Read back the fixture folder', 200, { id: folderId }],
    ['Create a nested fixture folder', 201, { id: childId, parentId: folderId }],
    ['Read back the nested fixture folder', 200, { parentId: folderId }],
    ['Upload only into the fixture subtree', 202, { id: assetId, status: 'ready', folderId: childId }],
    ['Read back the subtree upload', 200, { trashed: false, folderId: childId }],
    ['Read recursive deletion counts without mutation', 200, { folderCount: 2, assetCount: 1, trashedCount: 0, usedCount: 0, contentRevision: 'a'.repeat(64) }],
    ['Confirm only the fixture recursive deletion', 200, { folderCount: 2, assetCount: 1 }],
    ['The fixture parent is gone', 404, { type: 'about:blank' }],
    ['The fixture child is gone', 404, { type: 'about:blank' }],
    ['The fixture file is retained in trash', 200, { trashed: true, folderId: null, formerFolderName: 'Nested fixture', version: 2 }],
    ['Clean up only the fixture trashed file', 204, {}],
    ['The cleaned up fixture file is gone', 404, { type: 'about:blank' }],
];
for (const [name, status, body] of recursiveCases) {
    const script = mediaScript('[write] ' + name);
    const headers = { valueOf: () => 'private, no-store' };
    checkMedia(script, { status, body, headers }, true);
    for (const refused of [401, 403, 409, 422, 429, 500]) {
        checkMedia(script, { status: refused, body, headers }, false);
    }
}
const recursivePreview = mediaScript('[write] Read recursive deletion counts without mutation');
const validCounts = recursiveCases[6][2];
for (const patch of [{ folderCount: 1 }, { assetCount: 0 }, { trashedCount: 1 }, { usedCount: 1 }, { contentRevision: undefined }]) {
    checkMedia(recursivePreview, { status: 200, body: { ...validCounts, ...patch }, headers: { valueOf: () => 'private, no-store' } }, false);
}
checkMedia(recursivePreview, { status: 200, body: validCounts, headers: { valueOf: () => 'public, max-age=60' } }, false);
checkMedia(mediaScript('[write] The fixture file is retained in trash'), { status: 200, body: { trashed: false, folderId: null, formerFolderName: 'Nested fixture', version: 2 } }, false);
checkMedia(mediaScript('[write] Read back the subtree upload'), { status: 200, body: { trashed: false, folderId: folderId } }, false);
checkMedia(mediaScript('[write] Upload only into the fixture subtree'), { status: 202, body: { status: 'processing', folderId: childId } }, false);
checkMedia(mediaScript('[write] The fixture parent is gone'), { status: 200, body: { type: 'about:blank' } }, false);
checkMedia(mediaScript('[write] The fixture child is gone'), { status: 200, body: { type: 'about:blank' } }, false);
const uploadSection = media.split('### [write] Upload a synthetic image')[1].split('### ')[0];
for (const required of ['Origin: {{base}}', 'X-Requested-With: XMLHttpRequest', 'Content-Type: multipart/form-data; boundary=qa-media-boundary', '< ../fixtures/media.png']) {
    if (!uploadSection.includes(required)) throw new Error('missing upload gate or fixture: ' + required);
}
if (!fs.existsSync(path.join(root, 'fixtures/media.png'))) throw new Error('missing upload fixture');
for (const script of scripts.slice(4, 9)) {
    checkMedia(script, { status: 404, body: { type: 'about:blank' } }, true);
    checkMedia(script, { status: 404, body: { type: 'unexpected' } }, false);
    for (const status of [200, 204, 401, 403, 415, 422, 429, 500]) {
        checkMedia(script, { status, body: { type: 'about:blank' } }, false);
    }
}
JS
if [ "$T_RC" -eq 0 ]; then pass 'scripts compile; operator save, bulk consent and media assertions reject incorrect responses'; else fail 'HTTP assertion harness' "$(cat "$T_ERR")"; fi

# Fixtures describe accepted output shapes; markers avoid relying on unconfirmed client log formatting.
cat > "$T_DIR/client-output" <<'LOG'
Test passed: [smoke] health answers
Test failed: [write] operator save returns exactly 200
HTTP-CHECK PASS [smoke] health answers
HTTP-CHECK FAIL [write] operator save returns exactly 200
LOG
run bash -c 'python3 "$1" < "$2"' bash "$repo/bin/lib/http-check-summary.py" "$T_DIR/client-output"
assert_rc 1 'a failing case makes the summary fail'
assert_contains "$T_OUT" 'FAILED [write] operator save returns exactly 200' 'the summary names the failed case'
assert_contains "$T_OUT" 'PASSED [smoke] health answers' 'the summary names the passed case'
assert_contains "$T_OUT" '[write] 0 passed, 1 failed' 'the summary counts cases per group without native duplicates'
printf 'Test passed: "[negative] invalid body is 422"\n' > "$T_DIR/client-output"
run bash -c 'python3 "$1" < "$2"' bash "$repo/bin/lib/http-check-summary.py" "$T_DIR/client-output"
assert_rc 0 'native Test passed output is accepted'
assert_contains "$T_OUT" 'PASSED [negative] invalid body is 422' 'native test names retain their group'
printf 'Test failed: [replay] a used token is 410\n' > "$T_DIR/client-output"
run bash -c 'python3 "$1" < "$2"' bash "$repo/bin/lib/http-check-summary.py" "$T_DIR/client-output"
assert_rc 1 'native Test failed output fails the summary'
assert_contains "$T_OUT" 'FAILED [replay] a used token is 410' 'native failures are named'
printf 'HTTP-CHECK PASS [smoke] health answers\nTest failed: [negative] invalid body\n' > "$T_DIR/client-output"
run bash -c 'python3 "$1" < "$2"' bash "$repo/bin/lib/http-check-summary.py" "$T_DIR/client-output"
assert_rc 1 'markers do not hide a separate native failure'
printf '\033[32mHTTP-CHECK PASS [smoke] health answers\033[0m\nTest failed: untagged case\n' > "$T_DIR/client-output"
run bash -c 'python3 "$1" < "$2"' bash "$repo/bin/lib/http-check-summary.py" "$T_DIR/client-output"
assert_rc 1 'an untagged native failure cannot become green'
assert_contains "$T_OUT" 'PASSED [smoke] health answers' 'ANSI decoration does not hide named markers'
: > "$T_DIR/client-output"
run bash -c 'python3 "$1" < "$2"' bash "$repo/bin/lib/http-check-summary.py" "$T_DIR/client-output"
assert_rc 1 'no case is never green'

run python3 - "$repo" "$T_DIR" <<'PY'
from pathlib import Path
import subprocess, sys

root, temp = map(Path, sys.argv[1:3])
parser = root / 'bin/lib/http-check-summary.py'
fixtures = root / 'bin/tests/fixtures/http-client'
def summarize(directory):
    return subprocess.run(['python3', str(parser), str(directory)], input='', capture_output=True, text=True)

success = summarize(fixtures / 'success')
assert success.returncode == 0, success.stdout
assert '[smoke] 2 passed, 0 failed' in success.stdout
assert 'PASSED [smoke] the stack answers' in success.stdout
assert 'Response Handler' not in success.stdout, 'infrastructure passes are not assertions'
failure = summarize(fixtures / 'failure')
assert failure.returncode == 1, failure.stdout
assert 'FAILED [write] operator save returns exactly 200 with the changed field' in failure.stdout
assert '[write] 0 passed, 1 failed' in failure.stdout

directory = temp / 'junit'
directory.mkdir()
assert summarize(directory).returncode == 1, 'missing report must fail'
for xml in [
    '<testsuites>',
    '<testsuites><testsuite><testcase name="Response"/></testsuite></testsuites>',
    '<testsuites><testsuite><testcase name="[smoke] health"><skipped/></testcase></testsuite></testsuites>',
    '<testsuites><testsuite><testcase name="[smoke] health"/><testcase name="Response Handler"><error message="private diagnostics"/></testcase></testsuite></testsuites>',
]:
    (directory / 'report.xml').write_text(xml)
    result = summarize(directory)
    assert result.returncode == 1, (xml, result.stdout)
    assert 'private diagnostics' not in result.stdout, 'do not publish report failure bodies'
PY
if [ "$T_RC" -eq 0 ]; then pass 'real JUnit assertions are named; missing, invalid, skipped and infrastructure failures stay red'; else fail 'JUnit report parsing' "$(cat "$T_ERR")"; fi

run python3 - "$repo" <<'PY'
from pathlib import Path
import subprocess, sys, tempfile

root = Path(sys.argv[1])
runner = (root / 'bin/http-check.sh').read_text()
# Exercise the actual exec supervisor with a plain bash fixture producer, never Docker.
supervisor = runner.split("exec bash -c '\n", 1)[1].split("\n' bash ", 1)[0].replace("'\\''", "'")
for line, client_status, expected in [
    ('HTTP-CHECK PASS [smoke] runner fixture', 0, 0),
    ('HTTP-CHECK PASS [smoke] runner fixture', 7, 7),
    ('HTTP-CHECK FAIL [write] runner fixture', 0, 1),
    ('no cases', 0, 1),
]:
    report_dir = tempfile.mkdtemp()
    if line.startswith('HTTP-CHECK'):
        from xml.sax.saxutils import escape
        name = line.split(' ', 2)[2]
        failure = '<failure/>' if ' FAIL ' in line else ''
        Path(report_dir, 'report.xml').write_text(f'<testsuites><testsuite><testcase name="{escape(name)}">{failure}</testcase></testsuite></testsuites>')
    command = ['bash', '-c', supervisor, 'bash', str(root / 'bin/lib/http-check-summary.py'), report_dir,
               'bash', '-c', 'printf "%s\\n" "$1"; exit "$2"', 'bash', line, str(client_status)]
    result = subprocess.run(command, capture_output=True, text=True)
    assert result.returncode == expected, (result.returncode, expected, result.stderr)
    assert line in result.stdout, 'client output must still stream'
    assert 'HTTP acceptance summary' in result.stdout, 'summary must run even after client failure'
    assert not Path(report_dir).exists(), 'private reports must be removed on success and failure'
PY
if [ "$T_RC" -eq 0 ]; then pass 'exec supervisor streams and preserves client/summary failures without Docker'; else fail 'runner supervisor harness' "$(cat "$T_ERR")"; fi
run python3 - "$repo" <<'PYTHON'
from pathlib import Path
import os, subprocess, sys, tempfile
root = Path(sys.argv[1])
runner = root / 'bin/http-check.sh'
prefix = runner.read_text().split('docker_mode=()', 1)[0]
with tempfile.NamedTemporaryFile() as private:
    for model in ['v3', 'v4', 'invalid']:
        env = dict(os.environ, HTTP_CONTENT_MODEL=model)
        result = subprocess.run(['bash', '-c', prefix + '\nprintf "%s\\n" "${files[@]}"', str(runner), 'local', private.name], env=env, text=True, capture_output=True)
        if model == 'invalid':
            assert result.returncode == 2 and 'HTTP_CONTENT_MODEL must be v3 or v4' in result.stderr
            continue
        assert result.returncode == 0, result.stderr
        files = result.stdout.splitlines()
        assert ('admin/editor-pages-v4.http' in files) == (model == 'v4')
        if model == 'v3':
            assert 'admin/pages.http' in files and 'admin/blog.http' in files
        else:
            assert files == ['public/health.http', 'public/site.http', 'auth/session.http', 'auth/login.http', 'admin/editor-pages-v4.http', 'public/content-v4-posts.http', 'public/content-v4-categories.http', 'public/content-v4-tags.http', 'public/content-v4-feed.http', 'public/content-v4-sitemap.http', 'auth/logout.http']
PYTHON
if [ "$T_RC" -eq 0 ]; then pass 'opt-in v4 collection is isolated and invalid model selectors are refused'; else fail 'HTTP model selector' "$(cat "$T_ERR")"; fi

finish
