<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

use App\Core\Content\Domain\Block;

/**
 * An immutable copy of one language of a content row (R-32-31): its blocks (the shared values and the values of this
 * language only), title, slug, teaser, Markdown body and SEO fields. `kind` is `draft` or `published`. The `digest`
 * covers the payload, not the id or the time, so two snapshots with the same text compare equal ("unpublished changes").
 */
final readonly class Snapshot
{
    /** @param list<array{id: string, type: string, version: int, shared: array<string, mixed>, translations: array<string, array<string, mixed>>, omittedIn: list<string>, visibleFrom?: ?string, visibleUntil?: ?string}> $blocks */
    public function __construct(
        public string $id,
        public string $contentId,
        public string $locale,
        public string $kind,
        public array $blocks,
        public string $title,
        public string $slug,
        public string $excerpt,
        public string $bodyMarkdown,
        public ?string $seoTitle,
        public ?string $metaDescription,
        public bool $noindex,
        public bool $nofollow,
        public ?string $teaserMediaId,
        public \DateTimeImmutable $createdAt,
        public ?string $createdBy,
        public string $digest,
        public ?string $teaserCaption = null,
    ) {
    }

    /** @param list<array{id: string, type: string, version: int, shared: array<string, mixed>, translations: array<string, array<string, mixed>>, omittedIn: list<string>, visibleFrom?: ?string, visibleUntil?: ?string}> $blocks */
    public static function digestOf(array $blocks, string $title, string $slug, string $excerpt, string $bodyMarkdown, ?string $seoTitle, ?string $metaDescription, bool $noindex, bool $nofollow, ?string $teaserMediaId, ?string $teaserCaption = null): string
    {
        // Unset periods must hash like snapshots captured before visibility periods existed.
        foreach ($blocks as &$block) {
            foreach (['visibleFrom', 'visibleUntil'] as $key) {
                if (null === ($block[$key] ?? null)) {
                    unset($block[$key]);
                }
            }
        }

        return hash('sha256', json_encode([$blocks, $title, $slug, $excerpt, $bodyMarkdown, $seoTitle, $metaDescription, $noindex, $nofollow, $teaserMediaId, ...(null === $teaserCaption || '' === $teaserCaption ? [] : [$teaserCaption])], \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE));
    }

    /** The same payload as a snapshot of another kind (publishing copies the draft). */
    public function as(string $kind, string $id, \DateTimeImmutable $at, ?string $by): self
    {
        return new self($id, $this->contentId, $this->locale, $kind, $this->blocks, $this->title, $this->slug, $this->excerpt, $this->bodyMarkdown, $this->seoTitle, $this->metaDescription, $this->noindex, $this->nofollow, $this->teaserMediaId, $at, $by, $this->digest, $this->teaserCaption);
    }

    /** The translation row as the public reads see it. */
    public function translation(): PostTranslation
    {
        return new PostTranslation($this->id, $this->contentId, $this->locale, $this->title, $this->slug, $this->excerpt, $this->bodyMarkdown, $this->seoTitle, $this->metaDescription, $this->noindex, $this->nofollow, true, $this->teaserCaption);
    }

    /** @return list<Block> */
    public function blockObjects(): array
    {
        return array_map(static fn (array $block): Block => new Block($block['id'], $block['type'], $block['version'], $block['shared'], $block['translations'], $block['omittedIn'], null === ($block['visibleFrom'] ?? null) ? null : new \DateTimeImmutable($block['visibleFrom']), null === ($block['visibleUntil'] ?? null) ? null : new \DateTimeImmutable($block['visibleUntil'])), $this->blocks);
    }
}
