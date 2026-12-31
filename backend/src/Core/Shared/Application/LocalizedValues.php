<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Ordinary replacement applies only to enabled languages. Protected keys always follow storage order. */
final readonly class LocalizedValues
{
    private const array KNOWN = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

    public function __construct(private SiteLanguages $languages = new SiteLanguages())
    {
    }

    /**
     * @param array<string,mixed>    $stored
     * @param array<array-key,mixed> $incoming
     *
     * @return array{effective:array<string,mixed>, kept:list<string>, refused:list<string>}
     */
    public function reconcile(array $stored, array $incoming): array
    {
        $effective = $stored;
        $kept = $refused = [];

        foreach ($incoming as $locale => $value) {
            if (!\is_string($locale) || !\in_array($locale, self::KNOWN, true)) {
                $refused[] = (string) $locale;
            } elseif ($this->languages->allows($locale)) {
                $effective[$locale] = $value;
            } elseif (!self::echoes($stored[$locale] ?? null, $value)) {
                $refused[] = $locale;
            }
        }

        foreach ($stored as $locale => $value) {
            if (!$this->languages->allows($locale)) {
                $kept[] = $locale;
            } elseif (!array_key_exists($locale, $incoming)) {
                unset($effective[$locale]);
            }
        }

        return ['effective' => $effective, 'kept' => $kept, 'refused' => $refused];
    }

    /** @param list<string> $refused */
    public static function refusalCode(array $refused): string
    {
        return [] !== $refused && [] === array_diff($refused, self::KNOWN) ? 'language_disabled' : 'invalid';
    }

    public function editable(string $locale): bool
    {
        return $this->languages->allows($locale);
    }

    /** @param array<string,mixed> $stored
     * @param array<array-key,mixed> $incoming
     *
     * @return array<string,mixed> */
    public function map(array $stored, array $incoming, string $field): array
    {
        if ('labels' === $field || 'slugs' === $field) {
            foreach ($incoming as $locale => $value) {
                if (!\is_string($locale)) {
                    throw new Rejected(Rejection::InvalidRequest);
                }

                if (!$this->editable($locale) && \in_array($locale, self::KNOWN, true) && (null === $value || '' === $value || [] === $value)) {
                    continue;
                }

                if ('labels' === $field ? !\is_string($value) : !\is_array($value)
                    || !\is_bool($value['automatic'] ?? null) || !\is_string($value['slug'] ?? '')) {
                    throw new Rejected(Rejection::InvalidRequest);
                }
            }
        }
        $result = $this->reconcile($stored, $incoming);

        if ([] !== $result['refused']) {
            throw new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => self::refusalCode($result['refused'])]]);
        }

        return $result['effective'];
    }

    /** Keep the original objects, including their primary keys. Only compare fields exposed by the read.
     * @template T of object
     *
     * @param list<T>      $stored
     * @param list<mixed>  $incoming
     * @param list<string> $fields
     *
     * @return array{list<array<array-key,mixed>>,list<T>} */
    public function rows(array $stored, array $incoming, array $fields): array
    {
        $previous = $input = $editable = [];
        $objects = array_column($stored, null, 'locale');

        foreach ($stored as $row) {
            $data = get_object_vars($row);
            $previous[$data['locale']] = array_intersect_key($data, array_flip($fields));
        }

        foreach ($incoming as $row) {
            if (!\is_array($row) || !\is_string($row['locale'] ?? null) || isset($input[$row['locale']])) {
                throw new \InvalidArgumentException('Invalid translation.');
            }
            $locale = $row['locale'];
            $input[$locale] = array_diff_key($row, ['locale' => true]);

            if ([] !== array_diff(array_keys($input[$locale]), $fields)) {
                throw new \InvalidArgumentException('Invalid translation field.');
            }

            if ($this->languages->allows($locale)) {
                $editable[] = $row;
            } else {
                foreach ($input[$locale] as $field => $value) {
                    if (null !== $value && '' !== $value && [] !== $value && (\in_array($field, ['noindex', 'nofollow'], true) ? !\is_bool($value) : !\is_string($value))) {
                        throw new \InvalidArgumentException('Invalid translation value.');
                    }
                }
            }
        }
        $result = $this->reconcile($previous, $input);

        if ([] !== $result['refused']) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'translations', 'code' => self::refusalCode($result['refused'])]]);
        }

        return [$editable, array_values(array_intersect_key($objects, array_flip($result['kept'])))];
    }

    public static function echoes(mixed $stored, mixed $value): bool
    {
        if (null === $value || '' === $value || [] === $value || $stored === $value) {
            return true;
        }

        if (!\is_array($value) || (null !== $stored && !\is_array($stored))) {
            return false;
        }

        return array_all($value, static fn ($part, $key): bool => self::echoes($stored[$key] ?? null, $part));
    }
}
