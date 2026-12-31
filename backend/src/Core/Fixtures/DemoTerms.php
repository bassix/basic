<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Blog\Domain\BlogContent;

/** Term names use explicit language keys; legacy lists retain the format's fixed language order. */
final readonly class DemoTerms
{
    /**
     * @param list<string> $locales languages represented by the set, in the format's fixed order
     *
     * @return array{categories: array<string, array<string, string>>, tags: array<string, array<string, string>>}
     */
    public static function read(mixed $data, array $locales): array
    {
        $terms = ['categories' => [], 'tags' => []];

        if (!\is_array($data) || [] !== array_diff(array_keys($data), array_keys($terms))) {
            throw new \InvalidArgumentException('Invalid demo terms.');
        }

        foreach ($terms as $kind => $_) {
            if (!\is_array($data[$kind] ?? [])) {
                throw new \InvalidArgumentException('Invalid demo ' . $kind . '.');
            }

            foreach ($data[$kind] ?? [] as $key => $names) {
                if (!\is_string($key) || 1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $key) || !\is_array($names)) {
                    throw new \InvalidArgumentException('Invalid demo ' . $kind . ' entry.');
                }
                $terms[$kind][$key] = self::names($names, $locales);
            }
        }

        return $terms;
    }

    /**
     * @param array<array-key, mixed> $names
     * @param list<string>            $locales
     *
     * @return array<string, string>
     */
    private static function names(array $names, array $locales): array
    {
        if (array_is_list($names)) {
            $languages = \count($names) === \count(BlogContent::LOCALES) ? BlogContent::LOCALES : $locales;

            if (\count($names) !== \count($languages)) {
                throw new \InvalidArgumentException('Invalid demo term: one name per offered language is required.');
            }
            $names = array_combine($languages, $names);
        }

        if ([] === $names) {
            throw new \InvalidArgumentException('A demo term needs at least one language.');
        }
        $result = [];

        foreach ($names as $locale => $name) {
            $validLocale = \is_string($locale) && \in_array($locale, BlogContent::LOCALES, true);
            $validName = \is_string($name) && '' !== trim($name) && mb_strlen($name) <= 100;

            if (!$validLocale || !$validName) {
                throw new \InvalidArgumentException('Invalid demo term language or name.');
            }
            $result[$locale] = $name;
        }

        return $result;
    }
}
