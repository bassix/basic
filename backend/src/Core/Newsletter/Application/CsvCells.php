<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

/** The two edges of a CSV (R-30-22, R-30-23): what comes in loses its control characters, what goes out cannot start a formula. */
final class CsvCells
{
    /** A cell read from a file: no control character at all (CR, LF, TAB, NUL, DEL), trimmed. */
    public static function clean(string $cell): string
    {
        return trim((string) preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $cell));
    }

    /** Formula prefixes after spacing, control or mark characters, and invalid UTF-8, get a leading apostrophe. */
    public static function neutralise(string $cell): string
    {
        return 0 !== preg_match('/^[\p{Z}\p{C}\p{M}]*[=+\-@\t\r]/u', $cell) ? "'" . $cell : $cell;
    }

    /** @param list<string> $cells one line: every cell neutralised and quoted, CRLF line end */
    public static function line(array $cells): string
    {
        return implode(',', array_map(static fn (string $cell): string => '"' . str_replace('"', '""', self::neutralise($cell)) . '"', $cells)) . "\r\n";
    }
}
