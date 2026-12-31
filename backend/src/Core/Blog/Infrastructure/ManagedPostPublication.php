<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure;

use App\Core\Blog\Application\CurrentActor;
use App\Core\Blog\Application\PostPublication;
use App\Core\Blog\Domain\Post;
use App\Core\Site\Application\PageContentLifecycle;

final readonly class ManagedPostPublication implements PostPublication
{
    public function __construct(private PageContentLifecycle $pages, private CurrentActor $actor)
    {
    }

    public function run(Post $post, array $translations, ?string $listingId, callable $work, bool $delete = false): void
    {
        if ('post' !== $post->kind) {
            $work();

            return;
        }
        $rows = [];

        foreach ($translations as $translation) {
            $rows[$translation->locale] = ['title' => $translation->title, 'slug' => $translation->slug];
        }
        $this->pages->placePost($post->id, $rows, $listingId, $this->actor->id(), $work, $delete);
    }
}
