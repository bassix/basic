<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Domain\PageTranslation;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;

/** Insert only. The page store and trusted set loader select the languages they may write. */
final class PageTranslationRow
{
    public static function insert(Connection $db, string $pageId, PageTranslation $translation): void
    {
        $db->insert(
            'page_translation',
            [
                'page_id'          => $pageId,
                'locale'           => $translation->locale,
                'title'            => $translation->title,
                'slug'             => $translation->slug,
                'slug_automatic'   => $translation->slugAutomatic,
                'excerpt'          => $translation->excerpt,
                'eyebrow'          => $translation->eyebrow,
                'teaser_caption'   => $translation->teaserCaption,
                'seo_title'        => $translation->seoTitle,
                'meta_description' => $translation->metaDescription,
                'noindex'          => $translation->noindex,
                'nofollow'         => $translation->nofollow,
                'search_text'      => $translation->searchText(),
            ],
            [
                'slug_automatic' => ParameterType::BOOLEAN,
                'noindex'        => ParameterType::BOOLEAN,
                'nofollow'       => ParameterType::BOOLEAN,
            ],
        );
    }
}
