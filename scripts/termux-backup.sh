#!/data/data/com.termux/files/usr/bin/bash
# termux-backup.sh (version 2)
#
# Manual, READ-ONLY backup of VoiceBill Pro table data and auth users through the Supabase
# HTTP API. Only GET requests are sent. Nothing in Supabase is changed.
#
# It does NOT need the database password. It needs the project URL, the project reference and
# the service-role key, which you type into a private file in Termux's home folder.
#
# Setup (once, in Termux). Never paste the key into chat.
#   nano ~/.vbp-backup.env
#     SUPABASE_URL=https://<project-ref>.supabase.co
#     SUPABASE_PROJECT_REF=<project-ref>          (the same 20 characters, checked against the URL)
#     SUPABASE_SERVICE_ROLE_KEY=<service_role key>
#   chmod 600 ~/.vbp-backup.env
#
# Run:    bash ~/scripts/termux-backup.sh
# Output: ~/vbp-backup/<UTC time>/          when every check passed (COMPLETE.txt present)
#         ~/vbp-backup/<UTC time>.INCOMPLETE/  when any check failed (do not rely on it)
#
# Exit codes:
#   0  complete: every table and auth pass verified, checksums verified
#   1  setup/safety check failed before any data was requested (config, URL, permissions)
#   2  network or API error
#   3  verification failed (count mismatch, duplicate keys, data changed during export,
#      unexpected JSON, missing required table, checksum mismatch)
#   4  local file-writing error
#
# Safety: umask 077; the service-role key is passed to curl through stdin (never on a command
# line); the key is never printed or logged; the script refuses to run under bash -x.
#
# Limits: this is a best-effort logical export through the public API. It does not include
# database functions, policies, grants, storage files (logos) or Stripe data. Auth users are
# checked by two full passes that must match, because the admin API reports no total count.
# Writes that happen while the backup runs can make a table fail verification. Re-run it then.

set -uo pipefail
umask 077

readonly SCRIPT_VERSION=2
readonly PAGE_SIZE=1000
readonly MAX_PAGES=10000

CONF="${VBP_CONFIG:-$HOME/.vbp-backup.env}"
OUT_ROOT="${VBP_OUT_DIR:-$HOME/vbp-backup}"
LOCAL_TEST="${VBP_LOCAL_TEST:-0}"

# name | primary-key columns (deterministic order) | optional (1 = may be absent)
TABLES=(
  "profiles|id|0"
  "invoices|id|0"
  "line_items|id|0"
  "subscriptions|user_id|0"
  "usage|user_id,month|0"
  "ai_requests|id|0"
  "demo_requests|id|0"
  "feedback|id|0"
  "invoice_signatures|id|0"
  "job_request_hits|id|0"
  "leads|id|0"
  "price_list|id|0"
  "waitlist|id|0"
  "invoice_payments|id|1"
)

# Test-only override, honoured only in local test mode (VBP_LOCAL_TEST=1).
if [ "$LOCAL_TEST" = "1" ] && [ -n "${VBP_TEST_TABLES:-}" ]; then
  # shellcheck disable=SC2206
  TABLES=(${VBP_TEST_TABLES})
fi

STAMP=""; PARTIAL=""; WORK=""; SUMMARY=""; URL=""; KEY=""; PROTO="=https"
WORST=0; ERRORS=()

# ---- helpers (none of them print the key) ---------------------------------------------------

note() { if [ -n "$SUMMARY" ]; then printf '%s\n' "$*" | tee -a "$SUMMARY"; else printf '%s\n' "$*"; fi; }
bump() { [ "$1" -gt "$WORST" ] && WORST=$1; return 0; }
problem() { # code, message
  bump "$1"; ERRORS+=("$2"); note "PROBLEM (exit $1): $2"
}

cleanup() { [ -n "$WORK" ] && rm -rf "$WORK"; return 0; }
trap cleanup EXIT

die_setup() { echo "Setup check failed: $*" >&2; exit 1; }

# ---- refuse unsafe run modes ------------------------------------------------------------------

case "$-" in *x*) echo "Refusing to run with bash -x: tracing could print the key. Run: bash termux-backup.sh" >&2; exit 1 ;; esac

for tool in curl node sha256sum stat sed; do
  command -v "$tool" >/dev/null 2>&1 || die_setup "missing tool '$tool' (in Termux: pkg install -y curl nodejs-lts coreutils sed)"
done

# ---- config -----------------------------------------------------------------------------------

[ -f "$CONF" ] || die_setup "config file not found: $CONF"
MODE=$(stat -c '%a' "$CONF" 2>/dev/null) || die_setup "cannot read permissions of $CONF"
[ "$MODE" = "600" ] || die_setup "config must have mode 600 (run: chmod 600 $CONF)"

SUPABASE_URL=""; SUPABASE_PROJECT_REF=""; SUPABASE_SERVICE_ROLE_KEY=""
while IFS= read -r line || [ -n "$line" ]; do
  line=${line%$'\r'}
  case "$line" in
    SUPABASE_URL=*)              SUPABASE_URL=${line#SUPABASE_URL=} ;;
    SUPABASE_PROJECT_REF=*)      SUPABASE_PROJECT_REF=${line#SUPABASE_PROJECT_REF=} ;;
    SUPABASE_SERVICE_ROLE_KEY=*) SUPABASE_SERVICE_ROLE_KEY=${line#SUPABASE_SERVICE_ROLE_KEY=} ;;
  esac
done < "$CONF"
KEY=$SUPABASE_SERVICE_ROLE_KEY
unset SUPABASE_SERVICE_ROLE_KEY

# The key must look like a token (no spaces, quotes or line breaks), so it cannot break the curl config.
[[ "$KEY" =~ ^[A-Za-z0-9._-]{20,}$ ]] || die_setup "SUPABASE_SERVICE_ROLE_KEY is missing or malformed (value not shown)"

# Validate the exact project URL before any credential is sent.
if [ "$LOCAL_TEST" = "1" ]; then
  [[ "$SUPABASE_URL" =~ ^http://127\.0\.0\.1:[0-9]+$ ]] || die_setup "local test mode accepts only http://127.0.0.1:<port>"
  PROTO="=http"
else
  [[ "$SUPABASE_URL" =~ ^https://([a-z0-9]{20})\.supabase\.co$ ]] || die_setup "SUPABASE_URL must be exactly https://<project-ref>.supabase.co"
  [ "${BASH_REMATCH[1]}" = "$SUPABASE_PROJECT_REF" ] || die_setup "SUPABASE_PROJECT_REF does not match SUPABASE_URL"
fi
URL=$SUPABASE_URL

# ---- output folders (private, mode 700) ------------------------------------------------------

STAMP=$(date -u +%Y%m%dT%H%MZ)
mkdir -p -m 700 "$OUT_ROOT" || die_setup "cannot create $OUT_ROOT"
PARTIAL="$OUT_ROOT/$STAMP.partial"
mkdir -m 700 "$PARTIAL" || die_setup "cannot create $PARTIAL"
# Scratch space lives OUTSIDE the backup folder, so it is never copied into the result.
WORK="$OUT_ROOT/.scratch-$STAMP-$$"; mkdir -m 700 "$WORK" || die_setup "cannot create scratch folder"
SUMMARY="$PARTIAL/SUMMARY.txt"; : > "$SUMMARY" || die_setup "cannot write summary"

note "VoiceBill Pro backup, script version $SCRIPT_VERSION, started $STAMP (UTC)"
note "Mode: read-only GET requests. Page size $PAGE_SIZE. Project: $(printf '%s' "$URL" | sed -E 's#^https?://([^.]{4})[^.]*#https://\1…#')"
[ "$LOCAL_TEST" = "1" ] && note "LOCAL TEST MODE: sandbox only, not a production backup"
note ""

# ---- HTTP helper: key goes to curl via stdin config, never on a command line -----------------
# usage: api_get <path-and-query> <header-file> <body-file>   prints the HTTP status code
api_get() {
  local path=$1 hdr=$2 body=$3
  {
    printf 'url = "%s/%s"\n' "$URL" "$path"
    printf 'header = "apikey: %s"\n' "$KEY"
    printf 'header = "Authorization: Bearer %s"\n' "$KEY"
    printf 'header = "Accept: application/json"\n'
    printf 'header = "Prefer: count=exact"\n'
    printf 'output = "%s"\n' "$body"
    printf 'dump-header = "%s"\n' "$hdr"
    printf 'write-out = "%%{http_code}"\n'
    printf 'silent\nshow-error\n'
    printf 'proto = "%s"\nproto-redir = "%s"\n' "$PROTO" "$PROTO"
    printf 'connect-timeout = 20\nmax-time = 180\nretry = 3\nretry-delay = 3\nretry-connrefused\n'
  } | curl --config - 2>>"$WORK/curl-errors.txt"
}

# Count rows of a page file (mode "array") or of a {users:[...]} page (mode "users").
page_rows() { # file mode
  node -e '
    const fs = require("fs");
    let j; try { j = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); }
    catch (e) { console.error("invalid JSON"); process.exit(3); }
    const rows = process.argv[2] === "users" ? (j && j.users) : j;
    if (!Array.isArray(rows)) { console.error("unexpected JSON shape"); process.exit(3); }
    console.log(rows.length);
  ' "$1" "$2"
}

# Merge pages, verify count and duplicate keys, write the final JSON array.
# usage: merge_pages <out-file> <expected-total or -> <key-cols> <mode> <page files...>
merge_pages() {
  node -e '
    const fs = require("fs");
    const [out, total, cols, mode, ...parts] = process.argv.slice(1);
    const keys = cols.split(",");
    const all = [];
    for (const p of parts) {
      let j; try { j = JSON.parse(fs.readFileSync(p, "utf8")); }
      catch (e) { console.error("invalid JSON in a page"); process.exit(3); }
      const rows = mode === "users" ? (j && j.users) : j;
      if (!Array.isArray(rows)) { console.error("unexpected JSON shape in a page"); process.exit(3); }
      for (const r of rows) all.push(r);
    }
    if (total !== "-" && all.length !== Number(total)) {
      console.error("row count " + all.length + " does not match server total " + total); process.exit(3);
    }
    const seen = new Set(); let dups = 0;
    for (const r of all) {
      const k = keys.map(c => {
        if (!(c in r)) { console.error("key column missing: " + c); process.exit(3); }
        return JSON.stringify(r[c]);
      }).join("|");
      if (seen.has(k)) dups++; else seen.add(k);
    }
    if (dups > 0) { console.error(dups + " duplicate key value(s)"); process.exit(3); }
    try { fs.writeFileSync(out, JSON.stringify(all)); }
    catch (e) { console.error("write failed: " + e.message); process.exit(4); }
    console.log(all.length);
  ' "$@"
}

# Sorted list of ids from a merged users file, to compare two passes.
sorted_ids() {
  node -e '
    const fs = require("fs");
    const a = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    console.log(a.map(u => String(u.id)).sort().join("\n"));
  ' "$1"
}

# ---- tables -----------------------------------------------------------------------------------

# Returns 0 ok, 1 optional table absent, 2 network/API, 3 verification, 4 write error.
fetch_table() {
  local name=$1 cols=$2 optional=$3
  local order; order="$(printf '%s' "$cols" | sed 's/,/.asc,/g').asc"
  local dir="$WORK/$name"; mkdir -m 700 "$dir" || return 4
  local offset=0 page=0 total=-1 collected=0 n code rt
  local parts=()

  while :; do
    [ "$page" -lt "$MAX_PAGES" ] || { note "$name: page limit reached"; return 3; }
    local hdr="$dir/hdr" body="$dir/page$page.json"
    code=$(api_get "rest/v1/$name?select=*&order=$order&limit=$PAGE_SIZE&offset=$offset" "$hdr" "$body")
    if [ $? -ne 0 ] || [ -z "$code" ]; then note "$(printf '%-20s' "$name") NETWORK ERROR (no response)"; return 2; fi
    case "$code" in
      200|206) ;;
      400|404)
        if [ "$optional" = "1" ]; then note "$(printf '%-20s' "$name") absent (optional, HTTP $code)"; return 1; fi
        note "$(printf '%-20s' "$name") MISSING REQUIRED TABLE (HTTP $code)"; return 3 ;;
      401|403) note "$(printf '%-20s' "$name") REJECTED by API (HTTP $code). Check the key."; return 2 ;;
      *) note "$(printf '%-20s' "$name") API ERROR (HTTP $code)"; return 2 ;;
    esac

    rt=$(sed -n 's#^[Cc]ontent-[Rr]ange:.*/\([0-9]*\)\r\{0,1\}$#\1#p' "$hdr" | tail -n1)
    [[ "$rt" =~ ^[0-9]+$ ]] || { note "$(printf '%-20s' "$name") no row count in response header"; return 3; }
    if [ "$total" -lt 0 ]; then total=$rt
    elif [ "$total" != "$rt" ]; then note "$(printf '%-20s' "$name") CHANGED DURING EXPORT ($total -> $rt). Re-run the backup."; return 3; fi

    n=$(page_rows "$body" array 2>>"$WORK/errors.txt") || { note "$(printf '%-20s' "$name") BAD JSON in page $page"; return 3; }
    parts+=("$body")
    collected=$((collected + n)); offset=$((offset + n)); page=$((page + 1))
    [ "$collected" -ge "$total" ] && break
    if [ "$n" -eq 0 ]; then note "$(printf '%-20s' "$name") SHORT EXPORT ($collected of $total)"; return 3; fi
  done

  local merged="$dir/merged.json" merr="$dir/merge-err.txt" count rc
  count=$(merge_pages "$merged" "$total" "$cols" array "${parts[@]}" 2>"$merr")
  rc=$?
  if [ $rc -ne 0 ]; then
    note "$(printf '%-20s' "$name") VERIFICATION FAILED ($(tail -n1 "$merr"))"
    [ $rc -eq 4 ] && return 4
    return 3
  fi
  mv -f "$merged" "$PARTIAL/$name.json" || return 4
  note "$(printf '%-20s' "$name") rows=$count pages=$page duplicates=0 server_total=$total  ok"
  rm -rf "$dir"
  return 0
}

# ---- auth users: two full passes must match --------------------------------------------------

fetch_auth_pass() { # pass number -> file path in WORK
  local pass=$1 dir="$WORK/auth$1"; mkdir -m 700 "$dir" || return 4
  local page=1 parts=() code n
  while :; do
    [ "$page" -lt "$MAX_PAGES" ] || return 3
    code=$(api_get "auth/v1/admin/users?page=$page&per_page=$PAGE_SIZE" "$dir/hdr" "$dir/p$page.json")
    if [ $? -ne 0 ] || [ -z "$code" ]; then return 2; fi
    [ "$code" = "200" ] || return 2
    n=$(page_rows "$dir/p$page.json" users 2>>"$WORK/errors.txt") || return 3
    parts+=("$dir/p$page.json")
    [ "$n" -lt "$PAGE_SIZE" ] && break
    page=$((page + 1))
  done
  merge_pages "$dir/all.json" "-" "id" users "${parts[@]}" >/dev/null 2>>"$WORK/errors.txt" || return 3
  echo "$dir/all.json"
}

fetch_auth() {
  local a b rc
  a=$(fetch_auth_pass 1); rc=$?
  if [ $rc -ne 0 ]; then note "$(printf '%-20s' auth_users) FAILED (code $rc)"; return $rc; fi
  b=$(fetch_auth_pass 2); rc=$?
  if [ $rc -ne 0 ]; then note "$(printf '%-20s' auth_users) FAILED on second pass (code $rc)"; return $rc; fi
  if ! cmp -s <(sorted_ids "$a") <(sorted_ids "$b"); then
    note "$(printf '%-20s' auth_users) CHANGED BETWEEN PASSES. Re-run the backup."; return 3
  fi
  local n; n=$(sorted_ids "$a" | wc -l)
  mv -f "$a" "$PARTIAL/auth_users.json" || return 4
  note "$(printf '%-20s' auth_users) rows=$n, two full passes matched, no duplicate ids. No password hashes are exported by this API."
  rm -rf "$WORK/auth1" "$WORK/auth2"
  return 0
}

# ---- run ----------------------------------------------------------------------------------------

for entry in "${TABLES[@]}"; do
  IFS='|' read -r name cols optional <<<"$entry"
  rc=0; fetch_table "$name" "$cols" "$optional" || rc=$?
  if [ $rc -eq 1 ]; then continue; fi
  if [ $rc -ne 0 ]; then
    problem "$rc" "table $name (code $rc)"
    # Network or API failure: stop now rather than retrying every remaining table.
    [ "$rc" -eq 2 ] && { note "Stopping early: the API is not answering correctly."; break; }
  fi
done

if [ "$WORST" -ne 2 ]; then
  rc=0; fetch_auth || rc=$?
  if [ $rc -ne 0 ]; then problem "$rc" "auth users (code $rc)"; fi
fi

if [ "$WORST" -ne 0 ]; then
  note ""
  note "RESULT: INCOMPLETE. Do not rely on this folder."
  note "Failures: ${ERRORS[*]}"
  FAILED="$OUT_ROOT/$STAMP.INCOMPLETE"
  if mv "$PARTIAL" "$FAILED" 2>/dev/null; then SUMMARY="$FAILED/SUMMARY.txt"; note "Folder: $FAILED"; fi
  exit "$WORST"
fi

# Checksum manifest: written and verified automatically before the backup counts as complete.
(
  cd "$PARTIAL" || exit 4
  shopt -s nullglob
  files=( *.json )
  [ "${#files[@]}" -gt 0 ] || exit 3
  sha256sum -- "${files[@]}" > MANIFEST.sha256 || exit 4
  sha256sum -c MANIFEST.sha256 > MANIFEST.verify.txt 2>&1 || exit 3
) ; rc=$?
if [ $rc -ne 0 ]; then
  problem "$rc" "checksum manifest creation or verification (code $rc)"
  note "RESULT: INCOMPLETE."
  if mv "$PARTIAL" "$OUT_ROOT/$STAMP.INCOMPLETE" 2>/dev/null; then SUMMARY="$OUT_ROOT/$STAMP.INCOMPLETE/SUMMARY.txt"; fi
  note "Folder: $OUT_ROOT/$STAMP.INCOMPLETE"
  exit "$WORST"
fi

{
  echo "VoiceBill Pro backup COMPLETE"
  echo "script_version=$SCRIPT_VERSION"
  echo "started_utc=$STAMP"
  echo "finished_utc=$(date -u +%Y%m%dT%H%MZ)"
  echo "local_test=$LOCAL_TEST"
  echo "All table and auth checks passed. MANIFEST.sha256 verified."
  echo "Not included: functions, policies, grants, storage files, Stripe data."
} > "$PARTIAL/COMPLETE.txt"

FINAL="$OUT_ROOT/$STAMP"
mv "$PARTIAL" "$FINAL" || { echo "could not rename final folder" >&2; exit 4; }
SUMMARY="$FINAL/SUMMARY.txt"
note ""
note "RESULT: COMPLETE and verified. Folder: $FINAL"
note "Keep it private. Copy it to storage you control before relying on it."
exit 0
