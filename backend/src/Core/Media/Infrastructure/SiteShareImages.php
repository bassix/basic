<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\MediaKeys;
use App\Core\Media\Application\MediaReferences;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Site\Application\ShareImages;

final readonly class SiteShareImages implements ShareImages
{
    public function __construct(private MediaKeys $keys, private MediaReferences $references, private MediaWriteLock $lock)
    {
    }

    public function declared(string $key): bool
    {
        return $this->keys->declares($key);
    }

    public function usable(string $key, string $locale): bool
    {
        if (!$this->declared($key)) {
            return false;
        }

        return array_any($this->references->publicImageByKey($key, $locale)['variants'] ?? [], static fn (array $variant): bool => $variant['width'] >= 1200 && $variant['height'] >= 630);
    }

    public function locked(callable $write): mixed
    {
        return $this->lock->run($write);
    }
}
