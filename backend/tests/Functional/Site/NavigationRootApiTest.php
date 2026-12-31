<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Site\Infrastructure\Persistence\NavigationSeeder;
use App\Tests\Support\StaffAccounts;
use Symfony\Contracts\HttpClient\ResponseInterface;

final class NavigationRootApiTest extends ApiTestCase
{
    use StaffAccounts;
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testExplicitClearOfAbsentMainPersistsEmptyAcrossRepeatedSeed(): void
    {
        $client = $this->admin();
        self::assertSame(['initialized' => false, 'items' => [], 'footer' => []], $this->public($client));
        self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM tree_key WHERE tree_key = 'nav:main'"));
        $preview = $this->preview($client, 'nav:main');
        self::assertFalse($preview['initialized']);
        self::assertSame(0, $preview['entryCount']);
        self::assertSame(200, $this->send($client, 'POST', 'roots/nav:main/remove', $this->confirm($preview))->getStatusCode());
        self::getContainer()->get(NavigationSeeder::class)->seed();
        self::getContainer()->get(NavigationSeeder::class)->seed();
        self::assertSame(['initialized' => true, 'items' => [], 'footer' => []], $this->public($client));
        self::assertSame(1, (int) self::db()->fetchOne("SELECT COUNT(*) FROM tree_key WHERE tree_key = 'nav:main'"));
        self::assertSame(['nav:main', 'nav:footer'], array_column($this->get($client, 'roots')['items'], 'key'));
    }

    public function testCustomEntriesBeforeMainInitializationDoNotSuppressTheMainSeeder(): void
    {
        $client = $this->admin();
        $key = $this->root($client);
        $this->entry($client, $key, 'Unbound first');
        $custom = $this->get($client, '?root=' . rawurlencode($key));
        self::assertSame(['initialized' => false, 'items' => [], 'footer' => []], $this->public($client));
        self::assertSame([], $this->get($client, '')['items']);
        self::getContainer()->get(NavigationSeeder::class)->seed();
        $main = $this->get($client, '');
        self::assertCount(3, $main['items']);
        self::assertSame($custom, $this->get($client, '?root=' . rawurlencode($key)));
        self::getContainer()->get(NavigationSeeder::class)->seed();
        self::assertSame($main, $this->get($client, ''));
        self::assertTrue($this->public($client)['initialized']);
    }

    public function testTwoRealRootTreesAndMutationsNeverMixTheirEntriesOrPublicBinding(): void
    {
        $client = $this->admin(true);
        $main = $this->get($client, '');
        $public = $this->public($client);
        $key = $this->root($client);
        $a = $this->entry($client, $key, 'Studio');
        $b = $this->entry($client, $key, 'Notes', $a);
        $c = $this->entry($client, $key, 'People', $b);
        $state = $this->get($client, '?root=' . rawurlencode($key));
        self::assertSame([$a, $b, $c], array_column($state['items'], 'id'));
        self::assertSame([0, 1, 2], array_column($state['items'], 'depth'));
        self::assertSame($main, $this->get($client, ''));
        self::assertSame($public, $this->public($client));
        self::assertSame(200, $this->send($client, 'POST', $c . '/move?root=' . rawurlencode($key), ['revision' => $state['revision'], 'parentId' => $a, 'beforeId' => $b])->getStatusCode());
        $before = $this->snapshot();
        $state = $this->get($client, '?root=' . rawurlencode($key));
        self::assertSame(404, $this->send($client, 'POST', $a . '/move?root=' . rawurlencode($key), ['revision' => $state['revision'], 'parentId' => $main['items'][0]['id']])->getStatusCode());
        self::assertSame(404, $this->send($client, 'POST', $a . '/move?root=' . rawurlencode($key), ['revision' => $state['revision'], 'beforeId' => $main['items'][0]['id']])->getStatusCode());
        self::assertSame(404, $this->send($client, 'PUT', $a, $this->body($main['revision']))->getStatusCode());
        self::assertSame($before, $this->snapshot());
        $preview = $this->preview($client, $key);
        self::assertFalse($preview['bound']);
        self::assertSame(3, $preview['entryCount']);
        self::assertSame(200, $this->send($client, 'POST', 'roots/' . rawurlencode($key) . '/remove', $this->confirm($preview))->getStatusCode());
        self::assertSame($main, $this->get($client, ''));
        self::assertSame($public, $this->public($client));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM tree_node WHERE tree_key = ?', [$key]));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM tree_key WHERE tree_key = ?', [$key]));
        self::assertSame(404, $client->request('GET', '/api/admin/navigation?root=' . rawurlencode($key))->getStatusCode());
        $before = $this->snapshot();
        self::assertSame(404, $this->send($client, 'POST', '?root=' . rawurlencode($key), $this->body(0))->getStatusCode());
        self::assertSame($before, $this->snapshot());
    }

    public function testStaleCatalogAndUsageRefuseWithoutPartialWritesAndMainClearDoesNotReseed(): void
    {
        $client = $this->admin(true);
        $key = $this->root($client);
        $this->entry($client, $key, 'Other root');
        $other = $this->get($client, '?root=' . rawurlencode($key));
        $catalog = $this->get($client, 'roots');
        $before = $this->snapshot();
        self::assertSame(409, $this->send($client, 'PUT', 'roots/' . rawurlencode($key), ['revision' => 0, 'labels' => ['en' => 'Stale']])->getStatusCode());
        self::assertSame($before, $this->snapshot());
        self::assertSame(200, $this->send($client, 'PUT', 'roots/' . rawurlencode($key), ['revision' => $catalog['revision'], 'labels' => ['en' => 'Archive', 'de' => 'Archiv']])->getStatusCode());
        $catalog = $this->get($client, 'roots');
        self::assertSame(200, $this->send($client, 'POST', 'roots/reorder', ['revision' => $catalog['revision'], 'keys' => [$key, 'nav:main', 'nav:footer']])->getStatusCode());
        self::assertSame([$key, 'nav:main', 'nav:footer'], array_column($this->get($client, 'roots')['items'], 'key'));
        $preview = $this->preview($client, 'nav:main');
        $this->entry($client, 'nav:main', 'New entry');
        $before = $this->snapshot();
        self::assertSame(409, $this->send($client, 'POST', 'roots/nav:main/remove', $this->confirm($preview))->getStatusCode());
        self::assertSame($before, $this->snapshot());
        $preview = $this->preview($client, 'nav:main');
        self::assertSame(200, $this->send($client, 'POST', 'roots/nav:main/remove', $this->confirm($preview))->getStatusCode());
        self::getContainer()->get(NavigationSeeder::class)->seed();
        self::assertSame(['initialized' => true, 'items' => [], 'footer' => []], $this->public($client));
        self::assertSame($other, $this->get($client, '?root=' . rawurlencode($key)));
    }

    public function testOwnershipAndNavigationPermissionCoverTheEntireCatalog(): void
    {
        $client = $this->admin();
        $before = $this->snapshot();
        self::assertSame(422, $this->send($client, 'POST', 'roots', ['revision' => 0, 'labels' => ['en' => 'Forged'], 'consumer' => 'blog.taxonomy'])->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/admin/navigation?root=blog%3Acategories')->getStatusCode());
        self::assertSame($before, $this->snapshot());
        self::signInAs($client, self::staff(uniqid('nav-editor-', true) . '@example.org', profiles: [Profile::Editorial]));
        self::assertSame(403, $client->request('GET', '/api/admin/navigation/roots')->getStatusCode());
        self::assertSame(403, $client->request('GET', '/api/admin/navigation/roots/nav:main/removal')->getStatusCode());
        self::assertSame(403, $this->send($client, 'POST', 'roots', ['revision' => 0, 'labels' => ['en' => 'Forbidden']])->getStatusCode());
        self::assertSame($before, $this->snapshot());
    }

    private function admin(bool $seed = false): Client
    {
        if ($seed) {
            self::getContainer()->get(NavigationSeeder::class)->seed();
        }
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::signInAs($client, self::staff(uniqid('nav-roots-', true) . '@example.org'));

        return $client;
    }

    /** @return array<string,mixed> */
    private function get(Client $client, string $path): array
    {
        $response = $client->request('GET', '/api/admin/navigation' . (str_starts_with($path, '?') || '' === $path ? '' : '/') . $path);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }

    /** @param array<string,mixed> $body */
    private function send(Client $client, string $method, string $path, array $body): ResponseInterface
    {
        return $client->request($method, '/api/admin/navigation' . (str_starts_with($path, '?') || '' === $path ? '' : '/') . $path, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => $body]);
    }
    private function root(Client $client): string
    {
        $before = $this->get($client, 'roots');
        $response = $this->send($client, 'POST', 'roots', ['revision' => $before['revision'], 'labels' => ['en' => 'Studio navigation']]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));

        return array_first(array_diff(array_column($response->toArray()['items'], 'key'), array_column($before['items'], 'key')));
    }
    private function entry(Client $client, string $key, string $label, ?string $parent = null): string
    {
        $before = $this->get($client, '?root=' . rawurlencode($key));
        $response = $this->send($client, 'POST', '?root=' . rawurlencode($key), [...$this->body($before['revision']), 'labels' => ['en' => $label], 'parentId' => $parent]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));

        return array_first(array_diff(array_column($response->toArray()['items'], 'id'), array_column($before['items'], 'id')));
    }

    /** @return array<string,mixed> */
    private function body(int $revision): array
    {
        return ['revision' => $revision, 'labels' => ['en' => 'Entry'], 'target' => ['type' => 'page', 'value' => 'blog'], 'visible' => true, 'newTab' => false];
    }

    /** @return array<string,mixed> */
    private function preview(Client $client, string $key): array
    {
        return $this->get($client, 'roots/' . rawurlencode($key) . '/removal')['removal'];
    }

    /** @param array<string,mixed> $preview
     * @return array<string,mixed> */
    private function confirm(array $preview): array
    {
        return ['revision' => $preview['revision'], 'treeRevision' => $preview['treeRevision'], 'usageRevision' => $preview['usageRevision'], 'confirm' => true];
    }

    /** @return array<string,mixed> */
    private function public(Client $client): array
    {
        return $client->request('GET', '/api/navigation')->toArray();
    }

    /** @return array<string,list<array<string,mixed>>> */
    private function snapshot(): array
    {
        $snapshot = [];

        foreach (['tree_root_catalog', 'tree_root', 'tree_key', 'tree_node', 'navigation_entry'] as $table) {
            $snapshot[$table] = self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY 1');
        }

        return $snapshot;
    }
}
