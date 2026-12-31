<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Shared\Domain\ContentContacts;

/** Projects stored snapshots, including snapshots published before optional fields existed. */
final readonly class PublishedPageFields
{
    /**
     * @return array{
     *     title: string,
     *     excerpt: string,
     *     eyebrow: string,
     *     teaserCaption: string,
     *     seoTitle: string,
     *     metaDescription: string,
     *     noindex: bool,
     *     nofollow: bool,
     *     teaserMediaId: ?string,
     * }
     */
    public static function read(string $json): array
    {
        $fields = json_decode($json, true, 16, \JSON_THROW_ON_ERROR);

        return [
            'title'           => ContentContacts::omit((string) $fields['title']),
            'excerpt'         => ContentContacts::omit((string) $fields['excerpt']),
            'teaserCaption'   => mb_trim(ContentContacts::omit((string) ($fields['teaserCaption'] ?? ''))),
            'eyebrow'         => ContentContacts::omit((string) ($fields['eyebrow'] ?? '')),
            'seoTitle'        => ContentContacts::omit((string) $fields['seoTitle']),
            'metaDescription' => ContentContacts::omit((string) $fields['metaDescription']),
            'noindex'         => EditorReads::flag($fields['noindex']),
            'nofollow'        => EditorReads::flag($fields['nofollow']),
            'teaserMediaId'   => $fields['teaserMediaId'] ?? null,
        ];
    }
}
