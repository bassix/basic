<?php

declare(strict_types=1);

namespace App\Tests\Functional\Media;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Application\BlogBody;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Infrastructure\BlogMediaUsages;
use App\Core\Blog\Infrastructure\Persistence\DefaultCategorySeeder;
use App\Core\Identity\Domain\Profile;
use App\Core\Media\Application\MediaAdmin;
use App\Core\Media\Application\MediaUsageProvider;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Infrastructure\DoctrineMediaAdmin;
use App\Core\Site\Application\SiteBrandReader;
use App\Core\Site\Domain\Settings;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StorageRecords;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\NullLogger;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

final class MediaAdminTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;
    private string $id = '';
    private string $storage = '';

    protected function setUp(): void
    {
        $this->storage = self::getContainer()->getParameter('app.media_dir');
        $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('a', 64), origin: 'project_gallery');
        $this->id = $asset->id;
        $asset->alt = ['en' => 'A mountain', 'de' => 'Ein Berg'];
        $asset->title = ['en' => 'Alpine'];
        $asset->key = 'mountain';
        [$asset->width, $asset->height] = [160, 80];
        $asset->addVariant(160, 80, 16);
        $asset->markReady();
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $entities->persist($asset);
        $entities->flush();

        foreach (['private/' . $this->id . '/original', 'public/' . $this->id . '/v1-' . $asset->hash . '/160.webp', 'protected/' . $this->id . '/document', 'private/work/' . $this->id . '/partial.webp'] as $file) {
            new Filesystem()->mkdir(dirname($this->storage . '/' . $file));
            file_put_contents($this->storage . '/' . $file, 'synthetic pixels');
        }
    }

    protected function tearDown(): void
    {
        foreach (['private/', 'public/', 'protected/', 'private/work/'] as $prefix) {
            new Filesystem()->remove($this->storage . '/' . $prefix . $this->id);
        }
        new Filesystem()->remove($this->storage . '/private/tombstones/' . $this->id . '.json');
        parent::tearDown();
    }

    public function testSearchPagingMetadataMergeVersionAndDeletion(): void
    {
        $client = $this->client(Profile::Editorial);

        foreach (['Alpine', 'ALPINE'] as $query) {
            $response = $client->request('GET', '/api/admin/media?q=' . $query . '&limit=24');
            $page = $response->toArray();
            self::assertSame(['items', 'total', 'page', 'pages'], array_keys($page));
            self::assertSame(1, $page['total']);
            self::assertSame('project_gallery', $page['items'][0]['origin']);
            self::assertSame($this->id, $page['items'][0]['id']);
            self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
            self::assertStringNotContainsString('private', $response->getContent());
            self::assertStringNotContainsString('hash', $response->getContent());
        }
        self::assertSame(0, $client->request('GET', '/api/admin/media?q=unmatched')->toArray()['total']);
        self::assertSame([], $client->request('GET', '/api/admin/media?page=2&limit=24')->toArray()['items']);
        $item = $this->send($client, 'PATCH', ['version' => 1, 'alt' => ['en' => null, 'fr' => 'Montagne'], 'title' => ['de' => 'Alpen'], 'key' => null])->toArray();
        self::assertSame(['de' => 'Ein Berg', 'fr' => 'Montagne'], $item['alt']);
        self::assertSame(['en' => 'Alpine', 'de' => 'Alpen'], $item['title']);
        self::assertNull($item['key']);
        self::assertSame(2, $item['version']);
        self::assertSame(2, $this->send($client, 'PATCH', ['version' => 2])->toArray()['version']);
        $snapshot = $this->snapshot();
        $conflict = $this->send($client, 'PATCH', ['version' => 1, 'key' => 'stale']);
        self::assertSame(409, $conflict->getStatusCode());
        self::assertSame('version_conflict', $conflict->toArray(false)['code']);
        self::assertSame($snapshot, $this->snapshot());
        self::assertSame([], $client->request('GET', '/api/admin/media/' . $this->id . '/usages')->toArray()['items']);
        self::assertSame(200, $this->send($client, 'TRASH', ['version' => 2])->getStatusCode());
        self::assertSame(204, $this->send($client, 'DELETE', ['version' => 3])->getStatusCode());
        self::assertSame([], self::db()->fetchAllAssociative('SELECT * FROM media_asset WHERE id = ?', [$this->id]));

        foreach (['private/', 'public/', 'protected/', 'private/work/'] as $prefix) {
            self::assertDirectoryDoesNotExist($this->storage . '/' . $prefix . $this->id);
        }
    }

    public function testSummaryCountsAssetsBytesAndUnreleased(): void
    {
        self::db()->executeStatement('UPDATE media_asset SET original_bytes = 2048 WHERE id = ?', [$this->id]);

        foreach ([Profile::Editorial, Profile::Admin] as $profile) {
            $summary = $this->client($profile)->request('GET', '/api/admin/media-summary')->toArray();
            self::assertSame(['count', 'bytes', 'notReleased', 'recent', 'trashed'], array_keys($summary));
            self::assertSame(1, $summary['count']);
            self::assertSame(0, $summary['trashed']);
            self::assertSame(2048, $summary['bytes']);
            self::assertSame(1, $summary['notReleased'], 'A never released asset is protected.');
            self::assertSame($this->id, $summary['recent'][0]['id']);
            self::assertSame(['id', 'filename', 'uploadedAt'], array_keys($summary['recent'][0]));
        }
    }

    public function testForbiddenAndAnonymousRequestsExposeNothingAndChangeNothing(): void
    {
        $snapshot = $this->snapshot();

        foreach ([Profile::Contact, null] as $profile) {
            $client = $this->client($profile);

            foreach (['', '/' . $this->id, '/' . $this->id . '/usages'] as $suffix) {
                $response = $client->request('GET', '/api/admin/media' . $suffix);
                self::assertSame($profile instanceof Profile ? 403 : 401, $response->getStatusCode());
                self::assertStringNotContainsString($this->id, $response->getContent(false));
                self::assertArrayNotHasKey('items', $response->toArray(false));
            }

            foreach (['PATCH', 'DELETE'] as $method) {
                self::assertSame($profile instanceof Profile ? 403 : 401, $this->send($client, $method, ['version' => 1, 'key' => 'forbidden'])->getStatusCode());
                self::assertSame($snapshot, $this->snapshot());
            }
        }
        $client = $this->client(Profile::Admin);

        foreach (['https://evil.invalid', ''] as $origin) {
            self::assertSame(403, $this->send($client, 'PATCH', ['version' => 1, 'key' => 'forged'], $origin)->getStatusCode());
            self::assertSame($snapshot, $this->snapshot());
        }
        self::assertSame(200, $client->request('GET', '/api/admin/media/' . $this->id)->getStatusCode());
    }

    public function testInvalidPatchesDoNotPartiallyChangeRecordsOrFiles(): void
    {
        $client = $this->client(Profile::Editorial);
        $snapshot = $this->snapshot();

        foreach ([[], ['version' => '1'], ['version' => 1, 'origin' => 'blog'], ['version' => 1, 'unknown' => true], ['version' => 1, 'alt' => null], ['version' => 1, 'alt' => []], ['version' => 1, 'alt' => ['xx' => 'invalid']], ['version' => 1, 'title' => ['en' => str_repeat('x', 501)]], ['version' => 1, 'alt' => ['en' => 'Valid'], 'key' => '../private']] as $patch) {
            self::assertSame(422, $this->send($client, 'PATCH', $patch)->getStatusCode());
            self::assertSame($snapshot, $this->snapshot());
        }
    }

    public function testAnEditorNamesThePublicAddressBeforeTheReleaseAndFindsTheFileByThatName(): void
    {
        $client = $this->client(Profile::Editorial);
        $item = $client->request('GET', '/api/admin/media/' . $this->id)->toArray();
        self::assertSame('project_gallery', $item['origin']);
        self::assertNull($item['publicName']);
        self::assertSame('alpine', $item['publicNameSuggestion'], 'The rule is the server\'s: the form shows what the release would take.');
        self::assertSame([null, 'alpine'], array_map(static fn (string $key): mixed => $client->request('GET', '/api/admin/media?limit=24')->toArray()['items'][0][$key], ['publicName', 'publicNameSuggestion']));
        self::assertSame(0, $client->request('GET', '/api/admin/media?q=mountain-view')->toArray()['total']);
        $named = $this->send($client, 'PATCH', ['version' => 1, 'publicName' => 'mountain-view'])->toArray();
        self::assertSame(['mountain-view', 'alpine', 2, null], [$named['publicName'], $named['publicNameSuggestion'], $named['version'], $named['publicUrl']]);
        self::assertSame('mountain-view', self::db()->fetchOne('SELECT public_name FROM media_asset WHERE id = ?', [$this->id]));
        self::assertSame($this->id, $client->request('GET', '/api/admin/media?q=MOUNTAIN-view')->toArray()['items'][0]['id'] ?? null, 'The library finds a file by its public name.');
        self::assertSame(0, $client->request('GET', '/api/admin/media?q=mountain_view')->toArray()['total'], 'The search stays literal.');
        self::assertSame(2, $this->send($client, 'PATCH', ['version' => 2, 'publicName' => 'mountain-view'])->toArray()['version'], 'The same name is no change.');
        $snapshot = $this->snapshot();

        // The form, and the names Windows cannot store: the rule puts the kind behind them, a typed one is refused.
        foreach (['Mountain', 'a--b', '-a', 'a-', 'a_b', 'a b', 'ä', 'a/b', '..', '', str_repeat('a', 81), 'con', 'nul', 'lpt1', 12, true, ['a'], ['en' => 'a']] as $invalid) {
            $refused = $this->send($client, 'PATCH', ['version' => 2, 'title' => ['en' => 'Not saved'], 'publicName' => $invalid]);
            self::assertSame(422, $refused->getStatusCode(), json_encode($invalid, JSON_THROW_ON_ERROR));
            self::assertSame([['field' => 'publicName', 'code' => 'invalid']], $refused->toArray(false)['violations'] ?? null);
            self::assertSame($snapshot, $this->snapshot());
        }

        // R-95-05a: a name with what the website masks is refused with its own reason, by the same function.
        foreach (['call-0211-7654321', '0049-211-7654321-office'] as $contact) {
            self::assertNotSame(str_replace('-', ' ', $contact), \App\Core\Shared\Domain\ContentContacts::omit(str_replace('-', ' ', $contact)), 'The website masks this text.');
            $refused = $this->send($client, 'PATCH', ['version' => 2, 'publicName' => $contact]);
            self::assertSame([422, [['field' => 'publicName', 'code' => 'contact_data']]], [$refused->getStatusCode(), $refused->toArray(false)['violations'] ?? null]);
            self::assertSame($snapshot, $this->snapshot());
        }
        self::assertSame(3, $this->send($client, 'PATCH', ['version' => 2, 'publicName' => 'team-2024'])->toArray()['version'], 'A year is no telephone number.');
        self::assertSame(4, $this->send($client, 'PATCH', ['version' => 3, 'publicName' => 'mountain-view'])->toArray()['version']);
        $snapshot = $this->snapshot();
        // Two editors: the second one's version is old, as for the title.
        $conflict = $this->send($client, 'PATCH', ['version' => 1, 'publicName' => 'second-editor']);
        self::assertSame([409, 'version_conflict'], [$conflict->getStatusCode(), $conflict->toArray(false)['code']]);
        self::assertSame($snapshot, $this->snapshot());
        self::assertSame(403, $this->send($this->client(Profile::Contact), 'PATCH', ['version' => 4, 'publicName' => 'not-mine'])->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());
        // An empty name before the release leaves it to the release again; the longest valid name is taken as it is.
        $cleared = $this->send($client, 'PATCH', ['version' => 4, 'publicName' => null])->toArray();
        self::assertSame([null, 'alpine', 5], [$cleared['publicName'], $cleared['publicNameSuggestion'], $cleared['version']]);
        self::assertSame(str_repeat('a', 80), $this->send($client, 'PATCH', ['version' => 5, 'publicName' => str_repeat('a', 80)])->toArray()['publicName']);
        $trashed = $this->send($client, 'TRASH', ['version' => 6])->toArray();
        self::assertSame(409, $this->send($client, 'PATCH', ['version' => $trashed['version'], 'publicName' => 'in-the-trash'])->getStatusCode());
        self::assertSame(str_repeat('a', 80), self::db()->fetchOne('SELECT public_name FROM media_asset WHERE id = ?', [$this->id]));
    }

    public function testProcessingAndFailureProjectionAndEmptyLanguageObjects(): void
    {
        $client = $this->client(Profile::Admin);
        $response = $this->send($client, 'PATCH', ['version' => 1, 'alt' => ['en' => null, 'de' => null], 'title' => ['en' => null]]);
        self::assertStringContainsString('"alt":{}', $response->getContent());
        self::assertStringContainsString('"title":{}', $response->getContent());
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $asset = $entities->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $asset->markFailed('image_invalid');
        $entities->flush();
        $item = $client->request('GET', '/api/admin/media/' . $this->id)->toArray();
        self::assertSame('failed', $item['status']);
        self::assertSame(['code' => 'image_invalid'], $item['error']);
        self::assertSame([], $item['variants']);
        $processing = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('b', 64));
        $entities->persist($processing);
        $entities->flush();
        $item = $client->request('GET', '/api/admin/media/' . $processing->id)->toArray();
        self::assertSame('processing', $item['status']);
        self::assertArrayNotHasKey('error', $item);
        self::assertSame([], $item['variants']);
    }

    public function testTestProviderBlocksDeletionWithCountAndNoSideEffects(): void
    {
        $client = $this->client(Profile::Editorial);
        $provider = new class() implements MediaUsageProvider {
            public function usages(string $assetId, bool $permittedOnly = true): array
            {
                return [['type' => 'test', 'id' => 'synthetic', 'label' => 'Synthetic usage', 'href' => '/admin/test/synthetic']];
            }
        };
        self::getContainer()->set(MediaAdmin::class, new DoctrineMediaAdmin(self::getContainer()->get(EntityManagerInterface::class), new MediaWriteLock($this->storage), [$provider], $this->storage, new NullLogger(), StorageRecords::at(self::getContainer()->get(EntityManagerInterface::class), $this->storage), \App\Tests\Support\MediaNames::plain()));
        $snapshot = $this->snapshot();
        $response = $this->send($client, 'TRASH');
        self::assertSame(409, $response->getStatusCode());
        self::assertSame('in_use', $response->toArray(false)['code']);
        self::assertSame($provider->usages($this->id), $response->toArray(false)['items']);
        self::assertSame($snapshot, $this->snapshot());
        self::assertSame($provider->usages($this->id), $client->request('GET', '/api/admin/media/' . $this->id . '/usages')->toArray()['items']);
    }

    public function testBlogTeaserIsReportedAndPreventsDeletion(): void
    {
        $client = $this->client(Profile::Editorial);
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        $post = new Post(Uuid::v7()->toRfc4122(), [Term::DEFAULT_ID], 'draft', null, $this->id);
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $entities->persist($post);
        $entities->flush();
        $snapshot = $this->snapshot();
        self::assertSame(409, $this->send($client, 'TRASH')->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());
        self::assertSame('blog_post', $client->request('GET', '/api/admin/media/' . $this->id . '/usages')->toArray()['items'][0]['type']);
    }

    public function testGalleryInsideABlocksMarkdownCountsAsAUseDespiteTheEscapedQuotes(): void
    {
        $client = $this->client(Profile::Editorial);
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        $post = new Post(Uuid::v7()->toRfc4122(), [Term::DEFAULT_ID], 'draft');
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $entities->persist($post);
        $entities->flush();
        $connection = $entities->getConnection();
        $blockId = Uuid::v7()->toRfc4122();
        // The block field holds Markdown with a bx-gallery fence; as a JSON string the quotes of the fence are escaped.
        $markdown = "Text\n\n```bx-gallery\n" . json_encode(['items' => [['id' => $this->id, 'alt' => 'A', 'align' => 'full']]], JSON_THROW_ON_ERROR) . "\n```\n";
        $connection->insert('content_block', ['block_id' => $blockId, 'content_id' => $post->id, 'position' => 0, 'type' => 'text', 'type_version' => 1, 'shared' => '{}', 'omitted_in' => '[]'], ['position' => \Doctrine\DBAL\ParameterType::INTEGER, 'type_version' => \Doctrine\DBAL\ParameterType::INTEGER]);
        $connection->insert('content_block_text', ['block_id' => $blockId, 'locale' => 'de', 'fields' => json_encode(['markdown' => $markdown], JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES)]);

        self::assertSame([['blog_post', $post->id]], array_map(static fn (array $i): array => [$i['type'], $i['id']], $client->request('GET', '/api/admin/media/' . $this->id . '/usages')->toArray()['items']));
        self::assertSame(409, $this->send($client, 'TRASH')->getStatusCode());
    }

    public function testMediaUsedOnlyBySnapshotsIsInUseAndNeedsTheConfirmation(): void
    {
        $client = $this->client(Profile::Editorial);
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        $post = new Post(Uuid::v7()->toRfc4122(), [Term::DEFAULT_ID], 'draft');
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $entities->persist($post);
        $entities->flush();
        $connection = $entities->getConnection();
        $snapshot = static fn (string $kind, string $locale, string $blocks, ?string $teaser): array => ['id' => Uuid::v7()->toRfc4122(), 'content_id' => $post->id, 'locale' => $locale, 'kind' => $kind, 'blocks' => $blocks, 'title' => 'T', 'slug' => 's-' . $locale, 'excerpt' => '', 'body_markdown' => '', 'noindex' => 0, 'nofollow' => 0, 'teaser_media_id' => $teaser, 'digest' => bin2hex(random_bytes(8)), 'created_at' => '2031-01-01 00:00:00'];
        $before = $this->snapshot();
        self::assertSame([], $client->request('GET', '/api/admin/media/' . $this->id . '/usages')->toArray()['items']);

        // A published snapshot with the id in its blocks, and a draft snapshot with it as the teaser: the live rows hold neither.
        $state = static fn (string $locale, ?string $draft, ?string $published): array => ['content_id' => $post->id, 'locale' => $locale, 'state' => null === $published ? 'draft' : 'published', 'draft_snapshot_id' => $draft, 'published_snapshot_id' => $published, 'version' => 1];
        $orphan = $snapshot('published', 'fr', json_encode([['shared' => ['image' => $this->id]]], JSON_THROW_ON_ERROR), $this->id);
        $connection->insert('content_snapshot', $orphan);
        self::assertSame([], $client->request('GET', '/api/admin/media/' . $this->id . '/usages')->toArray()['items'], 'A snapshot no language state points at (history, pruned) is not a use.');
        $connection->delete('content_snapshot', ['content_id' => $post->id]);
        $published = $snapshot('published', 'de', json_encode([['shared' => ['image' => $this->id]]], JSON_THROW_ON_ERROR), null);
        $connection->insert('content_snapshot', $published);
        $connection->insert('content_language_state', $state('de', null, $published['id']));
        $items = $client->request('GET', '/api/admin/media/' . $this->id . '/usages')->toArray()['items'];
        self::assertSame([['blog_post', $post->id]], array_map(static fn (array $i): array => [$i['type'], $i['id']], $items));
        self::assertSame(409, $this->send($client, 'TRASH')->getStatusCode());
        self::assertSame($before, $this->snapshot());
        $connection->delete('content_language_state', ['content_id' => $post->id]);
        $connection->delete('content_snapshot', ['content_id' => $post->id]);
        self::assertSame([], $client->request('GET', '/api/admin/media/' . $this->id . '/usages')->toArray()['items']);

        $draft = $snapshot('draft', 'en', '[]', $this->id);
        $connection->insert('content_snapshot', $draft);
        $connection->insert('content_language_state', $state('en', $draft['id'], null));
        self::assertSame($post->id, $client->request('GET', '/api/admin/media/' . $this->id . '/usages')->toArray()['items'][0]['id']);
        self::assertSame(409, $this->send($client, 'TRASH')->getStatusCode());
    }

    public function testLiteralSearchSortsAndStableDatabasePages(): void
    {
        $client = $this->client(Profile::Editorial);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist(new Settings('Media test', 'de', ['de', 'en'], 'UTC'));
        $ids = [];
        $rows = [];

        foreach ([['Zulu', 30, '2031-01-01', 'literal%!.png'], ['Alpha', 10, '2031-01-03', 'literal_.png'], ['Alpha', 20, '2031-01-02', 'literal-normal.png']] as [$name, $size, $date, $filename]) {
            $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('b', 64));
            $asset->title = ['de' => $name, 'pl' => 'ŻÓŁĆ'];
            $asset->filename = $filename;
            $asset->originalBytes = $size;
            $asset->uploadedAt = new \DateTimeImmutable($date);
            $em->persist($asset);
            $ids[] = $asset->id;
            $rows[] = ['id' => $asset->id, 'name' => $name, 'date' => $date, 'size' => $size];
        }
        $em->flush();

        foreach (['%' => $ids[0], '_' => $ids[1], '!' => $ids[0], 'literal-normal' => $ids[2]] as $query => $id) {
            $page = $client->request('GET', '/api/admin/media?q=' . rawurlencode($query))->toArray();
            self::assertSame(1, $page['total']);
            self::assertSame($id, $page['items'][0]['id']);
        }
        self::assertSame(3, $client->request('GET', '/api/admin/media?q=' . rawurlencode('żółć'))->toArray()['total']);
        self::assertSame(0, $client->request('GET', '/api/admin/media?q=' . rawurlencode("%' OR 1=1 --"))->toArray()['total']);

        // Exercise ties and real page boundaries with the offered sizes, rather than a test-only limit of one.
        for ($index = 0; $index < 46; ++$index) {
            $source = $rows[$index % 3];
            $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('c', 64));
            $asset->title = ['de' => $source['name'], 'pl' => 'ŻÓŁĆ'];
            $asset->filename = 'literal-extra.png';
            $asset->originalBytes = $source['size'];
            $asset->uploadedAt = new \DateTimeImmutable($source['date']);
            $em->persist($asset);
            $rows[] = array_replace($source, ['id' => $asset->id]);
        }
        $em->flush();

        foreach (['date', 'name', 'size'] as $sort) {
            $sorted = $rows;
            usort($sorted, static function (array $left, array $right) use ($sort): int {
                $comparison = $left[$sort] <=> $right[$sort];

                return 0 !== $comparison ? $comparison : strcmp($left['id'], $right['id']);
            });
            $ascending = array_column($sorted, 'id');

            foreach (['asc' => $ascending, 'desc' => array_reverse($ascending)] as $order => $expected) {
                $actual = [];

                foreach ([1, 2, 3] as $page) {
                    $result = $client->request('GET', '/api/admin/media?q=literal&sort=' . $sort . '&order=' . $order . '&limit=24&page=' . $page)->toArray();
                    self::assertSame(49, $result['total']);
                    self::assertSame(3, $result['pages']);
                    self::assertSame($page, $result['page']);
                    self::assertCount(3 === $page ? 1 : 24, $result['items']);
                    array_push($actual, ...array_column($result['items'], 'id'));
                }
                self::assertSame($expected, $actual);

                foreach ([0 => 1, 23 => 1, 24 => 2, 47 => 2, 48 => 3] as $place => $page) {
                    $holding = $client->request('GET', '/api/admin/media?q=literal&sort=' . $sort . '&order=' . $order . '&limit=24&page=3&containing=' . $expected[$place])->toArray();
                    self::assertSame([49, $page], [$holding['total'], $holding['page']]);
                    self::assertContains($expected[$place], array_column($holding['items'], 'id'));
                }
            }
        }
        // Changing the site default language updates existing name-sort values without touching titles.
        $settings = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);
        $settings->changeIdentity('Media test', 'pl', ['de', 'en', 'pl'], null, null, null, null, true);
        $em->flush();
        self::assertSame(['żółć'], array_values(array_unique(self::db()->fetchFirstColumn('SELECT name_sort FROM media_asset WHERE filename IS NOT NULL'))));

        foreach (['sort=bogus', 'order=sideways', 'q=' . str_repeat('x', 201), 'limit=101'] as $invalid) {
            self::assertSame(422, $client->request('GET', '/api/admin/media?' . $invalid)->getStatusCode());
        }
    }

    public function testOnlyOfferedPageSizesAreAcceptedAndKeepCountsAndBoundaries(): void
    {
        $client = $this->client(Profile::Editorial);
        $em = self::getContainer()->get(EntityManagerInterface::class);

        for ($index = 0; $index < 100; ++$index) {
            $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('d', 64));
            $asset->filename = 'page-size.png';
            $em->persist($asset);
        }
        $em->flush();
        $url = '/api/admin/media?q=page-size&sort=name&order=asc';

        foreach ([20, 24, 48, 96] as $limit) {
            $seen = [];
            $pages = (int) ceil(100 / $limit);

            for ($page = 1; $page <= $pages; ++$page) {
                $result = $client->request('GET', $url . '&limit=' . $limit . '&page=' . $page)->toArray();
                self::assertSame(100, $result['total']);
                self::assertSame($pages, $result['pages']);
                self::assertSame($page, $result['page']);
                self::assertCount(min($limit, 100 - ($page - 1) * $limit), $result['items']);
                array_push($seen, ...array_column($result['items'], 'id'));
            }
            self::assertCount(100, array_unique($seen));
            $sorted = $seen;
            sort($sorted);
            self::assertSame($sorted, $seen);
        }
        self::assertCount(20, $client->request('GET', $url)->toArray()['items']);

        // Files without a date or a size stand at the end, by their id.
        $place = $client->request('GET', $url . '&page=2')->toArray()['items'][5]['id'];

        foreach (['date', 'size'] as $sort) {
            $holding = $client->request('GET', '/api/admin/media?q=page-size&order=asc&sort=' . $sort . '&containing=' . $place)->toArray();
            self::assertSame(2, $holding['page']);
            self::assertSame($place, $holding['items'][5]['id']);
        }
        $left = $client->request('GET', $url . '&released=true&containing=' . $place)->toArray();
        self::assertSame([0, []], [$left['total'], $left['items']], 'A file that the filters leave out is not on the page.');
        self::assertSame(400, $client->request('GET', $url . '&containing=no-id')->getStatusCode());
        $snapshot = $this->snapshot();

        foreach ([1, 19, 21, 25, 50, 97, 100, 101] as $limit) {
            $response = $client->request('GET', $url . '&limit=' . $limit);
            self::assertSame(422, $response->getStatusCode());
            self::assertArrayNotHasKey('items', $response->toArray(false));
            self::assertSame($snapshot, $this->snapshot());
        }
        $assets = $em->getRepository(MediaAsset::class)->findBy(['filename' => 'page-size.png'], ['id' => 'ASC'], 25);

        foreach ($assets as $asset) {
            $asset->trash(['kind' => 'trash']);
        }
        $em->flush();
        self::assertSame(75, $client->request('GET', $url)->toArray()['total']);
        $first = $client->request('GET', $url . '&trashed=true&limit=24')->toArray();
        $second = $client->request('GET', $url . '&trashed=true&limit=24&page=2')->toArray();
        self::assertSame([25, 2, 24, 1], [$first['total'], $first['pages'], count($first['items']), count($second['items'])]);
        self::assertSame(array_map(static fn (MediaAsset $asset): string => $asset->id, $assets), array_column([...$first['items'], ...$second['items']], 'id'));
    }

    public function testCaptionMergeAndReadonlyMetadataAndIndexRemoval(): void
    {
        $client = $this->client(Profile::Editorial);
        $item = $this->send($client, 'PATCH', ['version' => 1, 'caption' => ['de' => 'Caption'], 'title' => ['en' => null, 'pl' => 'Polski']])->toArray();
        self::assertSame(['de' => 'Caption'], $item['caption']);

        foreach (['filename', 'originalBytes', 'mime', 'uploadedAt'] as $field) {
            self::assertNull($item[$field]);
            self::assertSame(422, $this->send($client, 'PATCH', ['version' => 2, $field => 'forged'])->getStatusCode());
        }
        self::assertSame(0, $client->request('GET', '/api/admin/media?q=Alpine')->toArray()['total']);
        self::assertSame(1, $client->request('GET', '/api/admin/media?q=POLSKI')->toArray()['total']);
        $response = $this->send($client, 'PATCH', ['version' => 2, 'caption' => ['de' => null]]);
        self::assertStringContainsString('"caption":{}', $response->getContent());
    }

    public function testConfirmedDeleteRechecksUsagesAndVersionAndPublicProjectionFallsBack(): void
    {
        $client = $this->client(Profile::Editorial);
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $asset = $em->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $asset->filename = 'INTERNAL-FILENAME-CANARY.png';
        $asset->caption = ['en' => 'INTERNAL-CAPTION-CANARY'];
        $asset->key = 'internal-key-canary';
        \App\Tests\Support\ReleasedPreviewFixture::grant($asset);
        $post = new Post(Uuid::v7()->toRfc4122(), [Term::DEFAULT_ID], 'published', new \DateTimeImmutable('2000-01-01'), $this->id);
        $em->persist($post);
        $em->persist(new PostTranslation(Uuid::v7()->toRfc4122(), $post->id, 'en', 'Readable post title', 'teaser-test', 'Excerpt', 'Preserved content'));
        $other = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('c', 64));
        $em->persist($other);
        $em->flush();
        $snapshot = $this->snapshot();
        $preview = $client->request('GET', '/api/admin/media/' . $this->id . '/usages')->toArray();
        self::assertSame([['type' => 'blog_post', 'id' => $post->id, 'label' => 'Readable post title', 'href' => '/admin/content/' . $post->id]], $preview['items']);
        $conflict = $this->send($client, 'TRASH', ['version' => 2]);
        self::assertSame(409, $conflict->getStatusCode());
        self::assertSame('in_use', $conflict->toArray(false)['type']);
        self::assertSame($preview['revision'], $conflict->toArray(false)['revision']);
        self::assertSame($snapshot, $this->snapshot());

        foreach (['/api/blog/posts?locale=en', '/api/blog/posts/en/teaser-test'] as $path) {
            $public = $client->request('GET', $path)->toArray();
            $projection = isset($public['items']) ? $public['items'][0]['teaserMedia'] : $public['teaserMedia'];
            self::assertSame(['variants', 'alt'], array_keys($projection));
            self::assertSame('A mountain', $projection['alt']);
            self::assertSame(['url', 'width', 'height', 'mime'], array_keys($projection['variants'][0]));
            self::assertStringContainsString('/media/' . $this->id, $projection['variants'][0]['url']);

            foreach (['INTERNAL-', 'internal-key', 'filename', 'originalBytes', 'uploadedAt', 'caption', 'searchText', 'version', 'hash'] as $canary) {
                self::assertStringNotContainsString($canary, json_encode($public, JSON_THROW_ON_ERROR));
            }
        }
        // A writer adds a reference after preview; a stale confirmation must leave rows and bytes unchanged.
        $second = new Post(Uuid::v7()->toRfc4122(), [Term::DEFAULT_ID], 'draft', null, $this->id);
        $em->persist($second);
        $em->flush();
        $url = '/api/admin/media/' . $this->id . '/trash';
        $input = ['version' => 2, 'confirm' => true];
        $headers = ['Origin' => 'http://localhost', 'X-Requested-With' => 'XMLHttpRequest', 'Content-Type' => 'application/json'];
        $stale = $client->request('POST', $url, ['headers' => $headers, 'json' => $input + ['usageRevision' => $preview['revision']]]);
        self::assertSame(409, $stale->getStatusCode());
        self::assertNotSame($preview['revision'], $stale->toArray(false)['revision']);
        self::assertCount(2, $stale->toArray(false)['items']);
        self::assertSame($snapshot, $this->snapshot());
        $fresh = $stale->toArray(false)['revision'];
        self::assertSame(409, $client->request('POST', $url, ['headers' => $headers, 'json' => ['version' => 3, 'confirm' => true, 'usageRevision' => $fresh]])->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());

        foreach (['https://evil.invalid', ''] as $origin) {
            self::assertSame(403, $client->request('POST', $url, ['headers' => ['Origin' => $origin], 'json' => $input + ['usageRevision' => $fresh]])->getStatusCode());
            self::assertSame($snapshot, $this->snapshot());
        }
        self::assertSame(200, $client->request('POST', $url, ['headers' => $headers, 'json' => $input + ['usageRevision' => $fresh]])->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM media_asset WHERE id = ?', [$this->id]));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM media_asset WHERE id = ?', [$other->id]));
        self::assertSame(2, (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_post WHERE teaser_media_id = ?', [$this->id]));
        self::assertSame('Preserved content', self::db()->fetchOne('SELECT body_markdown FROM blog_post_translation WHERE post_id = ?', [$post->id]));

        foreach (['private/', 'public/', 'protected/', 'private/work/'] as $prefix) {
            self::assertDirectoryExists($this->storage . '/' . $prefix . $this->id);
        }
        self::assertNull($client->request('GET', '/api/blog/posts/en/teaser-test')->toArray()['teaserMedia']);
        self::assertNull($client->request('GET', '/api/blog/posts?locale=en')->toArray()['items'][0]['teaserMedia']);
        $trashedSnapshot = $this->snapshot();
        self::assertSame(409, $this->send($client, 'DELETE', ['version' => 3])->getStatusCode());
        self::assertSame($trashedSnapshot, $this->snapshot());
        $purged = $client->request('DELETE', '/api/admin/media/' . $this->id . '?version=3&confirm=true&usageRevision=' . $fresh, ['headers' => $headers]);
        self::assertSame(204, $purged->getStatusCode());
        self::assertSame(2, (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_post WHERE teaser_media_id = ?', [$this->id]));
        self::assertDirectoryDoesNotExist($this->storage . '/private/' . $this->id);
        self::assertDirectoryDoesNotExist($this->storage . '/public/' . $this->id);
    }

    public function testRequiredManifestKeyCannotBeRenamedOrCleared(): void
    {
        $client = $this->client(Profile::Admin);
        $manifest = $this->storage . '/' . $this->id . '.yaml';

        try {
            file_put_contents($manifest, "keys:\n  - { key: mountain, required: true, description: PRIVATE-MANIFEST }\n  - { key: mountain, required: false }\n");
            self::getContainer()->set(\App\Core\Media\Infrastructure\YamlMediaKeys::class, new \App\Core\Media\Infrastructure\YamlMediaKeys([$manifest]));
            $snapshot = $this->snapshot();

            foreach (['renamed', null] as $key) {
                $conflict = $this->send($client, 'PATCH', ['version' => 1, 'key' => $key]);
                self::assertSame(409, $conflict->getStatusCode());
                self::assertSame('in_use', $conflict->toArray(false)['code']);
                self::assertSame([['type' => 'manifest', 'id' => 'mountain', 'label' => 'mountain', 'href' => null]], $conflict->toArray(false)['items']);
                self::assertStringNotContainsString('PRIVATE-MANIFEST', $conflict->getContent(false));
                self::assertSame($snapshot, $this->snapshot());
            }
            $edited = $this->send($client, 'PATCH', ['version' => 1, 'key' => 'mountain', 'title' => ['en' => 'Peak']]);
            self::assertSame('Peak', $edited->toArray()['title']['en']);
        } finally {
            new Filesystem()->remove($manifest);
        }
    }

    public function testUnreferencedOptionalKeyCanBeRenamed(): void
    {
        $client = $this->client(Profile::Admin);
        $optional = $this->send($client, 'PATCH', ['version' => 1, 'key' => 'og-default'])->toArray();
        self::assertSame('og-default', $optional['key']);
        self::assertSame('renamed', $this->send($client, 'PATCH', ['version' => $optional['version'], 'key' => 'renamed'])->toArray()['key']);
    }

    public function testUsageDetailsRespectSourcePermissionAndHiddenUsagesStillNeedConfirmation(): void
    {
        $client = $this->client(Profile::Editorial);
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $post = new Post(Uuid::v7()->toRfc4122(), [Term::DEFAULT_ID], 'draft', null, $this->id);
        $em->persist($post);
        $em->persist(new PostTranslation(Uuid::v7()->toRfc4122(), $post->id, 'en', 'HIDDEN-SOURCE-CANARY', 'hidden', 'Excerpt', 'Body'));
        $em->flush();
        $authorization = self::createStub(AuthorizationCheckerInterface::class);
        $authorization->method('isGranted')->willReturn(false);
        $provider = new BlogMediaUsages($em, $authorization, self::getContainer()->get(SiteBrandReader::class), new RequestStack(), self::getContainer()->get(BlogBody::class), self::getContainer()->get(\App\Core\Content\Application\Blocks\BlockMediaReferences::class));
        self::getContainer()->set(MediaAdmin::class, new DoctrineMediaAdmin($em, new MediaWriteLock($this->storage), [$provider], $this->storage, new NullLogger(), StorageRecords::at($em, $this->storage), \App\Tests\Support\MediaNames::plain()));
        $snapshot = $this->snapshot();
        $response = $client->request('GET', '/api/admin/media/' . $this->id . '/usages');
        $preview = $response->toArray();
        self::assertSame([], $preview['items']);
        self::assertMatchesRegularExpression('/^[a-f0-9]{64}$/D', $preview['revision']);
        self::assertStringNotContainsString($post->id, $response->getContent());
        $delete = $this->send($client, 'TRASH');
        self::assertSame(409, $delete->getStatusCode());
        self::assertSame([], $delete->toArray(false)['items']);
        self::assertSame($preview['revision'], $delete->toArray(false)['revision']);
        self::assertStringNotContainsString('HIDDEN-SOURCE-CANARY', $delete->getContent(false));
        self::assertStringNotContainsString($post->id, $delete->getContent(false));
        self::assertSame($snapshot, $this->snapshot());
    }

    public function testUnreadyTeasersAreNullAndDeleteRequiresVersion(): void
    {
        $client = $this->client(Profile::Editorial);
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $processing = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('d', 64));
        $post = new Post(Uuid::v7()->toRfc4122(), [Term::DEFAULT_ID], 'published', new \DateTimeImmutable('2000-01-01'), $processing->id);
        $em->persist($processing);
        $em->persist($post);
        $em->persist(new PostTranslation(Uuid::v7()->toRfc4122(), $post->id, 'en', 'Processing', 'processing', 'Excerpt', 'Body'));
        $em->flush();
        self::assertNull($client->request('GET', '/api/blog/posts/en/processing')->toArray()['teaserMedia']);
        $processing->markFailed('image_invalid');
        $em->flush();
        self::assertNull($client->request('GET', '/api/blog/posts?locale=en')->toArray()['items'][0]['teaserMedia']);
        $snapshot = $this->snapshot();

        foreach (['', '?version=0', '?version=1&confirm=yes', '?version=1&confirm=true&usageRevision=malformed'] as $query) {
            self::assertSame(400, $client->request('DELETE', '/api/admin/media/' . $this->id . $query, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json']])->getStatusCode());
            self::assertSame($snapshot, $this->snapshot());
        }
        self::assertSame(409, $this->send($client, 'TRASH', ['version' => 9])->getStatusCode());
        self::assertSame(409, $this->send($client, 'DELETE', ['version' => 9])->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());
    }

    public function testTrashKeepsFolderMetadataAndStorageAndRestoresToItsFolder(): void
    {
        $client = $this->client(Profile::Editorial);
        $folder = $client->request('POST', '/api/admin/media-folders', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['name' => '1816-trash-folder']])->toArray();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $item = $this->send($client, 'PATCH', ['version' => 1, 'folderId' => $folder['id']])->toArray();
        $asset = $em->find(MediaAsset::class, $this->id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $asset->originalBytes = 42;
        $em->flush();
        $before = self::getContainer()->get(MediaAdmin::class)->summary();
        $trash = $this->send($client, 'TRASH', ['version' => $item['version']])->toArray();
        $summary = self::getContainer()->get(MediaAdmin::class)->summary();
        self::assertSame(42, $summary['bytes']);
        self::assertSame([$before['count'], $before['bytes']], [$summary['count'], $summary['bytes']]);
        self::assertSame($before['notReleased'] - 1, $summary['notReleased']);
        self::assertNotContains($this->id, array_column($summary['recent'], 'id'));
        self::assertSame(0, $client->request('GET', '/api/admin/media?scope=all')->toArray()['total']);
        $page = $client->request('GET', '/api/admin/media?trashed=true')->toArray();
        self::assertSame($folder['id'], $page['items'][0]['folderId']);
        self::assertSame('1816-trash-folder', $page['items'][0]['folderPath'][0]['name']);
        $restored = $client->request('POST', '/api/admin/media/' . $this->id . '/restore', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $trash['version']]])->toArray();
        self::assertSame($folder['id'], $restored['folderId']);
        self::assertSame($item['alt'], $restored['alt']);
        self::assertSame($item['key'], $restored['key']);
        self::assertSame('protected', $restored['releaseState']);
    }

    public function testTrashedMetadataFolderMovesAndRegenerationRefuseWithoutSideEffects(): void
    {
        $client = $this->client(Profile::Editorial);
        $trash = $this->send($client, 'TRASH')->toArray();
        $before = $this->snapshot();
        $version = $trash['version'];

        foreach ([['title' => (object) ['en' => 'Refused']], ['folderId' => null]] as $patch) {
            $response = $this->send($client, 'PATCH', ['version' => $version] + $patch);
            self::assertSame(409, $response->getStatusCode());
            self::assertSame('state_conflict', $response->toArray(false)['code']);
            self::assertSame($before, $this->snapshot());
        }
        $headers = ['Origin' => 'http://localhost'];
        $regenerate = $client->request('POST', '/api/admin/media/' . $this->id . '/regenerate', ['headers' => $headers, 'json' => ['version' => $version]]);
        self::assertSame(409, $regenerate->getStatusCode());
        self::assertSame('state_conflict', $regenerate->toArray(false)['code']);
        $bulk = $client->request('POST', '/api/admin/media/bulk-move', ['headers' => $headers, 'json' => ['items' => [['id' => $this->id, 'version' => $version]], 'folderId' => null]])->toArray();
        self::assertSame(['ok' => 0, 'unchanged' => 0, 'failed' => 1], $bulk['summary']);
        self::assertSame('state_conflict', $bulk['results'][0]['code']);
        $legacy = $client->request('POST', '/api/admin/media/bulk', ['headers' => $headers, 'json' => ['action' => 'move', 'ids' => [$this->id], 'versions' => (object) [$this->id => $version], 'folderId' => null]]);
        self::assertSame(409, $legacy->getStatusCode());
        self::assertSame('state_conflict', $legacy->toArray(false)['code']);
        self::assertSame($before, $this->snapshot());
        $summary = $client->request('GET', '/api/admin/media-summary?recent=0')->toArray();
        self::assertSame(1, $summary['trashed']);
        self::assertSame([], $summary['recent']);
    }

    public function testLifecycleInputAndAuthorizationLeaveRowsAndFilesUntouched(): void
    {
        $before = $this->snapshot();

        foreach ([null, Profile::Contact] as $profile) {
            $client = $this->client($profile);

            foreach (['trash', 'restore'] as $action) {
                self::assertSame($profile instanceof Profile ? 403 : 401, $client->request('POST', '/api/admin/media/' . $this->id . '/' . $action, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 1]])->getStatusCode());
                self::assertSame($before, $this->snapshot());
            }
        }
        $client = $this->client(Profile::Editorial);

        foreach (['trash', 'restore'] as $action) {
            foreach ([[], ['version' => '1'], ['version' => 0], ['version' => 1, 'trashed' => true], ['version' => 1, 'confirm' => 'true'], ['version' => 1, 'usageRevision' => 'bad']] as $body) {
                $response = $client->request('POST', '/api/admin/media/' . $this->id . '/' . $action, ['headers' => ['Origin' => 'http://localhost'], 'json' => (object) $body]);
                self::assertSame(422, $response->getStatusCode());
                self::assertSame($before, $this->snapshot());
            }
            self::assertSame(403, $client->request('POST', '/api/admin/media/' . $this->id . '/' . $action, ['headers' => ['Origin' => 'https://foreign.invalid'], 'json' => ['version' => 1]])->getStatusCode());
            self::assertSame($before, $this->snapshot());
        }
    }

    private function client(?Profile $profile): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        if ($profile instanceof Profile) {
            self::signInAs($client, self::staff(uniqid('media-', true) . '@example.org', profiles: [$profile]));
        }

        return $client;
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, string $method, array $body = [], string $origin = 'http://localhost'): ResponseInterface
    {
        if ('TRASH' === $method) {
            return $client->request('POST', '/api/admin/media/' . $this->id . '/trash', ['headers' => ['Origin' => $origin], 'json' => [] === $body ? ['version' => 1] : $body]);
        }

        return $client->request($method, '/api/admin/media/' . $this->id . ('DELETE' === $method ? '?version=' . ($body['version'] ?? 1) : ''), ['headers' => ['Origin' => $origin, 'X-Requested-With' => 'XMLHttpRequest', 'Content-Type' => 'application/merge-patch+json'], 'body' => json_encode((object) $body, \JSON_THROW_ON_ERROR)]);
    }

    /** @return array<string, mixed> */
    private function snapshot(): array
    {
        $files = [];

        foreach (['private/', 'public/', 'protected/', 'private/work/'] as $prefix) {
            $directory = $this->storage . '/' . $prefix . $this->id;

            foreach (new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($directory, \FilesystemIterator::SKIP_DOTS)) as $file) {
                $files[$file->getPathname()] = hash_file('sha256', $file->getPathname());
            }
        }
        ksort($files);

        return ['records' => self::db()->fetchAllAssociative('SELECT * FROM media_asset WHERE id = ?', [$this->id]), 'files' => $files];
    }
}
