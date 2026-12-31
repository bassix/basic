<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

final readonly class AttachmentFile
{
    public function __construct(public string $path, public string $name, public string $mime)
    {
    }
}
