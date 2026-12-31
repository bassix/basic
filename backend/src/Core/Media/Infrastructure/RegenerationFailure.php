<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

final class RegenerationFailure extends \RuntimeException
{
    public function __construct(public readonly string $diagnostic)
    {
        parent::__construct('Image regeneration failed.');
    }
}
