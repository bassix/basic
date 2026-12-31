<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

/** Relative days are fixture data only; the application stores ordinary visibility instants. */
final class DemoVisibilityPeriod
{
    /** @param array<array-key, mixed> $input
     * @return array{visibleFromDays: ?int, visibleUntilDays: ?int} */
    public static function offsets(array $input): array
    {
        $days = [];

        foreach (['visibleFrom', 'visibleUntil'] as $field) {
            $key = $field . 'Days';
            $value = $input[$key] ?? null;

            if ((null !== $value && (!\is_int($value) || $value < -36500 || $value > 36500)) || (\array_key_exists($key, $input) && \array_key_exists($field, $input))) {
                throw new \InvalidArgumentException('Invalid or ambiguous demo visibility offset: ' . $key . '.');
            }
            $days[$key] = $value;
        }

        if (null !== $days['visibleFromDays'] && null !== $days['visibleUntilDays'] && $days['visibleUntilDays'] <= $days['visibleFromDays']) {
            throw new \InvalidArgumentException('The demo visibility end must be after its start.');
        }

        return $days;
    }

    /** @param array<array-key, mixed> $input
     * @return array<array-key, mixed> */
    public static function resolve(array $input, \DateTimeImmutable $now): array
    {
        $offsets = self::offsets($input);

        foreach (['visibleFrom', 'visibleUntil'] as $field) {
            $key = $field . 'Days';

            if (\array_key_exists($key, $input)) {
                $input[$field] = null === $offsets[$key] ? null : $now->modify(\sprintf('%+d days', $offsets[$key]))->format(DATE_ATOM);
                unset($input[$key]);
            }
        }

        return $input;
    }
}
