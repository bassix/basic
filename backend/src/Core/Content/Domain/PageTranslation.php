<?php

declare(strict_types=1);

namespace App\Core\Content\Domain;

use App\Core\Shared\Domain\ComposedText;

final readonly class PageTranslation
{
    public string $title;
    public string $seoTitle;

    public function __construct(
        public string $locale,
        string $title,
        public string $slug,
        public bool $slugAutomatic = true,
        public string $excerpt = '',
        string $seoTitle = '',
        public string $metaDescription = '',
        public bool $noindex = false,
        public bool $nofollow = false,
        public string $eyebrow = '',
        public string $teaserCaption = '',
    ) {
        $this->title = ComposedText::of($title);
        $this->seoTitle = ComposedText::of($seoTitle);

        if (mb_strlen($teaserCaption) > 2000) {
            throw new \InvalidArgumentException('A lead picture caption must not exceed 2000 characters.');
        }

        if (mb_strlen($eyebrow) > 200) {
            throw new \InvalidArgumentException('A page eyebrow must not exceed 200 characters.');
        }

        if (!\in_array($locale, ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], true) || '' === trim($title) || max(mb_strlen($title), mb_strlen($this->title)) > 200 || \strlen($slug) > 160 || ('' !== $slug && 1 !== preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/D', $slug)) || mb_strlen($excerpt) > 300 || max(mb_strlen($seoTitle), mb_strlen($this->seoTitle)) > 200 || mb_strlen($metaDescription) > 160) {
            throw new \InvalidArgumentException('Invalid page translation.');
        }
    }

    public function searchText(): string
    {
        return mb_strtolower(mb_substr($this->title . ' ' . $this->excerpt, 0, 1024), 'UTF-8');
    }
}
