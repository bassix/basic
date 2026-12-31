<?php

declare(strict_types=1);

namespace App\Core\Media\Domain;

/**
 * The one place that builds a public media address (#2596). The identity of a medium is its ID and its profile; the
 * name in the last part is for people and search engines and never decides which bytes are served.
 *
 * A medium without a name is a valid state: every medium that was public before names existed is one. Its address is
 * the plain form it always had, `/<width>.webp` and `/document.<extension>`, and that form is then the one that
 * answers; any name redirects to it. A medium with a name answers under that name, and the plain form and every other
 * name redirect to it.
 */
final class MediaAddress
{
    /** What the rule calls a medium whose texts leave no name, and the last part of a document without a name. */
    public const string IMAGE = 'image';
    public const string DOCUMENT = 'document';

    /** The length of a name: of the column `media_asset.public_name`, of the routes and of the rule. */
    public const int NAME_MAX = 80;

    /** Names Windows cannot store as a file, whatever the ending. */
    private const array RESERVED = ['con', 'prn', 'aux', 'nul', 'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9', 'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9'];

    /**
     * A name as it is stored: lower case letters a to z, digits and single hyphens, at most 80 characters, and none of
     * the names Windows cannot store. The rule, the field, a content set and the address builder all ask here.
     */
    public static function validName(string $name): bool
    {
        return 1 === preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $name) && \strlen($name) <= self::NAME_MAX && !self::reserved($name);
    }

    public static function reserved(string $name): bool
    {
        return \in_array($name, self::RESERVED, true);
    }

    /** The address of a released preview: `/media/<id>/<profile>/<name>-<width>.webp`, without a name the plain form. */
    public static function image(string $id, string $profile, ?string $name, int $width): string
    {
        $name = self::name($name);

        return null === $name ? self::stored($id, $profile, $width) : '/media/' . $id . '/' . $profile . '/' . $name . '-' . $width . '.webp';
    }

    /**
     * The address of a released document: `/media/<id>/<profile>/<name>.<extension>`, without a name
     * `document.<extension>` as before names existed; null for an unknown type.
     */
    public static function document(string $id, string $profile, ?string $name, string $mime): ?string
    {
        $extension = DocumentProfile::EXTENSIONS[$mime] ?? null;

        return null === $extension ? null : '/media/' . $id . '/' . $profile . '/' . (self::name($name) ?? self::DOCUMENT) . '.' . $extension;
    }

    /**
     * The address kept in `media_asset.variants`, and the public address of an image without a name. In `variants` it is
     * an identity, compared letter by letter to tell the profile of the previews (`ImageProfile::fromVariants`), so it
     * never carries a name: a renamed medium would lose its profile, and with it its previews and its release.
     */
    public static function stored(string $id, string $profile, int $width): string
    {
        return '/media/' . $id . '/' . $profile . '/' . $width . '.webp';
    }

    /**
     * The name if the medium has one a route accepts. A stored name of another form (a row written past the
     * application) reads as no name, so every address this class builds is one that answers.
     */
    public static function name(?string $name): ?string
    {
        return null !== $name && self::validName($name) ? $name : null;
    }
}
