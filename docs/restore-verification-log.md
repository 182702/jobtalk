# Backup and restore verification log

Recorded 2026-12-21 (owner-reported results; backup files and production were not touched by this record).

## Backups (taken 2026-12-20, about 14:16 UTC)
- Database: `full.dump.gpg` (pg_dump custom format, AES-256 symmetric GnuPG), SHA256SUMS verified, decrypt verified, pg_restore readable. Uploaded to Google Drive and downloaded again: checksum OK.
- Storage: encrypted tar archive with buckets.json and MANIFEST.json. Drive copy compared: STORAGE MATCH. Production storage: 1 bucket, 0 files.
- Status: superseded for recovery. Refresh before any production change (owner decision, 2026-12-21).

## Restore test (isolated local PostgreSQL 18.7 in Termux, port 5433, socket only, network off)
- Supabase roles pre-created (anon, authenticated, service_role, and others). 3 roles confirmed.
- Decrypt streamed into pg_restore (no decrypted dump on disk).
- Result: 3 errors, all related to the supabase_vault extension (not available locally). Expected: production has zero Vault secrets.
- Warning: wal_level (local server setting only).

## Row counts (production vs restored test copy)
- Six key tables matched exactly: users 17, profiles 17, invoices 4, line items 12, signatures 1, saved prices 12.
- All 23 public and storage tables matched exactly (owner-reported, P2 and P3).

## Migration state (production, owner-run read-only checks)
- P1 (0018 preflight): owner reports all visible compatibility checks passed. Rows not pasted into this log.
- Marker verification (P4): pending.

## Open items
- Fresh database and storage backups before any production change.
- File-level storage restore test once real files exist (migration 0018 creates the receipts bucket).
- Remove restore test files on the phone after review (`~/restore-test`).
