<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Media\Application\MediaProcessed;

/** Stand in for a project module on the ordinary worker. */
final class GallerySubscriber
{
    /** @var list<MediaProcessed> */
    public array $received = [];

    public function __invoke(MediaProcessed $result): void
    {
        $this->received[] = $result;
    }
}
