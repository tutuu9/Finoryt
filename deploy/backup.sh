#!/bin/sh
set -eu
set -o pipefail
umask 077
: "${BACKUP_RECIPIENT:?Set BACKUP_RECIPIENT to an age public recipient}"
case "$BACKUP_RECIPIENT" in
  age1*) ;;
  *) exit 2 ;;
esac
out=$(mktemp /backups/.finoryt-XXXXXX)
trap 'rm -f "$out"' EXIT
pg_dump --format=custom --no-owner --no-acl | age -r "$BACKUP_RECIPIENT" > "$out"
mv "$out" "/backups/finoryt-$(date -u +%Y%m%dT%H%M%SZ)-${out##*-}.dump.age"
find /backups -type f -name 'finoryt-*.dump.age' -mtime +13 -delete
echo 'Encrypted backup complete.'
