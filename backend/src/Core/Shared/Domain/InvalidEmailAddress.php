<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

final class InvalidEmailAddress extends \InvalidArgumentException
{
}

// The name of this exception until #2506, kept for build-outs until v4.0; declared here for the reason EmailAddress gives.
class_alias(InvalidEmailAddress::class, 'App\\Core\\Identity\\Domain\\InvalidEmailAddress');
