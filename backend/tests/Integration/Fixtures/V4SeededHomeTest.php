<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Content\Application\BaseContentSeed;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\SetDemo;
use App\Core\Shared\Presentation\Console\SeedCommand;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\HttpKernel\KernelInterface;

/** `home.starter` of `GET /api/site` (v4): true only while the home is the seeded Page, published once and never republished (#1998). */
#[Group('content-v4')]
final class V4SeededHomeTest extends ApiTestCase
{
    use StaffAccounts;
    #[\Override] protected static ?bool $alwaysBootKernel = true;

    protected function tearDown(): void
    {
        unset($_SERVER['APP_LOCALES']);
        parent::tearDown();
        self::getClient(null);
        new \ReflectionMethod(ApiTestCase::class, 'getHttpClient')->invoke(null, null);
        gc_collect_cycles();
        gc_mem_caches();
    }

    public function testASavedDraftChangesNothingAndOnlyAPublicationEndsThePresentation(): void
    {
        [$client] = $this->seeded();
        $publicBefore = $client->request('GET', '/api/pages/en')->getContent();

        $this->saveDraft($client, 'en');
        self::assertTrue($this->home($client)['starter'], 'a saved draft is invisible to the public decision');
        self::assertSame($publicBefore, $client->request('GET', '/api/pages/en')->getContent(), 'and to the public page');

        $this->publish($client, 'en');
        self::assertFalse($this->home($client)['starter'], 'a published change is the home of the installation');
    }

    public function testTheSitemapLinksOnlyEnabledTopicLanguagesUntilTheHomeChanges(): void
    {
        [$client] = $this->seeded(['en', 'de']);
        $xml = $client->request('GET', '/sitemap.xml')->getContent();

        foreach (['/en/about/modules', '/de/ueber/module'] as $path) {
            self::assertStringContainsString($path . '</loc>', $xml);
            self::assertSame(2, substr_count($xml, 'hreflang="' . substr($path, 1, 2) . '" href="http://localhost' . $path . '"'));
        }
        self::assertStringNotContainsString('/fr/a-propos/modules', $xml);

        $this->saveDraft($client, 'en');
        $this->publish($client, 'en');
        self::assertStringNotContainsString('/en/about/modules', $client->request('GET', '/sitemap.xml')->getContent());
    }

    public function testAPublishedChangeInOneLanguageEndsIt(): void
    {
        [$client] = $this->seeded();

        $this->saveDraft($client, 'de');
        $this->publish($client, 'de');

        self::assertFalse($this->home($client)['starter'], 'the other six languages are still at revision 1');
    }

    public function testTheDevelopmentFixtureHomeEndsIt(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::getContainer()->get(DevelopmentPages::class)->load();

        self::assertFalse($this->home($client)['starter'], 'the fixture brings its own home Page');
    }

    public function testAMovedAddressEndsIt(): void
    {
        [$client, $db] = $this->seeded();
        $db->executeStatement("UPDATE page_path SET path = 'old-start', path_key = ? WHERE page_id = ?", [hash('sha256', 'old-start'), BaseContentSeed::HOME]);

        self::assertFalse($this->home($client)['starter'], 'the seeded Page no longer owns the start address');
    }

    public function testALoadedDemoSetBringsItsOwnHome(): void
    {
        [$client] = $this->seeded();
        $set = DemoSet::read(__DIR__ . '/../../../../fixtures/demo', 'web-agency');

        self::assertSame('loaded', self::getContainer()->get(SetDemo::class)->loadSet($set, false));
        self::assertFalse($this->home($client)['starter'], 'a loaded demo set owns the start address');
    }

    public function testOneMovedLanguageEndsItEvenWhenTheOthersStay(): void
    {
        [$client, $db] = $this->seeded();
        $db->executeStatement("UPDATE page_path SET path = 'old-start', path_key = ? WHERE page_id = ? AND locale = 'en'", [hash('sha256', 'old-start'), BaseContentSeed::HOME]);

        self::assertFalse($this->home($client)['starter'], 'English no longer has the seeded home at its start address');
    }

    public function testOneUnpublishedLanguageEndsIt(): void
    {
        [$client, $db] = $this->seeded();
        $db->executeStatement("UPDATE page_language_state SET state = 'draft' WHERE page_id = ? AND locale = 'en'", [BaseContentSeed::HOME]);

        self::assertFalse($this->home($client)['starter'], 'English dropped out of the home projection');
    }

    public function testASwitchedOffLanguageIsNotAskedButAnEnabledOneIs(): void
    {
        // a build-out narrows the site languages; the base seed then writes the home in those languages only
        [$client, $db] = $this->seeded(['en', 'de']);

        self::assertSame(2, (int) $db->fetchOne('SELECT COUNT(*) FROM page_language_state WHERE page_id = ?', [BaseContentSeed::HOME]));
        self::assertTrue($this->home($client)['starter'], 'languages that are not served do not end the presentation');

        $db->executeStatement("UPDATE page_language_state SET state = 'draft' WHERE page_id = ? AND locale = 'de'", [BaseContentSeed::HOME]);
        self::assertFalse($this->home($client)['starter'], 'an enabled language does');
    }

    /** @param array<array-key,mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    /**
     * @param list<string>|null $languages the site languages of this run (the build-time parameter `app.locales`), null for all
     *
     * @return array{0: Client, 1: Connection}
     */
    private function seeded(?array $languages = null): array
    {
        if (null !== $languages) {
            $_SERVER['APP_LOCALES'] = json_encode($languages, JSON_THROW_ON_ERROR);
        }
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $c = self::getContainer();
        new CommandTester($c->get(SeedCommand::class))->execute([]);
        self::signInAs($client, self::staff('seeded-home@example.invalid'));
        self::assertTrue($this->home($client)['starter'], 'the untouched base seed');
        self::assertSame(['starter' => true], array_diff_key($this->home($client), ['paths' => 1, 'modules' => 1]), 'only public home fields');

        return [$client, $c->get(Connection::class)];
    }

    /** @return array<string, mixed> */
    private function home(Client $client): array
    {
        $home = $client->request('GET', '/api/site')->toArray()['home'];
        self::assertSame($home['starter'], isset($home['modules']));

        return $home;
    }

    /** An operator edits the home Page and its content and SAVES: a working copy only. */
    private function saveDraft(Client $client, string $locale): void
    {
        $page = $client->request('GET', '/api/admin/pages/' . BaseContentSeed::HOME)->toArray();
        $content = $client->request('GET', '/api/admin/contents/' . $page['contents'][0]['contentId'])->toArray();
        $blocks = $content['blocks'];
        $blocks[0]['translations'][$locale]['body'] = 'An edited welcome.';
        $translations = array_map(static function (array $row): array {
            unset($row['path'], $row['parentPath'], $row['formerPaths']);

            return $row;
        }, $page['translations']);
        $save = $client->request('PUT', '/api/admin/pages/' . BaseContentSeed::HOME, [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => [
                'version'       => $page['version'],
                'translations'  => $translations,
                'contents'      => [['contentId' => $content['id'], 'version' => $content['version'], 'name' => $content['name'], 'blocks' => $blocks]],
                'publishedAt'   => $page['publishedAt'],
                'teaserMediaId' => $page['teaserMediaId'],
                'visibleFrom'   => $page['visibleFrom'],
                'visibleUntil'  => $page['visibleUntil'],
            ],
        ]);
        self::assertSame(200, $save->getStatusCode(), $save->getContent(false));
    }

    private function publish(Client $client, string $locale): void
    {
        $check = $client->request('GET', '/api/admin/pages/' . BaseContentSeed::HOME . '/publication-check?locale=' . $locale)->toArray();
        $state = array_find($client->request('GET', '/api/admin/pages/' . BaseContentSeed::HOME . '/languages')->toArray()['languages'], static fn (array $row): bool => $locale === $row['locale']);
        self::assertIsArray($state);
        $publish = $client->request('POST', '/api/admin/pages/' . BaseContentSeed::HOME . '/languages/' . $locale . '/state', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['to' => 'published', 'revision' => $state['version'], 'checkRevision' => $check['checkRevisions'][$locale]],
        ]);
        self::assertSame(200, $publish->getStatusCode(), $publish->getContent(false));
    }
}
