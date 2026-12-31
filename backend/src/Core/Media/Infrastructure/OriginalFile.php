<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Domain\DocumentProfile;
use App\Core\Shared\Application\StoragePath;

/**
 * The one authority for the name of a stored original: `private/<id>/original.<ext>`, the extension taken from the
 * detected content type and never from the client. Replacements retain immutable original-<hash>.<ext> files;
 * the database hash selects the active source, so an interrupted activation cannot overwrite it. The pre-#937 name `original` stays readable (and `--repair` of
 * `app:media:storage-check` renames it), so existing volumes keep working; remove `LEGACY` when no volume is left.
 */
final class OriginalFile
{
    public const string LEGACY = 'original';

    /** Detected content type => extension of the stored original. */
    public const array EXTENSIONS = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'] + DocumentProfile::EXTENSIONS;

    public static function name(string $mime): string
    {
        $extension = self::EXTENSIONS[$mime] ?? throw new \DomainException('Unsupported original type.');

        return 'original.' . $extension;
    }

    /** @return list<string> every file name an original can have, current names first */
    public static function names(?string $hash = null): array
    {
        $versions = null === $hash ? [] : array_map(static fn (string $extension): string => 'original-' . $hash . '.' . $extension, array_values(self::EXTENSIONS));

        return [...$versions, ...array_map(static fn (string $extension): string => 'original.' . $extension, array_values(self::EXTENSIONS)), self::LEGACY];
    }

    /** The file name inside `private/<id>/`, or null when the asset has no readable original. A link is none. */
    public static function find(string $storage, string $id, ?string $hash = null): ?string
    {
        foreach (self::names($hash) as $name) {
            $path = StoragePath::real($storage, 'private', $id, $name);

            if (null !== $path && is_file($path)) {
                return $name;
            }
        }

        return null;
    }

    public static function path(string $storage, string $id, ?string $hash = null): string
    {
        return StoragePath::file($storage, 'private', $id, self::find($storage, $id, $hash) ?? self::LEGACY);
    }
}
