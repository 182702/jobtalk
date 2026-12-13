#!/data/data/com.termux/files/usr/bin/bash
# Manual, read-only backup of VoiceBill Pro data through the Supabase HTTP API.
# Runs in Termux on Android. Uses only GET requests. It does NOT change anything.
#
# It needs NO database password. It needs the project URL and the service-role key,
# which you type into a private file on your phone. Never paste that key into chat.
#
# Setup (once, in Termux):
#   nano ~/.vbp-backup.env      # add two lines, then save (Ctrl+O, Enter, Ctrl+X):
#     SUPABASE_URL=https://<your-project-ref>.supabase.co
#     SUPABASE_SERVICE_ROLE_KEY=<paste the service_role key from the dashboard>
#   chmod 600 ~/.vbp-backup.env
#   pkg install -y curl nodejs-lts        # only if curl or node is missing
#
# Run:   bash ~/jobtalk/scripts/termux-backup.sh
# Output: ~/vbp-backup/<UTC timestamp>/  (one JSON file per table, plus a SUMMARY.txt)
#
# Limits (read these): this exports table rows and auth users only. It does NOT export
# database functions, policies, grants, storage files (logos) or Stripe data.
# The schema comes from the migration files in the repo. Ordering is by primary key where
# the table has one; the row-count check in SUMMARY.txt flags any incomplete export.

set -u
CONF="$HOME/.vbp-backup.env"
if [ ! -f "$CONF" ]; then echo "Missing $CONF (see setup in this file)."; exit 1; fi
if [ "$(stat -c %a "$CONF" 2>/dev/null)" != "600" ]; then chmod 600 "$CONF"; fi
# shellcheck disable=SC1090
. "$CONF"
: "${SUPABASE_URL:?set SUPABASE_URL in $CONF}"
: "${SUPABASE_SERVICE_ROLE_KEY:?set SUPABASE_SERVICE_ROLE_KEY in $CONF}"

STAMP=$(date -u +%Y%m%dT%H%MZ)
OUT="$HOME/vbp-backup/$STAMP"
mkdir -p "$OUT"
SUMMARY="$OUT/SUMMARY.txt"
: > "$SUMMARY"
log() { echo "$*" | tee -a "$SUMMARY"; }

count_rows() { node -e 'const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(Array.isArray(a)?a.length:-1)' "$1"; }

# Tables found in the repo migrations. invoice_payments is absent in production (migration 0011
# not applied), so it is expected to report MISSING. Missing tables are recorded, not fatal.
TABLES="profiles invoices line_items subscriptions usage ai_requests demo_requests feedback invoice_signatures job_request_hits leads price_list waitlist invoice_payments"

log "VoiceBill Pro manual backup  $STAMP (UTC)"
log "Source: $SUPABASE_URL"
log "Read-only GET requests. No data is changed."
log ""

AUTH=(-H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY")

for T in $TABLES; do
  PAGE=0; TOTAL_ROWS=0; FILE="$OUT/$T.json"; : > "$FILE.parts"; STATUS=ok
  while :; do
    START=$((PAGE * 1000)); END=$((START + 999))
    HDR="$OUT/.hdr"; BODY="$OUT/.body"
    CODE=$(curl -sS -o "$BODY" -D "$HDR" -w '%{http_code}' "${AUTH[@]}" \
      -H "Range: $START-$END" -H "Prefer: count=exact" "$SUPABASE_URL/rest/v1/$T?select=*")
    if [ "$CODE" = "404" ] || [ "$CODE" = "400" ]; then STATUS="MISSING (HTTP $CODE)"; break; fi
    if [ "$CODE" != "200" ] && [ "$CODE" != "206" ]; then STATUS="FAILED (HTTP $CODE)"; break; fi
    N=$(count_rows "$BODY")
    cp "$BODY" "$OUT/$T.page$PAGE.json"; echo "$OUT/$T.page$PAGE.json" >> "$FILE.parts"
    TOTAL_ROWS=$((TOTAL_ROWS + N))
    EXPECT=$(tr -d '\r' < "$HDR" | grep -i '^content-range:' | sed -E 's#.*/##')
    if [ "$N" -lt 1000 ]; then break; fi
    PAGE=$((PAGE + 1))
  done
  rm -f "$OUT/.hdr" "$OUT/.body"
  if [ "$STATUS" = "ok" ]; then
    # Merge pages into one JSON array. Count must match the server's total.
    node -e 'const fs=require("fs");const parts=fs.readFileSync(process.argv[1],"utf8").trim().split("\n").filter(Boolean);
      let all=[];for(const p of parts){all=all.concat(JSON.parse(fs.readFileSync(p,"utf8")));}
      fs.writeFileSync(process.argv[2],JSON.stringify(all,null,2));' "$FILE.parts" "$FILE"
    for p in $(cat "$FILE.parts"); do rm -f "$p"; done
    if [ -n "${EXPECT:-}" ] && [ "$EXPECT" != "*" ] && [ "$EXPECT" != "$TOTAL_ROWS" ]; then
      STATUS="INCOMPLETE (exported $TOTAL_ROWS, server reports $EXPECT)"
    fi
  fi
  rm -f "$FILE.parts"
  log "$(printf '%-20s %-10s %s' "$T" "$TOTAL_ROWS" "$STATUS")"
done

# Auth users (names/emails/ids, no passwords). Paged by the admin API.
PAGE=1; TOTAL_USERS=0; AUTHFILE="$OUT/auth_users.json"; : > "$AUTHFILE.parts"; AUTH_STATUS=ok
while :; do
  CODE=$(curl -sS -o "$OUT/.auth" -w '%{http_code}' "${AUTH[@]}" "$SUPABASE_URL/auth/v1/admin/users?page=$PAGE&per_page=1000")
  if [ "$CODE" != "200" ]; then AUTH_STATUS="FAILED (HTTP $CODE)"; break; fi
  N=$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log((j.users||[]).length)' "$OUT/.auth")
  cp "$OUT/.auth" "$OUT/auth_users.page$PAGE.json"; echo "$OUT/auth_users.page$PAGE.json" >> "$AUTHFILE.parts"
  TOTAL_USERS=$((TOTAL_USERS + N))
  [ "$N" -lt 1000 ] && break
  PAGE=$((PAGE + 1))
done
rm -f "$OUT/.auth"
if [ "$AUTH_STATUS" = "ok" ]; then
  node -e 'const fs=require("fs");const parts=fs.readFileSync(process.argv[1],"utf8").trim().split("\n").filter(Boolean);
    let all=[];for(const p of parts){all=all.concat(JSON.parse(fs.readFileSync(p,"utf8")).users||[]);}
    fs.writeFileSync(process.argv[2],JSON.stringify(all,null,2));' "$AUTHFILE.parts" "$AUTHFILE"
  for p in $(cat "$AUTHFILE.parts"); do rm -f "$p"; done
fi
rm -f "$AUTHFILE.parts"
log "auth_users          $TOTAL_USERS  $AUTH_STATUS (no password hashes are exported by this API)"
log ""
log "Files are in: $OUT"
log "Copy this folder somewhere you control (for example your own cloud storage) before relying on it."
