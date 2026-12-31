<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;

final class PaletteSearchTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testSessionGrantsAndRetentionExceptionsNeverExposeSearchResults(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $seeder = self::getContainer()->get(SettingsSeeder::class);
        self::assertInstanceOf(SettingsSeeder::class, $seeder);
        $seeder->seed();
        $admin = self::staff('canary@example.org');
        $url = '/api/admin/search/users?q=canary';
        self::assertSame(401, $client->request('GET', $url)->getStatusCode());

        self::signInAs($client, self::staff('agent@example.org', profiles: [Profile::Contact]));
        $denied = $client->request('GET', $url);
        self::assertSame(403, $denied->getStatusCode());
        self::assertStringNotContainsString('canary@example.org', $denied->getContent(false));

        self::signInAs($client, $admin);
        $response = $client->request('GET', $url);
        self::assertSame('canary@example.org', $response->toArray()['items'][0]['title']);
        self::assertStringContainsString('no-store', implode(',', $response->getHeaders()['cache-control']));
        self::assertSame(422, $client->request('GET', '/api/admin/search/users?q[]=bad')->getStatusCode());

        $states = self::getContainer()->get(ModuleStates::class);
        self::assertInstanceOf(ModuleStates::class, $states);
        $states->save('contact', false);
        self::assertSame(403, $client->request('GET', '/api/admin/search/contact?q=canary')->getStatusCode());
    }
}
