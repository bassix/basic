<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Shared\Module\ModuleCollection;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StarterModules;
use Monolog\Handler\TestHandler;
use Monolog\Logger;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Psr\Log\NullLogger;

#[Group('critical')]
final class ModuleApiTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testOnlyAdministratorsCanReadOrWriteAndRefusalsStoreNothing(): void
    {
        foreach ([[null, 401], [Profile::Editorial, 403], [Profile::Contact, 403]] as [$profile, $status]) {
            $client = $this->client($profile);
            self::assertSame($status, $client->request('GET', '/api/admin/modules')->getStatusCode());
            self::assertSame($status, $client->request('PUT', '/api/admin/modules/newsletter', ['json' => ['active' => false, 'confirmed' => true], 'headers' => ['Origin' => 'http://localhost']])->getStatusCode());
            self::assertSame($status, $client->request('PUT', '/api/admin/modules/blog', ['json' => ['active' => false, 'confirmed' => true, 'cascade' => true], 'headers' => ['Origin' => 'http://localhost']])->getStatusCode());
        }
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM module_state'));
    }

    public function testCompiledProvidersMatchThePreBootRegistry(): void
    {
        $compiled = self::getContainer()->get(ModuleCollection::class)->all();
        $standalone = ModuleCollection::standalone()->all();

        self::assertSame(array_keys($standalone), array_keys($compiled));
        self::assertEquals($standalone, $compiled);
        self::assertEquals($compiled, ModuleRegistry::all());
    }

    public function testEveryModuleListsItsKindAndDirectDependencies(): void
    {
        $rows = $this->client(Profile::Admin)->request('GET', '/api/admin/modules')->toArray();
        $definitions = StarterModules::effective();
        // The customer area is not announced while this installation lacks it (StarterModule::$announced).
        self::assertSame(array_values(array_diff(array_keys($definitions), [ModuleRegistry::CUSTOMER_ACCOUNT])), array_column($rows, 'id'));
        $starter = ['customers' => [], 'newsletter' => ['email'], 'contact' => ['email'], 'comments' => ['blog'], 'blog' => ['pages']];

        foreach ($rows as $row) {
            self::assertSame($row['core'] ? 'platform' : 'optional', $row['kind']);
            self::assertSame('starter' === $row['origin'] ? ($starter[$row['id']] ?? []) : $definitions[$row['id']]['requires'], $row['requires']);
            self::assertSame(array_column(array_filter($rows, static fn (array $other): bool => \in_array($row['id'], $other['requires'], true)), 'id'), $row['usedBy']);
        }
    }

    #[TestWith(['newsletter', '/api/admin/newsletter/lists'])]
    #[TestWith(['contact', '/api/admin/contact-staff'])]
    #[TestWith(['blog', '/api/admin/blog/posts', 200])]
    public function testChangesPersistAndTheNextRequestObservesTheNewGate(string $module, string $path, int $offStatus = 404): void
    {
        $client = $this->client(Profile::Admin);
        $response = $client->request('GET', '/api/admin/modules');
        self::assertSame(200, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        self::assertSame(['id', 'core', 'available', 'active', 'default', 'origin', 'kind', 'requires', 'usedBy'], array_keys($response->toArray()[0]));
        $starter = array_filter($response->toArray(), static fn (array $row): bool => 'starter' === $row['origin']);
        self::assertCount(11, $starter, 'A build-out adds its own modules to the list.');
        // R-31-69: the customer area is being built. The list does not name it, also not as a user of Customers or
        // E-mail, and it cannot be switched on.
        self::assertNotContains('customer_account', array_column($response->toArray(), 'id'));
        self::assertNotContains('customer_account', array_merge(...array_column($response->toArray(), 'usedBy')));
        // The users of E-mail among the starter's modules; a build-out's own module that requires e-mail joins the list.
        self::assertSame(['contact', 'newsletter'], array_values(array_intersect(array_column($response->toArray(), null, 'id')['email']['usedBy'], array_column($starter, 'id'))));
        self::assertSame(404, $client->request('PUT', '/api/admin/modules/customer_account', ['json' => ['active' => true, 'confirmed' => true], 'headers' => ['Origin' => 'http://localhost']])->getStatusCode());
        self::assertNull(self::getContainer()->get(ModuleStates::class)->active('customer_account'));
        $comments = array_column($response->toArray(), null, 'id')['comments'];
        self::assertSame([
            'id'        => 'comments',
            'core'      => false,
            'available' => false,
            'active'    => false,
            'default'   => false,
            'origin'    => 'starter',
            'kind'      => 'optional',
            'requires'  => ['blog'],
            'usedBy'    => array_keys(array_filter(StarterModules::effective(), static fn (array $module): bool => \in_array('comments', $module['requires'], true))),
        ], $comments);

        self::assertSame(['website', 'admin', 'email', 'pages', 'media'], array_column(array_filter($response->toArray(), static fn (array $row): bool => $row['core']), 'id'));

        foreach ([['missing', 404], ['website', 409], ['admin', 409], ['pages', 409], ['media', 409]] as [$id, $status]) {
            self::assertSame($status, $client->request('PUT', '/api/admin/modules/' . $id, ['json' => ['active' => false, 'confirmed' => true], 'headers' => ['Origin' => 'http://localhost']])->getStatusCode());
        }

        foreach ([['active' => 'false'], ['active' => false, 'extra' => true], []] as $invalid) {
            self::assertSame(422, $client->request('PUT', '/api/admin/modules/' . $module, ['json' => $invalid, 'headers' => ['Origin' => 'http://localhost']])->getStatusCode());
        }
        self::assertSame(200, $client->request('PUT', '/api/admin/modules/' . $module, ['json' => ['active' => false, 'confirmed' => true], 'headers' => ['Origin' => 'http://localhost']])->getStatusCode());
        self::assertFalse(self::getContainer()->get(ModuleStates::class)->active($module));
        self::assertNotContains($module, $client->request('GET', '/api/me')->toArray()['modules']);
        self::assertSame($offStatus, $client->request('GET', $path)->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/admin/modules')->getStatusCode());
        self::assertSame(200, $client->request('PUT', '/api/admin/modules/' . $module, ['json' => ['active' => true, 'confirmed' => true], 'headers' => ['Origin' => 'http://localhost']])->getStatusCode());
        self::assertSame(200, $client->request('GET', $path)->getStatusCode());
        self::assertTrue(self::getContainer()->get(ModuleStates::class)->active($module));
        self::assertContains($module, $client->request('GET', '/api/me')->toArray()['modules']);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM module_state'));
    }

    /** @param array<string, mixed> $options */
    #[TestWith([[], 409])]
    #[TestWith([['cascade' => false], 409])]
    #[TestWith([['cascade' => 'true'], 422])]
    #[TestWith([['cascade' => true, 'confirmed' => false], 422])]
    #[TestWith([['cascade' => true], 200])]
    #[TestWith([['cascade' => true], 500])]
    public function testCascadeIsExplicitTransitiveAndAtomic(array $options, int $status): void
    {
        $client = $this->client(null);
        $container = self::getContainer();
        $definitions = StarterModules::effective();
        $definitions['comments'] = [...($definitions['comments'] ?? self::fail()), 'available' => true];
        $definitions['contact'] = [...($definitions['contact'] ?? self::fail()), 'requires' => ['comments']];
        $states = $container->get(ModuleStates::class);
        $states->save('comments', true);
        $before = self::db()->fetchAllAssociative('SELECT * FROM module_state ORDER BY module_id');
        $writes = [];
        $store = self::createStub(ModuleStates::class);
        $store->method('active')->willReturnCallback($states->active(...));
        $store->method('save')->willReturnCallback(static function (string $id, bool $active) use ($states, &$writes, $status): void {
            $writes[] = $id;

            if (500 === $status && 3 === \count($writes)) {
                throw new \RuntimeException('Simulated final write failure.');
            }
            $states->save($id, $active);
        });
        $logs = new TestHandler();
        $container->set(ModuleGate::class, new ModuleGate($definitions, $store, new Logger('security', [$logs]), transaction: $container->get(Transaction::class)));
        $actor = self::staff('cascade@example.invalid');
        self::signInAs($client, $actor);
        $response = $client->request('PUT', '/api/admin/modules/blog', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['active' => false, 'confirmed' => true, ...$options],
        ]);
        self::assertSame($status, $response->getStatusCode());

        if (409 === $status) {
            self::assertSame([
                'type'       => 'about:blank',
                'title'      => 'Conflict',
                'status'     => 409,
                'detail'     => 'The resource is not in a state that allows this request.',
                'code'       => 'module_active_dependants',
                'dependants' => ['comments', 'contact'],
            ], $response->toArray(false));
        }

        if (200 !== $status) {
            self::assertCount(500 === $status ? 3 : 0, $writes);
            self::assertSame($before, self::db()->fetchAllAssociative('SELECT * FROM module_state ORDER BY module_id'));
            self::assertSame([], $logs->getRecords());

            return;
        }

        $rows = array_column($response->toArray(), 'active', 'id');
        self::assertCount(3, $logs->getRecords());

        foreach (['blog', 'comments', 'contact'] as $index => $id) {
            self::assertFalse($rows[$id]);
            self::assertFalse($states->active($id));
            self::assertSame(['event' => 'module_state_changed', 'module' => $id, 'active' => false, 'actor' => $actor, ...('blog' === $id ? [] : ['cascadeFrom' => 'blog'])], $logs->getRecords()[$index]->context);
        }
        self::assertSame(404, $client->request('GET', '/api/admin/contact-staff')->getStatusCode());
    }

    public function testUnavailableModulesCannotBeActivated(): void
    {
        $client = $this->client(null);
        $container = self::getContainer();
        $definitions = ModuleManifest::load(\dirname(__DIR__, 3) . '/config/modules.yaml', \dirname(__DIR__, 2) . '/Fixtures/modules-unavailable.yaml');
        $container->set(ModuleGate::class, new ModuleGate($definitions, $container->get(ModuleStates::class), new NullLogger()));
        self::signInAs($client, self::staff('unavailable-module@example.org'));
        self::assertSame(404, $client->request('PUT', '/api/admin/modules/newsletter', ['json' => ['active' => true, 'confirmed' => true], 'headers' => ['Origin' => 'http://localhost']])->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM module_state'));
    }

    #[TestWith(['website', false, 'v4', true, 'module_core'])]
    #[TestWith(['admin', false, 'v4', true, 'module_core'])]
    #[TestWith(['pages', false, 'v4', true, 'module_core'])]
    #[TestWith(['media', false, 'v4', true, 'module_core'])]
    #[TestWith(['comments', true, 'v3', true, 'module_content_model_v4_required'])]
    #[TestWith(['comments', true, 'v3', false, 'module_content_model_v4_required'])]
    #[TestWith(['comments', true, 'v4', false, 'module_blog_required'])]
    #[TestWith(['email', false, 'v4', true, 'module_core'])]
    #[TestWith(['contact', true, 'v4', true, 'module_customers_required'])]
    public function testSwitchRefusalsNameThePrerequisiteAndStoreNothing(string $id, bool $active, string $model, bool $blog, string $code): void
    {
        $client = $this->client(null);
        $container = self::getContainer();
        $definitions = StarterModules::effective();
        $comments = $definitions['comments'] ?? self::fail('The comments module must be defined.');
        $definitions['comments'] = [...$comments, 'available' => true];

        if ('contact' === $id) {
            $contact = $definitions['contact'] ?? self::fail('Missing Contact module.');
            $definitions['contact'] = [...$contact, 'requires' => ['customers']];
        }
        $states = $container->get(ModuleStates::class);
        $states->save('comments', false);
        $states->save('blog', $blog);
        $container->set(ModuleGate::class, new ModuleGate($definitions, $states, new NullLogger(), $model));
        self::signInAs($client, self::staff('module-prerequisite@example.invalid'));
        $before = self::db()->fetchAllAssociative('SELECT * FROM module_state ORDER BY module_id');

        $response = $client->request('PUT', '/api/admin/modules/' . $id, [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['active' => $active, 'confirmed' => true, ...('comments' === $id ? ['confirmPrivacy' => true] : [])],
        ]);

        self::assertSame(409, $response->getStatusCode());
        self::assertStringContainsString('application/problem+json', $response->getHeaders(false)['content-type'][0]);
        self::assertSame([
            'type'   => 'about:blank',
            'title'  => 'Conflict',
            'status' => 409,
            'detail' => 'The resource is not in a state that allows this request.',
            'code'   => $code,
        ], $response->toArray(false));
        self::assertSame($before, self::db()->fetchAllAssociative('SELECT * FROM module_state ORDER BY module_id'));
    }

    public function testStatisticsCardsSessionPublicPolicyAndAuthorizationShareOneChoice(): void
    {
        $client = $this->client(Profile::Admin);
        $container = self::getContainer();
        $container->get(SettingsSeeder::class)->seed();
        $settings = $container->get(SiteRepository::class)->settings();
        self::assertNotNull($settings);
        $settings->changeUsage(false, 125, true);
        $container->get(SiteRepository::class)->saveSettings($settings);

        foreach ([true, false] as $choice) {
            $response = $client->request('PUT', '/api/admin/modules/statistics', [
                'json' => ['active' => $choice, 'confirmed' => true], 'headers' => ['Origin' => 'http://localhost'],
            ]);
            self::assertSame(200, $response->getStatusCode());
            $statistics = array_column($response->toArray(), null, 'id')['statistics'];
            self::assertSame($choice, $statistics['active']);
            $me = $client->request('GET', '/api/me')->toArray();
            self::assertSame($choice, \in_array('statistics', $me['modules'], true));
            self::assertSame($choice, \in_array('insights.visitors', $me['permissions'], true));
            $public = $client->request('GET', '/api/site')->toArray();
            self::assertSame($choice, $public['insights']['enabled']);
            self::assertSame($choice, \in_array('statistics', $public['modules'], true));
            self::assertContains('blog', $public['modules']);
            self::assertSame($choice ? 200 : 404, $client->request('GET', '/api/admin/insights/summary')->getStatusCode());
            self::assertFalse($settings->usageEnabled, 'The legacy value stays stored, without competing activation.');
        }
    }

    public function testPermissionFilteringDoesNotPrimeSettingsAndModuleCommandsPreserveTheStoredRow(): void
    {
        $container = self::getContainer();
        $container->get(SettingsSeeder::class)->seed();
        $site = $container->get(SiteRepository::class);
        $settings = $site->settings();
        self::assertNotNull($settings);
        $settings->changeUsage(false, 125, true);
        $site->saveSettings($settings);
        $em = $container->get(\Doctrine\ORM\EntityManagerInterface::class);
        $em->clear();
        $gate = $container->get(ModuleGate::class);
        $gate->filterActions(['me.read', 'insights.visitors']);
        self::assertTrue($gate->isActive('statistics'));
        self::assertSame([], $em->getUnitOfWork()->getIdentityMap()[\App\Core\Site\Domain\Settings::class] ?? []);

        // A later settings writer wins after authentication; the module command must not overwrite its fields.
        self::db()->update('settings', ['site_name' => 'Later settings writer', 'budget_queue_max' => 0, 'legal_terms' => false], ['id' => 1], ['legal_terms' => \Doctrine\DBAL\Types\Types::BOOLEAN]);
        $before = self::db()->fetchAssociative('SELECT * FROM settings WHERE id = 1');
        $gate->change('statistics', true, 'admin');
        $em->flush();
        self::assertSame($before, self::db()->fetchAssociative('SELECT * FROM settings WHERE id = 1'), 'Actual stored values, not a managed snapshot.');
        $admin = $container->get(\App\Core\Site\Application\AdministerSettings::class);
        $identity = $admin->read('identity');
        self::assertIsArray($identity);
        self::assertArrayHasKey('siteName', $identity);
        self::assertSame('Later settings writer', $identity['siteName']);
        $content = $admin->read('content');
        self::assertIsArray($content);
        self::assertArrayHasKey('legal', $content);
        $legal = $content['legal'];
        self::assertIsArray($legal);
        self::assertArrayHasKey('terms', $legal);
        self::assertFalse($legal['terms']);
        self::assertSame(0, $container->get(\App\Core\Site\Application\SettingsAntiSpam::class)->queueMax());
    }

    private function client(?Profile $profile): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        if ($profile instanceof Profile) {
            self::signInAs($client, self::staff(uniqid('modules-', true) . '@example.org', profiles: [$profile]));
        }

        return $client;
    }
}
