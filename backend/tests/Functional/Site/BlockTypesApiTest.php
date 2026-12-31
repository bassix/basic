<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;

/** R-32-03: the editor generates its forms from `GET /api/admin/block-types`; staff with blog.read read it, others do not. */
final class BlockTypesApiTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testTheCatalogListsEveryTypeWithItsTypedFields(): void
    {
        $response = $this->client(Profile::Editorial)->request('GET', '/api/admin/block-types');
        self::assertSame(200, $response->getStatusCode());
        self::assertArrayNotHasKey('pages', $response->toArray());
        $types = array_column($response->toArray()['types'], null, 'name');
        self::assertArrayHasKey('text', $types);
        self::assertArrayHasKey('image', $types);
        self::assertTrue($types['x-external']['fields'][0]['external']);
        self::assertTrue($types['x-external']['fields'][2]['items'][0]['external']);
        self::assertArrayNotHasKey('external', $types['image']['fields'][0]);
        self::assertFalse($types['text']['project']);
        self::assertSame([['name' => 'body', 'kind' => 'markdown', 'translated' => true, 'required' => true, 'max' => 20000], ['name' => 'width', 'kind' => 'choice', 'translated' => false, 'required' => false, 'options' => ['normal', 'wide']]], $types['text']['fields']);
        self::assertSame(['full', 'measure'], array_column($types['image']['fields'], 'options', 'name')['variant']);
    }

    public function testAnAccountWithoutContentRightsIsRefused(): void
    {
        self::assertSame(403, $this->client(Profile::Contact)->request('GET', '/api/admin/block-types')->getStatusCode());
    }

    public function testAnonymousIsRefused(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::assertContains($client->request('GET', '/api/admin/block-types')->getStatusCode(), [401, 403]);
    }

    private function client(Profile $profile): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Origin' => 'http://localhost']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::signInAs($client, self::staff($profile->name . '-' . bin2hex(random_bytes(3)) . '@example.org', profiles: [$profile]));

        return $client;
    }
}
