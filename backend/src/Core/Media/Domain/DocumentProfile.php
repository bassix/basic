<?php

declare(strict_types=1);

namespace App\Core\Media\Domain;

/**
 * Identity of a released ordinary document. Documents are delivered unchanged, so the profile only binds the public URL
 * to the exact bytes: `d1-<sha256 of the original>`. It fits `released_profile` (67 characters) like an image profile.
 */
final class DocumentProfile
{
    public const string CURRENT = 'd1';

    /** Detected content type => public file extension. The one place that lists the document types. */
    public const array EXTENSIONS = ['application/pdf' => 'pdf', 'application/gzip' => 'tgz', 'application/zip' => 'zip'];

    /** Detected content type => upload extensions that may confirm it. */
    public const array CLAIMED_EXTENSIONS = ['application/pdf' => ['pdf'], 'application/gzip' => ['gz', 'tgz'], 'application/zip' => ['zip']];

    public static function token(string $hash): string
    {
        return self::CURRENT . '-' . $hash;
    }

    public static function valid(string $profile, string $hash): bool
    {
        return self::token($hash) === $profile;
    }

    /**
     * Public path of a released document. Without a name it is `document.<extension>`, the address of a document that
     * has none; pass the public name of the medium (#2596), or call `MediaAddress::document()`, which this does.
     */
    public static function path(string $id, string $profile, string $mime, ?string $name = null): ?string
    {
        return MediaAddress::document($id, $profile, $name, $mime);
    }
}
