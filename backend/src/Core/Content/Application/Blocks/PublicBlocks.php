<?php

declare(strict_types=1);

namespace App\Core\Content\Application\Blocks;

use App\Core\Content\Domain\Block;
use App\Core\Content\Domain\BlockEmbed;
use App\Core\Content\Domain\BlockField;
use App\Core\Content\Domain\BlockFieldKind;
use App\Core\Content\Domain\BlockLink;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Domain\ContentContacts;
use App\Core\Shared\Domain\MediaLink;
use App\Core\Site\Application\PageTargets;
use App\Core\Site\Application\ReferencedPageTargets;

/**
 * The public projection of the blocks of a content row in one language (R-32-50): a positive allowlist. A block
 * exposes exactly the fields its type declares, nothing of the stored row (no provenance, omit flags or raw Markdown).
 * Markdown becomes sanitised `{html}` through the blog's body pipeline (R-95-71), a link that is not `/path` or
 * `https://` is dropped again here (defence in depth), media resolve to public renditions or null. A block of an
 * unknown type or a newer schema, one omitted in this language and one that lacks a required value here renders nothing.
 */
final readonly class PublicBlocks
{
    public function __construct(private BlockCatalog $catalog, private BlockStore $store, private BlockMarkdown $markdown, private MediaReferences $media, private Clock $clock, private ?BlockVisibility $model = null, private ?PageTargets $pages = null, private string $pageModel = 'v3')
    {
    }

    /** @return list<array{id: string, type: string, variant?: string, fields: array<string, mixed>}> */
    public function forContent(string $contentId, string $locale): array
    {
        // The old body stays authoritative for blocks the upgrade has staged and not committed; blocks that exist without it are public as before.
        if ($this->model instanceof BlockVisibility && $this->model->hidesBlocks($contentId)) {
            return [];
        }

        return $this->project($this->store->find($contentId), $locale);
    }

    /**
     * The library IDs of the images that the blocks of a content row show in one language: the evidence of the release
     * inventory (an image used only in a block is public use too). A block counts when it is of a known type and
     * version, not omitted in the language and has every required value except its media (an image that is not yet
     * released is exactly what the inventory is asked about).
     *
     * @return list<string>
     */
    public function mediaIds(string $contentId, string $locale): array
    {
        if ($this->model instanceof BlockVisibility && $this->model->hidesBlocks($contentId)) {
            return [];
        }

        return $this->mediaIdsOf($this->store->find($contentId), $locale);
    }

    /** The same for the blocks of a published snapshot.
     * @param list<Block> $blocks
     *
     * @return list<string> */
    public function mediaIdsOf(array $blocks, string $locale): array
    {
        $ids = [];

        foreach ($blocks as $block) {
            $type = $this->catalog->get($block->type);

            if (!$type instanceof BlockType || $block->version > $type->version() || \in_array($locale, $block->omittedIn, true)) {
                continue;
            }
            $data = $block->version < $type->version() ? $type->upgrade($block->version, ['shared' => $block->shared, 'translations' => $block->texts]) : ['shared' => $block->shared, 'translations' => $block->texts];
            $own = $data['translations'][$locale] ?? [];
            $found = [];

            foreach ($type->fields() as $field) {
                $raw = $this->raw($field, $data, $own);

                if (BlockFieldKind::Media === $field->kind && \is_string($raw)) {
                    $found[] = $raw;
                } elseif (BlockFieldKind::Markdown === $field->kind && \is_string($raw) && '' !== $raw) {
                    array_push($found, ...$this->markdown->imageIds($raw));
                } elseif (BlockFieldKind::Items === $field->kind && \is_array($raw)) {
                    foreach ($raw as $item) {
                        foreach (\is_array($item) ? $field->items : [] as $sub) {
                            $value = $item[$sub->name] ?? null;

                            if (BlockFieldKind::Media === $sub->kind && \is_string($value)) {
                                $found[] = $value;
                            } elseif (BlockFieldKind::Markdown === $sub->kind && \is_string($value)) {
                                array_push($found, ...$this->markdown->imageIds($value));
                            }
                        }
                    }
                } elseif ($field->required && !\in_array($field->kind, [BlockFieldKind::Media, BlockFieldKind::Choice], true) && (null === $raw || '' === $raw)) {
                    continue 2;
                }
            }
            array_push($ids, ...$found);
        }

        return array_values(array_unique($ids));
    }

    /** @param list<Block> $blocks
     * @return list<array{id: string, type: string, variant?: string, fields: array<string, mixed>}> */
    public function project(array $blocks, string $locale, bool $preview = false): array
    {
        $images = $this->media->publicImages($this->mediaIdsOf($blocks, $locale), $locale);
        $image = static fn (string $id): ?array => $images[strtolower($id)] ?? null;

        return $this->projectResolved($blocks, $locale, $preview, $image, $this->documents($blocks, $locale), $this->referencedPages($blocks, $locale));
    }

    /** @param array<string, list<Block>> $groups
     * @return array<string, list<array{id: string, type: string, variant?: string, fields: array<string, mixed>}>> */
    public function projectGroups(array $groups, string $locale): array
    {
        $images = $this->media->publicImages($this->mediaIdsOf(array_merge(...array_values($groups)), $locale), $locale);
        $image = static fn (string $id): ?array => $images[strtolower($id)] ?? null;

        $documents = $this->documents(array_merge(...array_values($groups)), $locale);
        $pages = $this->referencedPages(array_merge(...array_values($groups)), $locale);

        return array_map(fn (array $blocks): array => $this->projectResolved($blocks, $locale, false, $image, $documents, $pages), $groups);
    }

    /** The rendering schema's completeness, before Media release. Valid shared image/gallery data counts;
     * missing or whitespace-only required translated values do not.
     *
     * @param list<Block> $blocks */
    public function hasContent(array $blocks, string $locale): bool
    {
        foreach ($blocks as $block) {
            $type = $this->catalog->get($block->type);

            if (!$type instanceof BlockType || $block->version > $type->version() || in_array($locale, $block->omittedIn, true)) {
                continue;
            }
            $data = $block->version < $type->version() ? $type->upgrade($block->version, ['shared' => $block->shared, 'translations' => $block->texts]) : ['shared' => $block->shared, 'translations' => $block->texts];
            $own = $data['translations'][$locale] ?? [];

            foreach ($type->fields() as $field) {
                if ($field->required && !$this->present($field, $this->raw($field, $data, $own))) {
                    continue 2;
                }
            }

            return true;
        }

        return false;
    }

    /** @param list<Block> $blocks
     * @return array<string,string> */
    private function documents(array $blocks, string $locale): array
    {
        $ids = [];

        foreach ($blocks as $block) {
            $values = [$block->shared, $block->texts[$locale] ?? []];
            array_walk_recursive($values, static function (mixed $value) use (&$ids): void {
                if (is_string($value) && null !== ($id = MediaLink::fieldId($value))) {
                    $ids[$id] = true;
                }
            });
        }

        return [] === $ids ? [] : $this->media->publicDocuments(array_keys($ids));
    }

    private function present(BlockField $field, mixed $value): bool
    {
        if (BlockFieldKind::Items === $field->kind) {
            if (!is_array($value)) {
                return false;
            }$kept = 0;

            foreach ($value as $record) {
                if (!is_array($record)) {
                    continue;
                }

                foreach ($field->items as $sub) {
                    if ($sub->required && !$this->present($sub, $record[$sub->name] ?? null)) {
                        continue 2;
                    }
                }++$kept;
            }

            return $kept >= $field->min;
        }

        if (!is_string($value) || '' === trim($value)) {
            return false;
        }

        return match ($field->kind) {
            BlockFieldKind::Link => BlockLink::valid($value),BlockFieldKind::Embed => BlockEmbed::valid($value),default => true
        };
    }

    /** @param list<Block> $blocks
     * @return array<string,array{href:string,title:string}>|null */
    private function referencedPages(array $blocks, string $locale): ?array
    {
        if (!$this->pages instanceof ReferencedPageTargets) {
            return null;
        }
        $ids = [];

        foreach ($blocks as $block) {
            $type = $this->catalog->get($block->type);

            if (!$type instanceof BlockType || $block->version > $type->version() || in_array($locale, $block->omittedIn, true)) {
                continue;
            }
            $data = $block->version < $type->version() ? $type->upgrade($block->version, ['shared' => $block->shared, 'translations' => $block->texts]) : ['shared' => $block->shared, 'translations' => $block->texts];
            $own = $data['translations'][$locale] ?? [];

            foreach ($type->fields() as $field) {
                $raw = $this->raw($field, $data, $own);

                if (BlockFieldKind::Page === $field->kind && is_string($raw)) {
                    $ids[] = $raw;
                } elseif (BlockFieldKind::Items === $field->kind && is_array($raw)) {
                    foreach ($raw as $item) {
                        foreach (is_array($item) ? $field->items : [] as $sub) {
                            if (BlockFieldKind::Page === $sub->kind && is_string($item[$sub->name] ?? null)) {
                                $ids[] = $item[$sub->name];
                            }
                        }
                    }
                }
            }
        }

        return $this->pages->publicForIds($locale, array_values(array_unique($ids)));
    }

    /** @param list<Block> $blocks
     * @param array<string,array{href:string,title:string}>|null                                                               $resolvedPages
     * @param array<string,string>                                                                                             $documents
     * @param \Closure(string): ?array{variants: list<array{url: string, width: int, height: int, mime: string}>, alt: string} $image
     *
     * @return list<array{id: string, type: string, variant?: string, fields: array<string, mixed>}> */
    private function projectResolved(array $blocks, string $locale, bool $preview, \Closure $image, array $documents, ?array $resolvedPages = null): array
    {
        $result = [];
        $targets = $resolvedPages;
        // one projection of the public Pages per call, and only when a block has a `page` field
        $pages = function () use (&$targets, $locale): array {
            return $targets ??= $this->pages?->public($locale) ?? [];
        };

        $now = $this->clock->now();

        foreach ($blocks as $block) {
            if (!$preview && ($block->visibleFrom > $now || (null !== $block->visibleUntil && $block->visibleUntil <= $now))) {
                continue;
            }
            $type = $this->catalog->get($block->type);

            if (!$type instanceof BlockType || $block->version > $type->version() || \in_array($locale, $block->omittedIn, true)) {
                continue;
            }
            $data = $block->version < $type->version() ? $type->upgrade($block->version, ['shared' => $block->shared, 'translations' => $block->texts]) : ['shared' => $block->shared, 'translations' => $block->texts];
            $own = $data['translations'][$locale] ?? [];
            $out = [];
            $complete = true;
            $variant = null;

            foreach ($type->fields() as $field) {
                $raw = $this->raw($field, $data, $own);

                if ('v4' === $this->pageModel && $field->required && !$this->present($field, $raw)) {
                    $complete = false;

                    break;
                }
                $value = null === $raw ? null : $this->field($field, $raw, $locale, $pages, $image, $documents);

                if (null === $value && $field->required) {
                    $complete = false;

                    break;
                }

                if ('variant' === $field->name && BlockFieldKind::Choice === $field->kind) {
                    $variant = \is_string($value) ? $value : null;

                    continue;
                }
                $out[$field->name] = $value;
            }

            if ($complete) {
                $result[] = ['id' => $block->id, 'type' => $block->type, ...(null === $variant ? [] : ['variant' => $variant]), 'fields' => $out];
            }
        }

        return $result;
    }

    /** The stored value of a field for one language; a split list (images shared, texts per language) is joined by index.
     * @param array<array-key, mixed> $data
     * @param array<array-key, mixed> $own
     */
    private function raw(BlockField $field, array $data, array $own): mixed
    {
        if (!$field->isSplit()) {
            return $field->translated ? ($own[$field->name] ?? null) : ($data['shared'][$field->name] ?? null);
        }
        $records = $data['shared'][$field->name] ?? null;
        $texts = $own[$field->name] ?? [];

        if (!\is_array($records) || !\is_array($texts)) {
            return null;
        }

        return array_map(static fn (mixed $record, int $at): mixed => \is_array($record) ? [...$record, ...(\is_array($texts[$at] ?? null) ? $texts[$at] : [])] : $record, array_values($records), array_keys(array_values($records)));
    }

    /** @param \Closure(): array<string, array{href: string, title: string}> $pages
     * @param array<string,string> $documents
     * @param \Closure(string): ?array{variants: list<array{url: string, width: int, height: int, mime: string}>, alt: string} $image */
    private function field(BlockField $field, mixed $value, string $locale, \Closure $pages, \Closure $image, array $documents): mixed
    {
        // An empty address preserves the words even for a required button or list item.
        if (BlockFieldKind::Link === $field->kind && is_string($value) && null !== ($id = MediaLink::fieldId($value))) {
            return $field->external ? null : ($documents[$id] ?? '');
        }

        return match ($field->kind) {
            BlockFieldKind::Plain    => \is_string($value) && '' !== $value ? ContentContacts::omit($value) : null,
            BlockFieldKind::Choice   => \is_string($value) && '' !== $value ? $value : null,
            BlockFieldKind::Markdown => \is_string($value) && '' !== trim($value) ? ['html' => $this->markdown->toSafeHtml($value, $locale)] : null,
            BlockFieldKind::Link     => \is_string($value) && BlockLink::valid($value) ? $value : null,
            BlockFieldKind::Media    => \is_string($value) ? $image($value) : null,
            BlockFieldKind::Embed    => \is_string($value) && BlockEmbed::valid($value) ? $value : null,
            BlockFieldKind::Document => \is_string($value) ? $this->media->publicDocumentByKey($value, $locale) : null,
            BlockFieldKind::Page     => \is_string($value) ? ($pages()[$value] ?? null) : null,
            BlockFieldKind::Items    => \is_array($value) ? $this->items($field, array_values($value), $locale, $pages, $image, $documents) : null,
        };
    }

    /** A record whose required value is missing or withdrawn (an image that is no longer public) is left out; fewer
     * records than the field's minimum make the whole value absent, so a block that needs them is not public.
     *
     * @param list<mixed>                                                                                                      $records
     * @param \Closure(): array<string, array{href: string, title: string}>                                                    $pages
     * @param array<string,string>                                                                                             $documents
     * @param \Closure(string): ?array{variants: list<array{url: string, width: int, height: int, mime: string}>, alt: string} $image
     *
     * @return list<array<string, mixed>>|null */
    private function items(BlockField $field, array $records, string $locale, \Closure $pages, \Closure $image, array $documents): ?array
    {
        $kept = [];

        foreach ($records as $record) {
            $item = $this->item($field, \is_array($record) ? $record : [], $locale, $pages, $image, $documents);

            foreach ($field->items as $sub) {
                if ($sub->required && null === $item[$sub->name]) {
                    continue 2;
                }
            }
            $kept[] = $item;
        }

        return \count($kept) < $field->min ? null : $kept;
    }

    /** @param array<array-key, mixed> $item
     * @param \Closure(): array<string, array{href: string, title: string}>                                                    $pages
     * @param array<string,string>                                                                                             $documents
     * @param \Closure(string): ?array{variants: list<array{url: string, width: int, height: int, mime: string}>, alt: string} $image
     *
     * @return array<string, mixed> */
    private function item(BlockField $field, array $item, string $locale, \Closure $pages, \Closure $image, array $documents): array
    {
        $out = [];

        foreach ($field->items as $sub) {
            $raw = $item[$sub->name] ?? null;
            $out[$sub->name] = null === $raw ? null : $this->field($sub, $raw, $locale, $pages, $image, $documents);
        }

        return $out;
    }
}
