#!/bin/bash
# Process boundaries, aggregate reports and failure propagation without Composer or a database.
set -u
. "$(dirname "$0")/lib.sh"
export SUITE_CALLS="$T_DIR/calls" TMPDIR="$T_DIR/tmp"
workspace="$T_DIR/backend"
mkdir -p "$workspace/vendor/bin" "$TMPDIR"
cat >"$workspace/phpunit.dist.xml" <<'XML'
<phpunit><php><ini name="memory_limit" value="512M"/></php>
<testsuites><testsuite name="Unit"/><testsuite name="Integration"/><testsuite name="Functional"/><testsuite name="Architecture"/></testsuites></phpunit>
XML
cat >"$workspace/vendor/bin/phpunit" <<'PHP'
<?php
declare(strict_types=1);
$options = array_slice($argv, 1);
file_put_contents(getenv('SUITE_CALLS'), json_encode($options) . "\n", FILE_APPEND);
$at = array_search('--testsuite', $options, true);
$suite = false === $at ? basename(current(preg_grep('~^Functional/~', $options))) : $options[$at + 1];
if (in_array('--list-tests', $options, true)) {
    echo " - App\\Tests\\Architecture\\CriticalGroupTest::testGuard\n";
    exit(0);
}
$report = $options[array_search('--log-junit', $options, true) + 1];
if (getenv('BAD_REPORT') === $suite) {
    file_put_contents($report, '<broken');
    exit(0);
}
if (getenv('NO_REPORT') === $suite) { exit(2); }
echo 'Time: 00:00.010, Memory: ' . (getenv('PEAK_SUITE') === $suite ? getenv('PEAK') : '20.00') . " MB\n";
$tests = getenv('EMPTY_SUITE') === $suite || getenv('EMPTY_ALL') === '1' ? 0 : 3;
$failure = getenv('FAIL_SUITE') === $suite ? 1 : 0;
// Nested counts deliberately repeat: only the aggregate at the root may be summed.
file_put_contents($report, '<testsuites><testsuite tests="' . $tests . '" assertions="5" errors="0" failures="' . $failure . '" skipped="0"><testsuite tests="' . $tests . '" assertions="5" errors="0" failures="' . $failure . '" skipped="0"/></testsuite></testsuites>');
exit($failure || getenv('ISSUE_SUITE') === $suite ? 1 : 0);
PHP
cd "$workspace" || exit 1
runner="$T_ROOT/bin/backend-test-suites.php"
run php "$runner"
assert_rc 0 'all configured suites pass'
assert_eq 4 "$(wc -l <"$SUITE_CALLS" | tr -d ' ')" 'every configured suite runs once'
assert_contains "$T_OUT" 'Tests: 12, Assertions: 20' 'the final line sums aggregate counts without counting nested suites twice'
assert_contains "$T_OUT" '; PASS' 'the summed result is green'
assert_contains "$T_OUT" 'Memory: 20.00 MB' 'the output of PHPUnit still reaches the terminal'
assert_not_contains "$T_ERR" 'peaked' 'a suite far below the memory limit gives no warning'
run env PEAK_SUITE=Functional PEAK=420.00 php "$runner"
assert_rc 0 'a memory warning does not fail the command'
assert_contains "$T_ERR" 'suite Functional peaked at 420.0 MB, 82 % of the 512M memory limit' 'a suite above 80 % of the limit is named with its peak'
assert_not_contains "$T_ERR" 'suite Unit peaked' 'only the suite above the threshold is named'
run env PEAK_SUITE=Functional PEAK=409.00 php "$runner"
assert_not_contains "$T_ERR" 'peaked' 'a suite just below 80 % of the limit gives no warning'
cp phpunit.dist.xml "$T_DIR/original.xml"
sed 's@</testsuites>@<testsuite name="Future"/></testsuites>@' "$T_DIR/original.xml" >phpunit.dist.xml
: >"$SUITE_CALLS"
run php "$runner"
assert_rc 0 'a newly configured suite runs automatically'
assert_eq 5 "$(wc -l <"$SUITE_CALLS" | tr -d ' ')" 'default selection follows the configuration instead of a fixed list'
cp "$T_DIR/original.xml" phpunit.dist.xml
# The functional suite would keep the containers of all modules in one process (#3037): one process for each folder.
mkdir -p Functional/Blog Functional/Site
sed 's@<testsuite name="Functional"/>@<testsuite name="Functional"><directory>Functional</directory></testsuite>@' "$T_DIR/original.xml" >phpunit.dist.xml
: >"$SUITE_CALLS"
run env FAIL_SUITE=Site PEAK_SUITE=Blog PEAK=420.00 php "$runner" --group critical
assert_rc 1 'a failure in one part fails the command'
assert_eq 5 "$(wc -l <"$SUITE_CALLS" | tr -d ' ')" 'each folder of the functional suite is a process of its own'
assert_contains "$SUITE_CALLS" '"critical","Functional\/Blog"' 'a part keeps the selection of the caller'
assert_contains "$T_OUT" 'Tests: 15' 'every part counts in the result'
assert_contains "$T_ERR" 'suite Functional/Blog peaked' 'the warning names the part'
touch Functional/LooseTest.php
: >"$SUITE_CALLS"
run php "$runner"
assert_eq 4 "$(wc -l <"$SUITE_CALLS" | tr -d ' ')" 'a test beside the folders keeps the suite whole, so that none is left out'
rm -rf Functional
cp "$T_DIR/original.xml" phpunit.dist.xml
for suite in Unit Integration Functional Architecture; do
    : >"$SUITE_CALLS"
    run env FAIL_SUITE="$suite" php "$runner"
    assert_rc 1 "a failure in $suite fails the command"
    assert_eq 4 "$(wc -l <"$SUITE_CALLS" | tr -d ' ')" "a failure in $suite still runs every suite"
    assert_contains "$T_OUT" 'Failures: 1' "$suite contributes its failure to the final result"
done
: >"$SUITE_CALLS"
run php "$runner" --testsuite Integration,Functional
assert_rc 0 'compatibility selects its two suites'
assert_eq 2 "$(wc -l <"$SUITE_CALLS" | tr -d ' ')" 'compatibility runs exactly two processes'
assert_not_contains "$SUITE_CALLS" 'Architecture' 'compatibility never adds the architecture suite'
run env EMPTY_SUITE=Unit php "$runner" --exclude-group critical
assert_rc 0 'an individually empty suite does not fail a nonempty module selection'
assert_contains "$T_OUT" 'Tests: 9' 'the other suites still contribute tests'
: >"$SUITE_CALLS"
run env EMPTY_ALL=1 php "$runner" --filter MissingTest
assert_rc 1 'a globally empty filtered selection still fails'
assert_eq 4 "$(wc -l <"$SUITE_CALLS" | tr -d ' ')" 'an empty selection is checked across all suites'
run env ISSUE_SUITE=Unit php "$runner"
assert_rc 1 'a warning or deprecation exit without assertion failures stays red'
for kind in BAD_REPORT NO_REPORT; do
    : >"$SUITE_CALLS"
    run env "$kind=Integration" php "$runner"
    assert_rc "$([ "$kind" = BAD_REPORT ] && echo 1 || echo 2)" "$kind cannot become a green result"
    assert_eq 4 "$(wc -l <"$SUITE_CALLS" | tr -d ' ')" "$kind does not suppress later suites"
    assert_contains "$T_ERR" 'invalid PHPUnit report for Integration' 'the broken report names its suite'
done
: >"$SUITE_CALLS"
run php "$runner" --filter 'test $(touch forbidden) "' --group critical
assert_rc 0 'filters survive the process boundary'
assert_contains "$SUITE_CALLS" '$(touch forbidden)' 'shell syntax stays a literal argument'
assert_contains "$SUITE_CALLS" 'critical' 'group selection reaches the children'
[ ! -e forbidden ] && pass 'arguments never execute a shell' || fail 'arguments executed a shell'
: >"$SUITE_CALLS"
run php "$runner" --group critical --list-tests
assert_rc 0 'listing remains usable without a report'
assert_contains "$T_OUT" 'CriticalGroupTest::testGuard' 'listing preserves guard output'
assert_eq 1 "$(wc -l <"$SUITE_CALLS" | tr -d ' ')" 'listing executes no per-suite test runs'
: >"$SUITE_CALLS"
run php "$runner" --testsuite Typo
assert_rc 1 'an unknown suite cannot silently drop tests'
assert_eq 0 "$(wc -l <"$SUITE_CALLS" | tr -d ' ')" 'unknown selection launches no child'
assert_eq 0 "$(find "$TMPDIR" -name 'basic-phpunit-*' | wc -l | tr -d ' ')" 'temporary reports are removed on success and failure'

# When backend dependencies are installed, prove the same boundary with real failing PHPUnit assertions.
if [ -f "$T_ROOT/backend/vendor/bin/phpunit" ]; then
    export REAL_PHPUNIT="$T_ROOT/backend/vendor/bin/phpunit" PROOF_CALLS="$T_DIR/proof"
    cat >"$workspace/vendor/bin/phpunit" <<'PHP'
<?php
declare(strict_types=1);
require getenv('REAL_PHPUNIT');
PHP
    printf '<phpunit failOnEmptyTestSuite="true"><testsuites>' >phpunit.dist.xml
    for suite in Unit Integration Functional Architecture; do
        mkdir -p "$suite"
        printf '<testsuite name="%s"><directory>%s</directory></testsuite>' "$suite" "$suite" >>phpunit.dist.xml
        cat >"$suite/${suite}ProofTest.php" <<PHP
<?php
declare(strict_types=1);
use PHPUnit\Framework\TestCase;
final class ${suite}ProofTest extends TestCase
{
    public function testSuiteFailure(): void
    {
        file_put_contents(getenv('PROOF_CALLS'), "$suite\n", FILE_APPEND);
        self::assertNotSame('$suite', getenv('FAIL_SUITE'));
    }
}
PHP
    done
    printf '</testsuites></phpunit>' >>phpunit.dist.xml
    for suite in Unit Integration Functional Architecture; do
        : >"$PROOF_CALLS"
        run env FAIL_SUITE="$suite" php "$runner" --no-progress
        assert_rc 1 "a real failed $suite assertion fails the command"
        assert_eq 4 "$(wc -l <"$PROOF_CALLS" | tr -d ' ')" "a real $suite failure still executes all four test methods"
        assert_contains "$T_OUT" 'Tests: 4, Assertions: 4, Errors: 0, Failures: 1' 'real JUnit results are summed'
    done
    run php "$runner" --no-progress --filter IntegrationProofTest
    assert_rc 0 'real individually empty suites preserve a nonempty filtered selection'
    assert_contains "$T_OUT" 'Tests: 1, Assertions: 1' 'the real filter runs its one matching test'
    run php "$runner" --no-progress --filter NoMatchingProofTest
    assert_rc 1 'a real empty selection still fails at the end'
fi
finish
