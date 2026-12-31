<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

interface MediaRelease
{
    /**
     * `version` and `released`; a release may carry `publicName`, the name its sender was shown. A medium that has no
     * name takes it. Without it the medium stays unnamed and is public under its plain address (#2596).
     *
     * @param array<string, mixed> $input
     *
     * @return array<string, mixed>
     */
    public function change(string $id, array $input, string $actor): array;
}
