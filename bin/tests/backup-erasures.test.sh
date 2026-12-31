#!/bin/bash
# Real locked export and encryption, a local share and a stand-in for the PHP container.
. "$(dirname "$0")/lib.sh"
needs_php sodium zlib
. "$T_ROOT/bin/tests/fixtures/backup-copy.sh"
umask 077
run "$script" keygen "$T_DIR/key"
assert_rc 0 'the recovery machine has a key'
write_conf "$target" "$(sed -n 's/^BACKUP_PUBLIC_KEY=//p' "$T_OUT")"
echo acme-prod > "$target/.backup-target"
archive=acme-prod-backup-$(date -u +%Y%m%dT%H%M%SZ)-sqlite.tar.gz
mkdir "$backups"
small_archive "$backups/$archive" "$canary"
host copy
assert_rc 0 'the timer has a backup to check'
backup=$(newest_copy)
digest=$(cut -d' ' -f1 "$target/$backup.sha256")
host check --erasures
assert_rc 1 'a missing mail mount cannot become an empty export'
: > "$T_DIR/mail/.snapshot.lock"
for available in 1 unknown; do
  STUB_FREE=$available host check --erasures
  assert_rc 1 'too little or unknown space stops the export'
  assert_not_contains "$T_OUT" 'erasures for restore:' 'no receipt for a refused upload'
  assert_contains "$T_OUT" 'the newest copy' 'the archive is checked independently'
done
: > "$T_DIR/.deploy-maintenance"
host check --erasures --read
assert_rc 1 'a closed site still reports the skipped export'
assert_contains "$T_ERR" 'No lists were copied' 'the operator knows which part failed'
assert_contains "$T_OUT" "the newest copy $backup is good" 'the archive is checked during maintenance'
assert_not_contains "$T_OUT" 'erasures for restore:' 'no export while closed'
rm "$T_DIR/.deploy-maintenance"
host check --erasures
assert_rc 0 'before the first erasure four empty lists can be sent'
recover() {
  run "$script" restore "$target/$backup" --key - --sha256 "$digest" --erasures "$1" --erasures-sha256 "$2" -- --target acme-drill "${@:3}" < "$T_DIR/key"
}
read_receipt() {
  lists=$(awk '/erasures for restore:/ {print $6}' "$T_OUT")
  checksum=$(awk '/erasures for restore:/ {print $8}' "$T_OUT")
}
read_receipt
recover "$lists" "$checksum"
assert_rc 0 'one pasted key opens both streams'
assert_contains "$T_DIR/restore-arguments" --newsletter-sha256 'the fourth header certifies an empty withdrawal history'
assert_contains "$T_DIR/restore-arguments" "$(printf '' | shasum -a 256 | cut -d' ' -f1)" 'the empty pair has the expected digest'
if "$real_php" -r 'exit(PHP_VERSION_ID >= 80300 ? 0 : 1);'; then
  id=01952120-4589-7000-8000-000000000001
  op=01952120-4589-7000-8000-000000000002
  echo "{\"id\":\"$id\",\"at\":\"2026-11-10T00:00:00+00:00\",\"op\":\"$op\",\"state\":\"pending\"}" > "$T_DIR/mail/deletions.jsonl"
  host check --erasures
  assert_rc 1 'a pending deletion cannot be resolved from an older database'
  assert_contains "$T_ERR" deletions.jsonl 'the operator knows which file to reconcile'
  echo "{\"op\":\"$op\",\"state\":\"committed\"}" >> "$T_DIR/mail/deletions.jsonl"
  for ledger in newsletter-erasures account-erasures; do
    printf '{}' > "$T_DIR/mail/$ledger.jsonl"
    host check --erasures
    assert_rc 1 "a cut $ledger is refused"
    assert_contains "$T_ERR" "$ledger.jsonl" 'its name is reported'
    echo "{\"id\":\"$id\",\"at\":\"2026-11-10T00:00:00+00:00\"}" > "$T_DIR/mail/$ledger.jsonl"
  done
  # Upgrade a checkpoint written before withdrawals were exported.
  cut -d' ' -f1-3 "$T_DIR/.backup-erasures" > "$T_DIR/old"
  mv "$T_DIR/old" "$T_DIR/.backup-erasures"
  journal=$T_DIR/mail/newsletter-withdrawals.jsonl
  printf '{}' > "$journal"
  host check --erasures
  assert_rc 1 'a partial withdrawal cannot be exported'
  printf '{"id":"%s","at":"2026-11-10T00:00:00+00:00","withdrawn":"%s","version":"v1","locale":"en"}\n' "$op" "$id" > "$journal"
  run "$real_php" -r '
    require $argv[1]."/bin/verify-erasure-list.php";
    $backup = fopen($argv[2]."/.snapshot.lock", "c");
    if (!flock($backup, LOCK_EX)) exit(1);
    $ledger = new App\Core\Newsletter\Infrastructure\Retention\FilesystemNewsletterErasureLedger($argv[2], 0);
    $ledger->withdraw(new App\Core\Newsletter\Domain\ConsentRecord("01952120-4589-7000-8000-000000000003", $argv[3], "newsletter", "withdrawn", "v1", "en", "form", new DateTimeImmutable()));
    fclose($backup);
  ' "$T_ROOT/backend" "$T_DIR/mail" "$id"
  assert_rc 0 'a withdrawal succeeds with the backup lease held'
  assert_contains "$journal" '01952120-4589-7000-8000-000000000003' 'the click is durable before export'
  newsletter_sum=$(cat "$T_DIR/mail/newsletter-erasures.jsonl" "$journal" | shasum -a 256 | cut -d' ' -f1)
  host check --erasures --read
  assert_rc 0 'all four live lists leave in one verified copy'
  read_receipt
  if grep -aFq "$id" "$target"/*sealed* "$T_OUT" "$T_ERR"; then fail 'a private id escaped'; else pass 'no plaintext id on the share or in the log'; fi
  assert_eq "$backup" "$(newest_copy)" 'the timer never advances the archive age'
  # The archive predates all four lists. Lose history while keeping the lock.
  checkpoint=$T_DIR/.backup-erasures
  mv "$checkpoint" "$T_DIR/good"
  printf 'first\n' > "$checkpoint"
  host check --erasures
  assert_rc 1 'a damaged checkpoint cannot reset history'
  assert_not_contains "$T_OUT" 'erasures for restore:' 'no receipt for an invalid checkpoint'
  mv "$T_DIR/good" "$checkpoint"
  echo "{\"id\":\"$op\",\"at\":\"2026-11-11T00:00:00+00:00\"}" >> "$T_DIR/mail/account-erasures.jsonl"
  host check --erasures
  assert_rc 0 'a genuine append keeps the certified prefix'
  read_receipt
  before=$(cat "$checkpoint")
  for ledger in deletions newsletter-erasures account-erasures newsletter-withdrawals; do
    live=$T_DIR/mail/$ledger.jsonl
    mv "$live" "$T_DIR/original"
    case "$ledger" in
      deletions|newsletter-withdrawals) ;; # missing
      newsletter-erasures) : > "$live" ;;
      account-erasures) sed 's/000000000001/000000000003/' "$T_DIR/original" > "$live" ;;
    esac
    host check --erasures
    assert_rc 1 "a missing, shortened or replaced $ledger cannot supersede the good export"
    assert_contains "$T_ERR" "$ledger.jsonl" 'the lost history is named'
    assert_not_contains "$T_OUT" 'erasures for restore:' 'the last good receipt remains authoritative'
    assert_eq "$before" "$(cat "$checkpoint")" 'the last verified prefixes survive'
    mv "$T_DIR/original" "$live"
  done
  # The PHP container's entire /tmp holds only one list at its replay limit.
  mkdir "$T_DIR/data"
  public=$("$real_php" "$T_ROOT/backend/bin/backup-seal.php" public-key < "$T_DIR/key")
  run "$real_php" -d disable_functions=tmpfile "$T_ROOT/backend/bin/mail-lock.php" "$T_DIR/mail" --seal-erasures "$public" snapshot.lists <<< "$before"
  assert_rc 0 'the data volume supports a complete export without system temporary space'
  assert_eq '' "$(ls -A "$T_DIR/data")" 'no plaintext snapshot remains on the data volume'
  away "$T_DIR/mail"
  recover "$lists" "$checksum"
  assert_rc 0 'the latest logged copy works after loss of the source'
  assert_contains "$T_DIR/restore-arguments" --newsletter-sha256 'restore requires a digest for the two newsletter files'
  assert_contains "$T_DIR/restore-arguments" "$newsletter_sum" 'the locked withdrawal and erasure bytes reach restore together'
  assert_contains "$T_DIR/restore-arguments" --deletion-sha256 'the locked digest reaches restore'
fi
away "$T_DIR/restore-arguments"
# A byte count can look complete even when the command reports a read error.
printf '#!/bin/bash\n"%s" "$@"\nexit 1\n' "$(command -v wc)" > "$T_DIR/stubs/wc"
chmod +x "$T_DIR/stubs/wc"
recover "$lists" "$checksum"
assert_rc 1 'a failed length check cannot certify a list'
assert_contains "$T_ERR" deletions.jsonl 'the failed length check names the list'
away "$T_DIR/stubs/wc"
# A complete sealed stream is no substitute for the three source checksums and lengths.
bad_snapshot() {
  local name=${lists%-*} sum
  "$real_php" -r '
    require $argv[1];
    $data = stream_get_contents(STDIN);
    $source = tmpfile();
    fwrite($source, $data);
    rewind($source);
    App\Core\Shared\Infrastructure\Backup\SealedArchive::seal($source, STDOUT, $argv[2], $argv[3], hash("sha256", $data));
  ' "$T_ROOT/backend/src/Core/Shared/Infrastructure/Backup/SealedArchive.php" \
    "$("$real_php" "$T_ROOT/backend/bin/backup-seal.php" public-key < "$T_DIR/key")" "$name" > "$T_DIR/malformed"
  sum=$(shasum -a 256 < "$T_DIR/malformed" | cut -d' ' -f1)
  name=$name-${sum:0:16}.sealed
  mv "$T_DIR/malformed" "$target/$name"
  recover "$name" "$sum"
  if [ "$1" = legacy ]; then
    assert_rc 0 'the v3.10.1 three-list export remains readable'
    assert_not_contains "$T_DIR/restore-arguments" --newsletter-sha256 'three lists cannot prove an empty withdrawal history'
    return
  fi
  assert_rc 1 "$1"
  assert_contains "$T_ERR" "$2" 'the affected list is named'
}
empty=$(printf '' | shasum -a 256 | cut -d' ' -f1)
printf 'deletions.jsonl 0 %s\nnewsletter-erasures.jsonl 0 %s\n' "$empty" "$empty" > "$T_DIR/incomplete"
bad_snapshot 'two lists cannot stand for three' account-erasures.jsonl < "$T_DIR/incomplete"
printf 'account-erasures.jsonl 0 %064d\n' 0 >> "$T_DIR/incomplete"
bad_snapshot 'even an empty list needs its locked checksum' account-erasures.jsonl < "$T_DIR/incomplete"
printf 'deletions.jsonl 0 %s\nnewsletter-erasures.jsonl 0 %s\naccount-erasures.jsonl 0 %s\n' "$empty" "$empty" "$empty" > "$T_DIR/legacy"
recover "$lists" "$checksum" --newsletter-sha256 "$empty"
assert_rc 2 'no override of the newsletter checksum'
recover "$lists" unknown
assert_rc 2 'a sum on the share cannot establish trust'
recover "$lists" "$checksum" --account-ledger archive-only
assert_rc 2 'no override of a verified list'
recover "acme-prod-erasures-20000101T000000Z.lists-0000000000000000.sealed" "$checksum"
assert_rc 1 'even an empty snapshot must be at least as recent as the archive'
assert_contains "$T_ERR" 'older than the archive' 'stale lists are named'
recover "$lists" "$(printf '%064d' 0)"
assert_rc 1 'a different logged export is refused'
printf x >> "$target/$lists"
recover "$lists" "$checksum"
assert_rc 1 'damage is refused'
assert_contains "$T_ERR" "$lists" 'the damaged copy is named'
[ ! -e "$T_DIR/restore-arguments" ] && pass 'no failed check reached restore' || fail 'restore was invoked'
bad_snapshot legacy < "$T_DIR/legacy"
[ ! -e "$tree/docker-data/restore-work" ] && pass 'no plaintext remains' || fail 'private files left behind'
finish
