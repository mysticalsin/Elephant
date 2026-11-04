#!/usr/bin/env bash
# OWASP ZAP baseline scan of the LOCAL app (Task 26). Passive scan plus a spider: it sends ordinary requests, never
# attack payloads, but it does follow every link, so it only ever runs against a local throwaway server.
#
#   scripts/security/zap-baseline.sh                  start a local plain-http server (fresh DB), scan it, stop it
#   ZAP_TARGET=http://host.docker.internal:8797 ...   scan a server you started yourself
#
# Needs Docker (image zaproxy/zap-stable, pulled on first use). Reports land in .cache/sec/zap/:
# zap-report.html, zap-report.json, zap-report.md. Exit 0 when ZAP finds no FAIL-level alert; the policy lives in
# scripts/security/zap-rules.tsv (every WARN or IGNORE has its reason there).
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT="$PWD/.cache/sec/zap"
mkdir -p "$OUT"
PORT="${ZAP_PORT:-8797}"
IMAGE="${ZAP_IMAGE:-zaproxy/zap-stable}"
STARTED=""

if [ -z "${ZAP_TARGET:-}" ]; then
  # A plain-http server (ZAP in Docker would otherwise need to trust the self-signed certificate). Same build, same
  # e2e configuration, fresh database; the SPA comes from the security cache build.
  node --import tsx scripts/security/serve-local.ts "$PORT" > "$OUT/server.log" 2>&1 &
  STARTED=$!
  trap '[ -n "$STARTED" ] && kill "$STARTED" 2>/dev/null; pkill -f "wrangler.*--port $PORT" 2>/dev/null || true' EXIT
  for _ in $(seq 1 120); do
    curl -fs "http://127.0.0.1:$PORT/api/public/meta" >/dev/null 2>&1 && break
    sleep 1
  done
  curl -fs "http://127.0.0.1:$PORT/api/public/meta" >/dev/null
  TARGET="http://host.docker.internal:$PORT"
else
  TARGET="$ZAP_TARGET"
fi

echo "ZAP baseline against $TARGET"
chmod 777 "$OUT"
cp scripts/security/zap-rules.tsv "$OUT/rules.tsv"
set +e
docker run --rm -v "$OUT:/zap/wrk:rw" \
  --add-host=host.docker.internal:host-gateway \
  "$IMAGE" zap-baseline.py -t "$TARGET" -c rules.tsv -m 3 \
  -r zap-report.html -J zap-report.json -w zap-report.md
code=$?
set -e
echo "ZAP exit code $code (0 = clean, 1 = a FAIL alert, 2 = only warnings)"
# Warnings are listed in zap-rules.tsv with their reasons and do not fail the run; a FAIL alert or a scan error does.
[ "$code" = 2 ] && code=0
exit "$code"
