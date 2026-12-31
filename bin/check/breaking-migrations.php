<?php

declare(strict_types=1);

// A migration that removes, renames or narrows something the previous release may still use is declared (#2095, R-94-06). Without the
// declaration visitors see errors while the previous release serves on the new schema, and the way back to it is a trap.
// Usage: php bin/check/breaking-migrations.php [migrations directory]; exit 1 when a declaration is missing or names nothing
//
// The owner is the author of the pull request that adds the migration. It knows statements, not intentions, so a finding has two answers:
//   1. a line with the name in backend/migrations/needs-maintenance.txt (a project: <engine>/project/needs-maintenance.txt), or
//   2. a comment in the migration, for every engine: // Harmless for the previous release: <reason>
// It reads the code of the migration without comments and without down(). What a helper class outside the file does stays invisible.
// What cannot be read or searched ends the check (exit 2): it is not a migration without a finding.

// SQL and the methods of Doctrine's schema editor (App\Core\Shared\Infrastructure\Persistence\SchemaMigration).
const RULES = [
    'drops a table'           => '/\bDROP\s+(?:TABLE|VIEW)\b|->dropTable\w*\(/i',
    'drops a column'          => '/\bDROP\s+COLUMN\b|->dropColumn\w*\(|\bALTER\s+TABLE\s+\S+\s+DROP\s+(?!COLUMN\b|INDEX\b|KEY\b|FOREIGN\b|PRIMARY\b|CONSTRAINT\b|CHECK\b|DEFAULT\b)[a-z_`"]/i',
    'renames something'       => '/\bRENAME\s+(?:TO|COLUMN|TABLE|AS)\b|->rename(?:Table|Column)\w*\(/i',
    'changes a column'        => '/\bALTER\s+TABLE\b[^;]*?\b(?:MODIFY|CHANGE)\s+(?:COLUMN\s+)?[a-z_`"]|\bALTER\s+(?:COLUMN\s+)?\S+\s+(?:SET\s+DATA\s+)?TYPE\b|->(?:modify|change)Column\w*\(/i',
    'makes a column required' => '/\bSET\s+NOT\s+NULL\b|\bDROP\s+DEFAULT\b/i',
    'deletes rows'            => '/\bDELETE\s+FROM\b|\bTRUNCATE\b/i',
];

function stop(string $reason): never
{
    fwrite(STDERR, "breaking-migrations: $reason\n");

    exit(2);
}

/**
 * @template T
 *
 * @param T $result
 *
 * @return (T is false ? never : (T is null ? never : T))
 */
function searched(mixed $result): mixed
{
    return false === $result || null === $result ? stop('a pattern failed: ' . preg_last_error_msg()) : $result;
}

/** @return list<string> */
function names(string $folder): array
{
    if (!file_exists($folder)) {
        return [];
    }
    $names = @scandir($folder);

    return false === $names ? stop("cannot list $folder") : array_values(array_diff($names, ['.', '..']));
}

function text(string $file): string
{
    $text = @file_get_contents($file);

    // A read that breaks off gives what it has got so far, for a folder nothing.
    return false === $text || strlen($text) !== @filesize($file) || !is_file($file) ? stop("cannot read $file") : $text;
}

/** @return array{string, ?string} the code without comments and without down(), and the reason of the author */
function code(string $file): array
{
    $code = '';
    $reason = null;
    $depth = 0;
    $skip = null;
    $tokens = token_get_all(text($file));

    foreach ($tokens as $index => $token) {
        [$id, $text] = is_array($token) ? $token : [null, $token];

        if (T_COMMENT === $id || T_DOC_COMMENT === $id) {
            if (1 === preg_match('~^// Harmless for the previous release: (.{15,})$~', rtrim($text), $match)) {
                $reason = $match[1];
            }

            continue;
        }

        if (T_STRING === $id && 'down' === $text && T_FUNCTION === ($tokens[$index - 2][0] ?? null)) {
            $skip = $depth;
        }

        if ('{' === $text || T_CURLY_OPEN === $id || T_DOLLAR_OPEN_CURLY_BRACES === $id) {
            ++$depth;
        } elseif ('}' === $text && --$depth === $skip) {
            $skip = null;

            continue;
        }

        if (null === $skip) {
            $code .= $text;
        }
    }

    return [$code, $reason];
}

/** @return list<string> */
function findings(string $code): array
{
    // What a migration creates itself was unknown to the previous release: dropping it again or a rule for it takes nothing away.
    searched(preg_match_all('/\bCREATE\s+(?:TEMPORARY\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"]?(\w+)/i', $code, $created));
    $created = $created[1];

    foreach ($created as $table) {
        $code = searched(preg_replace('/\bDROP\s+TABLE\s+[`"]?' . $table . '\b/i', '', $code));
    }
    $found = array_keys(array_filter(RULES, static fn (string $rule): bool => 1 === searched(preg_match($rule, $code))));
    searched(preg_match_all('/\bCREATE\s+UNIQUE\s+INDEX\s+\S+\s+ON\s+[`"]?(\w+)|\bALTER\s+TABLE\s+[`"]?(\w+)[`"]?\s+ADD\s+(?:CONSTRAINT\s+\S+\s+)?(?:UNIQUE|CHECK|FOREIGN\s+KEY)\b/i', $code, $ruled));

    searched(preg_match_all('/->addIndex\((?:(?!->create\(\)).)*IndexType::UNIQUE|->add(?:ForeignKey|Unique)Constraint\(/s', $code, $edited));

    if ([] !== $edited[0] || [] !== array_diff(array_filter([...$ruled[1], ...$ruled[2]]), $created)) {
        $found[] = 'adds a rule to a table that exists';
    }
    $required = false;
    searched(preg_match_all('/->addColumn\((?:(?!->create\(\)).)*/s', $code, $columns));

    foreach ($columns[0] as $column) {
        $required = $required || 1 !== searched(preg_match('/->setDefaultValue\(|->setNotNull\(\s*false/', $column));
    }
    // One ALTER TABLE can add several columns, each with a default of its own.
    searched(preg_match_all('/\bALTER\s+TABLE\s+[`"]?(\w+)[`"]?\s+(ADD\b[^;]*)/i', $code, $statements, PREG_SET_ORDER));

    foreach ($statements as [, $table, $clauses]) {
        foreach (searched(preg_split('/,\s*(?=ADD\b)/i', $clauses)) as $clause) {
            $required = $required || (!in_array($table, $created, true) && 1 === searched(preg_match('/\bNOT\s+NULL\b/i', $clause))
                && 1 !== searched(preg_match('/\bDEFAULT\b|^ADD\s+(?:CONSTRAINT|CHECK)\b/i', $clause)));
        }
    }

    if ($required) {
        $found[] = 'adds a required column without a default';
    }

    return $found;
}

$root = rtrim($argv[1] ?? dirname(__DIR__, 2) . '/backend/migrations', '/');
$files = [];
$listed = [];

foreach (['', 'mariadb/core', 'mariadb/project', 'postgresql/core', 'postgresql/project', 'sqlite/core', 'sqlite/project'] as $place) {
    $folder = rtrim($root . '/' . $place, '/');

    foreach (names($folder) as $name) {
        if ('' !== $place && str_starts_with($name, 'Version') && str_ends_with($name, '.php')) {
            $files[basename($name, '.php')][dirname($place)] = "$folder/$name";
        } elseif ('needs-maintenance.txt' === $name && !str_ends_with($place, '/core')) {
            foreach (explode("\n", text("$folder/$name")) as $line) {
                if ('' !== $migration = trim(explode('#', $line)[0])) {
                    $listed[$migration] = "$folder/$name";
                }
            }
        }
    }
}

if ([] === $files) {
    stop("no migrations found in $root");
}
$problems = [];

foreach (array_diff_key($listed, $files) as $name => $list) {
    $problems[] = "$list names $name, which is no migration";
}
ksort($files);

foreach ($files as $version => $engines) {
    // SQLite rebuilds a table for almost every change. The two servers tell what the change is; SQLite counts for its own migrations.
    foreach (count($engines) > 1 ? array_diff_key($engines, ['sqlite' => '']) : $engines as $file) {
        [$code, $reason] = code($file);
        $found = findings($code);

        if ([] !== $found && null === $reason && !isset($listed[$version])) {
            $problems[] = $file . ': ' . implode(', ', $found);
        }
    }
}

if ([] !== $problems) {
    fwrite(STDERR, "breaking-migrations: the previous release may not be able to serve after these migrations:\n  " . implode("\n  ", $problems) . "\n"
        . "The author of the migration decides. Either list it in backend/migrations/needs-maintenance.txt: visitors then get the maintenance page, and\n"
        . "there is no way back but the backup. Or write into the file: // Harmless for the previous release: <reason>\n");

    exit(1);
}
echo 'breaking-migrations: ok (' . count($files) . ' migrations, ' . count($listed) . " listed)\n";
