<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Content\Domain\Block;
use App\Core\Media\Application\MediaPublication;

/** One reference inventory for preflight and failed publications, including structured blocks. */
final readonly class PublicationImages
{
    public function __construct(private BlogBody $body, private PublicBlocks $publicBlocks, private BlockStore $blocks, private MediaPublication $media)
    {
    }

    /** @param list<PostTranslation> $translations
     * @param list<Block>|null $blocks
     *
     * @return array<string, list<array<string, string>>> */
    public function uses(Post $post, array $translations, ?array $blocks = null): array
    {
        $uses = [];

        if (null !== $post->teaserMediaId) {
            $uses[strtolower($post->teaserMediaId)][] = ['place' => 'teaser'];
        }
        $blocks ??= $this->blocks->find($post->id);

        foreach ($translations as $t) {
            foreach ($this->body->imageIds($t->bodyMarkdown) as $id) {
                $uses[$id][] = ['place' => 'text', 'locale' => $t->locale];
            }

            foreach ($this->publicBlocks->mediaIdsOf($blocks, $t->locale) as $id) {
                $uses[strtolower($id)][] = ['place' => 'block', 'locale' => $t->locale];
            }
        }
        ksort($uses);

        return $uses;
    }

    /** @param list<PostTranslation> $translations
     * @param list<Block>|null $blocks
     *
     * @return array{references: list<array<string, mixed>>, truncated: bool} */
    public function references(Post $post, array $translations, ?array $blocks = null): array
    {
        return $this->describe($this->uses($post, $translations, $blocks));
    }

    /** @param array<string, list<array<string, string>>> $uses
     * @return array{references: list<array<string, mixed>>, truncated: bool} */
    public function describe(array $uses): array
    {
        ksort($uses);
        $references = [];
        $inventory = $this->media->inspectMany(array_keys($uses));

        foreach ($uses as $id => $usedIn) {
            $item = $inventory[$id];

            if ('released' === $item['state']) {
                continue;
            }

            if (200 === count($references)) {
                return ['references' => $references, 'truncated' => true];
            }
            $references[] = ['id' => $id, 'version' => $item['version'], 'state' => $item['state'], 'usedIn' => array_values(array_unique($usedIn, SORT_REGULAR)), 'asset' => $item['asset']];
        }

        return ['references' => $references, 'truncated' => false];
    }
}
