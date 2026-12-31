<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Application\ChangeLanguageState;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Infrastructure\Persistence\DefaultCategorySeeder;
use App\Core\Content\Application\PagePublication;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\DemoSetReport;
use App\Core\Fixtures\SetDemo;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Presentation\Console\SeedCommand;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\ManagedPageFixtures;
use App\Tests\Support\PublicationMedia;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\TableSnapshot;
use App\Tests\Support\WorkerStorage;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpKernel\KernelInterface;

final class DisabledLanguageTest extends ApiTestCase
{
    use PublicationMedia;
    use ManagedPageFixtures;
    use StaffAccounts;
    private const array ALL = ['en', 'pl', 'de', 'fr', 'nl', 'es', 'it'];
    private const array FIVE = ['en', 'de', 'fr', 'nl', 'it'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;
    private static bool $structure = false;

    /** @return iterable<string,array{string,string,string}> */
    public static function scenarios(): iterable
    {
        yield 'legacy web-agency' => ['legacy overwrite', '', 'web-agency'];

        yield 'web-agency' => ['overwrite', '', 'web-agency'];

        yield 'legacy overwrite' => ['legacy overwrite', '', 'overwrite'];

        yield 'overwrite' => ['overwrite', '', 'overwrite'];

        foreach (['campaign' => 'newsletter/campaigns', 'notice' => 'settings/content', 'noticeContent' => 'settings/content', 'noticeLegal' => 'settings/legal'] as $case => $path) {
            foreach (['omit', 'echo', 'empty', 'changed', 'new'] as $mode) {
                yield $case . ' ' . $mode => [$case, '/api/admin/' . $path, $mode];
            }
        }

        foreach (['omit', 'echo', 'empty', 'changed', 'new', 'release'] as $mode) {
            yield 'media ' . $mode => ['media', '/api/admin/media/', $mode];
        }

        foreach (['blog/categories' => 'promotion', 'blog/tags' => 'merge', 'pages' => 'relocate', 'structure' => 'relocate'] as $path => $mode) {
            if ('relocate' === $mode) {
                yield $path . ' parent address' => [$path, '/api/admin/' . $path, 'parent address'];

                yield $path . ' safe move' => [$path, '/api/admin/' . $path, 'safe move'];
            }

            yield $path . ' ' . $mode => [basename($path), '/api/admin/' . $path, $mode];
        }

        foreach (['categories', 'tags'] as $collection) {
            yield $collection . ' lifecycle' => [$collection, '/api/admin/blog/' . $collection, 'lifecycle'];
        }

        yield 'tags alias conflict' => ['tags', '/api/admin/blog/tags', 'alias conflict'];

        yield 'pages root removal' => ['pages', '/api/admin/pages', 'root removal'];

        yield 'post history' => ['post', '/api/admin/blog/posts', 'history'];

        yield 'navigation root create' => ['navigation root', '/api/admin/navigation/roots', 'create'];

        foreach ([
            'legacy states' => 'blog/posts', 'states' => 'pages',
            'legacy blocks' => 'blog/posts', 'blocks' => 'contents', 'copy' => 'contents',
            'post'          => 'blog/posts', 'page' => 'blog/posts', 'categories' => 'blog/categories', 'tags' => 'blog/tags',
            'taxonomy root' => 'blog/category-roots', 'navigation root' => 'navigation/roots', 'structure root' => 'structure/roots',
            'navigation'    => 'navigation', 'legacy group' => 'pages', 'group' => 'pages', 'listing' => 'pages',
            'managed'       => 'pages', 'link' => 'pages', 'structure' => 'structure',
            'list'          => 'newsletter/lists', 'mail' => 'mail-account',
        ] as $case => $path) {
            $modes = ['omit', 'echo', 'empty', 'changed', 'new', 'empty new', 'malformed'];

            if (str_ends_with($case, 'blocks')) {
                $modes = [...$modes, 'prepend', 'swap', 'remove', 'add', 'reorder', 'aligned', 'duplicate', 'remove first', 'gallery changed', 'opaque', 'downgrade', 'replace', 'opaque echo'];
            }

            if ('legacy states' === $case) {
                $modes = [...$modes, 'derived publish', 'derived withdraw', 'derived save'];
            }

            if (str_ends_with($case, 'states')) {
                $modes = [...$modes, 'scheduled', 'restore'];

                if ('states' === $case) {
                    $modes = [...$modes, 'copy page', 'bulk pages', 'bulk contents', 'restore contents', 'bulk conflict'];
                }
            }

            if ('copy' === $case) {
                $modes[] = 'standalone';
            }

            if (!\in_array($case, ['legacy states', 'states', 'legacy blocks', 'blocks', 'copy', 'post', 'page', 'categories', 'tags'], true)) {
                $modes[] = 'unchanged';
            }

            if (\in_array($case, ['group', 'structure', 'listing', 'managed'], true)) {
                $modes = [...$modes, 'slug only', 'label only', 'slug refused'];
            }

            foreach ($modes as $mode) {
                yield $case . ' ' . $mode => [$case, '/api/admin/' . $path, $mode];
            }
        }
    }

    #[DataProvider('scenarios')]
    public function testOrdinarySave(string $case, string $url, string $mode): void
    {
        $original = $_SERVER['APP_LOCALES'] ?? null;
        self::$structure = str_starts_with($case, 'structure') || \in_array($case, ['blocks', 'copy', 'states', 'overwrite'], true);

        try {
            $_SERVER['APP_LOCALES'] = json_encode(self::ALL, JSON_THROW_ON_ERROR);
            $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Origin' => 'http://localhost']]);
            self::getContainer()->get(SettingsSeeder::class)->seed();
            self::getContainer()->get(DefaultCategorySeeder::class)->seed();
            self::signInAs($client, self::staff('locales@example.org'));

            if ('web-agency' === $mode) {
                $this->webAgency();

                return;
            }

            if ('overwrite' === $mode) {
                $this->overwrite();

                return;
            }

            if ('campaign' === $case || str_starts_with($case, 'notice')) {
                $this->texts($client, $url, 'campaign' === $case, $mode, str_starts_with($case, 'notice') && 'notice' !== $case);

                return;
            }

            if ('media' === $case) {
                $this->media($client, $url, $mode);

                return;
            }

            if ('root removal' === $mode) {
                $parent = substr($this->seed($client, $url, 'group', ['de']), 1);
                $footer = $url . '?root=nav:footer';
                $owner = substr($this->seed($client, $footer, 'listing', ['en', 'pl']), 1);
                $page = self::db()->fetchOne('SELECT id FROM managed_page WHERE owner_id = ?', [$owner]);
                $revision = array_intersect_key($client->request('GET', $url)->toArray(), array_flip(['revision', 'routesRevision']));
                $client->request('POST', $url, ['json' => $revision + ['kind' => 'link', 'parentId' => $parent,
                    'target'                                                  => ['type' => 'managed', 'value' => $page], 'labels' => ['en' => 'Link'], 'visible' => true, 'newTab' => false]])->toArray();
                $this->switchTo(self::FIVE);
                $root = '/api/admin/navigation/roots/nav:footer';
                $preview = $client->request('GET', $root . '/removal')->toArray()['removal'];
                $body = array_intersect_key($preview, array_flip(['revision', 'treeRevision', 'usageRevision'])) + ['confirm' => true];
                $before = $client->request('GET', $footer)->toArray();
                $response = $client->request('POST', $root . '/remove', ['json' => $body]);
                self::assertSame(409, $response->getStatusCode(), $response->getContent(false));
                self::assertSame('route_collision', $response->toArray(false)['code']);
                self::assertSame('pl', $response->toArray(false)['locale']);
                self::assertSame($before, $client->request('GET', $footer)->toArray());

                return;
            }

            if ('history' === $mode) {
                $this->fixtureListing();
                $id = $this->seed($client, $url, $case, ['en', 'pl']);
                $url .= $id;
                $client->request('POST', $url . '/publish', ['json' => []])->toArray();
                $before = self::db()->fetchAllAssociative("SELECT * FROM public_address WHERE locale = 'pl'");
                $this->switchTo(self::FIVE);
                $version = $client->request('GET', $url)->toArray()['version'];
                $client->request('POST', $url . '/trash', ['json' => ['version' => $version]])->toArray();
                self::assertSame($before, self::db()->fetchAllAssociative("SELECT * FROM public_address WHERE locale = 'pl'"));
                self::assertNotEmpty(self::db()->fetchAllAssociative("SELECT * FROM public_address WHERE locale = 'en'"));

                return;
            }

            if ('lifecycle' === $mode || 'alias conflict' === $mode) {
                $this->termLifecycle($client, $url, $case, 'alias conflict' === $mode);

                return;
            }

            if (\in_array($mode, ['promotion', 'merge', 'relocate', 'safe move', 'parent address'], true)) {
                $this->structural($client, $url, $case, $mode);

                return;
            }

            if (str_ends_with($case, 'states')) {
                $this->states($client, $url, 'legacy states' === $case, $mode);

                return;
            }

            if (str_ends_with($case, 'blocks') || 'copy' === $case) {
                $this->blocks($client, $url, $case, $mode);

                return;
            }

            if ('create' === $mode) {
                $this->switchTo(self::FIVE);
                $state = $client->request('GET', $url)->toArray();

                foreach ([[['en' => 42], 'invalid_request'], [['English'], 'invalid_request'], [['en' => 'English', 'pl' => 'Polish'], 'validation']] as [$labels, $code]) {
                    $response = $client->request('POST', $url, ['json' => ['revision' => $state['revision'], 'labels' => $labels]]);
                    self::assertSame($code, $response->toArray(false)['code']);
                    self::assertSame($state, $client->request('GET', $url)->toArray());
                }
                $created = $this->seed($client, $url, $case, self::FIVE);
                self::assertEqualsCanonicalizing(self::FIVE, array_keys($this->read($client, $url, $case, $created)['labels']));

                return;
            }
            $id = $this->seed($client, $url, $case, \in_array($mode, ['new', 'empty new'], true) ? self::FIVE : self::ALL);

            if ('legacy group' === $case) {
                $url = '/api/admin/navigation';
            }
            $this->switchTo(self::FIVE);
            $originalBody = $this->read($client, $url, $case, $id);
            self::assertFalse(self::getContainer()->get(SiteLanguages::class)->allows('pl'));
            $before = $this->storage($case, $id);
            $expected = $originalBody;
            $field = match ($case) {
                'post', 'page'       => 'title',
                'categories', 'tags' => 'name',
                'list'               => 'names',
                'mail'               => 'signature',
                default              => 'labels',
            };
            $rows = isset($expected['translations']);
            $languages = \in_array($mode, ['new', 'empty new'], true) ? self::FIVE : self::ALL;
            self::assertEqualsCanonicalizing($languages, array_keys($expected[$rows ? 'translations' : $field]));
            self::assertFalse(self::getContainer()->get(SiteLanguages::class)->allows('es'));

            if ($rows) {
                $expected['translations']['en'][$field] = 'Edited';
            } elseif ('unchanged' !== $mode) {
                $expected[$field]['en'] = 'Edited';
            }
            $body = $expected;
            $map = &$body[$rows ? 'translations' : $field];
            $container = isset($body['page']) ? 'page' : 'address';

            if ('malformed' === $mode) {
                $map['pl'] = $rows ? ['locale' => 'pl', $field => 42] + $map['pl'] : 42;
            } elseif ('omit' === $mode) {
                unset($map['es'], $map['pl'], $body[$container]['slugs']['es'], $body[$container]['slugs']['pl']);
            } elseif ('slug only' === $mode) {
                unset($map['es'], $map['pl']);
            } elseif ('label only' === $mode) {
                unset($body[$container]['slugs']['es'], $body[$container]['slugs']['pl']);
            } elseif ('slug refused' === $mode) {
                unset($map['pl']);
                $body[$container]['slugs']['pl']['slug'] = 'forbidden';
            } elseif ('empty new' === $mode) {
                $map['es'] = $rows ? ['locale' => 'es', $field => []] : null;
                $map['pl'] = $rows ? ['locale' => 'pl', $field => ''] : [];

                if (isset($body[$container])) {
                    $body[$container]['slugs']['pl'] = null;
                    $body[$container]['slugs']['es'] = [];
                }
            } elseif ('empty' === $mode) {
                $map['es'] = $rows ? ['locale' => 'es', $field => null] : null;
                $map['pl'] = $rows ? ['locale' => 'pl', $field => ''] : '';

                if (isset($body[$container])) {
                    $body[$container]['slugs']['pl'] = [];
                    unset($body[$container]['slugs']['es']);
                }
            } elseif ('changed' === $mode || 'new' === $mode) {
                $map['pl'] = $rows ? ['locale' => 'pl', $field => 'Forbidden', 'slug' => 'forbidden'] + $map['en'] : 'Forbidden';

                if ('new' === $mode && isset($body[$container])) {
                    $body[$container]['slugs']['pl'] = ['automatic' => false, 'slug' => 'forbidden'];
                }
            }
            unset($map);

            if ($rows) {
                $body['translations'] = array_values($body['translations']);
            }

            if (isset($body[$container]) && 'echo' === $mode) {
                $body[$container]['slugs'] = array_reverse($body[$container]['slugs'], true);
            }
            $response = $client->request('PUT', $url . $id, ['json' => $body]);

            if ('malformed' === $mode) {
                $violation = match ($case) {
                    'post', 'page'       => 'blog',
                    'categories', 'tags' => 'taxonomy',
                    'list', 'mail'       => $field,
                    default              => null,
                };
                $problem = $response->toArray(false);
                self::assertSame(null === $violation ? 'invalid_request' : 'validation', $problem['code']);
                self::assertSame($violation, $problem['violations'][0]['field'] ?? null);
                self::assertSame($before, $this->storage($case, $id));

                return;
            }

            if (\in_array($mode, ['changed', 'new', 'slug refused'], true)) {
                self::assertSame(422, $response->getStatusCode());
                $problem = $response->toArray(false);
                self::assertSame('validation', $problem['code']);
                self::assertSame('language_disabled', $problem['violations'][0]['code']);
                self::assertSame($before, $this->storage($case, $id));
                self::assertSame($originalBody, $this->read($client, $url, $case, $id));

                return;
            }
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
            $after = $this->storage($case, $id);
            self::assertSame($before['protected'], $after['protected']);

            if ('unchanged' === $mode && self::db()->getDatabasePlatform() instanceof SQLitePlatform) {
                foreach ($before['rows'] as $index => $row) {
                    foreach (['labels', 'names', 'signature', 'slugs', 'address'] as $column) {
                        if (isset($row[$column])) {
                            self::assertSame($row[$column], $after['rows'][$index][$column]);
                        }
                    }
                }
            }
            $this->switchTo(self::ALL);
            $fresh = $this->read($client, $url, $case, $id);
            self::assertTrue(self::getContainer()->get(SiteLanguages::class)->allows('pl'));
            self::assertTrue(self::getContainer()->get(SiteLanguages::class)->allows('es'));
            self::assertEquals($expected[$rows ? 'translations' : $field], $fresh[$rows ? 'translations' : $field]);
            self::assertEquals($expected[$container]['slugs'] ?? [], $fresh[$container]['slugs'] ?? []);
        } finally {
            $this->cleanPublicationMedia();
            self::$structure = false;
            unset($_SERVER['APP_LOCALES']);

            if (null !== $original) {
                $_SERVER['APP_LOCALES'] = $original;
            }
        }
    }

    /** @param array<array-key,mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return self::$structure ? new ContentV4Kernel('test', true) : parent::createKernel($options);
    }

    private function webAgency(): void
    {
        new CommandTester(self::getContainer()->get(SeedCommand::class))->execute([]);
        $set = DemoSet::read(__DIR__ . '/../../../../fixtures/demo', 'web-agency');
        $existing = self::db()->fetchFirstColumn('SELECT id FROM media_asset');
        $table = self::$structure ? 'page_translation' : 'blog_post_translation';
        $owner = self::$structure ? 'page_id' : 'post_id';
        $read = static fn (): array => self::db()->fetchAllAssociative("SELECT $owner, locale, title, slug FROM $table WHERE locale IN ('pl', 'es') ORDER BY $owner, locale");

        try {
            self::assertSame('loaded', self::getContainer()->get(SetDemo::class)->loadSet($set, false));
            $before = $read();
            self::assertEqualsCanonicalizing(['es', 'pl'], array_unique(array_column($before, 'locale')));
            $this->switchTo(self::FIVE);
            self::ensureKernelShutdown();
            self::bootKernel();
            self::assertSame('replaced', self::getContainer()->get(SetDemo::class)->loadSet($set, true));
            self::assertSame($before, $read());
            // The legacy importer explicitly writes all seven languages supplied by the set.
            $message = self::$structure
                ? 'Content start replaced languages de, en, fr, it, nl and kept es, pl.'
                : 'Content start replaced languages de, en, es, fr, it, nl, pl and kept none.';
            self::assertContains($message, self::getContainer()->get(DemoSetReport::class)->replacements('web-agency'));
            $this->switchTo(self::ALL);
            self::ensureKernelShutdown();
            self::bootKernel();
            self::assertSame($before, $read());
        } finally {
            foreach (array_diff(self::db()->fetchFirstColumn('SELECT id FROM media_asset'), $existing) as $id) {
                new Filesystem()->remove([WorkerStorage::media() . '/private/' . $id, WorkerStorage::media() . '/public/' . $id]);
            }
        }
    }

    private function overwrite(): void
    {
        $files = new Filesystem();
        $root = __DIR__ . '/../../../var/overwrite-' . bin2hex(random_bytes(5));
        $directory = $root . '/sample';

        try {
            new CommandTester(self::getContainer()->get(SeedCommand::class))->execute([]);
            $contents = [['id' => 'example', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 0]];
            $header = [['id' => 'example', 'type' => 'page', 'content' => 'example']];

            if (self::$structure) {
                $contents[] = ['id' => 'extra'] + $contents[0];
                $header[] = ['id' => 'extra', 'type' => 'page', 'content' => 'extra'];
                $contents[] = ['id' => 'polish'] + $contents[0];
                $header[] = ['id' => 'polish', 'type' => 'page', 'content' => 'polish'];
            }
            $files->dumpFile($directory . '/set.json', json_encode([
                'name'     => 'sample', 'receipt' => 'demo-sample-v1',
                'contents' => $contents, 'header' => $header,
                'footer'   => [], 'home' => null, 'hideSeeded' => [],
            ], JSON_THROW_ON_ERROR));

            $set = null;

            foreach ([self::ALL, self::FIVE] as $languages) {
                $this->switchTo($languages);
                self::ensureKernelShutdown();
                self::bootKernel();
                $files->remove($directory . '/content');

                if (self::$structure) {
                    foreach (self::ALL === $languages ? ['en'] : ['en', 'es'] as $locale) {
                        $files->dumpFile($directory . '/content/extra.' . $locale . '.md', "---\n{\"title\":\"Extra $locale\",\"slug\":\"extra\",\"excerpt\":\"\",\"imageAlt\":\"\"}\n---\nExtra body $locale");
                    }
                    $files->dumpFile($directory . '/content/polish.pl.md', "---\n{\"title\":\"Polish\",\"slug\":\"polish\",\"excerpt\":\"\",\"imageAlt\":\"\"}\n---\nPolish body");
                }
                $versions = [];

                foreach ($languages as $locale) {
                    $title = $locale . \count($languages);
                    $versions[$locale] = ['subject' => $title, 'body' => 'Body ' . $title];
                    $files->dumpFile($directory . '/content/example.' . $locale . '.md', "---\n{\"title\":\"$title\",\"slug\":\"example\",\"excerpt\":\"\",\"imageAlt\":\"\"}\n---\nBody $title");
                }
                // Unlike the omitted Polish version, the set explicitly replaces Spanish.
                $versions['es'] = ['subject' => 'Spanish ' . \count($languages), 'body' => 'Texto'];
                $files->dumpFile($directory . '/campaigns.json', json_encode([[
                    'id' => 'letter', 'name' => 'Letter', 'status' => 'draft', 'content' => $versions,
                ]], JSON_THROW_ON_ERROR));
                $loader = self::getContainer()->get(SetDemo::class);
                $set = DemoSet::read($root, 'sample');
                self::assertSame(self::ALL === $languages ? 'loaded' : 'replaced', $loader->loadSet($set, self::FIVE === $languages));
            }
            $report = self::getContainer()->get(DemoSetReport::class)->replacements('sample');
            $this->switchTo(self::ALL);
            self::ensureKernelShutdown();
            self::bootKernel();
            self::assertTrue(self::getContainer()->get(SiteLanguages::class)->allows('pl'));
            $table = self::$structure ? 'page_translation' : 'blog_post_translation';
            $titles = self::db()->fetchAllKeyValue("SELECT locale, title FROM $table WHERE slug = 'example'");
            self::assertCount(7, $titles);
            self::assertSame('en5', $titles['en']);
            self::assertSame('pl7', $titles['pl']);

            if (self::$structure) {
                self::assertSame('Polish', self::db()->fetchOne("SELECT title FROM page_translation WHERE slug = 'polish' AND locale = 'pl'"));
                self::assertSame('Extra es', self::db()->fetchOne("SELECT title FROM page_translation WHERE slug = 'extra' AND locale = 'es'"));
                self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM page_path WHERE locale = 'es' AND path = 'extra'"));

                foreach (['es' => 'Extra body es', 'pl' => 'Body pl7'] as $locale => $body) {
                    $fields = self::db()->fetchFirstColumn('SELECT fields FROM content_block_text WHERE locale = ?', [$locale]);
                    $texts = array_map(static fn (string $json): array => json_decode($json, true, flags: JSON_THROW_ON_ERROR), $fields);
                    self::assertContains($body, array_column($texts, 'body'));
                }
                $labels = self::db()->fetchOne("SELECT n.labels FROM navigation_entry n JOIN page p ON p.node_id = n.id JOIN page_translation t ON t.page_id = p.id WHERE t.locale = 'en' AND t.slug = 'example'");
            } else {
                $page = self::db()->fetchAssociative('SELECT labels, owner_id FROM managed_page WHERE id = ?', [$set->uuid('page', 'example')]);
                self::assertIsArray($page);
                self::assertSame('pl7', json_decode($page['labels'], true, flags: JSON_THROW_ON_ERROR)['pl'] ?? null);
                $labels = self::db()->fetchOne('SELECT labels FROM navigation_entry WHERE id = ?', [$page['owner_id']]);
            }
            $labels = json_decode((string) $labels, true, flags: JSON_THROW_ON_ERROR);
            self::assertSame('pl7', $labels['pl'] ?? null);
            self::assertSame('en5', $labels['en']);
            $versions = json_decode((string) self::db()->fetchOne("SELECT content FROM newsletter_campaign WHERE name = 'Letter'"), true, flags: JSON_THROW_ON_ERROR);
            self::assertSame('pl7', $versions['pl']['subject'] ?? null);
            self::assertSame('en5', $versions['en']['subject']);
            self::assertSame('Spanish 5', $versions['es']['subject']);
            self::assertContains('Content example replaced languages de, en, fr, it, nl and kept es, pl.', $report);
        } finally {
            $files->remove($root);
        }
    }

    private function texts(Client $client, string $url, bool $campaign, string $mode, bool $patch): void
    {
        $texts = [];

        foreach (self::ALL as $locale) {
            $texts[$locale] = $campaign ? ['subject' => $locale, 'body' => 'Body ' . $locale, 'preheader' => 'Intro'] : 'Notice ' . $locale;
        }

        $polish = $texts['pl'];

        if ('new' === $mode) {
            unset($texts['pl']);
        }

        if ($campaign) {
            $draft = $client->request('POST', $url, ['json' => ['name' => 'Draft', 'content' => $texts]])->toArray();
            $url .= '/' . $draft['id'];
            $body = ['version' => $draft['version'], 'name' => 'Edited'];
        } else {
            $body = $client->request('GET', $url)->toArray();
            unset($body['legal']['termsAvailable']);
            $body['cookieNotice'] = ['enabled' => true, 'texts' => $texts];
            self::assertSame(200, $client->request($patch ? 'PATCH' : 'PUT', $url, ['json' => $body])->getStatusCode());
        }
        $this->switchTo(self::FIVE);
        $incoming = array_intersect_key($texts, array_flip(self::FIVE));
        $incoming['en'] = $texts['de'];

        if ('omit' !== $mode) {
            $incoming['pl'] = match ($mode) {
                'echo'  => $polish,
                'empty' => $campaign ? [] : '',
                default => $texts['fr'],
            };
        }

        if ($campaign) {
            $body['content'] = $incoming;
        } else {
            if ('empty' === $mode) {
                $incoming['de'] = '';
                unset($texts['de']);
            }
            $body['cookieNotice']['texts'] = $incoming;
        }
        $response = $client->request($patch ? 'PATCH' : 'PUT', $url, ['json' => $body]);
        $refused = \in_array($mode, ['changed', 'new'], true);
        self::assertSame($refused ? 422 : 200, $response->getStatusCode(), $response->getContent(false));

        if ($refused) {
            self::assertSame('language_disabled', $response->toArray(false)['violations'][0]['code']);
        } else {
            $texts['en'] = $incoming['en'];
        }
        $this->switchTo(self::ALL);
        $fresh = $client->request('GET', $url)->toArray();
        self::assertEquals($texts, $campaign ? $fresh['content'] : $fresh['cookieNotice']['texts']);
    }

    private function media(Client $client, string $url, string $mode): void
    {
        $asset = $this->readyImage([]);
        $url .= $asset->id;
        $patch = static fn (array $data): \Symfony\Contracts\HttpClient\ResponseInterface => $client->request('PATCH', $url, [
            'headers' => ['Content-Type' => 'application/merge-patch+json'],
            'body'    => json_encode($data, JSON_THROW_ON_ERROR),
        ]);
        $fields = ['alt', 'title', 'caption'];
        $seed = array_fill_keys($fields, ['en' => 'Image', 'pl' => 'Canary']);

        $version = $patch(['version' => 1] + $seed)->toArray()['version'];
        $read = static function () use ($asset): array {
            $row = self::db()->fetchAssociative('SELECT alt,title,caption,version FROM media_asset WHERE id = ?', [$asset->id]);
            self::assertIsArray($row);

            return $row;
        };
        $before = $read();
        $this->switchTo(self::FIVE);

        if ('release' === $mode) {
            $client->request('POST', $url . '/release', ['json' => ['version' => $version, 'released' => true]])->toArray();
            // A release writes no alt text (#2598), so none reaches a language that is switched off now.
            self::assertSame($before['alt'], $read()['alt']);

            return;
        }

        foreach ($fields as $field) {
            $value = match ($mode) {
                'omit'    => [],
                'empty'   => ['pl' => null],
                'echo'    => ['pl' => 'Canary'],
                'changed' => ['pl' => 'Edited'],
                default   => ['es' => 'Added'],
            };
            $response = $patch(['version' => $version, $field => ['en' => 'Updated'] + $value]);

            if (\in_array($mode, ['changed', 'new'], true)) {
                self::assertSame(422, $response->getStatusCode());
                self::assertSame('language_disabled', $response->toArray(false)['violations'][0]['code']);
                self::assertStringNotContainsString('Canary', $response->getContent(false));
                self::assertSame($before, $read());
            } else {
                $version = $response->toArray()['version'];
                self::assertEquals(['en' => 'Updated', 'pl' => 'Canary'], json_decode($read()[$field], true));
            }
        }
    }

    private function termLifecycle(Client $client, string $url, string $case, bool $conflict): void
    {
        $id = $this->seed($client, $url, $case, ['en', 'pl']);
        $url .= $id;
        $update = static fn (array $translations): array => $client->request('PUT', $url, ['json' => ['translations' => $translations]])->toArray();
        $english = ['locale' => 'en', 'slug' => 'english', 'name' => 'English'];
        $update([$english, ['locale' => 'pl', 'slug' => 'second', 'name' => 'Polish']]);
        $aliases = static fn (): array => self::db()->fetchAllAssociative('SELECT * FROM blog_term_alias WHERE term_id = ? AND locale = ? ORDER BY id', [substr($id, 1), 'pl']);

        if ($conflict) {
            $other = ['translations' => [['locale' => 'pl', 'slug' => 'manual-pl', 'name' => 'Reuse']]];
            $base = dirname($url);
            $record = $client->request('POST', $base, ['json' => $other])->toArray();
            $url = $base . '/' . $record['id'];
            $this->switchTo(self::FIVE);
            $current = $client->request('POST', $url . '/trash', ['json' => ['confirm' => true, 'usageRevision' => $record['usageRevision']]])->toArray();
            $before = $aliases();
            self::assertNotEmpty($before);
            $deleted = $client->request('DELETE', $url . '?confirm=true&usageRevision=' . $current['usageRevision'], ['json' => []]);
            self::assertSame(409, $deleted->getStatusCode(), $deleted->getContent(false));
            self::assertSame('name_conflict', $deleted->toArray(false)['code']);
            self::assertSame('pl', $deleted->toArray(false)['locale']);
            self::assertSame($before, $aliases());
            self::assertSame($current, $client->request('GET', $url)->toArray());

            return;
        }
        $before = $aliases();
        self::assertNotEmpty($before);
        $this->switchTo(self::FIVE);
        $english['slug'] = 'edited';
        $current = $update([$english]);
        self::assertSame($before, $aliases());

        foreach (['trash', 'restore', 'trash'] as $action) {
            $current = $client->request('POST', $url . '/' . $action, ['json' => ['confirm' => true, 'usageRevision' => $current['usageRevision']]])->toArray();
            self::assertSame($before, $aliases());
            self::assertSame('second', array_column($current['translations'], 'slug', 'locale')['pl']);
        }
        $deleted = $client->request('DELETE', $url . '?confirm=true&usageRevision=' . $current['usageRevision'], ['json' => []]);
        self::assertSame(204, $deleted->getStatusCode(), $deleted->getContent(false));
        self::assertSame([], $aliases());
        self::assertSame([], self::db()->fetchFirstColumn('SELECT locale FROM blog_term_translation WHERE term_id = ?', [substr($id, 1)]));
    }

    private function structural(Client $client, string $url, string $case, string $mode): void
    {
        $id = substr($this->seed($client, $url, 'pages' === $case ? 'group' : $case, ['en', 'pl']), 1);
        $get = static fn (): array => $client->request('GET', $url)->toArray();

        $method = 'POST';

        if ('parent address' === $mode) {
            $revisions = static fn (): array => array_intersect_key($get(), array_flip(['revision', 'routesRevision']));
            $body = ['labels' => ['en' => 'Parent'], 'kind' => 'group', 'visible' => true, 'newTab' => false,
                'address'     => ['enabled' => false, 'slugs' => ['en' => ['slug' => 'parent', 'automatic' => false]]]];
            $parent = $client->request('POST', $url, ['json' => $body + $revisions()])->toArray()['selectedId'];
            $client->request('POST', $url . '/' . $id . '/move', ['json' => $revisions() + ['parentId' => $parent, 'confirmPaths' => true]])->toArray();
            $body['address']['enabled'] = true;
            $body += $revisions() + ['confirmPaths' => true];
            $endpoint = $url . '/' . $parent;
            $method = 'PUT';
        } elseif ('relocate' === $mode || 'safe move' === $mode) {
            $body = ['labels' => ['en' => 'Parent', 'pl' => 'Parent'], 'kind' => 'group', 'visible' => true, 'newTab' => false,
                'address'     => ['enabled' => true, 'slugs' => array_fill_keys(['en', 'pl'], ['slug' => 'parent', 'automatic' => false])]];
            $revisions = static fn (): array => array_intersect_key($get(), array_flip(['revision', 'routesRevision']));
            $parent = $client->request('POST', $url, ['json' => $body + $revisions()])->toArray()['selectedId'];
            $body = $revisions() + ['parentId' => 'safe move' === $mode ? null : $parent, 'confirmPaths' => true];
            $endpoint = $url . '/' . $id . '/move';
        } else {
            $other = ['translations' => [['locale' => 'en', 'slug' => 'other', 'name' => 'Other'], ['locale' => 'pl', 'slug' => 'other', 'name' => 'Other']]];

            if ('promotion' === $mode) {
                $other['parentId'] = $id;
            }
            $target = $client->request('POST', $url, ['json' => $other])->toArray()['id'];
            $revision = $client->request('GET', $url . '/' . $id)->toArray()['usageRevision'];
            $body = ['confirm' => true, 'usageRevision' => $revision] + ('merge' === $mode ? ['targetId' => $target] : ['confirmSlugChanges' => true]);
            $endpoint = $url . '/' . $id . ('merge' === $mode ? '/merge' : '/trash');
        }
        $this->switchTo(self::FIVE);
        $before = $get();
        $rows = static fn (): array => array_map(static fn (string $table): array => self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY 1, 2, 3, 4'), ['tree_node', 'blog_term_translation', 'blog_term_alias', 'public_address', 'page_path']);
        $stored = $rows();
        $response = $client->request($method, $endpoint, ['json' => $body]);

        if ('safe move' === $mode) {
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
            self::assertSame(array_slice($stored, 1), array_slice($rows(), 1));
            self::assertNotSame($before['revision'], $get()['revision']);

            return;
        }
        self::assertSame(409, $response->getStatusCode(), $response->getContent(false));
        self::assertSame('pl', $response->toArray(false)['locale']);
        $code = \in_array($mode, ['promotion', 'merge'], true) ? 'name_conflict' : 'route_collision';
        self::assertSame($code, $response->toArray(false)['code']);
        self::assertArrayHasKey('pageId', $response->toArray(false));
        self::assertStringNotContainsString('manual-pl', $response->getContent(false));
        self::assertSame($stored, $rows());
        self::assertSame($before, $get());
    }

    private function states(Client $client, string $url, bool $legacy, string $mode): void
    {
        $languages = \in_array($mode, ['new', 'empty new'], true) ? ['en'] : ['en', 'pl'];
        $translations = $texts = [];

        foreach ($languages as $locale) {
            $translations[] = ['locale' => $locale, 'title' => 'Title ' . $locale, 'slug' => 'guard-' . $locale]
                + ($legacy ? ['excerpt' => '', 'bodyMarkdown' => ''] : ['slugAutomatic' => false]);
            $texts[$locale] = ['body' => 'Text ' . $locale];
        }
        $blocks = [['type' => 'text', 'translations' => $texts]];
        $body = $legacy ? ['kind' => 'page', 'status' => 'draft', 'blocks' => $blocks] : [
            'type'     => 'page', 'entry' => ['root' => 'nav:main', 'parentId' => null, 'beforeId' => null],
            'contents' => [['new' => ['type' => 'section', 'name' => 'Guard', 'blocks' => $blocks]]],
        ];

        if ('derived withdraw' === $mode) {
            $body['status'] = 'published';
            $body['publishedAt'] = '2020-01-01T00:00:00Z';
        }
        $page = $client->request('POST', $url, ['json' => $body + ['translations' => $translations]])->toArray();
        $id = $page['id'];
        $url .= '/' . $id;
        $content = $legacy ? $id : $page['contents'][0]['contentId'];

        $explicitLabels = ['en' => 'Menu', 'pl' => 'Polish menu'];

        if (!$legacy && 'empty' === $mode) {
            self::db()->update('navigation_entry', ['labels' => json_encode($explicitLabels, JSON_THROW_ON_ERROR)], ['id' => $page['entryId']]);
        }

        if (str_starts_with($mode, 'derived')) {
            $this->switchTo(self::FIVE);

            if ('derived save' === $mode) {
                $client->request('PUT', $url, ['json' => ['version' => $page['version'], 'status' => 'published', 'publishedAt' => '2020-01-01T00:00:00Z', 'translations' => [$translations[0]]]])->toArray();
            } else {
                $client->request('POST', $url . ('derived publish' === $mode ? '/publish' : '/withdraw'), ['json' => []])->toArray();
            }
            $this->switchTo(self::ALL);
            $fresh = $client->request('GET', $url)->toArray();
            $states = array_column($fresh['languageStates'], 'state', 'locale');
            self::assertSame('derived withdraw' === $mode ? 'draft' : 'published', $states['en']);
            self::assertSame('derived withdraw' === $mode ? 'published' : 'draft', $states['pl']);

            return;
        }

        if (isset($translations[1])) {
            $transition = 'scheduled' === $mode ? ['to' => 'scheduled', 'publishAt' => '2031-03-04T11:00:00Z'] : ['to' => 'published'];

            if ($legacy) {
                $client->request('POST', '/api/admin/content/' . $id . '/languages/pl/state', ['json' => $transition])->toArray();
            } else {
                $this->publish($client, $url, 'pl', $transition);
            }
        }
        $protected = static function () use ($legacy, $content, $id): array {
            $data = [];
            $tables = ['content_language_state', 'content_snapshot'];

            if (!$legacy) {
                $tables = [...$tables, 'page_language_state', 'page_snapshot', 'page_translation', 'page_public_content', 'page_path'];
            }

            foreach ($tables as $table) {
                $pageTable = str_starts_with($table, 'page');
                $owner = $pageTable ? 'page_id' : 'content_id';
                $data[$table] = self::db()->fetchAllAssociative("SELECT * FROM $table WHERE $owner = ? AND locale = ?" . (str_ends_with($table, 'snapshot') ? ' ORDER BY id' : ''), [$pageTable ? $id : $content, 'pl']);
            }

            return $data;
        };

        if ('scheduled' === $mode) {
            $table = $legacy ? 'content_language_state' : 'page_language_state';
            self::db()->update($table, ['publish_at' => '2000-01-01 00:00:00'], [($legacy ? 'content_id' : 'page_id') => $id, 'locale' => 'pl']);
        }
        $before = $protected();

        if (isset($translations[1])) {
            self::assertNotEmpty($before['content_snapshot']);
        }
        $this->switchTo(self::FIVE);
        $read = $client->request('GET', $url)->toArray();

        if (!$legacy && 'copy page' === $mode) {
            $count = self::db()->fetchOne('SELECT COUNT(*) FROM page');
            $response = $client->request('POST', $url . '/copy', ['json' => ['entry' => ['root' => 'nav:main'], 'version' => $read['version'], 'sharedIds' => []]]);
            self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
            self::assertSame('language_disabled', $response->toArray(false)['violations'][0]['code']);
            self::assertSame($count, self::db()->fetchOne('SELECT COUNT(*) FROM page'));
            self::assertSame($before, $protected());

            return;
        }

        if ('scheduled' === $mode) {
            $scheduler = $legacy ? self::getContainer()->get(ChangeLanguageState::class) : self::getContainer()->get(PagePublication::class);
            $scheduler->promoteDue();
            self::assertSame($before, $protected());
        }

        if (str_starts_with($mode, 'restore') || str_starts_with($mode, 'bulk')) {
            $isContent = str_ends_with($mode, 'contents');
            $base = $isContent ? '/api/admin/contents' : '/api/admin/pages';
            $resource = $isContent ? $content : $id;
            $version = $isContent ? $client->request('GET', $base . '/' . $content)->toArray()['version'] : $read['version'];
            $items = [['id' => $resource, 'version' => $version]];

            if ('bulk conflict' === $mode) {
                $this->switchTo(self::ALL);
                $body['entry']['parentId'] = self::db()->fetchOne('SELECT node_id FROM page WHERE id = ?', [$id]);
                $child = $client->request('POST', $base, ['json' => $body + ['translations' => $translations]])->toArray();
                $body['entry']['parentId'] = null;
                $translations[0]['slug'] = 'another';
                $first = $client->request('POST', $base, ['json' => $body + ['translations' => [$translations[0]]]])->toArray();
                array_unshift($items, ['id' => $first['id'], 'version' => $first['version']]);
                $this->switchTo(self::FIVE);
            }

            foreach (['trash', 'bulk conflict' === $mode ? 'delete' : 'restore'] as $action) {
                if ('restore' === $action && !$legacy && !$isContent) {
                    $this->seed($client, '/api/admin/structure', 'structure', ['en']);
                    self::assertSame($before, $protected());
                }

                if (str_starts_with($mode, 'bulk')) {
                    if (!$isContent) {
                        foreach ($items as $index => $selected) {
                            $items[$index]['publicationRevision'] = $client->request('GET', $base . '/' . $selected['id'])->toArray()['publicationRevision'];
                        }
                    }
                    $response = $client->request('POST', $base . '/bulk', ['json' => ['action' => $action, 'items' => $items] + ($isContent ? [] : ['confirmPaths' => true])]);

                    if ('delete' === $action) {
                        self::assertSame(409, $response->getStatusCode(), $response->getContent(false));
                        self::assertSame('route_collision', $response->toArray(false)['code']);
                        self::assertSame(2, (int) self::db()->fetchOne('SELECT COUNT(*) FROM page WHERE trashed = TRUE'));
                        self::assertTrue(isset($child));
                        self::assertSame('guard-pl/guard-pl', self::db()->fetchOne("SELECT path FROM page_path WHERE page_id = ? AND locale = 'pl'", [$child['id']]));
                    } else {
                        self::assertSame(array_fill(0, count($items), true), array_column($response->toArray()['items'], 'changed'));
                    }
                } else {
                    $response = $client->request('POST', ($isContent ? $base . '/' . $content : $url) . '/' . $action, ['json' => ['version' => $version] + ($legacy || $isContent ? [] : ['publicationRevision' => $client->request('GET', $url)->toArray()['publicationRevision']])]);
                    self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
                }
                ++$version;

                foreach ($items as &$item) {
                    ++$item['version'];
                }
                unset($item);
                self::assertSame($before, $protected());
            }

            if ('bulk conflict' !== $mode) {
                $target = $isContent ? $base . '/' . $content : $url;
                self::assertSame(200, $client->request('POST', $target . '/trash', ['json' => ['version' => $version] + ($legacy || $isContent ? [] : ['publicationRevision' => $client->request('GET', $url)->toArray()['publicationRevision']])])->getStatusCode());
                $response = $client->request('DELETE', $target, ['json' => $legacy ? [] : ['version' => $version + 1] + ($isContent ? [] : ['publicationRevision' => $client->request('GET', $url)->toArray()['publicationRevision']])]);
                self::assertContains($response->getStatusCode(), [200, 204], $response->getContent(false));

                foreach ($protected() as $table => $records) {
                    if ($legacy || $isContent === str_starts_with($table, 'content')) {
                        self::assertSame([], $records, $table);
                    }
                }
            }

            return;
        }
        $translations[0]['title'] = 'Edited';

        if ('omit' === $mode) {
            unset($translations[1]);
        } elseif ('empty' === $mode || 'empty new' === $mode) {
            $translations[1] = ['locale' => 'pl', 'title' => []];
        } elseif (\in_array($mode, ['changed', 'new', 'malformed'], true)) {
            $translations[1] = ['locale' => 'pl', 'title' => 'malformed' === $mode ? 42 : 'Forbidden'];
        } else {
            $translations[1] = array_column($read['translations'], null, 'locale')['pl'];
            unset($translations[1]['path'], $translations[1]['parentPath'], $translations[1]['formerPaths']);
        }
        $save = ['version' => $read['version'], 'translations' => $translations];

        if ($legacy) {
            $save['status'] = 'draft';
            $save['blocks'] = [['type' => 'text', 'translations' => ['en' => ['body' => 'Added']]], ...$read['blocks']];
            unset($save['blocks'][1]['unavailable']);
        } else {
            $detail = $client->request('GET', '/api/admin/contents/' . $content)->toArray();
            $save['contents'] = [['contentId' => $content, 'version' => $detail['version'], 'name' => 'Edited', 'blocks' => $detail['blocks']]];

            if ('omit' === $mode || 'empty new' === $mode) {
                $save['translations'] = [...$translations, ['locale' => 'de', 'title' => 'Beispiel']];
            }
        }
        $response = $client->request('PUT', $url, ['json' => $save]);

        if (\in_array($mode, ['changed', 'new', 'malformed'], true)) {
            self::assertSame(422, $response->getStatusCode());

            if ('malformed' !== $mode) {
                self::assertSame('language_disabled', $response->toArray(false)['violations'][0]['code']);
            }
            self::assertSame($read, $client->request('GET', $url)->toArray());
            self::assertSame($before, $protected());

            return;
        }
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        self::assertSame($before, $protected());

        if ($legacy) {
            foreach (['publish', 'withdraw'] as $action) {
                $client->request('POST', $url . '/' . $action, ['json' => []])->toArray();
                self::assertSame($before, $protected());
            }
        } else {
            if (\in_array($mode, ['omit', 'empty new', 'empty'], true)) {
                $labels = self::db()->fetchOne('SELECT labels FROM navigation_entry WHERE id = ?', [$page['entryId']]);
                self::assertSame('empty' === $mode ? $explicitLabels : [], json_decode((string) $labels, true, flags: JSON_THROW_ON_ERROR));
            }
            $this->publish($client, $url, 'en');
            self::assertSame($before, $protected());
            $current = $client->request('GET', $url)->toArray();
            $client->request('POST', '/api/admin/pages/bulk', ['json' => ['action' => 'withdraw', 'items' => [['id' => $id, 'version' => $current['version'], 'publicationRevision' => $current['publicationRevision']]]]])->toArray();
            self::assertSame($before, $protected());
        }
        $this->switchTo(self::ALL);
        $fresh = $client->request('GET', $url)->toArray();
        $states = array_column($fresh[$legacy ? 'languageStates' : 'languages'], 'state', 'locale');
        self::assertSame('draft', $states['en']);
        self::assertSame('Edited', array_column($fresh['translations'], 'title', 'locale')['en']);

        if (2 === \count($languages)) {
            self::assertSame('scheduled' === $mode ? 'scheduled' : 'published', $states['pl']);
            self::assertSame('Title pl', array_column($fresh['translations'], 'title', 'locale')['pl']);
        }
    }

    /** @param array<string,string> $transition */
    private function publish(Client $client, string $url, string $locale, array $transition = ['to' => 'published']): void
    {
        $check = $client->request('GET', $url . '/publication-check?locale=' . $locale)->toArray();
        $states = $client->request('GET', $url . '/languages')->toArray()['languages'];
        $client->request('POST', $url . '/languages/' . $locale . '/state', ['json' => [
            ...$transition, 'revision' => array_column($states, 'version', 'locale')[$locale],
            'checkRevision'            => $check['checkRevisions'][$locale],
        ]])->toArray();
    }

    private function blocks(Client $client, string $url, string $case, string $mode): void
    {
        $legacy = 'legacy blocks' === $case;
        $gallery = \in_array($mode, ['prepend', 'swap', 'remove', 'add', 'reorder', 'aligned', 'duplicate', 'remove first', 'gallery changed'], true);
        $opaque = \in_array($mode, ['opaque', 'replace', 'downgrade', 'opaque echo'], true);
        $translations = [['locale' => 'en', 'title' => 'Title', 'slug' => 'guard', 'excerpt' => '', 'bodyMarkdown' => '']];
        $body = $legacy ? ['kind' => 'page', 'status' => 'draft', 'translations' => $translations] : ['type' => 'section', 'name' => 'Guard'];
        $text = ['type' => 'text', 'translations' => ['en' => ['body' => 'Original']]];

        if (!\in_array($mode, ['new', 'empty new'], true)) {
            $text['translations']['pl'] = ['body' => 'Hidden canary'];
            $text['omittedIn'] = ['pl'];
        }
        $seed = [$text];
        $expected = $images = [];

        if ($gallery) {
            [$a, $b, $x] = array_map(fn (): array => ['media' => $this->readyImage()->id], range(1, 3));
            [$one, $two, $three] = [['alt'        => 'One'], ['alt' => 'Two'], ['alt' => 'Three']];
            $seed[] = ['type' => 'gallery', 'shared' => ['images' => [$a, $b, $a]], 'translations' => ['pl' => ['images' => [$one, $two, $three]]]];
            [$images, $expected] = match ($mode) {
                'prepend'                => [[$x, $a, $b, $a], [[], $one, $two, $three]],
                'add'                    => [[$a, $b, $a, $x], [$one, $two, $three, []]],
                'swap'                   => [[$b, $a, $a], [$two, $one, $three]],
                'remove', 'remove first' => [[$b, $a], [$two, $one]],
                'duplicate'              => [[$a, $a, $a, $b], [$one, $three, [], $two]],
                default                  => [[$a, $a, $b], [$one, $three, $two]],
            };
        }

        if ($opaque) {
            $seed = [$text, $text, $text, $text];
        }
        $response = $client->request('POST', $url, ['json' => $body + ['blocks' => $seed]]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));
        $id = $response->toArray()['id'];
        $url .= '/' . $id;

        if ($opaque) {
            self::db()->update('content_block', ['type' => 'x-gone'], ['content_id' => $id, 'position' => 1]);
            self::db()->update('content_block', ['type_version' => 99], ['content_id' => $id, 'position' => 2]);
        }
        $this->switchTo(self::FIVE);
        $original = $client->request('GET', $url)->toArray();
        self::assertFalse(self::getContainer()->get(SiteLanguages::class)->allows('pl'));
        $blocks = $original['blocks'];

        foreach ($blocks as &$block) {
            unset($block['unavailable']);
        }
        unset($block);
        $blocks[0]['translations']['en']['body'] = 'Edited';
        $blocks[0]['omittedIn'] = [];

        if ('omit' === $mode) {
            unset($blocks[0]['translations']['pl']);
        } elseif ('empty' === $mode || 'empty new' === $mode) {
            $blocks[0]['translations']['pl'] = null;
            $blocks[0]['translations']['es'] = '';
        } elseif (\in_array($mode, ['changed', 'new', 'malformed'], true)) {
            $blocks[0]['translations']['pl'] = ['body' => 'malformed' === $mode ? 42 : 'Forbidden'];
        } elseif ('opaque' === $mode) {
            $blocks = [$blocks[0], $blocks[3]];
        } elseif ('replace' === $mode) {
            $blocks[1]['type'] = 'text';
        } elseif ('downgrade' === $mode) {
            $blocks[2]['version'] = 1;
        } elseif ('opaque echo' === $mode) {
            $blocks[1]['omittedIn'] = [];
            $blocks[2]['omittedIn'] = [];
        }

        if ($gallery) {
            $blocks[1]['shared']['images'] = $images;

            if ('remove first' === $mode) {
                // The editor slices both arrays. The first stored occurrence still wins.
                array_shift($blocks[1]['translations']['pl']['images']);
            } elseif ('gallery changed' === $mode) {
                $blocks[1]['translations']['pl']['images'][0]['alt'] = 'Forbidden';
            } elseif ('aligned' === $mode) {
                $blocks[1]['translations']['pl']['images'] = $expected;
            }
        }
        $count = self::db()->fetchOne('SELECT COUNT(*) FROM content_block');

        if ('standalone' === $mode) {
            $response = $client->request('POST', $url . '/copy', ['json' => ['name' => 'Copy']]);
        } elseif ('copy' === $case) {
            $response = $client->request('POST', '/api/admin/pages', ['json' => [
                'type'         => 'page', 'entry' => ['root' => 'nav:main', 'parentId' => null, 'beforeId' => null],
                'translations' => [['locale' => 'en', 'title' => 'Copy', 'slug' => 'copy', 'slugAutomatic' => false]],
                'contents'     => [['copyOf' => $id, 'name' => 'Copy', 'blocks' => $blocks]],
            ]]);
        } else {
            unset($body['type']);
            $response = $client->request('PUT', $url, ['json' => $body + ['version' => $original['version'], 'blocks' => $blocks]]);
        }

        if (\in_array($mode, ['changed', 'new', 'malformed', 'downgrade', 'replace', 'gallery changed'], true)) {
            self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
            self::assertSame('validation', $response->toArray(false)['code']);

            if (\in_array($mode, ['changed', 'new', 'gallery changed'], true)) {
                self::assertSame('language_disabled', $response->toArray(false)['violations'][0]['code']);
            }
            self::assertStringNotContainsString('Hidden canary', $response->getContent(false));
            self::assertSame($count, self::db()->fetchOne('SELECT COUNT(*) FROM content_block'));
            self::assertSame($original, $client->request('GET', $url)->toArray());

            return;
        }
        self::assertContains($response->getStatusCode(), [200, 201], $response->getContent(false));

        if ('copy' === $case) {
            $copy = $response->toArray();
            $url = '/api/admin/contents/' . ($copy['contents'][0]['contentId'] ?? $copy['id']);
        }
        $this->switchTo(self::ALL);
        $fresh = $client->request('GET', $url)->toArray()['blocks'];
        self::assertTrue(self::getContainer()->get(SiteLanguages::class)->allows('pl'));
        self::assertSame('standalone' === $mode ? 'Original' : 'Edited', $fresh[0]['translations']['en']['body']);

        if ('copy' === $case) {
            self::assertNotSame($original['blocks'][0]['id'], $fresh[0]['id']);
        } else {
            self::assertSame(array_column($original['blocks'], 'id'), array_column($fresh, 'id'));
        }

        if ($opaque) {
            self::assertSame(array_slice($original['blocks'], 1), array_slice($fresh, 1));
        }

        if ($gallery) {
            self::assertSame($images, $fresh[1]['shared']['images']);
            self::assertSame($expected, $fresh[1]['translations']['pl']['images']);
        }

        if ('empty new' === $mode) {
            self::assertArrayNotHasKey('pl', $fresh[0]['translations']);
            self::assertArrayNotHasKey('es', $fresh[0]['translations']);
        } else {
            self::assertSame('Hidden canary', $fresh[0]['translations']['pl']['body'] ?? null);
            self::assertSame(['pl'], $fresh[0]['omittedIn']);
        }
    }

    /** @param list<string> $languages */
    private function switchTo(array $languages): void
    {
        $_SERVER['APP_LOCALES'] = json_encode($languages, JSON_THROW_ON_ERROR);
        self::db()->executeStatement('UPDATE settings SET locales = ?', [$_SERVER['APP_LOCALES']]);
    }

    /** @param list<string> $languages */
    private function seed(Client $client, string $url, string $case, array $languages): string
    {
        $labels = $slugs = $posts = $terms = [];

        foreach ($languages as $locale) {
            $labels[$locale] = 'Canary ' . $locale;
            $slug = 'manual-' . $locale;
            $slugs[$locale] = ['slug' => $slug, 'automatic' => false];
            $posts[] = ['locale' => $locale, 'slug' => $slug, 'title' => 'Title ' . $locale, 'excerpt' => 'Intro ' . $locale, 'bodyMarkdown' => 'Body ' . $locale, 'seoTitle' => 'SEO ' . $locale, 'noindex' => true];
            $terms[] = ['locale' => $locale, 'slug' => $slug, 'name' => $labels[$locale]];
        }
        $state = $client->request('GET', $url)->toArray();
        $revision = array_intersect_key($state, array_flip(['revision', 'routesRevision']));
        $body = match ($case) {
            'post', 'page'       => ['kind' => $case, 'status' => 'draft', 'categoryIds' => 'post' === $case ? [Term::DEFAULT_ID] : [], 'translations' => $posts],
            'categories', 'tags' => ['translations' => $terms],
            'list'               => ['key' => 'canary', 'names' => $labels, 'public' => false],
            'mail'               => ['version' => 0, 'label' => 'Mailbox', 'fromName' => 'Basic', 'signature' => $labels,
                'smtp'                         => ['host' => 'smtp4dev', 'port' => 2525, 'encryption' => 'none', 'username' => ''],
                'imap'                         => ['host' => '', 'port' => 993, 'encryption' => 'tls', 'username' => '']],
            'taxonomy root', 'navigation root', 'structure root' => ['labels' => $labels],
            default                                              => ['labels' => $labels, 'visible' => true, 'newTab' => false] + match ($case) {
                'navigation' => ['target' => ['type' => 'page', 'value' => 'blog']],
                'link'       => ['kind' => 'link', 'target' => ['type' => 'link', 'value' => 'https://example.org/news']],
                'listing'    => ['kind' => 'listing', 'page' => ['slugs' => $slugs]],
                'managed'    => ['kind' => 'page', 'page' => ['slugs' => $slugs], 'content' => ['status' => 'draft', 'translations' => $posts]],
                default      => ['kind' => 'group', 'address' => ['enabled' => true, 'slugs' => $slugs]],
            },
        };
        $response = $client->request('mail' === $case ? 'PUT' : 'POST', $url, ['json' => $revision + $body]);
        self::assertContains($response->getStatusCode(), [200, 201], $response->getContent(false));
        $result = $response->toArray();

        if ('mail' === $case) {
            return '';
        }
        $column = str_ends_with($case, 'root') ? 'key' : 'id';
        $id = $result['id'] ?? array_first(array_diff(array_column($result['items'], $column), array_column($state['items'], $column)));
        self::assertIsString($id);

        return '/' . $id;
    }

    /** @return array<string,mixed> */
    private function read(Client $client, string $url, string $case, string $id): array
    {
        if (str_contains($url, '/blog/') && !str_ends_with($case, 'root')) {
            $record = $client->request('GET', $url . $id)->toArray();

            return ['translations' => array_column($record['translations'], null, 'locale')] + array_intersect_key($record, array_flip(['version', 'status']));
        }
        $state = $client->request('GET', $url)->toArray();

        if ('mail' === $case) {
            foreach (['smtp', 'imap'] as $protocol) {
                $state[$protocol] = array_intersect_key($state[$protocol], array_flip(['host', 'port', 'username', 'encryption']));
            }

            return array_intersect_key($state, array_flip(['version', 'label', 'fromName', 'smtp', 'imap', 'signature']));
        }

        if ('list' === $case) {
            return array_intersect_key(array_column($state['lists'], null, 'id')[substr($id, 1)], array_flip(['key', 'names', 'public']));
        }
        $root = str_ends_with($case, 'root');
        $item = array_column($state['items'], null, $root ? 'key' : 'id')[substr($id, 1)];
        $body = ['revision' => $state['revision'], 'labels' => $item['labels']];

        if ($root) {
            return $body;
        }
        $body += ['visible' => $item['visible'], 'newTab' => $item['newTab']];

        if (str_ends_with($url, '/navigation')) {
            return $body + ['target' => $item['target']];
        }
        $body['routesRevision'] = $state['routesRevision'];

        if ('link' === $case) {
            return $body + ['kind' => 'link', 'target' => $item['target']];
        }

        if (isset($item['address'])) {
            return $body + ['kind' => 'group', 'address' => array_intersect_key($item['address'], array_flip(['enabled', 'slugs', 'mode', 'depth']))];
        }
        $page = array_column($state['pages'], null, 'ownerId')[substr($id, 1)];

        return $body + ['kind' => $page['kind'], 'page' => array_intersect_key($page, array_flip(['version', 'id', 'slugs']))];
    }

    /** @return array<string,mixed> */
    private function storage(string $case, string $id): array
    {
        $rows = match ($case) {
            'post', 'page'                                       => self::db()->fetchAllAssociative('SELECT * FROM blog_post_translation WHERE post_id = ? ORDER BY locale', [substr($id, 1)]),
            'categories', 'tags'                                 => self::db()->fetchAllAssociative('SELECT * FROM blog_term_translation WHERE term_id = ? ORDER BY locale', [substr($id, 1)]),
            'taxonomy root', 'navigation root', 'structure root' => self::db()->fetchAllAssociative('SELECT tree_key, labels FROM tree_root WHERE tree_key = ?', [substr($id, 1)]),
            'mail'                                               => TableSnapshot::rows(self::db()->fetchAllAssociative('SELECT id, signature, version FROM mail_account')),
            'list'                                               => self::db()->fetchAllAssociative('SELECT id, names FROM newsletter_list WHERE id = ?', [substr($id, 1)]),
            default                                              => self::db()->fetchAllAssociative('SELECT id, labels, address FROM navigation_entry WHERE id = ?', [substr($id, 1)]),
        };

        if (\in_array($case, ['managed', 'listing'], true)) {
            $page = self::db()->fetchAssociative('SELECT id, labels, slugs FROM managed_page WHERE owner_id = ?', [substr($id, 1)]);
            self::assertIsArray($page);
            $rows[] = $page;
        }
        self::assertNotEmpty($rows);
        $protected = [];

        foreach ($rows as $row) {
            if (isset($row['locale'])) {
                if (\in_array($row['locale'], ['es', 'pl'], true)) {
                    $protected[] = $row;
                }

                continue;
            }
            $maps = ['id' => $row['id'] ?? $row['tree_key']];

            foreach (['labels', 'names', 'signature', 'slugs', 'address'] as $column) {
                if (isset($row[$column])) {
                    $value = json_decode($row[$column], true, flags: JSON_THROW_ON_ERROR);

                    // One supported database does not guarantee JSON key order. Check it on SQLite only.
                    if (self::db()->getDatabasePlatform() instanceof SQLitePlatform) {
                        $maps[$column . 'Order'] = array_keys($value['slugs'] ?? $value);
                    }
                    $maps[$column] = array_intersect_key($value['slugs'] ?? $value, ['es' => true, 'pl' => true]);
                }
            }
            $protected[] = $maps;
        }

        return ['protected' => $protected, 'rows' => $rows];
    }
}
