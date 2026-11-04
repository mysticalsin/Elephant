#!/usr/bin/env bash
# Static analysis for Vision (Task 26). Two steps:
#   1. Registry packs p/typescript, p/react, p/secrets, p/owasp-top-ten plus the project rules in .semgrep.yml
#      over the whole repository. Any finding fails the run.
#   2. Rule self-test: every project rule must hit its `ruleid:` fixture lines and stay quiet on `ok:` lines.
# Needs network for the registry packs. Semgrep comes from $SEMGREP, .cache/sectools/venv or PATH:
#   uv venv .cache/sectools/venv --python 3.12 && uv pip install --python .cache/sectools/venv/bin/python semgrep
set -euo pipefail
cd "$(dirname "$0")/../.."
SEMGREP="${SEMGREP:-}"
if [ -z "$SEMGREP" ]; then
  if [ -x "$PWD/.cache/sectools/venv/bin/semgrep" ]; then SEMGREP="$PWD/.cache/sectools/venv/bin/semgrep"; else SEMGREP=semgrep; fi
fi
export SEMGREP_SEND_METRICS=off

echo "== 1/2 registry packs + project rules"
"$SEMGREP" scan --metrics=off --error --timeout 30 \
  --config p/typescript --config p/react --config p/secrets --config p/owasp-top-ten --config .semgrep.yml \
  --exclude node_modules --exclude .cache --exclude .wrangler --exclude dist \
  apps packages scripts services e2e

echo "== 2/2 project rule fixtures"
# The rules are scoped by path, so the fixtures are copied to a real path in the tree for the scan and removed again.
api_fixture=apps/api/src/routes/zz-semgrep-fixture.ts
web_fixture=apps/web/src/zz-semgrep-fixture.tsx
findings="$(mktemp)"
trap 'rm -f "$api_fixture" "$web_fixture" "$findings"' EXIT
cp scripts/security/semgrep-fixtures/apps-api-src-routes-fixture.ts "$api_fixture"
cp scripts/security/semgrep-fixtures/apps-web-src-fixture.tsx "$web_fixture"
"$SEMGREP" scan --metrics=off --config .semgrep.yml --no-git-ignore --json --quiet -o "$findings" "$api_fixture" "$web_fixture"
python3 - "$findings" "$api_fixture" "$web_fixture" <<'PY'
import json, re, sys
findings, *paths = sys.argv[1:]
found = {(r["path"], r["start"]["line"], r["check_id"].split(".")[-1]) for r in json.load(open(findings))["results"]}
expect, clean = set(), set()
for path in paths:
    for i, line in enumerate(open(path).read().splitlines()):
        m = re.match(r"\s*// (ruleid|ok): (\S+)", line)
        if m:
            (expect if m.group(1) == "ruleid" else clean).add((path, i + 2, m.group(2)))
missing = expect - found
false_pos = clean & found
for x in sorted(missing): print("MISSED  ", x)
for x in sorted(false_pos): print("FALSE+  ", x)
if missing or false_pos: sys.exit(1)
print(f"rule fixtures: {len(expect)} hits expected and found, {len(clean)} clean lines quiet")
PY
