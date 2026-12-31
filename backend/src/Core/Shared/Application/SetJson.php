<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Keep JSON objects distinct from lists until the reader has checked their shape. */
final class SetJson
{
    /** @param int<1, 2147483647> $depth */
    public static function decode(string $raw, string $file, int $depth = 16): mixed
    {
        try {
            return json_decode($raw, false, $depth, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new \InvalidArgumentException('Invalid ' . $file . ': the file, invalid JSON.');
        }
    }

    public static function object(mixed $value, string $where): \stdClass
    {
        if (!$value instanceof \stdClass) {
            throw new \InvalidArgumentException('Invalid ' . $where . ': expected an object.');
        }

        return $value;
    }

    /** @return list<\stdClass> */
    public static function rows(mixed $value, string $where, int $limit = \PHP_INT_MAX): array
    {
        if (!\is_array($value) || !array_is_list($value) || \count($value) > $limit) {
            throw new \InvalidArgumentException('Invalid ' . $where . ': expected a list of objects within the limit.');
        }
        $rows = [];

        foreach ($value as $i => $entry) {
            $rows[] = self::object($entry, $where . '[' . $i . ']');
        }

        return $rows;
    }

    /** Required fields and value restrictions belong to the owning reader.
     * @param array<string, string> $types */
    public static function fields(\stdClass $row, string $where, array $types, bool $rejectUnknown = true): void
    {
        if ($rejectUnknown) {
            $unknown = array_key_first(array_diff_key(get_object_vars($row), $types));

            if (null !== $unknown) {
                throw new \InvalidArgumentException('Invalid ' . $where . '.' . $unknown . ': unknown field.');
            }
        }

        foreach ($types as $field => $type) {
            if (!property_exists($row, $field)) {
                continue;
            }
            $value = $row->{$field};
            $valid = match ($type) {
                'delegated'    => true, // A dedicated reader checks this member before import.
                'object'       => $value instanceof \stdClass,
                'strings'      => \is_array($value) && array_all($value, static fn (mixed $item): bool => \is_string($item)),
                'translations' => $value instanceof \stdClass && array_all(get_object_vars($value), static fn (mixed $item): bool => \is_string($item)),
                'string'       => \is_string($value),
                '?string'      => null === $value || \is_string($value),
                'bool'         => \is_bool($value),
                'int'          => \is_int($value),
                '?int'         => null === $value || \is_int($value),
                default        => throw new \LogicException('Unknown set field type.'),
            };

            if (!$valid) {
                throw new \InvalidArgumentException('Invalid ' . $where . '.' . $field . ': expected ' . $type . '.');
            }
        }
    }

    /** @return array<array-key, mixed> */
    public static function record(\stdClass $object): array
    {
        return array_map(self::convert(...), get_object_vars($object));
    }

    /** @param array<string, string> $types
     * @return list<array<array-key, mixed>> */
    public static function activity(\stdClass $root, string $section, array $types): array
    {
        $where = 'activity.json: ' . $section;
        $rows = [];
        $entries = property_exists($root, $section) ? $root->{$section} : [];

        foreach (self::rows($entries, $where, 50) as $i => $entry) {
            self::fields($entry, $where . '[' . $i . ']', ['id' => 'string'] + $types);
            $rows[] = self::record($entry);
        }

        return $rows;
    }

    /** @return list<array<array-key, mixed>> */
    public static function contacts(\stdClass $root, string $emailField): array
    {
        $rows = self::activity($root, 'contacts', [
            $emailField => 'string', 'name' => 'string', 'locale' => 'string', 'subject' => 'string', 'message' => 'string',
            'status'    => 'string', 'confirmation' => 'bool', 'assign' => 'bool', 'reply' => 'object',
        ]);

        foreach ($root->contacts ?? [] as $i => $entry) {
            if (isset($entry->reply)) {
                self::fields($entry->reply, 'activity.json: contacts[' . $i . '].reply', ['message' => 'string', 'status' => 'string']);
            }
        }

        return $rows;
    }

    public static function activityFile(string $directory): \stdClass
    {
        $file = $directory . '/activity.json';

        if (!is_file($file)) {
            return new \stdClass();
        }
        $root = self::object(self::decode((string) file_get_contents($file), 'activity.json'), 'activity.json');

        if ([] !== array_diff(array_keys(get_object_vars($root)), ['contacts', 'mails', 'lists', 'subscribers', 'segments'])) {
            throw new \InvalidArgumentException('Invalid activity.json: unknown section.');
        }

        return $root;
    }

    private static function convert(mixed $value): mixed
    {
        if ($value instanceof \stdClass) {
            return self::record($value);
        }

        return \is_array($value) ? array_map(self::convert(...), $value) : $value;
    }
}
