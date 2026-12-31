#!/bin/bash
# The drift wrapper must propagate both sides of the pipeline and preserve engine selection.
. "$(dirname "$0")/lib.sh"
export SCHEMA_TEST_REAL_PHP
SCHEMA_TEST_REAL_PHP=$(command -v php)
mkdir -p "$T_DIR/bin"
cp "$T_ROOT/bin/tests/fixtures/schema-php.sh" "$T_DIR/bin/php"
chmod +x "$T_DIR/bin/php"
export PATH="$T_DIR/bin:$PATH"

for engine in sqlite mariadb postgres; do
    run env DB="$engine" bash "$T_ROOT/bin/check/backend-schema.sh"
    assert_rc 0 "$engine: a migrated matching database passes"
    assert_contains "$T_OUT" "Schema matches mapping ($engine)" "$engine: the filter receives the engine"
done

run env DB=sqlite SCHEMA_TEST_DUMP='DROP INDEX uniq_mail_delivery_report_hash;' bash "$T_ROOT/bin/check/backend-schema.sh"
assert_rc 1 'unexpected SQL fails the wrapper'
assert_contains "$T_ERR" 'uniq_mail_delivery_report_hash' 'unexpected SQL is reported'

run env DB=sqlite SCHEMA_TEST_CONSOLE_EXIT=7 bash "$T_ROOT/bin/check/backend-schema.sh"
assert_rc 7 'a console failure with empty stdout cannot pass the pipeline'

run env DB=unknown bash "$T_ROOT/bin/check/backend-schema.sh"
assert_rc 1 'an unsupported engine fails before the console runs'
finish
