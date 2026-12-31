<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;

final class RootDiscoveryTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testRootDocumentsIgnoreVisitorLanguageAndHostAndDoNotStartSessions(): void
    {
        $client = self::createClient();
        self::getContainer()->get(SettingsSeeder::class)->seed();

        foreach (['de', 'fr'] as $language) {
            $response = $client->request('GET', '/robots.txt?query-canary=private', ['headers' => [
                'Accept-Language' => $language,
                'Host'            => 'visitor-origin-canary.invalid',
                'Cookie'          => 'private-canary=hidden',
            ]]);
            self::assertSame(200, $response->getStatusCode());
            self::assertStringStartsWith('text/plain', $response->getHeaders()['content-type'][0]);
            self::assertStringContainsString('Sitemap: http://localhost/sitemap.xml', $response->getContent());
            self::assertStringNotContainsString('canary', $response->getContent());
            self::assertArrayNotHasKey('location', $response->getHeaders());
            self::assertArrayNotHasKey('set-cookie', $response->getHeaders());
            self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);

            $sitemap = $client->request('GET', '/sitemap.xml?query-canary=private', ['headers' => ['Accept-Language' => $language]]);
            self::assertSame(200, $sitemap->getStatusCode());
            self::assertStringStartsWith('application/xml', $sitemap->getHeaders()['content-type'][0]);
            self::assertArrayNotHasKey('location', $sitemap->getHeaders());
            self::assertSame($client->request('GET', '/api/blog/sitemap.xml')->getContent(), $sitemap->getContent());
        }
        self::assertSame('', $client->request('HEAD', '/robots.txt')->getContent());
        self::assertSame('', $client->request('HEAD', '/sitemap.xml')->getContent());
        self::assertSame(405, $client->request('POST', '/robots.txt')->getStatusCode());
    }
}
