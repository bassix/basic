<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Shared\Infrastructure\Persistence\DoctrineModuleStates;
use App\Tests\Support\FixedClock;
use Doctrine\DBAL\Connection;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** The time of the last switch (issue 2615): the usage statistics read it as the end of a pause. */
final class ModuleSwitchesTest extends KernelTestCase
{
    public function testOnlyARealSwitchMovesTheTime(): void
    {
        self::assertNull($this->states('2031-01-01')->lastSwitch('statistics'), 'No choice was ever stored.');

        $this->states('2031-01-01')->save('statistics', true);
        self::assertSame(DoctrineModuleStates::NEVER_SWITCHED, $this->lastSwitch(), 'The default is on already.');
        self::assertTrue($this->states('2031-01-01')->active('statistics'), 'The choice survives a later change of the default.');

        $this->states('2031-01-02')->save('statistics', false);
        $this->states('2031-01-03')->save('statistics', true);
        self::assertSame('2031-01-03 09:00:00', $this->lastSwitch());

        $this->states('2031-01-04')->save('statistics', true);
        self::assertSame('2031-01-03 09:00:00', $this->lastSwitch(), 'The same state again is no switch.');
    }

    public function testAFirstChoiceAgainstTheDefaultIsASwitch(): void
    {
        $this->states('2031-01-02', default: false)->save('statistics', true);

        self::assertSame('2031-01-02 09:00:00', $this->lastSwitch());
    }

    private function lastSwitch(): ?string
    {
        return $this->states('2031-01-09')->lastSwitch('statistics')?->format('Y-m-d H:i:s');
    }

    private function states(string $day, bool $default = true): DoctrineModuleStates
    {
        return new DoctrineModuleStates(self::getContainer()->get(Connection::class), new FixedClock($day . ' 09:00:00'), ['statistics' => ['default' => $default]]);
    }
}
