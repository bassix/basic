<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\SiteLanguages;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class SiteLanguagesTest extends TestCase
{
    public function testFirstFollowsTheConfiguredOrderAndCanBeAbsent(): void
    {
        self::assertSame('en', new SiteLanguages()->first());
        self::assertSame('pl', new SiteLanguages(['pl', 'de'])->first());
        self::assertNull(new SiteLanguages([])->first());
    }
}
