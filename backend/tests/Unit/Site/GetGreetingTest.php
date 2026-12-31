<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Shared\Application\RandomPicker;
use App\Core\Site\Application\GetGreeting;
use App\Core\Site\Application\GreetingNames;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class GetGreetingTest extends TestCase
{
    public function testRandomnessUsesTheInjectedPort(): void
    {
        $names = self::createStub(GreetingNames::class);
        $names->method('all')->willReturn(['Amira', 'Yuki']);
        $random = $this->createMock(RandomPicker::class);
        $random->expects(self::once())->method('pickIndex')->with(2)->willReturn(1);
        self::assertSame('Yuki', new GetGreeting($names, $random)());
    }

    public function testEmptyListDoesNotPickAnIndex(): void
    {
        $names = self::createStub(GreetingNames::class);
        $names->method('all')->willReturn([]);
        $random = $this->createMock(RandomPicker::class);
        $random->expects(self::never())->method('pickIndex');
        self::assertNull(new GetGreeting($names, $random)());
    }
}
