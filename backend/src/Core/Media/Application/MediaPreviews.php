<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

/** Private projections used only behind the media.read action guard. */
interface MediaPreviews
{
    /** @param list<string> $ids
     * @return array<string, array{variants: list<array{url: string, width: int, height: int, mime: string}>, alt: string}> */
    public function previewImages(array $ids, string $locale): array;
}
