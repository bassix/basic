<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

interface MediaDelivery
{
    public function preview(string $id, string $profile, int $width, bool $public): MediaFile;

    /** The bytes of a released document; any other asset, an unreleased or a revoked document is a 404. */
    public function publicDocument(string $id, string $profile): MediaFile;

    public function original(string $id): MediaFile;
}
