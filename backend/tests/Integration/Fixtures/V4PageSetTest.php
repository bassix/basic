<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Tests\Support\V4SetContract;
use PHPUnit\Framework\Attributes\Group;

#[Group('content-v4')]
#[Group('critical')]
final class V4PageSetTest extends ApiTestCase
{
    use V4SetContract;
}
