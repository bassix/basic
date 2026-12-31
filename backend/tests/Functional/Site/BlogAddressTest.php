<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use App\Core\Site\Infrastructure\Persistence\NavigationSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\QueryCountKernel;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

/** `blog.paths` of `GET /api/site`: every named address answers, and a language without a Blog listing has none (#2710). */
final class BlogAddressTest extends ApiTestCase
{
    #[\Override] protected static ?bool $alwaysBootKernel = true;

    protected function tearDown(): void
    {
        unset($_SERVER['APP_LOCALES']);
        parent::tearDown();
    }

    public function testAFreshInstallationNamesTheSeededBlogInEveryLanguage(): void
    {
        $client = $this->client();
        self::getContainer()->get(NavigationSeeder::class)->seed();

        self::assertEquals(
            ['en' => '/en/blog', 'de' => '/de/blog', 'pl' => '/pl/blog', 'fr' => '/fr/blog', 'es' => '/es/blog', 'nl' => '/nl/blog', 'it' => '/it/blog'],
            $this->answeringPaths($client),
        );
    }

    public function testAListingAtAnotherAddressIsNamedOnlyInItsOwnLanguages(): void
    {
        $client = $this->client();
        $this->listing('blog', ['de' => 'entwurf', 'es' => 'borrador'], published: false);
        $this->listing('news', ['de' => 'news', 'es' => 'noticias']);
        $this->listing('blog', ['de' => 'wissen', 'en' => 'insights'], visible: false);
        $this->listing('blog', ['de' => 'entwickler-ecke', 'fr' => 'coin-developpeurs']);

        self::assertEquals(
            ['de' => '/de/wissen', 'en' => '/en/insights', 'fr' => '/fr/coin-developpeurs'],
            $this->answeringPaths($client),
            'The first published Blog listing in menu order wins, shown in the menu or not; a draft and a News listing never count.',
        );
    }

    public function testNoAddressIsNamedWhileBlogIsOff(): void
    {
        $client = $this->client();
        self::getContainer()->get(NavigationSeeder::class)->seed();
        self::getContainer()->get(ModuleStates::class)->save('blog', false);

        self::assertSame([], $this->answeringPaths($client));
        self::assertSame(404, $client->request('GET', '/api/pages/en/blog')->getStatusCode());
    }

    public function testALanguageThatIsSwitchedOffHasNoAddressUntilItIsBack(): void
    {
        $client = $this->client();
        $this->listing('blog', ['de' => 'wissen', 'en' => 'insights']);
        self::assertEquals(['de' => '/de/wissen', 'en' => '/en/insights'], $this->answeringPaths($client));

        $_SERVER['APP_LOCALES'] = '["en","pl","fr","es","nl","it"]';
        $client = $this->client();
        self::assertSame(['en' => '/en/insights'], $this->answeringPaths($client));
        self::assertSame(404, $client->request('GET', '/api/pages/de/wissen')->getStatusCode());

        unset($_SERVER['APP_LOCALES']);
        self::assertEquals(['de' => '/de/wissen', 'en' => '/en/insights'], $this->answeringPaths($this->client()));
    }

    public function testTheSettingsCostTheSameHoweverManyPagesTheSiteHas(): void
    {
        $this->client();
        $group = $this->entry(['en' => 'about', 'de' => 'wir'], 'group', '', address: ['enabled' => true, 'slugs' => ['en' => ['slug' => 'about', 'automatic' => false], 'de' => ['slug' => 'wir', 'automatic' => false]], 'mode' => 'overview', 'depth' => 'first_level']);
        $this->listing('blog', ['en' => 'insights', 'de' => 'wissen'], parent: $group);
        $few = $this->statementsOfTheSettings(['en' => '/en/about/insights', 'de' => '/de/wir/wissen']);
        self::assertCount(1, array_filter($few, static fn (string $sql): bool => str_contains($sql, 'managed_page')));
        self::assertCount(4, $few, 'The settings, the state of every module, the module settings and the address of the Blog listing.');

        for ($page = 1; $page <= 20; ++$page) {
            $this->listing('news', ['en' => 'news-' . $page]);
        }
        self::assertSame($few, $this->statementsOfTheSettings(['en' => '/en/about/insights', 'de' => '/de/wir/wissen']));
    }

    public function testABrokenPageStructureLeavesTheSettingsReadable(): void
    {
        $client = $this->client();
        $entry = $this->listing('blog', ['en' => 'insights']);
        // the menu entry of the listing leads somewhere else: every reader of the page paths refuses this state
        self::getContainer()->get(NavigationStore::class)->save(new NavigationEntry($entry, ['en' => 'insights'], 'page', 'contact'));

        self::assertGreaterThanOrEqual(400, $client->request('GET', '/api/navigation')->getStatusCode());
        self::assertSame([], $this->answeringPaths($client));
    }

    /** @param array<array-key, mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new QueryCountKernel('test', true);
    }

    /** @param array<string, string> $paths
     * @return list<string> What one request for the settings asks the database, in a process of its own as in production. */
    private function statementsOfTheSettings(array $paths): array
    {
        $client = $this->freshClient();
        $kernel = self::$kernel;
        self::assertInstanceOf(QueryCountKernel::class, $kernel);
        $kernel->queryCounter()->beginCapture();
        self::assertEquals($paths, $client->request('GET', '/api/site')->toArray()['blog']['paths']);

        return array_column($kernel->queryCounter()->endCapture(), 'sql');
    }

    private function freshClient(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        return $client;
    }

    private function client(): Client
    {
        $client = $this->freshClient();
        self::getContainer()->get(SettingsSeeder::class)->seed();

        return $client;
    }

    /** @return array<string, string> The named addresses, each of them opened as a visitor would. */
    private function answeringPaths(Client $client): array
    {
        $paths = $client->request('GET', '/api/site')->toArray()['blog']['paths'];

        foreach ($paths as $path) {
            $page = $client->request('GET', '/api/pages' . $path);
            self::assertSame(200, $page->getStatusCode(), $path);
            self::assertSame('listing', $page->toArray()['kind']);
        }

        return $paths;
    }

    /** @param array<string, string> $slugs
     * @return string The id of its menu entry. */
    private function listing(string $type, array $slugs, bool $published = true, bool $visible = true, ?string $parent = null): string
    {
        $id = Uuid::v7()->toRfc4122();

        return $this->entry($slugs, 'managed', $id, $visible, $parent, page: static fn (string $entry): ManagedPage => new ManagedPage($id, $entry, 'listing', $slugs, array_map(static fn (string $slug): array => ['slug' => $slug, 'automatic' => false], $slugs), null, listing: $type, published: $published));
    }

    /** @param array<string, string> $labels
     * @param array<string, mixed>|null            $address
     * @param (\Closure(string): ManagedPage)|null $page
     *
     * @return string The id of the menu entry. */
    private function entry(array $labels, string $type, string $target, bool $visible = true, ?string $parent = null, ?array $address = null, ?\Closure $page = null): string
    {
        $c = self::getContainer();
        $entry = Uuid::v7()->toRfc4122();
        $pages = $c->get(PageStore::class);
        $trees = $c->get(Trees::class);
        $pages->run(static fn () => $trees->run('nav:main', static function () use ($c, $pages, $trees, $entry, $labels, $type, $target, $visible, $parent, $address, $page): void {
            $pages->fence();
            $trees->insertChild('nav:main', $entry, $parent);
            $c->get(NavigationStore::class)->save(new NavigationEntry($entry, $labels, $type, $target, $visible, address: $address));

            if ($page instanceof \Closure) {
                $pages->save($page($entry));
            }
        }));

        return $entry;
    }
}
