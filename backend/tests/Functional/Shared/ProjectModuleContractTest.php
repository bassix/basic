<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\ProjectModuleReach;
use App\Tests\Support\StaffAccounts;
use Monolog\Handler\TestHandler;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\HttpKernel\KernelInterface;

/** R-42-13: a module of a build-out (the fixture of ProbeKernel) obeys the module contract like a starter module. */
#[Group('critical')]
final class ProjectModuleContractTest extends ApiTestCase
{
    use ProjectModuleReach;
    use StaffAccounts;

    private const string SWITCH = '/api/admin/modules/' . ProbeKernel::PROJECT_MODULE;

    private const array OWN_ORIGIN = ['Origin' => 'http://localhost'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testItIsListedAndOffUntilAnAdministratorSwitchesItOn(): void
    {
        $admin = $this->client(Profile::Admin);
        $listed = array_column($admin->request('GET', '/api/admin/modules')->toArray(), null, 'id')[ProbeKernel::PROJECT_MODULE];
        $expected = ['id' => ProbeKernel::PROJECT_MODULE, 'core' => false, 'available' => true, 'active' => false, 'default' => false, 'origin' => 'project', 'kind' => 'optional', 'requires' => [], 'usedBy' => []];
        self::assertSame($expected, $listed);
        self::assertSame(404, $admin->request('GET', ProbeKernel::ROUTE_PROJECT_MODULE)->getStatusCode());
        $me = $admin->request('GET', '/api/me')->toArray();
        self::assertNotContains(ProbeKernel::PROJECT_MODULE, $me['modules']);
        self::assertNotContains(ProbeKernel::PROJECT_ACTION, $me['permissions']);

        $switched = $admin->request('PUT', self::SWITCH, ['json' => ['active' => true, 'confirmed' => true], 'headers' => self::OWN_ORIGIN]);

        $changes = $this->loggedChanges();
        self::assertSame(200, $switched->getStatusCode());
        self::assertSame([['module' => ProbeKernel::PROJECT_MODULE, 'active' => true]], $changes);
        self::assertSame(['mutated' => false], $admin->request('GET', ProbeKernel::ROUTE_PROJECT_MODULE)->toArray());
        $me = $admin->request('GET', '/api/me')->toArray();
        self::assertContains(ProbeKernel::PROJECT_MODULE, $me['modules']);
        self::assertContains(ProbeKernel::PROJECT_ACTION, $me['permissions']);
    }

    public function testWhileOffItAnswersLikeAnUnknownAddressBeforeAuthentication(): void
    {
        $anonymous = $this->client(null);
        $unknown = $anonymous->request('GET', '/api/admin/project/unknown');

        $off = $anonymous->request('GET', ProbeKernel::ROUTE_PROJECT_MODULE);

        self::assertSame([404, $unknown->getContent(false)], [$off->getStatusCode(), $off->getContent(false)]);
    }

    public function testWhileOffItKeepsNoOperationAndNoActionThatItHasWhileOn(): void
    {
        $anonymous = $this->client(null);
        $modules = ModuleManifest::load(\dirname(__DIR__, 3) . '/config/modules.yaml', \dirname(__DIR__, 2) . '/Fixtures/modules-project.yaml');
        $states = self::getContainer()->get(ModuleStates::class);
        $states->save(ProbeKernel::PROJECT_MODULE, true);
        $whileOn = $this->reachable($anonymous, $modules);

        $states->save(ProbeKernel::PROJECT_MODULE, false);

        $operation = 'GET ' . ProbeKernel::ROUTE_PROJECT_MODULE;
        $actions = [Profile::Admin->value . ' ' . ProbeKernel::PROJECT_ACTION, Profile::Editorial->value . ' ' . ProbeKernel::PROJECT_ACTION];
        self::assertSame([[$operation, ...$actions], []], [$whileOn, $this->reachable($anonymous, $modules)]);
    }

    #[TestWith([null, 401])]
    #[TestWith([Profile::Contact, 403])]
    #[TestWith([Profile::Editorial, 200])]
    #[TestWith([Profile::Admin, 200])]
    public function testOnlyAHolderOfItsActionReachesAnActiveModule(?Profile $profile, int $status): void
    {
        $client = $this->client($profile);
        self::getContainer()->get(ModuleStates::class)->save(ProbeKernel::PROJECT_MODULE, true);

        self::assertSame($status, $client->request('GET', ProbeKernel::ROUTE_PROJECT_MODULE)->getStatusCode());
    }

    /** @param array<string, string> $headers */
    #[TestWith([null, self::OWN_ORIGIN, 401])]
    #[TestWith([Profile::Editorial, self::OWN_ORIGIN, 403])]
    #[TestWith([Profile::Admin, ['Origin' => 'https://evil.example'], 403])]
    public function testARefusedSwitchStoresNothingAndLogsNothing(?Profile $profile, array $headers, int $status): void
    {
        $client = $this->client($profile);

        $refused = $client->request('PUT', self::SWITCH, ['json' => ['active' => true, 'confirmed' => true], 'headers' => $headers]);

        $changes = $this->loggedChanges();
        self::assertSame($status, $refused->getStatusCode());
        self::assertSame([], $changes);
        self::assertNull(self::getContainer()->get(ModuleStates::class)->active(ProbeKernel::PROJECT_MODULE));
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', false);
    }

    /**
     * The client resets the log handler with its next request, so a test reads it right after the one it observes.
     *
     * @return list<array{module: mixed, active: mixed}>
     */
    private function loggedChanges(): array
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $changes = array_filter($handler->getRecords(), static fn (LogRecord $record): bool => 'module_state_changed' === ($record->context['event'] ?? null));

        return array_values(array_map(
            static fn (LogRecord $record): array => ['module' => $record->context['module'] ?? null, 'active' => $record->context['active'] ?? null],
            $changes,
        ));
    }

    private function client(?Profile $profile): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        if ($profile instanceof Profile) {
            self::signInAs($client, self::staff(uniqid('project-module-', true) . '@example.org', profiles: [$profile]));
        }

        return $client;
    }
}
