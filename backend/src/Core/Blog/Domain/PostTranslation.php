<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

class PostTranslation
{
    public readonly string $title;
    public readonly ?string $seoTitle;

    /** Derived for identical Unicode case folding on all three supported database engines; never a public field. */
    public readonly string $searchText;

    public function __construct(
        public readonly string $id,
        public readonly string $postId,
        public readonly string $locale,
        string $title,
        public readonly string $slug,
        public readonly string $excerpt,
        public readonly string $bodyMarkdown,
        ?string $seoTitle = null,
        public readonly ?string $metaDescription = null,
        public readonly bool $noindex = false,
        public readonly bool $nofollow = false,
        bool $bodyOptional = false,
        public readonly ?string $teaserCaption = null,
    ) {
        BlogContent::uuid($id);
        BlogContent::uuid($postId);
        BlogContent::translation($locale, $slug);
        $this->title = BlogContent::displayText($title, 200);
        BlogContent::text($excerpt, 300, false);

        // A page made of blocks has no Markdown body (R-32-06): only then may it be empty.
        if ((!$bodyOptional && '' === trim($bodyMarkdown)) || \strlen($bodyMarkdown) > 262144 || !mb_check_encoding($bodyMarkdown, 'UTF-8')) {
            throw new \InvalidArgumentException('Invalid Markdown body.');
        }

        $this->seoTitle = null === $seoTitle ? null : BlogContent::displayText($seoTitle, 200, false);

        if (null !== $metaDescription) {
            BlogContent::text($metaDescription, 160, false);
        }

        if (null !== $teaserCaption) {
            BlogContent::text($teaserCaption, 2000, false);
        }
        $this->searchText = mb_strtolower($this->title . "\n" . $slug, 'UTF-8');
    }

    /** @return array{title: string, description: string, noindex: bool, nofollow: bool} */
    public function seo(): array
    {
        return ['title' => null === $this->seoTitle || '' === trim($this->seoTitle) ? $this->title : $this->seoTitle, 'description' => null === $this->metaDescription || '' === trim($this->metaDescription) ? $this->excerpt : $this->metaDescription, 'noindex' => $this->noindex, 'nofollow' => $this->nofollow];
    }
}
