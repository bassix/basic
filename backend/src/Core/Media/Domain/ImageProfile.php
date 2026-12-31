<?php

declare(strict_types=1);

namespace App\Core\Media\Domain;

/** Immutable encoding identity; changing bytes requires a new profile. */
final class ImageProfile
{
    public const string CURRENT = 'v2';
    public const array WIDTHS = [160, 480, 960, 1600, 2560, 3840];

    public static function valid(string $profile, string $hash): bool
    {
        return in_array($profile, ['v1-' . $hash, 'v2-' . $hash], true);
    }

    /** Whether a profile is an earlier encoding of the same file than another one, as `v1` is of `v2`. */
    public static function before(string $profile, string $other): bool
    {
        $hash = substr($other, 3);

        return self::valid($other, $hash) && self::valid($profile, $hash) && strcmp($profile, $other) < 0;
    }

    /** @param list<array{url: string, width: int}> $variants */
    public static function fromVariants(string $id, string $hash, array $variants): ?string
    {
        $profile = null;

        foreach ($variants as $variant) {
            $matched = null;

            foreach (['v1', 'v2'] as $version) {
                if (MediaAddress::stored($id, $version . '-' . $hash, $variant['width']) === $variant['url']) {
                    $matched = $version . '-' . $hash;
                }
            }

            if (null === $matched || (null !== $profile && $profile !== $matched)) {
                return null;
            }
            $profile = $matched;
        }

        return $profile;
    }
}
