<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Infrastructure\Persistence\NavigationSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\TableSnapshot;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class NavigationApiTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    #[DataProvider('seedModes')]
    public function testBuildOutDefaultsAreIdempotentAndNeverResurrectAnEmptyMenu(bool $empty): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $seeder = new NavigationSeeder(self::getContainer()->get(NavigationStore::class), self::getContainer()->get(Trees::class), self::getContainer()->get(\App\Core\Site\Application\PageStore::class), $empty ? [] : [['labels' => ['en' => 'Updates'], 'type' => 'page', 'value' => 'blog']]);
        $seeder->seed();
        $seeder->seed();
        self::getContainer()->get(NavigationSeeder::class)->seed();
        $view = $client->request('GET', '/api/navigation')->toArray();
        self::assertTrue($view['initialized']);
        self::assertCount($empty ? 0 : 1, $view['items']);

        if (!$empty) {
            self::assertSame(['en' => 'Updates'], $view['items'][0]['labels']);
            self::assertSame('blog', $view['items'][0]['path']);
        }
    }

    /** @return iterable<string, array{bool}> */
    public static function seedModes(): iterable
    {
        yield 'custom menu' => [false];

        yield 'intentionally empty menu' => [true];
    }

    public function testOnlyAdminCanReadOrMutateThePrivateTree(): void
    {
        $anonymous = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::assertSame(401, $anonymous->request('GET', '/api/admin/navigation')->getStatusCode());

        foreach ([Profile::Editorial, Profile::Contact] as $profile) {
            $client = $this->client($profile);
            $before = TableSnapshot::table(self::db(), 'navigation_entry');

            foreach (['GET', 'POST'] as $method) {
                $response = $this->send($client, $method, '', []);
                self::assertSame(403, $response->getStatusCode());
                self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
            }
            self::assertSame($before, TableSnapshot::table(self::db(), 'navigation_entry'));
        }
    }

    public function testCrudAndMovementPreserveIdentityAndPublicSelection(): void
    {
        $client = $this->client(legacyComponents: true);
        $state = $client->request('GET', '/api/admin/navigation')->toArray();
        self::assertCount(3, $state['items']);
        $original = array_column($state['items'], 'id');
        $blog = $state['items'][1];
        $changed = $this->send($client, 'PUT', '/' . $blog['id'], $this->change($state, ['en' => 'Blog', 'de' => 'News']));
        self::assertSame(200, $changed->getStatusCode());
        $state = $changed->toArray();
        self::assertSame($original, array_column($state['items'], 'id'), 'Renaming cannot move an unchanged parent to the end.');
        $category = $client->request('POST', '/api/admin/blog/categories', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['parentId' => null, 'translations' => [['locale' => 'en', 'name' => 'Topic', 'slug' => 'topic'], ['locale' => 'de', 'name' => 'Thema', 'slug' => 'thema']]]])->toArray();
        $added = $this->send($client, 'POST', '', $this->change($state, ['en' => 'Topic', 'de' => 'Thema'], 'category', $category['id']) + ['parentId' => $blog['id']]);
        self::assertSame(200, $added->getStatusCode());
        $state = $added->toArray();
        $child = array_first(array_filter($state['items'], static fn (array $entry): bool => $entry['parentId'] === $blog['id']));
        $public = $client->request('GET', '/api/navigation');
        self::assertSame(200, $public->getStatusCode());
        self::assertStringContainsString('public', $public->getHeaders()['cache-control'][0]);
        self::assertArrayHasKey('etag', $public->getHeaders());
        $view = $public->toArray();
        self::assertSame('News', $view['items'][1]['labels']['de']);
        self::assertSame('/de/blog/category/thema', $view['items'][1]['children'][0]['paths']['de']);
        self::assertSame(['labels', 'path', 'paths', 'external', 'newTab', 'children'], array_keys($view['items'][1]));
        $state = $this->send($client, 'POST', '/' . $blog['id'] . '/move', ['revision' => $state['revision'], 'parentId' => null, 'beforeId' => $original[0]])->toArray();
        self::assertSame($blog['id'], $state['items'][0]['id']);
        $before = $state;
        self::assertSame(422, $this->send($client, 'POST', '/' . $blog['id'] . '/move', ['revision' => $state['revision'], 'parentId' => $child['id']])->getStatusCode());
        self::assertSame($before, $client->request('GET', '/api/admin/navigation')->toArray());
        $state = $this->send($client, 'PUT', '/' . $blog['id'], ['visible' => false] + $this->change($state, ['en' => 'Hidden parent', 'de' => 'Versteckt']))->toArray();
        self::assertStringNotContainsString('Hidden parent', $client->request('GET', '/api/navigation')->getContent());
        self::assertStringNotContainsString('Thema', $client->request('GET', '/api/navigation')->getContent(), 'A hidden parent suppresses its descendants.');
        self::assertSame(204, $this->send($client, 'DELETE', '/' . $blog['id'] . '?revision=' . $state['revision'] . '&confirm=true')->getStatusCode());
        $state = $client->request('GET', '/api/admin/navigation')->toArray();
        $promoted = array_first(array_filter($state['items'], static fn (array $entry): bool => $entry['id'] === $child['id']));
        self::assertNull($promoted['parentId']);
        self::assertSame([], self::getContainer()->get(Trees::class)->check('nav:main'));

        foreach ($state['items'] as $entry) {
            $revision = $client->request('GET', '/api/admin/navigation')->toArray()['revision'];
            self::assertSame(204, $this->send($client, 'DELETE', '/' . $entry['id'] . '?revision=' . $revision . '&confirm=true')->getStatusCode());
        }
        self::getContainer()->get(NavigationSeeder::class)->seed();
        self::assertSame(['initialized' => true, 'items' => [], 'footer' => []], $client->request('GET', '/api/navigation')->toArray());
    }

    public function testPrivateDocumentsCanBeSavedAndTrashOnlyBlocksNewReferences(): void
    {
        $client = $this->client();
        $state = $client->request('GET', '/api/admin/navigation')->toArray();
        $asset = new \App\Core\Media\Domain\MediaAsset(\Symfony\Component\Uid\Uuid::v7()->toRfc4122(), hash('sha256', 'menu-document'), 'document');
        $asset->mime = 'application/pdf';
        $asset->title = ['en' => 'Archive'];
        $asset->markReady();
        $entities = self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class);
        $entities->persist($asset);
        $entities->flush();
        $input = $this->change($state, ['en' => 'Archive'], 'link', 'media:' . $asset->id);
        $saved = $this->send($client, 'POST', '', $input)->toArray();
        self::assertContains($input['target'], array_column($saved['items'], 'target'));
        self::assertStringNotContainsString('Archive', $client->request('GET', '/api/navigation')->getContent());
        $asset = $entities->find(\App\Core\Media\Domain\MediaAsset::class, $asset->id);
        self::assertNotNull($asset);
        $asset->name('archive');
        $asset->decideRelease([['name' => 'file', 'mime' => 'application/pdf', 'width' => 0, 'height' => 0, 'bytes' => 9, 'checksum' => $asset->hash]], ['by' => 'test']);
        $entities->flush();
        $public = $client->request('GET', '/api/navigation')->toArray();
        self::assertStringEndsWith('/archive.pdf', array_last($public['items'])['path']);
        $asset = $entities->find(\App\Core\Media\Domain\MediaAsset::class, $asset->id);
        self::assertNotNull($asset);
        $asset->trash(['by' => 'test']);
        $entities->flush();
        self::assertStringNotContainsString('Archive', $client->request('GET', '/api/navigation')->getContent());
        $input['revision'] = $saved['revision'];
        $input['labels']['en'] = 'New label';
        $edited = $this->send($client, 'PUT', '/' . array_last($saved['items'])['id'], $input)->toArray();
        self::assertContains($input['target'], array_column($edited['items'], 'target'));
        $input['revision'] = $edited['revision'];
        $refused = $this->send($client, 'POST', '', $input);
        self::assertSame(422, $refused->getStatusCode());
        self::assertStringContainsString('document_not_public', $refused->getContent(false));
    }

    public function testInvalidStaleOrUnconfirmedWritesChangeNothing(): void
    {
        $client = $this->client();
        $state = $client->request('GET', '/api/admin/navigation')->toArray();
        $id = $state['items'][0]['id'];
        self::assertSame(422, $this->send($client, 'POST', '', $this->change($state, ['en' => 'Bad'], 'link', 'javascript:alert(1)'))->getStatusCode());
        self::assertSame(409, $this->send($client, 'PUT', '/' . $id, ['revision' => $state['revision'] - 1] + $this->change($state, ['en' => 'Stale']))->getStatusCode());
        self::assertSame(422, $this->send($client, 'DELETE', '/' . $id . '?revision=' . $state['revision'] . '&confirm=false')->getStatusCode());
        self::assertSame($state, $client->request('GET', '/api/admin/navigation')->toArray());
    }

    private function client(Profile $profile = Profile::Admin, bool $legacyComponents = false): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::getContainer()->get(SettingsSeeder::class)->seed();

        if ($legacyComponents) {
            // Component-only navigation remains an existing API consumer; managed owners use PagesApiTest.
            new NavigationSeeder(self::getContainer()->get(NavigationStore::class), self::getContainer()->get(Trees::class), self::getContainer()->get(\App\Core\Site\Application\PageStore::class), [
                ['labels' => ['en' => 'Home'], 'type' => 'page', 'value' => ''], ['labels' => ['en' => 'Blog'], 'type' => 'page', 'value' => 'blog'], ['labels' => ['en' => 'Contact'], 'type' => 'page', 'value' => 'contact'],
            ])->seed();
        } else {
            self::getContainer()->get(NavigationSeeder::class)->seed();
        }
        self::signInAs($client, self::staff(strtolower($profile->name) . '@example.org', profiles: [$profile]));

        return $client;
    }

    /** @param array<string, mixed> $state
     * @param array<string, string> $labels
     *
     * @return array<string, mixed> */
    private function change(array $state, array $labels, string $type = 'page', string $value = 'blog'): array
    {
        return ['revision' => $state['revision'], 'labels' => $labels, 'target' => ['type' => $type, 'value' => $value], 'visible' => true, 'newTab' => false];
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, string $method, string $suffix, array $body = []): ResponseInterface
    {
        return $client->request($method, '/api/admin/navigation' . $suffix, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], ...('DELETE' === $method || 'GET' === $method ? [] : ['json' => $body])]);
    }
}
