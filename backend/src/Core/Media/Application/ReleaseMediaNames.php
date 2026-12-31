<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

/**
 * The names a publication carries for the media it releases (#2596): `releaseMedia` is a list of `{id, version}`, and
 * an entry may add `name`, the name the person who publishes or schedules was shown. A schedule keeps them in its plan,
 * so the release that runs later gives exactly these names and derives none.
 */
final class ReleaseMediaNames
{
    /**
     * The names of a request by media id in lower case, or null when one of them is no name (another form, a name
     * Windows reserves, words the website would mask). The caller has checked the list and its ids.
     *
     * @return array<string, string>|null
     */
    public static function of(mixed $items): ?array
    {
        $names = [];

        foreach (\is_array($items) ? $items : [] as $item) {
            if (!\is_array($item) || !\array_key_exists('name', $item) || !\is_string($item['id'] ?? null)) {
                continue;
            }

            $name = $item['name'];

            if (!\is_string($name) || null !== MediaPublicName::refusal($name)) {
                return null;
            }
            $names[strtolower($item['id'])] = $name;
        }

        return $names;
    }

    /**
     * What a stored plan holds, read with no trust in it: only names of its own media that are still names. A plan
     * from before names existed has none.
     *
     * @param list<string> $ids
     *
     * @return array<string, string>
     */
    public static function planned(mixed $names, array $ids): array
    {
        $kept = [];

        foreach (\is_array($names) ? $names : [] as $id => $name) {
            if (\is_string($id) && \is_string($name) && \in_array($id, $ids, true) && null === MediaPublicName::refusal($name)) {
                $kept[$id] = $name;
            }
        }

        return $kept;
    }
}
