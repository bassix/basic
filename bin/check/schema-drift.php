<?php

declare(strict_types=1);

// Consume doctrine:schema:update --dump-sql stdout; diagnostics stay on stderr in the caller.
// Any unknown output fails closed, including multi-line or combined statements containing an allowed ALTER.
$allowlist = require __DIR__ . '/schema-drift-allowlist.php';
$engine = $argv[1] ?? '';

if (!\array_key_exists($engine, $allowlist)) {
    fwrite(STDERR, "Schema drift: expected sqlite, mariadb or postgres.\n");

    exit(1);
}

$failed = false;
$sqliteExceptionApplies = null;
$mariadbExceptionApplies = null;

while (false !== ($line = fgets(STDIN))) {
    $statement = trim($line);

    if ('' === $statement) {
        continue;
    }

    if (isset($allowlist[$engine][$statement])) {
        if ('sqlite' === $engine) {
            $sqliteExceptionApplies ??= require __DIR__ . '/schema-drift-sqlite.php';

            if (!$sqliteExceptionApplies($statement)) {
                $failed = true;
                fwrite(STDERR, 'Missing SQLite constraint for schema exception: ' . $statement . "\n");

                continue;
            }
        }

        if ('mariadb' === $engine) {
            try {
                $mariadbExceptionApplies ??= require __DIR__ . '/schema-drift-mariadb.php';
            } catch (Throwable) {
                // Verification errors must fail closed without printing connection details.
                $mariadbExceptionApplies = static fn (string $sql): bool => false;
                fwrite(STDERR, "Unable to verify live MariaDB column definitions.\n");
            }

            if (!$mariadbExceptionApplies($statement)) {
                $failed = true;
                fwrite(STDERR, 'Live MariaDB column differs beyond its documented collation: ' . $statement . "\n");

                continue;
            }
        }
        fwrite(STDOUT, 'Allowed: ' . $allowlist[$engine][$statement] . "\n" . $statement . "\n");

        continue;
    }

    $failed = true;
    fwrite(STDERR, 'Unexpected schema drift: ' . $statement . "\n");
}

if ($failed) {
    exit(1);
}

fwrite(STDOUT, 'Schema matches mapping (' . $engine . "); only documented exceptions allowed.\n");
