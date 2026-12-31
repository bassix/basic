<?php

declare(strict_types=1);

namespace App\Core\Content\Domain;

use App\Core\Shared\Domain\ComposedText;

final readonly class Content
{
    public string $name;

    /** @param list<Block> $blocks
     * @param list<string> $accessGroups */
    public function __construct(public string $id, string $name, public array $blocks, public int $version = 1, public string $type = 'section', public bool $trashed = false, public string $access = 'everyone', public array $accessGroups = [])
    {
        $this->name = ComposedText::of($name);

        if (1 !== preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/D', $id) || '' === trim($name) || max(mb_strlen($name), mb_strlen($this->name)) > 120 || 'section' !== $type || $version < 1 || [] === $blocks || !array_is_list($blocks) || \count($blocks) > 60 || \count(array_unique(array_column($blocks, 'id'))) !== \count($blocks)) {
            throw new \InvalidArgumentException('Invalid content.');
        }

        foreach (['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as $locale) {
            if (\strlen(json_encode(array_map(static fn (Block $block): array => $block->texts[$locale] ?? [], $blocks), \JSON_THROW_ON_ERROR)) > 262144) {
                throw new \InvalidArgumentException('Content language exceeds 256 KiB.');
            }
        }
    }
}
