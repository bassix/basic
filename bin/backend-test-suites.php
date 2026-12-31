<?php

declare(strict_types=1);

// Run from backend/, through Composer. PHP cannot unload compiled container, template or test classes between suites.
function readSuiteXml(string $file): ?DOMDocument
{
    $previous = libxml_use_internal_errors(true);

    try {
        $xml = new DOMDocument();

        return is_file($file) && $xml->load($file, LIBXML_NONET) ? $xml : null;
    } finally {
        libxml_clear_errors();
        libxml_use_internal_errors($previous);
    }
}

/** A suite that ends above this share of the memory limit is named before it fails at the limit. */
const MEMORY_WARNING_SHARE = 0.8;

/** PHPUnit's closing line ("Time: 00:12.345, Memory: 374.00 MB") is within the last bytes of its output. */
const OUTPUT_TAIL_BYTES = 4096;

/**
 * Runs PHPUnit, passes its output through unchanged and answers its exit status with the peak memory it reported.
 *
 * @param list<string> $arguments
 *
 * @return array{status: int, peak: ?float}
 */
function runSuitePhpunit(array $arguments): array
{
    // An argument array bypasses the shell, including for namespace filters supplied by backend-test.sh.
    $process = proc_open([PHP_BINARY, 'vendor/bin/phpunit', ...$arguments], [STDIN, ['pipe', 'w'], STDERR], $pipes);

    if (false === $process) {
        return ['status' => 1, 'peak' => null];
    }

    $tail = '';

    while (!feof($pipes[1])) {
        $chunk = fread($pipes[1], 8192);

        if (false === $chunk) {
            break;
        }
        fwrite(STDOUT, $chunk);
        $tail = substr($tail . $chunk, -OUTPUT_TAIL_BYTES);
    }
    fclose($pipes[1]);
    $status = proc_close($process);

    return ['status' => $status < 0 ? 1 : $status, 'peak' => peakMegabytes($tail)];
}

/** The last "Memory: <n> MB" (or GB) PHPUnit printed, in megabytes. */
function peakMegabytes(string $output): ?float
{
    if (0 === preg_match_all('/Memory: (\d+(?:\.\d+)?) (MB|GB)/', $output, $matches, PREG_SET_ORDER)) {
        return null;
    }
    [, $amount, $unit] = $matches[array_key_last($matches)];

    return (float) $amount * ('GB' === $unit ? 1024 : 1);
}

/** The `memory_limit` ini value of the configuration ("512M"), or null when there is none or it is unlimited. */
function memoryLimit(DOMDocument $configuration): ?string
{
    foreach ($configuration->getElementsByTagName('ini') as $ini) {
        if ('memory_limit' === $ini->getAttribute('name') && 1 === preg_match('/^\d+[KMG]$/i', $ini->getAttribute('value'))) {
            return $ini->getAttribute('value');
        }
    }

    return null;
}

/** The limit in megabytes: "512M" is 512, "1G" is 1024, "524288K" is 512. */
function limitMegabytes(string $limit): float
{
    $factor = ['K' => 1 / 1024, 'M' => 1, 'G' => 1024][strtoupper(substr($limit, -1))];

    return (float) substr($limit, 0, -1) * $factor;
}

/**
 * What one PHPUnit process of a suite gets. The functional suite would keep the containers of all modules until the end
 * and reach the memory limit, so each of its folders is a process of its own (issue 3037).
 *
 * @return array<string, list<string>> the arguments by the name shown
 */
function suiteParts(DOMElement $suite): array
{
    $name = $suite->getAttribute('name');
    $whole = [$name => ['--testsuite', $name]];

    if ('Functional' !== $name) {
        return $whole;
    }
    $parts = [];

    foreach ($suite->getElementsByTagName('directory') as $directory) {
        // A test beside the folders would belong to no part.
        if ([] !== (glob($directory->textContent . '/*Test.php') ?: [])) {
            return $whole;
        }

        foreach (glob($directory->textContent . '/*', GLOB_ONLYDIR) ?: [] as $folder) {
            $parts[$name . '/' . basename($folder)] = [$folder];
        }
    }

    return [] === $parts ? $whole : $parts;
}

/** Names a suite whose peak is above MEMORY_WARNING_SHARE of the limit; the run's result does not change. */
function warnNearMemoryLimit(string $suite, ?float $peak, ?string $limit): void
{
    if (null === $peak || null === $limit) {
        return;
    }
    $share = $peak / limitMegabytes($limit);

    if ($share > MEMORY_WARNING_SHARE) {
        fwrite(STDERR, sprintf(
            "backend-test: suite %s peaked at %.1f MB, %d %% of the %s memory limit; release what its tests keep before it fails\n",
            $suite,
            $peak,
            (int) round($share * 100),
            $limit,
        ));
    }
}

$configuration = readSuiteXml('phpunit.dist.xml');

if (null === $configuration) {
    fwrite(STDERR, "backend-test: cannot read phpunit.dist.xml\n");

    exit(1);
}

$limit = memoryLimit($configuration);
$configured = [];
$parts = [];

foreach ($configuration->getElementsByTagName('testsuite') as $suite) {
    $configured[] = $suite->getAttribute('name');
    $parts[$suite->getAttribute('name')] = suiteParts($suite);
}

$suites = $configured;
$arguments = array_slice($argv, 1);

foreach ($arguments as $index => $argument) {
    if ('--testsuite' === $argument) {
        $suites = explode(',', $arguments[$index + 1] ?? '');
        unset($arguments[$index], $arguments[$index + 1]);
    } elseif (str_starts_with($argument, '--testsuite=')) {
        $suites = explode(',', substr($argument, strlen('--testsuite=')));
        unset($arguments[$index]);
    }
}

$arguments = array_values($arguments);
$suites = array_values(array_unique($suites));

if ([] === $suites || [] !== array_diff($suites, $configured)) {
    fwrite(STDERR, "backend-test: select configured PHPUnit suites\n");

    exit(1);
}

// Listing does not execute tests and must keep PHPUnit's output usable by guards and local inspection.
if ([] !== array_intersect(['--list-tests', '--list-tests-xml', '--list-testsuites', '--list-groups', '--help', '--version'], $arguments)) {
    exit(runSuitePhpunit([...$arguments, '--testsuite', implode(',', $suites)])['status']);
}

$totals = ['tests' => 0, 'assertions' => 0, 'errors' => 0, 'failures' => 0, 'skipped' => 0];
$status = 0;
$start = hrtime(true);

foreach (array_merge(...array_map(static fn (string $suite): array => $parts[$suite], $suites)) as $suite => $selection) {
    $report = tempnam(sys_get_temp_dir(), 'basic-phpunit-');

    if (false === $report) {
        fwrite(STDERR, "backend-test: cannot reserve a report for $suite\n");
        $status = max(1, $status);

        continue;
    }

    try {
        echo "\nbackend-test: suite $suite\n";
        // A group/filter can empty one suite; only an empty selection across all suites fails, as before splitting.
        $run = runSuitePhpunit([
            ...$arguments, ...$selection, '--do-not-fail-on-empty-test-suite', '--log-junit', $report,
        ]);
        $status = max($status, $run['status']);
        warnNearMemoryLimit($suite, $run['peak'], $limit);
        $xml = readSuiteXml($report);

        if (null === $xml || 'testsuites' !== $xml->documentElement?->tagName) {
            fwrite(STDERR, "backend-test: missing or invalid PHPUnit report for $suite\n");
            $status = max(1, $status);

            continue;
        }

        // Only direct children carry aggregate counts; summing nested class suites would count tests twice.
        foreach ($xml->documentElement->childNodes as $result) {
            if ($result instanceof DOMElement && 'testsuite' === $result->tagName) {
                foreach (array_keys($totals) as $key) {
                    $totals[$key] += (int) $result->getAttribute($key);
                }
            }
        }
    } finally {
        if (is_file($report)) {
            unlink($report);
        }
    }
}

if (0 === $totals['tests']) {
    fwrite(STDERR, "backend-test: no tests selected across the suites\n");
    $status = max(1, $status);
}

printf(
    "\nTOTAL (%d suites, %.3fs): Tests: %d, Assertions: %d, Errors: %d, Failures: %d, Skipped: %d; %s\n",
    count($suites),
    (hrtime(true) - $start) / 1e9,
    $totals['tests'],
    $totals['assertions'],
    $totals['errors'],
    $totals['failures'],
    $totals['skipped'],
    0 === $status ? 'PASS' : 'FAIL',
);

exit($status);
