<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use App\Core\Shared\Application\FoldedText;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;

/** Bound the rows sent to PHP, leaving room for translations and the final literal match. */
final class PaletteFilter
{
    /**
     * @param non-empty-list<literal-string>          $columns
     * @param literal-string                          $order
     * @param array{literal-string,list<string>}|null $digits
     *
     * @return iterable<array<string,mixed>>
     */
    public static function rows(Connection $db, string $sql, array $columns, string $needle, string $order, ?array $digits = null): iterable
    {
        $platform = $db->getDatabasePlatform();
        $conditions = $operands = [];

        if ($platform instanceof SQLitePlatform) {
            // SQLite LOWER is ASCII-only. GLOB admits every spelling of a letter, and the marks of a decomposed one go.
            [$letters, $marks] = self::latin();
            $pattern = '*' . strtr($needle, ['*' => '[*]', '?' => '[?]', '[' => '[[]'] + $letters) . '*';

            foreach ($columns as $column) {
                $text = "LOWER($column)";

                foreach ($marks as $mark) {
                    $text = "REPLACE($text, '$mark', '')";
                }
                $conditions[] = "$text GLOB ?";
            }
        } else {
            // MariaDB uses the starter's accent-insensitive collation.
            $pattern = '%' . strtr($needle, ['!' => '!!', '%' => '!%', '_' => '!_']) . '%';
            $lower = LoweredText::matching($needle, $platform);
            $operands = $lower->operands;

            foreach ($columns as $column) {
                $text = $platform instanceof PostgreSQLPlatform
                    ? 'regexp_replace(normalize(' . $lower->sql($column) . ", NFD), '[\u{0300}-\u{036f}]', '', 'g')"
                    : $lower->sql($column);
                $conditions[] = "$text LIKE ? ESCAPE '!'";
            }
        }
        $parameters = array_merge(...array_fill(0, \count($columns), [...$operands, $pattern]));

        if (null !== $digits) {
            $conditions[] = $digits[0];
            array_push($parameters, ...$digits[1]);
        }
        $sql .= ' AND (' . implode(' OR ', $conditions) . ') ORDER BY ' . $order . ' LIMIT 50';

        return $db->iterateAssociative($sql, $parameters, array_fill(0, \count($parameters), ParameterType::STRING));
    }

    /**
     * Built from the folding of the final comparison, so that this filter admits whatever the comparison finds: for each folded
     * letter the class of all Latin letters that fold to it, and the marks they decompose into. Latin-1, Extended-A and -B
     * (U+00C0 to U+024F) and Extended Additional (U+1E00 to U+1EFF).
     *
     * @return array{array<string, string>, list<string>} the classes by folded letter, and the marks
     */
    private static function latin(): array
    {
        static $latin = null;

        if (null !== $latin) {
            return $latin;
        }
        $classes = $marks = [];

        foreach ([...range(0x00C0, 0x024F), ...range(0x1E00, 0x1EFF)] as $code) {
            $letter = mb_chr($code);

            if (1 !== preg_match('/^\p{L}$/u', $letter)) {
                continue;
            }
            $folded = FoldedText::of($letter);
            $classes[$folded] ??= [$folded => true];
            $classes[$folded][$letter] = true;
            preg_match_all('/\p{M}/u', (string) \Normalizer::normalize($letter, \Normalizer::FORM_D), $found);
            $marks += array_fill_keys($found[0], true);
        }

        return $latin = [array_map(static fn (array $class): string => '[' . implode('', array_keys($class)) . ']', $classes), array_keys($marks)];
    }
}
