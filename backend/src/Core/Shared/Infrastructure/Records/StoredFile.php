<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Records;

use App\Core\Shared\Application\Records\RecordFiles;
use App\Core\Shared\Application\StoragePath;

/** Path of a private file below its store. Neither an unexpected name nor a link leads out of the store, and the store is no link itself. */
final readonly class StoredFile
{
    private function __construct(public string $path, public bool $linked)
    {
    }

    /** @return self|null null: the store has no files with such a name */
    public static function of(RecordFiles $store, string $name): ?self
    {
        if (1 !== preg_match($store->pattern(), $name)) {
            return null;
        }
        $path = $store->root() . '/' . $name;

        return new self($path, 'link' === StoragePath::kind($path));
    }

    public function exists(): bool
    {
        return !$this->linked && 'file' === StoragePath::kind($this->path);
    }
}
