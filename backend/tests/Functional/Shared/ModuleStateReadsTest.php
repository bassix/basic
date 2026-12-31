<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Shared\Infrastructure\Persistence\DoctrineModuleStates;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\StarterModules;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * Every public read asks the gate; a module a build-out adds (the fixture of ProbeKernel) must not add a query (#1965).
 *
 * @phpstan-import-type ModuleDefinition from ModuleManifest
 */
#[Group('content-v4')]
final class ModuleStateReadsTest extends KernelTestCase
{
    public function testAnAdditionalModuleAddsNoStateRead(): void
    {
        $installed = StarterModules::effective();
        $fixture = \dirname(__DIR__, 2) . '/Fixtures/modules-project.yaml';
        $withOneMore = StarterModules::effective($fixture);
        self::assertCount(\count($installed) + 1, $withOneMore);

        self::assertSame([1, 1], [$this->stateReads($installed), $this->stateReads($withOneMore)]);
    }

    /** @param array<array-key, mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    /** @param array<string, ModuleDefinition> $definitions */
    private function stateReads(array $definitions): int
    {
        $kernel = self::bootKernel();
        self::assertInstanceOf(ContentV4Kernel::class, $kernel);
        $container = self::getContainer();
        $states = new DoctrineModuleStates($container->get(Connection::class), $container->get(Clock::class));
        $gate = new ModuleGate($definitions, $states, new NullLogger());
        $counter = $kernel->queryCounter();
        $counter->queries = 0;

        $gate->all();
        $gate->isActive('customers');
        $gate->activeIds();
        $gate->allowsPath('/api/site');
        $gate->filterActions(['me.read']);

        return $counter->queries;
    }
}
