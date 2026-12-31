<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

use Symfony\Component\DependencyInjection\Attribute\Exclude;

/**
 * A resolved, authorized representation; never serialized into an API response. `address` is the current public
 * address of exactly these bytes, known only after the release check, so an old or wrong name can redirect to it without
 * revealing it earlier; null on the staff routes.
 */
#[Exclude]
final readonly class MediaFile
{
    public function __construct(public string $path, public string $mime, public string $checksum, public int $revision = 0, public ?string $filename = null, public ?string $address = null)
    {
    }
}
