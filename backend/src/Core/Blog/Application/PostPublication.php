<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;

/** The caller holds the page and media leases. The callback fences and writes the content. */
interface PostPublication
{
    /** @param list<PostTranslation> $translations */
    public function run(Post $post, array $translations, ?string $listingId, callable $work, bool $delete = false): void;
}
