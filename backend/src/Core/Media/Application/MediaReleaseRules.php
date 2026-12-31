<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

use App\Core\Media\Domain\MediaAsset;

/**
 * Shared release eligibility for the library and atomic content publication. An image needs an alt text somebody wrote,
 * in at least one language; no release writes one (#2598). A document needs its title.
 */
final class MediaReleaseRules
{
    /** @param array<string, mixed> $item */
    public static function refusal(array $item): ?string
    {
        if (true === ($item['trashed'] ?? false)) {
            return 'state_conflict';
        }

        if ('ready' !== $item['status']) {
            return 'not_ready';
        }

        return self::described($item['kind'] ?? null, $item['title'] ?? [], $item['alt'] ?? []) ? null : 'alt_missing';
    }

    /** Whether the medium has the text a release needs: the alt text of an image, the title of a document. */
    public static function described(mixed $kind, mixed $title, mixed $alt): bool
    {
        return MediaAsset::described($kind, $title, $alt);
    }
}
