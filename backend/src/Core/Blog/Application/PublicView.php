<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\Snapshot;

/** One public language of a content row: the translation as visitors see it, the snapshot it comes from (null on the legacy model, where the live row is public) and the teaser image of that version. */
final readonly class PublicView
{
    public function __construct(public PostTranslation $translation, public ?Snapshot $snapshot, public ?string $teaserMediaId, public ?\DateTimeImmutable $updatedAt)
    {
    }
}
