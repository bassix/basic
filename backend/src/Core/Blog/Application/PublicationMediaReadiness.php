<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Content\Domain\Block;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

/** Called under MediaWriteLock before any Blog persistence; Media owns public availability. */
final readonly class PublicationMediaReadiness
{
    public function __construct(private BlogBody $body, private MediaReferences $media, private ?PublicationImages $images = null)
    {
    }

    /** @param list<PostTranslation> $translations
     * @param list<Block>|null $blocks
     * @param list<string> $planned
     * @param list<array<string, mixed>>|null $references */
    public function assertReady(Post $post, array $translations, ?array $blocks = null, array $planned = [], ?array $references = null): void
    {
        if ('published' !== $post->status) {
            return;
        }
        $violations = [];

        if (null !== $post->teaserMediaId && !in_array(strtolower($post->teaserMediaId), $planned, true) && null === $this->media->publicImage($post->teaserMediaId, $translations[0]->locale ?? 'en')) {
            $violations[] = ['field' => 'teaserMediaId.' . strtolower($post->teaserMediaId), 'code' => 'invalid'];
        }

        foreach ($translations as $translation) {
            foreach (array_chunk($this->body->imageIds($translation->bodyMarkdown), 200) as $ids) {
                $available = $this->media->publicImages($ids, $translation->locale);

                foreach ($ids as $id) {
                    if (!isset($available[$id]) && !in_array($id, $planned, true)) {
                        $violations[] = ['field' => 'bodyMarkdown.' . $translation->locale . '.' . $id, 'code' => 'invalid'];

                        if (50 === \count($violations)) {
                            $this->refuse($post, $translations, $blocks, $violations, $references);
                        }
                    }
                }
            }
        }

        foreach ($this->images?->uses($post, $translations, $blocks) ?? [] as $id => $uses) {
            foreach ($uses as $use) {
                if ('block' === $use['place'] && !in_array($id, $planned, true) && null === $this->media->publicImage($id, $use['locale'])) {
                    $violations[] = ['field' => 'blocks.' . $use['locale'] . '.' . $id, 'code' => 'invalid'];
                }
            }
        }

        if ([] !== $violations) {
            $this->refuse($post, $translations, $blocks, $violations, $references);
        }
    }

    /** @param list<PostTranslation> $translations
     * @param list<Block>|null $blocks
     * @param list<array<string, string>> $violations
     * @param list<array<string, mixed>>|null $references */
    private function refuse(Post $post, array $translations, ?array $blocks, array $violations, ?array $references): never
    {
        throw new Rejected(Rejection::Validation, violations: array_slice($violations, 0, 50), members: ['references' => $references ?? $this->images?->references($post, $translations, $blocks)['references'] ?? []]);
    }
}
