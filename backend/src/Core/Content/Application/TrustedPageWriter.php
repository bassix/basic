<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

use App\Core\Content\Domain\PageTranslation;

/** Console loaders only. No HTTP operation or editor input selects this authority. */
interface TrustedPageWriter
{
    /** Insert a missing set translation without publishing it or replacing an existing row. */
    public function addTranslation(string $pageId, PageTranslation $translation): void;

    public function language(string $pageId, string $locale, string $state = 'published', ?\DateTimeImmutable $at = null): void;

    /** @param list<string> $categories
     * @param list<string> $tags */
    public function terms(string $pageId, array $categories, array $tags): void;

    /** Console overwrite of records identified by the loader's ownership receipts. */
    public function remove(string $pageId): void;
    public function removeContent(string $contentId): void;
}
