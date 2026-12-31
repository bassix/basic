<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/**
 * The target of a link to a document of the library by its id (#2598), as a Markdown parser reports it:
 * `media:<id>`, with a place in the document behind it where the author wrote one (`media:<id>#page=2`). Every reader of
 * such a link asks here: the content, the newsletter and the content sets, each after its own parser said it is a link.
 */
final class MediaLink
{
    /** The id, and the place as a URL fragment may be written; anything else is percent-encoded by the parser. */
    private const string TARGET = '~^media:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})((?:#(?:[a-z0-9._\~!$&\'()*+,;=:@/?-]|%[0-9a-f]{2})*)?)$~iD';

    /** Address fields store only a library id. Places belong to links inside rich text. */
    public static function fieldId(string $value): ?string
    {
        return 42 === strlen($value) ? (self::parse($value)['id'] ?? null) : null;
    }

    /**
     * Whether the source names the document as it is, `media:<id>` in any case of its letters. A parser also reads a
     * target of which characters are escaped or written as entities, but no search of the stored text finds all those
     * ways. A link counts only when this holds, so whatever a reader puts out, the usage scan finds.
     */
    public static function standsIn(string $source, string $id): bool
    {
        return false !== stripos($source, 'media:' . $id);
    }

    /** @return array{id: string, place: string}|null the id in lower case; the place is empty or starts with `#` */
    public static function parse(string $target): ?array
    {
        return 1 === preg_match(self::TARGET, $target, $found) ? ['id' => strtolower($found[1]), 'place' => $found[2]] : null;
    }
}
