<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

interface MediaReplacement
{
    /** Validated media upload; caller authorizes media.update on the target under the writer lock.
     * @return array<string, mixed> */
    public function replace(string $id, int $version, string $path, string $extension, string $operation): array;
}
