#!/usr/bin/env python3
"""Summarize named HTTP cases from JUnit or stdin; unknown/empty results fail closed."""

import re
import sys
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path

GROUPS = ("smoke", "write", "negative", "budget", "replay")
ansi = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
marker = re.compile(r"(?:^|\s)HTTP-CHECK (PASS|FAIL) (\[(?:" + "|".join(GROUPS) + r")\] .+)$")
# Native output is a fallback for collections without the explicit client.log markers.
native = re.compile(r"\bTest (passed|failed)\s*:?\s*[\"']?(\[(?:" + "|".join(GROUPS) + r")\] .+?)[\"']?\s*$", re.I)
results = []
fallback = []
unknown_failure = False
lines = sys.stdin if len(sys.argv) == 1 else []
for raw in lines:
    line = ansi.sub("", raw).strip()
    hit = marker.search(line)
    if hit:
        results.append((hit[1] == "PASS", hit[2]))
        continue
    hit = native.search(line)
    if hit:
        fallback.append((hit[1].lower() == "passed", hit[2]))
    elif re.search(r"HTTP-CHECK FAIL|\bTest failed\b", line, re.I):
        unknown_failure = True

if len(sys.argv) > 1:
    # BASIC logs omit client.log and test results. The pinned client writes named
    # assertions plus infrastructure cases (Response / Response Handler) to JUnit.
    try:
        for report in Path(sys.argv[1]).rglob("*.xml"):
            tree = ET.parse(report)
            for case in tree.iter("testcase"):
                name = case.get("name", "")
                ok = not any(case.find(tag) is not None for tag in ("failure", "error", "skipped"))
                if re.match(r"^\[(?:" + "|".join(GROUPS) + r")\] \S", name):
                    results.append((ok, name))
                elif not ok:
                    unknown_failure = True
    except (ET.ParseError, OSError):
        print("FAILED: HTTP client report is unreadable or invalid")
        sys.exit(1)

# Do not double-count the client's native report and our marker for the same case.
if results:
    unmatched = Counter(results)
    for case in fallback:
        if unmatched[case]:
            unmatched[case] -= 1
        else:
            results.append(case)
else:
    results = fallback
print("HTTP acceptance summary")
for group in GROUPS:
    cases = [(ok, name) for ok, name in results if name.startswith(f"[{group}] ")]
    passed = sum(ok for ok, _ in cases)
    print(f"[{group}] {passed} passed, {len(cases) - passed} failed")
    for ok, name in cases:
        print(f"  {'PASSED' if ok else 'FAILED'} {name}")
if not results:
    print("FAILED: no named HTTP case ran (or client output was not recognized)")
if unknown_failure:
    print("FAILED: an unrecognized or untagged HTTP client failure was reported")
sys.exit(1 if unknown_failure or not results or any(not ok for ok, _ in results) else 0)
