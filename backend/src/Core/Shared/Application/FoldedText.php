<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use App\Core\Shared\Domain\ComposedText;

/** A text without accents and in lower case, as the command palette compares what somebody types with what the records hold. */
final class FoldedText
{
    /**
     * SQLite LOWER folds ASCII only. Customer and registration lists also try the spelling entered and both cases.
     *
     * @return non-empty-list<string>
     */
    public static function spellings(string $search): array
    {
        $search = ComposedText::of(trim($search));
        $needle = mb_strtolower($search);

        return mb_check_encoding($needle, 'ASCII') ? [$needle] : array_values(array_unique([$needle, $search, mb_strtoupper($needle), mb_convert_case($needle, \MB_CASE_TITLE)]));
    }

    public static function of(string $value): string
    {
        return mb_strtolower((string) preg_replace('/\p{M}+/u', '', (string) \Normalizer::normalize($value, \Normalizer::FORM_D)));
    }
}
