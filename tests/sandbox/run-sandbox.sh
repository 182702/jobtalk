#!/usr/bin/env bash
# Repeatable regression runner for the LOCAL SANDBOX ONLY.
#
# It never touches production. Every browser or API suite calls tests/sandbox/guard.cjs,
# which refuses anything that is not a local 127.0.0.1/localhost sandbox with the
# local Supabase database container running.
#
# Usage:
#   SANDBOX_DIR=/path/with/api_url.txt_and_svc_key.txt ENV_FILE=/path/sandbox.env.local NODE26=/path/node tests/sandbox/run-sandbox.sh
#
# Steps: unit tests, typecheck, lint, RLS migration tests, build from the committed HEAD
# (git archive, so uncommitted files are never tested), start the server, verify the served
# build matches, reset fixtures before every browser suite, run the suites, print a summary.
set -u

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
SANDBOX_DIR="${SANDBOX_DIR:?set SANDBOX_DIR to the private sandbox folder (api_url.txt, svc_key.txt)}"
NODE26="${NODE26:-node}"
NODE_BIN_DIR="$(dirname "$(command -v "$NODE26")")"
OUT="${VBP_OUT:-$(mktemp -d "${TMPDIR:-/tmp}/vbp-sandbox-run.XXXXXX")}"
BUILD="$OUT/build"
APP="http://127.0.0.1:3123"
PORTS="3100 3123"
PASS=0; FAIL=0; RESULTS=()

export VBP_SANDBOX_CONFIRM=1 VBP_SANDBOX_DIR="$SANDBOX_DIR" VBP_APP="$APP" VBP_OUT="$OUT" VBP_BUILD_DIR="$BUILD"
mkdir -p "$OUT"
export PATH="$NODE_BIN_DIR:$PATH"

step() { echo; echo "== $1"; }
record() { if [ "$2" -eq 0 ]; then PASS=$((PASS+1)); RESULTS+=("PASS $1"); else FAIL=$((FAIL+1)); RESULTS+=("FAIL $1 (exit $2)"); fi; }

# 0. Refuse to run unless the sandbox is what we think it is.
step "sandbox safety check"
API="$(cat "$SANDBOX_DIR/api_url.txt" 2>/dev/null | tr -d '\r\n')"
[ "$API" = "http://127.0.0.1:54321" ] || { echo "REFUSED: API $API is not the local sandbox"; exit 9; }
docker inspect -f '{{.Name}}' supabase_db_jobtalk >/dev/null 2>&1 || { echo "REFUSED: local database container is not running"; exit 9; }
echo "sandbox ok: $API"

# 1. Static and unit checks at the committed HEAD.
step "unit tests, typecheck and lint"
cd "$REPO" && npx vitest run >"$OUT/unit.log" 2>&1; record "unit tests" $?
npx tsc --noEmit >"$OUT/tsc.log" 2>&1; record "typecheck" $?
npx eslint . >"$OUT/lint.log" 2>&1; record "lint" $?

# 2. RLS migration tests against the sandbox database.
step "RLS tests (sandbox database)"
docker exec -i supabase_db_jobtalk psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q \
  < "$REPO/supabase/tests/0018_job_costs_rls.sql" >"$OUT/rls.log" 2>&1; record "RLS 0018" $?
# Signing lock: the sandbox migration is idempotent; then its RLS checks run.
docker exec -i supabase_db_jobtalk psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q \
  < "$REPO/supabase/migrations/0019_signing_lock.sql" >>"$OUT/rls.log" 2>&1; record "migration 0019 (sandbox)" $?
docker exec -i supabase_db_jobtalk psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  < "$REPO/supabase/tests/0019_signing_lock_rls.sql" >>"$OUT/rls.log" 2>&1; record "RLS 0019" $?

# 2b. Receipt fixtures generated into the run folder (not committed binaries).
#     receipt-big.jpg is deliberately over 2 MB to test the server limit.
step "receipt fixtures"
python3 - "$OUT" <<'PY' && record "receipt fixtures" 0 || record "receipt fixtures" 1
import sys, os, random
from PIL import Image
out = sys.argv[1]
rnd = random.Random(7)
big = Image.frombytes("RGB", (3000, 2000), bytes(rnd.getrandbits(8) for _ in range(3000 * 2000 * 3)))
big.save(os.path.join(out, "receipt-big.jpg"), quality=95)
small = Image.new("RGB", (400, 300), (240, 240, 235))
small.save(os.path.join(out, "receipt-small.png"))
print("big", os.path.getsize(os.path.join(out, "receipt-big.jpg")), "bytes")
PY

# 3. Build from the committed HEAD only.
step "build from committed HEAD"
rm -rf "$BUILD" && mkdir -p "$BUILD"
git -C "$REPO" archive HEAD | tar -x -C "$BUILD"
cp -al "$REPO/node_modules" "$BUILD/node_modules"  # hard links keep Next/Turbopack inside its root
cp "${ENV_FILE:?set ENV_FILE to the sandbox .env.local (localhost values only)}" "$BUILD/.env.local"
(cd "$BUILD" && node node_modules/next/dist/bin/next build) >"$OUT/build.log" 2>&1; record "build" $?

# 4. Start the server on a clean port and confirm the served build is ours.
step "start server"
for port in $PORTS; do fuser -k "$port/tcp" >/dev/null 2>&1 || true; done
sleep 2
(cd "$BUILD" && nohup node node_modules/next/dist/bin/next start -p 3123 >"$OUT/server.log" 2>&1 &)
for i in $(seq 1 60); do curl -s -o /dev/null "$APP/login" && break; sleep 1; done
# Compare a chunk the server actually serves with the same file in our build folder.
CHUNK_PATH="$(curl -s "$APP/login" | grep -o '/_next/static/chunks/[^"]*\.js' | head -1)"
if [ -n "$CHUNK_PATH" ] && curl -s "$APP$CHUNK_PATH" -o "$OUT/served-chunk.js" && cmp -s "$OUT/served-chunk.js" "$BUILD/.next$(echo "$CHUNK_PATH" | sed 's#/_next##')"; then
  echo "served chunk $CHUNK_PATH matches the build"; record "served build matches" 0
else
  echo "served chunk does not match the build (path: $CHUNK_PATH)"; record "served build matches" 1
fi

# 5. Browser and API suites, fixtures reset before each one.
reset() { docker exec -i supabase_db_jobtalk psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < "$REPO/tests/sandbox/reset-fixtures.sql" >/dev/null 2>&1; }
# SUITES may be overridden to run a subset while iterating; the full run uses the default list.
SUITES="${SUITES:-e2e-costs.e2e.cjs safety.e2e.cjs fix-resubmit.e2e.cjs reload-mid-upload.e2e.cjs offline.e2e.cjs offline2.e2e.cjs offline3.e2e.cjs offline4.e2e.cjs offline-auth.e2e.cjs offline-trust.e2e.cjs offline-first-visit.e2e.cjs layout-widths.e2e.cjs upload-authorization.e2e.cjs mobile-signing.e2e.cjs https-cookies.e2e.cjs receipt-links.cjs}"
for s in $SUITES; do
  step "suite $s"
  reset
  timeout 900 node "$REPO/tests/sandbox/$s" >"$OUT/$s.log" 2>&1
  code=$?
  tail -n 3 "$OUT/$s.log"
  record "$s" $code
done

# 6. Stop the server and summarise.
for port in $PORTS; do fuser -k "$port/tcp" >/dev/null 2>&1 || true; done
echo; echo "== summary (logs in $OUT)"
printf '%s\n' "${RESULTS[@]}"
echo "passed $PASS, failed $FAIL"
[ "$FAIL" -eq 0 ]
