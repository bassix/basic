<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Tests\Support\V4SetContract;
use PHPUnit\Framework\Attributes\Group;

/** The five-language build-out shape shares the behavioral contract and one generated load. */
#[Group('content-v4')]
#[Group('critical')]
final class V4ProjectSetTest extends ApiTestCase
{
    use V4SetContract;

    protected function projectShape(): bool
    {
        return true;
    }
}
