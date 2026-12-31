<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

/** Public allowlist: no editor names, working fields, access settings or raw Markdown. */
final readonly class PublishedPage implements \JsonSerializable
{
    /** @param array<string, mixed> $seo
     * @param list<array{name: string, path: string}> $breadcrumbs
     * @param list<PublishedContent> $contents
     * @param list<array{name:string,href:string}> $breadcrumb
     * @param list<array<string, mixed>> $categories
     * @param list<array<string, mixed>> $topics
     * @param list<array<string, mixed>> $tags
     * @param array<string, mixed>|null $teaserMedia
     * @param list<array<string, mixed>> $children
     * @param array{alternates:list<array{locale:string,path:string}>}|null $tag */
    public function __construct(
        public string $id,
        public string $type,
        public string $locale,
        public string $path,
        public string $href,
        public string $title,
        public string $excerpt,
        public array $seo,
        public array $breadcrumbs,
        public array $contents,
        public ?array $teaserMedia = null,
        public ?string $publishedAt = null,
        public array $tags = [],
        public array $children = [],
        public ?string $mode = null,
        public ?string $depth = null,
        public ?string $redirectTo = null,
        public ?int $total = null,
        public ?int $page = null,
        public ?int $pages = null,
        public array $categories = [],
        public array $topics = [],
        public ?string $listingPath = null,
        public ?array $tag = null,
        public string $eyebrow = '',
        public array $breadcrumb = [],
        public string $teaserCaption = '',
    ) {
    }

    /** @return array<string, mixed> */
    public function jsonSerialize(): array
    {
        $fields = get_object_vars($this);

        if ('post' !== $this->type) {
            unset($fields['breadcrumb']);
        }

        if ('' === $this->teaserCaption) {
            unset($fields['teaserCaption']);
        }

        if ('' === $this->eyebrow) {
            unset($fields['eyebrow']);
        }

        if ('group' !== $this->type) {
            foreach (['mode', 'depth'] as $key) {
                unset($fields[$key]);
            }
        }

        if ('group' !== $this->type && null === $this->redirectTo) {
            unset($fields['redirectTo']);
        }

        if (!in_array($this->type, ['group', 'listing'], true)) {
            foreach (['total', 'page', 'pages'] as $key) {
                unset($fields[$key]);
            }
        }

        return $fields;
    }
}
