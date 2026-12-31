<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Strict whole-second RFC 3339 instants, normalized before storage; the end is exclusive. */
final class VisibilityPeriodInput
{
    /** @param array<array-key, mixed> $input
     * @return array{?\DateTimeImmutable, ?\DateTimeImmutable} */
    public static function read(array $input, ?\DateTimeImmutable $from = null, ?\DateTimeImmutable $until = null, string $path = ''): array
    {
        $from = array_key_exists('visibleFrom', $input) ? self::time($input['visibleFrom'], $path . 'visibleFrom') : $from;
        $until = array_key_exists('visibleUntil', $input) ? self::time($input['visibleUntil'], $path . 'visibleUntil') : $until;

        if ($from instanceof \DateTimeImmutable && $until instanceof \DateTimeImmutable && $until <= $from) {
            self::invalid($path . 'visibleUntil', 'not_after_from');
        }

        return [$from, $until];
    }

    private static function time(mixed $raw, string $field): ?\DateTimeImmutable
    {
        if (null === $raw) {
            return null;
        }

        if (!\is_string($raw) || 1 !== preg_match('/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:Z|[+-](?:[01]\\d|2[0-3]):[0-5]\\d)$/D', $raw)) {
            self::invalid($field, 'invalid');
        }
        $at = \DateTimeImmutable::createFromFormat('!Y-m-d\\TH:i:sP', $raw);

        if (false === $at || false !== \DateTimeImmutable::getLastErrors()) {
            self::invalid($field, 'invalid');
        }

        return $at->setTimezone(new \DateTimeZone('UTC'));
    }

    private static function invalid(string $field, string $code): never
    {
        throw new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => $code]]);
    }
}
