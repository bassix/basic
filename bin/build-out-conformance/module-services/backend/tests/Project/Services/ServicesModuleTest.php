<?php

declare(strict_types=1);

namespace App\Tests\Project\Services;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Site\Infrastructure\Persistence\DoctrineLegalRevisions;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Core\Site\Infrastructure\ProjectPrivacyPass;
use App\Project\Services\ServiceRetention;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StarterModules;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\DependencyInjection\ContainerBuilder;

/** The module's own behaviour; that "off" is total is the starter's ModuleOffContractTest over this manifest. */
final class ServicesModuleTest extends ApiTestCase
{
    use StaffAccounts;

    private const string LIST = '/api/admin/project/services';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testTheModuleIsOffUntilAnAdministratorSwitchesItOn(): void
    {
        self::assertSame(404, $this->client(Profile::Admin)->request('GET', self::LIST)->getStatusCode());
    }

    #[TestWith([null, 401])]
    #[TestWith([Profile::Contact, 403])]
    #[TestWith([Profile::Editorial, 200])]
    #[TestWith([Profile::Admin, 200])]
    public function testOnlyAHolderOfTheReadActionGetsTheList(?Profile $profile, int $status): void
    {
        $client = $this->client($profile);
        self::getContainer()->get(ModuleStates::class)->save('project_services', true);

        self::assertSame($status, $client->request('GET', self::LIST)->getStatusCode());
    }

    public function testTheListPublishesOnlyTheAllowedFieldsOfTheFile(): void
    {
        $client = $this->client(Profile::Editorial);
        self::getContainer()->get(ModuleStates::class)->save('project_services', true);

        $response = $client->request('GET', self::LIST);

        $items = $response->toArray()['items'];
        self::assertSame(['Website', 'Newsletter', 'Backups'], array_column($items, 'name'));
        self::assertSame(['name', 'area', 'purpose', 'status', 'place', 'address', 'documentation', 'nextStep'], array_keys($items[0]));
        self::assertStringNotContainsString('canary-internal-note', $response->getContent());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
    }

    public function testTheBuildNamesTheMissingLanguage(): void
    {
        $builder = new ContainerBuilder();
        $builder->setParameter('app.modules', StarterModules::configured());
        $builder->setParameter('app.locales', ['pl']);
        $builder->setParameter('kernel.project_dir', __DIR__);
        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageIsOrContains('project_services in pl');
        new ProjectPrivacyPass()->process($builder);
    }

    public function testPrivacyFromConfirmationToTheLastRetainedRecord(): void
    {
        $client = $this->client(Profile::Admin);
        $container = self::getContainer();
        $container->get(SettingsSeeder::class)->seed();
        $container->get(OperatorSeeder::class)->seed();
        $revisions = new DoctrineLegalRevisions(self::db());
        $body = 'Operator wording.';
        $list = $client->request('GET', '/api/admin/modules')->toArray();
        $entry = array_column($list, null, 'id')['project_services']['disclosure'];
        $locale = array_key_first($entry['texts']);
        self::assertIsString($locale);
        $draft = $revisions->addDraft('privacy', $locale, 'Policy', $body, 'author', new \DateTimeImmutable());
        $revision = $revisions->publish($draft->id, $draft->lockVersion, new \DateTimeImmutable());
        $records = $container->get(ServiceRetention::class);
        $states = $container->get(ModuleStates::class);
        self::assertSame(['support.example.org'], $entry['providers']);
        self::assertStringContainsString('support.example.org', $entry['texts'][$locale]);
        $switch = static fn (array $json): int => $client->request('PUT', '/api/admin/modules/project_services', [
            'headers' => ['Origin' => 'http://localhost'], 'json' => $json,
        ])->getStatusCode();
        $page = static fn (): string => $client->request('GET', "/api/legal/$locale/privacy")->toArray()['bodyHtml'];
        self::assertStringNotContainsString('support.example.org', $page());

        foreach (['confirmed', 'confirmPrivacy'] as $only) {
            self::assertSame(422, $switch(['active' => true, $only => true, 'disclosureVersion' => $entry['version']]));
            self::assertNull($states->active('project_services'));
        }
        $activation = ['active' => true, 'confirmed' => true, 'confirmPrivacy' => true];
        self::assertSame(422, $switch($activation));
        self::assertSame(422, $switch($activation + ['disclosureVersion' => 'stale']));
        self::assertNull($states->active('project_services'));
        self::assertSame(200, $switch($activation + ['disclosureVersion' => $entry['version']]));
        self::assertStringContainsString('support.example.org', $page());
        self::assertStringContainsString($body, $page());
        $preview = $client->request('GET', "/api/admin/legal/revisions/{$revision->id}/preview");
        self::assertSame($page(), $preview->toArray()['bodyHtml']);
        $records->records[] = 'canary-private';
        self::assertSame(200, $switch(['active' => false, 'confirmed' => true]));
        self::assertSame(404, $client->request('GET', self::LIST)->getStatusCode());
        self::assertStringContainsString('support.example.org', $page());
        self::assertStringNotContainsString('canary-private', $page());
        $records->records = [];
        self::assertStringNotContainsString('support.example.org', $page());
        self::assertSame($body, $revisions->published('privacy', $locale)?->body);
        self::assertCount(1, $revisions->history('privacy', $locale));
    }

    private function client(?Profile $profile): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        if ($profile instanceof Profile) {
            self::signInAs($client, self::staff(uniqid('services-', true) . '@example.org', profiles: [$profile]));
        }

        return $client;
    }
}
