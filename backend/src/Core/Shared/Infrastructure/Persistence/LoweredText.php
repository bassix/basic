<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Platforms\AbstractPlatform;

/**
 * LOWER for a comparison with a needle in lower case. Under utf8mb4_unicode_ci and utf8mb4_bin MariaDB knows the case pairs of
 * Unicode 3.0 only and leaves later capitals such as Ⱥ, Ɂ or Ỿ as they are. A pair the needle holds is folded first, so only a
 * search for such a letter pays for it, and every column keeps its collation.
 */
final readonly class LoweredText
{
    /**
     * Each pair adds a REPLACE to every compared column. A needle has at most 200 characters (PersonDirectory::SEARCH_MAX; 100 in the
     * palette), which could be as many pairs. A search never holds so many different rare letters; those beyond compare unfolded.
     */
    public const int MAX_PAIRS = 32;

    /** @param list<string> $operands what every use of sql() binds, in this order and before the pattern it is compared with */
    private function __construct(public array $operands)
    {
    }

    public static function matching(string $needle, AbstractPlatform $platform): self
    {
        // The capital of ß came with Unicode 5.1, and its ordinary capital is SS. Servers other than MariaDB may lack it, too.
        $pairs = str_contains($needle, 'ß') ? ['ß' => 'ẞ'] : [];

        if ($platform instanceof AbstractMySQLPlatform) {
            foreach (mb_str_split($needle) as $small) {
                $capital = mb_strtoupper($small);

                if ($capital !== $small && 1 === mb_strlen($capital) && (self::isLate($small) || self::isLate($capital))) {
                    $pairs[$small] = $capital;
                }
            }
        }
        $operands = [];

        foreach (\array_slice($pairs, 0, self::MAX_PAIRS, true) as $small => $capital) {
            $operands[] = $capital;
            $operands[] = (string) $small;
        }

        return new self($operands);
    }

    /** The column in lower case. The expression of the column holds no placeholder of its own. */
    public function sql(string $column): string
    {
        $pairs = intdiv(\count($this->operands), 2);

        return 'LOWER(' . str_repeat('REPLACE(', $pairs) . $column . str_repeat(', ?, ?)', $pairs) . ')';
    }

    private static function isLate(string $letter): bool
    {
        return version_compare(implode('.', \IntlChar::charAge($letter) ?? []), '3.0.0.0', '>');
    }
}
