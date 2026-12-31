<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Config;

/**
 * The real path of a storage root (#2284). A release layout reaches its shared storage through a link above or at the root
 * (`current` to `releases/<id>`, `var/media` to `shared/media`). StorageRootPass resolves the configured root once, when
 * the kernel compiles the container, and the services get the real path. They keep refusing every link at, above and
 * below that path, so neither a link planted in the storage nor one that later replaces a directory of the path is ever
 * followed.
 */
final class StorageRoot
{
    /**
     * A directory that does not exist yet keeps its name below the resolved parent. A link without a target stays as it is:
     * the services then refuse every access, instead of a root that nobody configured.
     */
    public static function resolve(string $configured): string
    {
        $missing = '';
        $existing = $configured;

        while (!file_exists($existing)) {
            $parent = \dirname($existing);

            if (is_link($existing) || $parent === $existing) {
                return $configured;
            }
            $missing = '/' . basename($existing) . $missing;
            $existing = $parent;
        }
        $real = realpath($existing);

        return false === $real ? $configured : rtrim($real, '/') . $missing;
    }
}
