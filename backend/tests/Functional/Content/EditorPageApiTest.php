<?php

declare(strict_types=1);

namespace App\Tests\Functional\Content;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\ContentReader;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Content\Infrastructure\Persistence\DbalPageReader;
use App\Core\Content\Infrastructure\Persistence\EditorReads;
use App\Core\Content\Infrastructure\Persistence\PublishedGroups;
use App\Core\Content\Infrastructure\Persistence\PublishedPosts;
use App\Core\Content\Infrastructure\Persistence\PublishedTypes;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Media\Application\MediaReferences;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Site\Application\SiteBrand;
use App\Core\Site\Application\SiteBrandReader;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\SetLoadFailure;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
#[Group('content-v4')]
final class EditorPageApiTest extends ApiTestCase
{
    use StaffAccounts;
    use \App\Tests\Support\PublicationMedia;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    protected function tearDown(): void
    {
        $this->cleanPublicationMedia();
        parent::tearDown();
    }

    public function testCopyKeepsOnlySharedContentsLinkedAndStartsWithoutDates(): void
    {
        $client = $this->editor();
        $other = $this->save($client, null, $this->body('other'))->toArray();
        $shared = $other['contents'][0]['contentId'];
        $image = $this->readyImage()->id;
        $body = $this->body('source');
        $body['translations'] = [];

        foreach (User::LOCALES as $locale) {
            $body['translations'][] = ['locale' => $locale, 'title' => 'Title ' . $locale, 'seoTitle' => 'Search ' . $locale, 'metaDescription' => 'Description ' . $locale];
            $body['contents'][0]['new']['blocks'][0]['translations'][$locale] = ['body' => 'Text ' . $locale];
        }
        $body['teaserMediaId'] = $image;
        $body['visibleFrom'] = '2031-02-01T10:00:00Z';
        $body['contents'][0]['new']['blocks'][] = ['id' => Uuid::v7()->toRfc4122(), 'type' => 'image', 'version' => 1, 'shared' => ['media' => $image], 'translations' => ['en' => ['caption' => 'Landscape']], 'omittedIn' => []];
        $body['contents'][] = ['contentId' => $shared];
        $page = $this->save($client, null, $body)->toArray();
        $own = $page['contents'][0]['contentId'];
        $db = self::getContainer()->get(Connection::class);
        $policy = ['access' => 'protected', 'access_groups' => '["synthetic"]'];
        $db->update('page', $policy, ['id' => $page['id']]);
        $db->update('content', $policy, ['id' => $own]);
        $db->update('content_block', $policy, ['content_id' => $own, 'position' => 0]);
        // A stored extension block must survive even when its provider is unavailable.
        $db->insert('content_block', ['block_id' => Uuid::v7()->toRfc4122(), 'content_id' => $own, 'position' => 2, 'type' => 'x-form', 'type_version' => 1, 'shared' => '{"form":"contact"}', 'omitted_in' => '[]']);
        $response = $this->duplicate($client, $page['id'], ['entry' => $body['entry'], 'version' => $page['version'], 'sharedIds' => [$shared]]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $copy = $response->toArray();
        self::assertNotSame($page['id'], $copy['id']);
        self::assertNotSame($page['entryId'], $copy['entryId']);
        self::assertNull($copy['visibleFrom']);
        self::assertNull($copy['publishedAt']);
        self::assertSame($image, $copy['teaserMediaId']);
        self::assertCount(7, $copy['translations']);

        foreach ($copy['translations'] as $index => $row) {
            $source = $page['translations'][$index];
            self::assertNotSame($source['path'], $row['path']);

            $suffix = ['en' => 'copy', 'de' => 'Kopie', 'es' => 'copia', 'it' => 'copia', 'nl' => 'kopie', 'pl' => 'kopia', 'fr' => 'copie'][$row['locale']];
            self::assertSame($source['title'] . ' (' . $suffix . ')', $row['title']);
            self::assertSame($source['path'] . '-' . strtolower($suffix), $row['path']);

            foreach (['locale', 'seoTitle', 'metaDescription'] as $key) {
                self::assertSame($source[$key], $row[$key]);
            }
        }
        self::assertSame(['draft'], array_values(array_unique(array_column($copy['languages'], 'state'))));
        self::assertSame($shared, $copy['contents'][1]['contentId']);
        $fresh = $copy['contents'][0]['contentId'];
        self::assertNotSame($own, $fresh);
        $read = static fn (string $id): array => $client->request('GET', '/api/admin/contents/' . $id)->toArray();
        $original = $read($own)['blocks'];
        $blocks = $read($fresh)['blocks'];
        self::assertSame(['text', 'image', 'x-form'], array_column($blocks, 'type'));
        self::assertSame('contact', $blocks[2]['shared']['form']);
        self::assertSame($image, $blocks[1]['shared']['media']);
        self::assertSame($original[0]['translations'], $blocks[0]['translations']);
        self::assertSame([], array_intersect(array_column($original, 'id'), array_column($blocks, 'id')));

        foreach (['page' => $copy['id'], 'content' => $fresh, 'content_block' => $blocks[0]['id']] as $table => $key) {
            $column = 'content_block' === $table ? 'block_id' : 'id';
            $access = $db->fetchAssociative("SELECT access, access_groups FROM $table WHERE $column = ?", [$key]);
            self::assertNotFalse($access);
            self::assertSame('protected', $access['access'], $table);
            self::assertSame(['synthetic'], json_decode((string) $access['access_groups'], true, flags: JSON_THROW_ON_ERROR));
        }
        $change = $this->change($copy);

        foreach ([$fresh, $shared] as $index => $id) {
            $section = $read($id);
            $section['blocks'][0]['translations']['en']['body'] = 'Changed';
            $change['contents'][$index] += array_intersect_key($section, array_flip(['version', 'name', 'blocks']));
        }
        $this->save($client, $copy['id'], $change)->toArray();
        self::assertSame($original, $read($own)['blocks']);
        self::assertSame('Changed', $read($shared)['blocks'][0]['translations']['en']['body']);
        self::assertSame('Changed', $read($fresh)['blocks'][0]['translations']['en']['body']);
    }

    public function testBlockLinkCanWaitForReleaseAndStayInTrashButCannotBeAddedAgain(): void
    {
        $client = $this->editor();
        $asset = new \App\Core\Media\Domain\MediaAsset(Uuid::v7()->toRfc4122(), hash('sha256', 'price list'), 'document');
        $asset->mime = 'application/pdf';
        $asset->markReady();
        $entities = self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class);
        $entities->persist($asset);
        $entities->flush();
        $body = $this->body('offers');
        $body['contents'][0]['new']['blocks'] = [['type' => 'cta', 'translations' => ['en' => ['heading' => 'Offers', 'label' => 'Download', 'href' => 'media:' . $asset->id]]]];
        $page = $this->save($client, null, $body)->toArray();
        $content = $client->request('GET', '/api/admin/contents/' . $page['contents'][0]['contentId'])->toArray();
        $asset = $entities->find(\App\Core\Media\Domain\MediaAsset::class, $asset->id);
        self::assertNotNull($asset);
        $asset->trash(['by' => 'test']);
        $entities->flush();
        $change = $this->change($page);
        $content['blocks'][0]['translations']['en']['heading'] = 'New heading';
        $change['contents'][0] += array_intersect_key($content, array_flip(['version', 'name', 'blocks']));
        $this->save($client, $page['id'], $change)->toArray();
        $saved = $client->request('GET', '/api/admin/contents/' . $content['id'])->toArray();
        self::assertSame($content['blocks'][0]['translations']['en'], $saved['blocks'][0]['translations']['en']);

        foreach ([$asset->id, Uuid::v7()->toRfc4122()] as $id) {
            $body['contents'][0]['new']['blocks'][0]['translations']['en']['href'] = 'media:' . $id;
            $error = $this->save($client, null, $body);
            self::assertSame(422, $error->getStatusCode());
            self::assertContains('contents.0.blocks.0.translations.en.href', array_column($error->toArray(false)['violations'], 'field'));
        }
    }

    public function testCopyPreviewUsesFreeAddressAndMenuInheritsPublishedRename(): void
    {
        $client = $this->editor();
        $body = $this->body('example');
        $page = $this->save($client, null, $body)->toArray();
        $input = ['entry' => $body['entry'], 'version' => $page['version'], 'sharedIds' => []];
        $url = '/api/admin/pages/' . $page['id'];
        $first = $this->duplicate($client, $page['id'], $input)->toArray();
        $preview = $client->request('GET', $url . '?copyParent=top')->toArray();
        $copy = $this->duplicate($client, $page['id'], $input)->toArray();
        self::assertSame('/en/example-copy-2', $copy['translations'][0]['path']);
        self::assertSame($copy['translations'][0]['path'], $preview['translations'][0]['copyPath']);
        $input['entry']['parentId'] = $first['entryId'];
        $nested = $client->request('GET', $url . '?copyParent=' . $first['entryId'])->toArray();
        self::assertSame('/en/example-copy/example-copy', $nested['translations'][0]['copyPath']);
        self::assertSame($nested['translations'][0]['copyPath'], $this->duplicate($client, $page['id'], $input)->toArray()['translations'][0]['path']);
        $change = $this->change($copy);
        $change['translations'][0]['title'] = 'Renamed copy';
        $this->save($client, $copy['id'], $change)->toArray();
        $url = '/api/admin/pages/' . $copy['id'];
        $check = $client->request('GET', $url . '/publication-check?locale=en')->toArray();
        $client->request('POST', $url . '/languages/en/state', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['to' => 'published', 'revision' => 0, 'checkRevision' => $check['checkRevisions']['en']]])->toArray();
        $items = $client->request('GET', '/api/navigation')->toArray()['items'];
        self::assertContains('Renamed copy', array_column(array_column($items, 'labels'), 'en'));
    }

    public function testCopyLeavesTheScheduleOnTheOriginal(): void
    {
        $client = $this->editor();
        $body = $this->body('planned');
        $page = $this->save($client, null, $body)->toArray();
        $url = '/api/admin/pages/' . $page['id'];
        $check = $client->request('GET', $url . '/publication-check?locale=en')->toArray();
        $client->request('POST', $url . '/languages/en/state', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => ['to' => 'scheduled', 'revision' => 0, 'checkRevision' => $check['checkRevisions']['en'], 'publishAt' => '2031-03-04T11:00:00Z'],
        ])->toArray();
        $source = $client->request('GET', $url)->toArray();
        $copy = $this->duplicate($client, $page['id'], ['entry' => $body['entry'], 'version' => $source['version'], 'sharedIds' => []])->toArray();
        $en = array_column($copy['languages'], null, 'locale')['en'];
        self::assertSame('draft', $en['state']);
        self::assertNull($en['publishAt']);
        self::assertSame('scheduled', array_column($client->request('GET', $url)->toArray()['languages'], 'state', 'locale')['en']);
        self::assertSame(404, $client->request('GET', '/api/pages' . $copy['translations'][0]['path'])->getStatusCode());
    }

    public function testCopyRefusesStaleSharingAndMissingPermissionsBeforeWrites(): void
    {
        $all = ['admin.access', 'page.read', 'page.write', 'content.read', 'content.write'];
        $actions = $all;
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        $client = $this->editor(catalog: $catalog);
        $page = $this->save($client, null, $this->body('private-source'))->toArray();
        $db = self::getContainer()->get(Connection::class);
        $before = $this->workingRows($db);
        $input = ['entry' => ['root' => 'nav:main'], 'version' => $page['version'], 'sharedIds' => []];
        $id = $page['id'];
        self::assertSame(409, $this->duplicate($client, $id, ['sharedIds' => [$page['contents'][0]['contentId']]] + $input)->getStatusCode());
        self::assertSame(409, $this->duplicate($client, $id, ['version' => 10] + $input)->getStatusCode());
        self::assertSame(422, $this->duplicate($client, $id, $input + ['publishedAt' => null])->getStatusCode());

        foreach (['page.read', 'page.write', 'content.read', 'content.write'] as $missing) {
            $actions = array_values(array_diff($all, [$missing]));
            $response = $this->duplicate($client, $id, $input);
            self::assertSame(403, $response->getStatusCode(), $missing);
            self::assertStringNotContainsString('Private-source', $response->getContent(false));
        }
        self::assertSame($before, $this->workingRows($db));
    }

    public function testCopyHonoursTheSameSourceDenialAsPageDetail(): void
    {
        $client = $this->editor();
        $source = $this->save($client, null, $this->body('hidden-source'))->toArray();
        $other = $this->save($client, null, $this->body('allowed-source'))->toArray();
        $denied = $source['id'];
        $kernel = self::$kernel;
        self::assertInstanceOf(ContentV4Kernel::class, $kernel);
        $kernel->deniedPage = $denied;
        $input = ['entry' => ['root' => 'nav:main'], 'version' => $source['version'], 'sharedIds' => []];
        $db = self::getContainer()->get(Connection::class);
        $before = $this->workingRows($db);
        $this->assertPrivateRefusal($this->duplicate($client, $denied, $input), ['Hidden-source', 'Synthetic body']);
        $this->assertPrivateRefusal($client->request('GET', '/api/admin/pages/' . $denied), ['Hidden-source']);
        $this->assertPrivateRefusal($this->save($client, $denied, $this->change($source)), ['Hidden-source', 'Synthetic body']);
        self::assertSame($before, $this->workingRows($db));
        self::assertSame(201, $this->duplicate($client, $other['id'], $input)->getStatusCode());
    }

    public function testCopyCommitsBeforeMediaDeletionCanReadUsages(): void
    {
        $client = $this->editor();
        $body = $this->body('media-fence');
        $page = $this->save($client, null, $body)->toArray();
        $db = self::getContainer()->get(Connection::class);
        $lock = self::getContainer()->get(MediaWriteLock::class);
        $probe = self::getContainer()->get(SetLoadFailure::class);
        $active = null;
        $probe->arm(static function (string $sql) use ($db, $lock, $probe, &$active): bool {
            if (str_starts_with($sql, 'INSERT INTO content ')) {
                $probe->disarm();
                $lock->afterwards(static function () use ($db, &$active): void {
                    $active = $db->isTransactionActive();
                });
            }

            return false;
        });
        $this->duplicate($client, $page['id'], ['entry' => $body['entry'], 'version' => $page['version'], 'sharedIds' => []])->toArray();
        self::assertFalse($active);
    }

    public function testCopyRollsBackWhenSourceBlockDisappearsAfterValidation(): void
    {
        $client = $this->editor();
        $body = $this->body('lost-block');
        $page = $this->save($client, null, $body)->toArray();
        $db = self::getContainer()->get(Connection::class);
        $id = $page['contents'][0]['contentId'];
        $db->update('content_block', ['access' => 'protected'], ['content_id' => $id]);
        $before = $this->workingRows($db);
        $probe = self::getContainer()->get(SetLoadFailure::class);
        $removed = 0;
        $probe->arm(static function (string $sql) use ($db, $id, $probe, &$removed): bool {
            if (str_starts_with($sql, 'INSERT INTO content ')) {
                $probe->disarm();
                $db->delete('content_block_text', ['block_id' => $db->fetchOne('SELECT block_id FROM content_block WHERE content_id = ?', [$id])]);
                $removed = $db->delete('content_block', ['content_id' => $id]);
            }

            return false;
        });
        $response = $this->duplicate($client, $page['id'], ['entry' => $body['entry'], 'version' => $page['version'], 'sharedIds' => []]);
        self::assertSame(1, $removed);
        self::assertSame(409, $response->getStatusCode());
        self::assertSame($before, $this->workingRows($db));
    }

    public function testIndividualSectionCopyRejectsDeletedRestrictedBlock(): void
    {
        $client = $this->editor();
        $body = $this->body('stale-section');
        $body['contents'][0]['new']['blocks'][] = $this->blocks('Restricted text')[0];
        $page = $this->save($client, null, $body)->toArray();
        $id = $page['contents'][0]['contentId'];
        $db = self::getContainer()->get(Connection::class);
        $restricted = $body['contents'][0]['new']['blocks'][1]['id'];
        self::assertSame(1, $db->update('content_block', ['access' => 'protected'], ['block_id' => $restricted]));
        $blocks = $client->request('GET', '/api/admin/contents/' . $id)->toArray()['blocks'];
        $db->delete('content_block_text', ['block_id' => $restricted]);
        self::assertSame(1, $db->delete('content_block', ['block_id' => $restricted]));
        $before = $this->workingRows($db);
        $change = $this->change($page);
        $change['contents'] = [['copyOf' => $id, 'name' => 'Stale copy', 'blocks' => $blocks]];
        self::assertSame(409, $this->save($client, $page['id'], $change)->getStatusCode());
        self::assertSame($before, $this->workingRows($db));
    }

    public function testIndividualSectionCopyStillAcceptsLocallyAddedBlocks(): void
    {
        $client = $this->editor();
        $body = $this->body('local-block');
        $page = $this->save($client, null, $body)->toArray();
        $id = $page['contents'][0]['contentId'];
        $blocks = [...$body['contents'][0]['new']['blocks'], ...$this->blocks('Added locally')];
        unset($blocks[1]['id']);
        $db = self::getContainer()->get(Connection::class);
        $db->update('content_block', ['access' => 'protected'], ['content_id' => $id]);
        $change = $this->change($page);
        $change['contents'] = [['copyOf' => $id, 'name' => 'Edited copy', 'blocks' => $blocks]];
        $updated = $this->save($client, $page['id'], $change)->toArray();
        $copy = $client->request('GET', '/api/admin/contents/' . $updated['contents'][0]['contentId'])->toArray();
        self::assertSame(['protected', 'everyone'], $db->fetchFirstColumn('SELECT access FROM content_block WHERE content_id = ? ORDER BY position', [$updated['contents'][0]['contentId']]));
        self::assertSame('Added locally', $copy['blocks'][1]['translations']['en']['body']);
    }

    public function testOneSaveCreatesSharesChangesCopiesAndRollsBackEveryConflictingRow(): void
    {
        $client = $this->editor();
        $response = $this->save($client, null, $this->body('first'));
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));
        $first = $response->toArray();
        $content = $first['contents'][0];
        self::assertSame(1, $content['version']);
        self::assertSame(1, $content['usedOnCount']);
        self::assertSame(['text'], $content['blockTypes']);
        self::assertArrayNotHasKey('blocks', $content);
        $second = $this->save($client, null, [...$this->body('second'), 'contents' => [['contentId' => $content['contentId']]]])->toArray();
        self::assertSame(2, $second['contents'][0]['usedOnCount']);
        $detail = $client->request('GET', '/api/admin/contents/' . $content['contentId'])->toArray();
        self::assertSame('First section', $detail['name']);
        self::assertCount(2, $detail['usedOn']);
        $blocks = $detail['blocks'];
        $blocks[0]['translations']['en']['body'] = 'Changed shared text';
        $changed = $this->save($client, $first['id'], [...$this->change($first), 'contents' => [['contentId' => $content['contentId'], 'version' => 1, 'name' => 'Shared changed', 'blocks' => $blocks]]]);
        self::assertSame(200, $changed->getStatusCode(), $changed->getContent(false));
        self::assertSame('Shared changed', $client->request('GET', '/api/admin/pages/' . $second['id'])->toArray()['contents'][0]['name']);
        $db = self::getContainer()->get(Connection::class);
        $before = [(int) $db->fetchOne('SELECT COUNT(*) FROM content'), (int) $db->fetchOne('SELECT COUNT(*) FROM page'), (int) $db->fetchOne('SELECT COUNT(*) FROM navigation_entry')];
        $refused = $this->save($client, $first['id'], [...$this->change($first), 'contents' => [['new' => ['name' => 'Must roll back', 'type' => 'section', 'blocks' => $this->blocks('Never stored')]], ['contentId' => $content['contentId'], 'version' => 1, 'name' => 'Stale', 'blocks' => $blocks]]]);
        self::assertSame(409, $refused->getStatusCode());
        self::assertSame(['page', 'content'], array_column($refused->toArray(false)['conflicts'], 'scope'));
        self::assertSame($before, [(int) $db->fetchOne('SELECT COUNT(*) FROM content'), (int) $db->fetchOne('SELECT COUNT(*) FROM page'), (int) $db->fetchOne('SELECT COUNT(*) FROM navigation_entry')]);
        $copied = $this->save($client, $second['id'], [...$this->change($second), 'contents' => [['copyOf' => $content['contentId'], 'name' => 'Own copy', 'blocks' => $blocks]]])->toArray();
        self::assertNotSame($content['contentId'], $copied['contents'][0]['contentId']);
        self::assertSame(1, $copied['contents'][0]['usedOnCount']);
        self::assertSame('Shared changed', $client->request('GET', '/api/admin/contents/' . $content['contentId'])->toArray()['name']);
        $picker = $client->request('GET', '/api/admin/contents?search=Changed%20shared&usage=used&page=1&pageSize=25');
        self::assertSame(200, $picker->getStatusCode(), $picker->getContent(false));
        self::assertSame(2, $picker->toArray()['total']);
    }

    public function testSaveDoesNotPublishAndInvalidContentNeverLeavesAPageOrEntryBehind(): void
    {
        $client = $this->editor();
        $public = $client->request('GET', '/api/pages/en/')->toArray();
        $page = $client->request('GET', '/api/admin/pages/' . $public['id'])->toArray();
        $detail = $client->request('GET', '/api/admin/contents/' . $page['contents'][0]['contentId'])->toArray();
        self::assertNotContains(true, array_column($page['languages'], 'unpublishedChanges'));
        self::assertNotContains(true, array_column($detail['languages'], 'unpublishedChanges'));
        $db = self::getContainer()->get(Connection::class);
        $db->update('content_block', ['access' => 'protected', 'access_groups' => '["synthetic"]'], ['block_id' => $detail['blocks'][0]['id']]);
        $blocks = $detail['blocks'];
        $blocks[0]['translations']['en']['body'] = 'Private working draft';
        $changed = $this->save($client, $page['id'], [...$this->change($page), 'contents' => [['contentId' => $detail['id'], 'version' => $detail['version'], 'name' => 'Private editor label', 'blocks' => $blocks], ['contentId' => $page['contents'][1]['contentId']]]]);
        self::assertSame(200, $changed->getStatusCode(), $changed->getContent(false));
        self::assertSame($public, $client->request('GET', '/api/pages/en/')->toArray());
        $pageChanges = array_column($changed->toArray()['languages'], 'unpublishedChanges', 'locale');
        self::assertTrue($pageChanges['en']);
        self::assertFalse($pageChanges['de']);
        $languages = array_column($client->request('GET', '/api/admin/contents/' . $detail['id'])->toArray()['languages'], 'unpublishedChanges', 'locale');
        self::assertTrue($languages['en']);
        self::assertFalse($languages['de']);
        self::assertSame('protected', $db->fetchOne('SELECT access FROM content_block WHERE block_id = ?', [$detail['blocks'][0]['id']]));
        self::assertSame(['synthetic'], json_decode((string) $db->fetchOne('SELECT access_groups FROM content_block WHERE block_id = ?', [$detail['blocks'][0]['id']]), true, flags: \JSON_THROW_ON_ERROR));
        $tables = ['page', 'content', 'content_block', 'content_block_text', 'page_snapshot', 'content_snapshot', 'page_language_state', 'content_language_state', 'tree_node', 'tree_key', 'navigation_entry', 'rate_limit_states'];
        $beforePreview = array_map(static fn (string $table): array => $db->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY 1'), $tables);
        $preview = $client->request('POST', '/api/admin/pages/preview', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['locale' => 'en', 'contents' => [['blocks' => $blocks]]]]);
        self::assertSame(200, $preview->getStatusCode(), $preview->getContent(false));
        self::assertStringContainsString('Private working draft', $preview->toArray()['contents'][0]['blocks'][0]['fields']['body']['html']);
        self::assertSame($beforePreview, array_map(static fn (string $table): array => $db->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY 1'), $tables));
        $identifier = self::getContainer()->get(\Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface::class)->getToken()?->getUserIdentifier() ?? '';
        $limiter = self::getContainer()->get('limiter.publication_check')->create(hash('sha256', 'page-preview:' . $identifier));
        $limiter->reset();
        $limiter->consume(30);

        try {
            $limited = $client->request('POST', '/api/admin/pages/preview', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['locale' => 'en', 'contents' => []]]);
            self::assertSame(429, $limited->getStatusCode());
            self::assertArrayHasKey('retry-after', $limited->getHeaders(false));
        } finally {
            $limiter->reset();
        }
        $db = self::getContainer()->get(Connection::class);
        $before = $db->fetchOne('SELECT COUNT(*) FROM page');
        $bad = $this->body('invalid');
        $bad['contents'][0]['new']['name'] = '';
        $invalid = $this->save($client, null, $bad);
        self::assertSame(422, $invalid->getStatusCode());
        self::assertSame('contents.0.name', $invalid->toArray(false)['violations'][0]['field']);
        self::assertSame($before, $db->fetchOne('SELECT COUNT(*) FROM page'));
        $invalidBlocks = $this->blocks('Invalid schema version');
        $invalidBlocks[0]['version'] = 0;
        $invalidSave = $this->save($client, null, [...$this->body('invalid-block'), 'contents' => [['new' => ['name' => 'Invalid block', 'type' => 'section', 'blocks' => $invalidBlocks]]]]);
        self::assertSame(422, $invalidSave->getStatusCode());
        self::assertStringStartsWith('contents.0.blocks', $invalidSave->toArray(false)['violations'][0]['field']);
        $invalidPreview = $client->request('POST', '/api/admin/pages/preview', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['locale' => 'en', 'contents' => [['blocks' => $invalidBlocks]]]]);
        self::assertSame(422, $invalidPreview->getStatusCode());
        self::assertStringStartsWith('contents.0.blocks', $invalidPreview->toArray(false)['violations'][0]['field']);
        self::assertSame($before, $db->fetchOne('SELECT COUNT(*) FROM page'));
        self::assertStringContainsString('no-store', $changed->getHeaders()['cache-control'][0]);
    }

    public function testStructureMovesAndGroupRenamesRebuildPathsAtomicallyAndKeepGroupBehavior(): void
    {
        $client = $this->editor(Profile::Admin);
        $state = $client->request('GET', '/api/admin/structure')->toArray();
        self::assertCount(2, $state['pages']);
        $other = array_find($state['pages'], static fn (array $row): bool => 'References' === ($row['labels']['en'] ?? null));
        self::assertNotNull($other);
        $groupBody = ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'kind' => 'group', 'labels' => ['en' => 'Never public', 'de' => 'Gruppe', 'fr' => 'Groupe'], 'parentId' => null, 'visible' => true, 'newTab' => false, 'target' => ['type' => 'group', 'value' => ''], 'address' => ['enabled' => true, 'mode' => 'overview', 'depth' => 'first_level']];
        $created = $client->request('POST', '/api/admin/structure', ['headers' => ['Origin' => 'http://localhost'], 'json' => $groupBody]);
        self::assertSame(200, $created->getStatusCode(), $created->getContent(false));
        $state = $created->toArray();
        $group = $state['selectedId'];
        $groupBody['revision'] = $state['revision'];
        $groupBody['routesRevision'] = $state['routesRevision'];
        $groupBody['labels']['en'] = 'Group';
        $groupBody['confirmPaths'] = true;
        $state = $client->request('PUT', '/api/admin/structure/' . $group, ['headers' => ['Origin' => 'http://localhost'], 'json' => $groupBody])->toArray();
        unset($groupBody['confirmPaths']);
        $moved = $client->request('POST', '/api/admin/structure/' . $other['ownerId'] . '/move', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['revision' => $state['revision'], 'routesRevision' => $state['routesRevision'], 'parentId' => $group, 'beforeId' => null, 'confirmPaths' => true]]);
        self::assertSame(200, $moved->getStatusCode(), $moved->getContent(false));
        $state = $moved->toArray();
        self::getContainer()->get(Connection::class)->update('navigation_entry', ['labels' => '{"en":"Our work","de":"Referenzen","fr":"Références"}'], ['id' => $other['ownerId']]);
        self::assertSame(404, $client->request('GET', '/api/pages/en/never-public')->getStatusCode());
        $groupPage = $client->request('GET', '/api/pages/en/group')->toArray();
        self::assertSame('group', $groupPage['type']);
        self::assertSame('overview', $groupPage['mode']);
        self::assertSame('/en/group/references', $groupPage['children'][0]['path']);
        self::assertSame('Our work', $groupPage['children'][0]['title']);
        $db = self::getContainer()->get(Connection::class);
        $db->executeStatement('UPDATE navigation_entry SET visible = FALSE WHERE id = ?', [$other['ownerId']]);
        self::assertSame(404, $client->request('GET', '/api/pages/en/group')->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/pages/en/group/references')->getStatusCode());
        $db->executeStatement('UPDATE navigation_entry SET visible = TRUE WHERE id = ?', [$other['ownerId']]);
        $groupBody['revision'] = $state['revision'];
        $groupBody['routesRevision'] = $state['routesRevision'];
        $groupBody['labels']['en'] = 'New group';
        $refused = $client->request('PUT', '/api/admin/structure/' . $group, ['headers' => ['Origin' => 'http://localhost'], 'json' => $groupBody]);
        self::assertSame(409, $refused->getStatusCode(), $refused->getContent(false));
        self::assertSame('paths_change', $refused->toArray(false)['code']);
        self::assertSame(200, $client->request('GET', '/api/pages/en/group/references')->getStatusCode());
        $groupBody['confirmPaths'] = true;
        $renamed = $client->request('PUT', '/api/admin/structure/' . $group, ['headers' => ['Origin' => 'http://localhost'], 'json' => $groupBody]);
        self::assertSame(200, $renamed->getStatusCode(), $renamed->getContent(false));
        $formerGroup = $client->request('GET', '/api/pages/en/group')->toArray();
        self::assertSame('page', $formerGroup['type']);
        self::assertSame('/en/new-group', $formerGroup['redirectTo']);
        self::assertSame('/en/new-group/references', $client->request('GET', '/api/admin/pages/' . $other['id'])->toArray()['translations'][1]['path']);

        foreach (['references', 'group/references'] as $former) {
            self::assertSame('/en/new-group/references', $client->request('GET', '/api/pages/en/' . $former)->toArray()['redirectTo']);
        }
        $editor = $client->request('GET', '/api/admin/pages/' . $other['id'])->toArray();
        self::assertSame(['/en/group/references', '/en/references'], $editor['translations'][1]['formerPaths']);
        $state = $renamed->toArray();
        $groupBody['revision'] = $state['revision'];
        $groupBody['routesRevision'] = $state['routesRevision'];
        $groupBody['address']['mode'] = 'redirect_first_child';
        $redirect = $client->request('PUT', '/api/admin/structure/' . $group, ['headers' => ['Origin' => 'http://localhost'], 'json' => $groupBody]);
        self::assertSame(200, $redirect->getStatusCode(), $redirect->getContent(false));
        self::assertSame('/en/new-group/references', $client->request('GET', '/api/pages/en/new-group')->toArray()['redirectTo']);
        $db = self::getContainer()->get(Connection::class);
        $db->executeStatement('UPDATE navigation_entry SET visible = FALSE WHERE id = ?', [$other['ownerId']]);
        self::assertSame(404, $client->request('GET', '/api/pages/en/new-group')->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/pages/en/new-group/references')->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/pages/en/group')->getStatusCode());
        $db->executeStatement('UPDATE navigation_entry SET visible = TRUE WHERE id = ?', [$other['ownerId']]);
        $state = $redirect->toArray();
        $groupBody['revision'] = $state['revision'];
        $groupBody['routesRevision'] = $state['routesRevision'];
        $groupBody['labels']['en'] = 'Offer';
        $state = $client->request('PUT', '/api/admin/structure/' . $group, ['headers' => ['Origin' => 'http://localhost'], 'json' => $groupBody])->toArray();

        foreach (['group', 'new-group'] as $old) {
            $formerGroup = $client->request('GET', '/api/pages/en/' . $old)->toArray();
            self::assertSame('page', $formerGroup['type']);
            self::assertSame('/en/offer', $formerGroup['redirectTo']);
        }
        self::assertSame('/en/offer/references', $client->request('GET', '/api/pages/en/offer')->toArray()['redirectTo']);
        $groupBody['revision'] = $state['revision'];
        $groupBody['routesRevision'] = $state['routesRevision'];
        $groupBody['labels'] = ['en' => 'Group'];
        unset($groupBody['confirmPaths']);
        $replacement = $client->request('POST', '/api/admin/structure', ['headers' => ['Origin' => 'http://localhost'], 'json' => $groupBody]);
        self::assertSame(200, $replacement->getStatusCode(), $replacement->getContent(false));
        self::assertSame(404, $client->request('GET', '/api/pages/en/group')->getStatusCode());
        self::assertSame($replacement->toArray()['selectedId'], $db->fetchOne("SELECT entry_id FROM page_path WHERE locale = 'en' AND path = 'group' AND current = TRUE"));
        $services = self::getContainer();
        $reader = new DbalPageReader(
            $db,
            $services->get(ContentReader::class),
            $services->get(ContentModel::class),
            $services->get(Clock::class),
            ['de'],
            $services->get(MediaReferences::class),
            $services->get(PublishedGroups::class),
            $services->get(PublishedTypes::class),
            $services->get(PublishedPosts::class),
            1
        );
        self::assertNull($reader->byPath('en', 'new-group'));
        self::assertSame(201, $this->save($client, null, $this->body('new-group'))->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/pages/en/new-group')->getStatusCode());

    }

    public function testRolesOriginsWireTypesAndLoginFlagKeepTheWorkingCopyPrivate(): void
    {
        $client = $this->editor();
        $me = $client->request('GET', '/api/me')->toArray();
        $catalog = $client->request('GET', '/api/admin/block-types');
        self::assertSame(200, $catalog->getStatusCode(), $catalog->getContent(false));
        self::assertArrayNotHasKey('pages', $catalog->toArray());
        self::assertSame('v4', $me['contentModel']);
        self::assertContains('structure.read', $me['permissions']);
        self::assertNotContains('structure.write', $me['permissions']);
        self::assertSame(200, $client->request('GET', '/api/admin/structure')->getStatusCode());
        self::assertSame(403, $client->request('POST', '/api/admin/structure', ['headers' => ['Origin' => 'http://localhost'], 'json' => []])->getStatusCode());
        $body = $this->body('bad-origin');
        self::assertSame(403, $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'https://foreign.invalid'], 'json' => $body])->getStatusCode());
        $body['contents'] = new \stdClass();
        self::assertSame(422, $this->save($client, null, $body)->getStatusCode());
        $email = 'n2-login@example.invalid';
        self::staff($email, profiles: [Profile::Editorial]);
        $visitor = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $visitor->disableReboot();
        $token = $visitor->request('GET', '/api/forms/token?form=login')->toArray();
        $login = $visitor->request('POST', '/api/login', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['email' => $email, 'password' => 'correct horse battery staple', 'hp' => '', ...$token]]);
        self::assertSame(200, $login->getStatusCode(), $login->getContent(false));
        self::assertSame('v4', $login->toArray()['contentModel']);
        self::assertSame('v4', $visitor->request('PATCH', '/api/me', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['displayName' => 'Synthetic editor']])->toArray()['contentModel']);
        self::signInAs($visitor, self::staff('n2-contact@example.invalid', profiles: [Profile::Contact]));
        self::assertSame(403, $visitor->request('GET', '/api/admin/contents')->getStatusCode());
        self::assertSame(403, $this->save($visitor, null, $this->body('refused-contact'))->getStatusCode());
    }

    public function testSplitPermissionsProtectWritesReadsAndPageUsageDetails(): void
    {
        $all = ['admin.access', 'page.read', 'page.write', 'page.publish', 'content.read', 'content.write'];
        $actions = $all;
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        $client = $this->editor(catalog: $catalog);
        $db = self::getContainer()->get(Connection::class);
        $pageId = (string) $db->fetchOne('SELECT page_id FROM page_path WHERE locale = ? AND path = ?', ['en', '']);
        $db->update('page_translation', ['title' => 'PRIVATE-PAGE-TITLE-CANARY'], ['page_id' => $pageId]);
        $db->update('page_path', ['path' => 'private-page-path-canary', 'path_key' => hash('sha256', 'private-page-path-canary')], ['page_id' => $pageId, 'locale' => 'en']);
        $page = $client->request('GET', '/api/admin/pages/' . $pageId)->toArray();
        $contentId = $page['contents'][0]['contentId'];
        $db->update('content', ['name' => 'PRIVATE-CONTENT-NAME-CANARY', 'search_name' => 'private-content-name-canary'], ['id' => $contentId]);
        $content = $client->request('GET', '/api/admin/contents/' . $contentId)->toArray();
        $before = $this->workingRows($db);

        foreach (['page.write', 'content.write'] as $write) {
            $actions = ['admin.access', 'content.read', $write];
            $preview = $client->request('POST', '/api/admin/pages/preview', [
                'headers' => ['Origin' => 'http://localhost'],
                'json'    => [
                    'locale'   => 'en',
                    'contents' => [['contentId' => $contentId], ['blocks' => $this->blocks('PRIVATE-PREVIEW-CANARY')]],
                ],
            ]);
            self::assertSame(200, $preview->getStatusCode(), $preview->getContent(false));
            self::assertNotSame([], $preview->toArray()['contents'][0]['blocks']);
            self::assertStringContainsString('PRIVATE-PREVIEW-CANARY', $preview->toArray()['contents'][1]['blocks'][0]['fields']['body']['html']);
            self::assertStringContainsString('no-store', $preview->getHeaders()['cache-control'][0]);
            self::assertSame($before, $this->workingRows($db));
        }
        $actions = array_values(array_diff($all, ['content.write']));

        foreach ([
            ['new' => ['name' => 'Must not create', 'type' => 'section', 'blocks' => $this->blocks('Denied new body')]],
            ['copyOf' => $contentId, 'name' => 'Must not copy', 'blocks' => $content['blocks']],
            ['contentId' => $contentId, 'version' => $content['version'], 'name' => 'Must not change', 'blocks' => $content['blocks']],
        ] as $row) {
            $this->assertPrivateRefusal($this->save($client, $pageId, [...$this->change($page), 'contents' => [$row]]), [$pageId, $contentId, 'PRIVATE-PAGE-TITLE-CANARY', 'PRIVATE-CONTENT-NAME-CANARY']);
            self::assertSame($before, $this->workingRows($db));
        }
        $actions = array_values(array_diff($all, ['page.publish']));
        $this->assertPrivateRefusal($this->save($client, $pageId, [...$this->change($page), 'publishedAt' => '2031-03-04T12:00:00Z']), [$pageId, $contentId, 'PRIVATE-PAGE-TITLE-CANARY']);
        self::assertSame($before, $this->workingRows($db));

        foreach ([
            ['page.read', 'GET', '/api/admin/pages/' . $pageId, null],
            ['content.read', 'GET', '/api/admin/contents/' . $contentId, null],
            ['content.read', 'POST', '/api/admin/pages/preview', ['locale' => 'en', 'contents' => [['contentId' => $contentId]]]],
            ['page.write', 'POST', '/api/admin/pages/preview', ['locale' => 'en', 'contents' => [['contentId' => $contentId]]]],
        ] as [$denied, $method, $path, $body]) {
            $actions = array_values(array_diff($all, 'page.write' === $denied ? ['page.write', 'content.write'] : [$denied]));
            $options = null === $body ? [] : ['headers' => ['Origin' => 'http://localhost'], 'json' => $body];
            $this->assertPrivateRefusal($client->request($method, $path, $options), [$pageId, $contentId, 'PRIVATE-PAGE-TITLE-CANARY', 'PRIVATE-CONTENT-NAME-CANARY']);
        }
        $actions = ['admin.access', 'content.read'];
        $this->assertPrivateRefusal($client->request('POST', '/api/admin/pages/preview', [
            'headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'],
            'body'    => '{',
        ]), [$pageId, $contentId, 'PRIVATE-PAGE-TITLE-CANARY', 'PRIVATE-CONTENT-NAME-CANARY']);

        foreach (['/api/admin/contents/' . $contentId, '/api/admin/contents?search=PRIVATE-CONTENT-NAME-CANARY'] as $path) {
            $response = $client->request('GET', $path);
            self::assertSame(200, $response->getStatusCode());
            $body = $response->toArray();
            $row = $body['items'][0] ?? $body;
            self::assertSame([], $row['usedOn']);
            self::assertSame(1, $row['usedOnCount']);
            self::assertStringNotContainsString('PRIVATE-PAGE-TITLE-CANARY', $response->getContent());
            self::assertStringNotContainsString('private-page-path-canary', $response->getContent());
        }
        $actions = $all;
        $visible = $client->request('GET', '/api/admin/contents/' . $contentId)->toArray();
        self::assertSame('PRIVATE-PAGE-TITLE-CANARY', $visible['usedOn'][0]['title']);
        self::assertSame('/en/private-page-path-canary', $visible['usedOn'][0]['path']);
        self::assertSame($before, $this->workingRows($db));
    }

    public function testPlacementAndPostOnlyMembersAreRefusedBeforeAnyRowsRemain(): void
    {
        $client = $this->editor();
        $db = self::getContainer()->get(Connection::class);
        $homeId = (string) $db->fetchOne('SELECT page_id FROM page_path WHERE locale = ? AND path = ?', ['en', '']);
        $page = $client->request('GET', '/api/admin/pages/' . $homeId)->toArray();
        $before = $this->workingRows($db);

        foreach (['categoryIds', 'tagIds', 'newTags'] as $field) {
            foreach ([null, $homeId] as $id) {
                $body = null === $id ? $this->body('no-taxonomy') : $this->change($page);
                $refused = $this->save($client, $id, [...$body, $field => []]);
                self::assertSame(422, $refused->getStatusCode());
                self::assertSame($field, $refused->toArray(false)['violations'][0]['field']);
                self::assertSame('unknown', $refused->toArray(false)['violations'][0]['code']);
                self::assertSame($before, $this->workingRows($db));
            }
        }
        $badTitle = $this->body('invalid-title');
        $badTitle['translations'][0]['title'] = '';
        $refused = $this->save($client, null, $badTitle);
        self::assertSame(422, $refused->getStatusCode());
        self::assertSame('translations.en.title', $refused->toArray(false)['violations'][0]['field']);
        self::assertSame($before, $this->workingRows($db));
        $child = (string) $db->fetchOne('SELECT id FROM tree_node WHERE parent_id = ?', [$page['entryId']]);
        $body = $this->body('invalid-position');
        $body['entry']['beforeId'] = $child;
        $refused = $this->save($client, null, $body);
        self::assertSame(422, $refused->getStatusCode());
        self::assertSame('entry.beforeId', $refused->toArray(false)['violations'][0]['field']);
        self::assertSame($before, $this->workingRows($db));
        $listing = $this->save($client, null, [...$this->body('post-listing'), 'type' => 'listing', 'listingType' => 'blog', 'contents' => []])->toArray();
        $postBody = $this->body('post-taxonomy');
        $postBody['entry']['parentId'] = $listing['entryId'];
        $post = $this->save($client, null, [...$postBody, 'type' => 'post', 'categoryIds' => [], 'tagIds' => [], 'newTags' => []]);
        self::assertSame(201, $post->getStatusCode(), $post->getContent(false));
        self::assertSame('post', $post->toArray()['type']);
    }

    public function testAddressCollisionKeepsTheRfcTitleAndNamesTheOtherPageSeparately(): void
    {
        $client = $this->editor();
        $db = self::getContainer()->get(Connection::class);
        $owner = (string) $db->fetchOne('SELECT page_id FROM page_path WHERE locale = ? AND path = ?', ['de', 'referenzen']);
        $before = $this->workingRows($db);
        $body = $this->body('collision');
        $body['translations'] = [['locale' => 'de', 'title' => 'New draft', 'slug' => 'referenzen', 'slugAutomatic' => false]];
        $response = $this->save($client, null, $body);
        self::assertSame(409, $response->getStatusCode());
        $problem = $response->toArray(false);
        self::assertSame('route_collision', $problem['code']);
        self::assertSame('Conflict', $problem['title']);
        self::assertSame('References', $problem['pageTitle']);
        self::assertSame($owner, $problem['pageId']);
        self::assertSame('/de/referenzen', $problem['path']);
        self::assertSame($before, $this->workingRows($db));
    }

    public function testAddedLanguageNamesTheEntryWhenPublished(): void
    {
        $client = $this->editor();
        $body = $this->body('example');
        $body['contents'][0]['new']['blocks'][0]['translations']['de'] = ['body' => 'Beispieltext'];
        $page = $this->save($client, null, $body)->toArray();
        $id = $page['id'];
        $change = $this->change($page);
        $change['translations'][] = ['locale' => 'de', 'title' => 'Beispiel', 'slugAutomatic' => true];
        $saved = $this->save($client, $id, $change)->toArray();
        self::assertSame([], $this->entryLabels($page['entryId']));
        self::assertStringNotContainsString('Beispiel', $client->request('GET', '/api/navigation')->getContent());

        $edit = $this->change($saved);
        $edit['translations'][array_search('de', array_column($edit['translations'], 'locale'), true)]['title'] = 'Neuer Titel';
        $this->save($client, $id, $edit)->toArray();
        $url = '/api/admin/pages/' . $id;
        $check = $client->request('GET', $url . '/publication-check?locale=de')->toArray();
        $response = $client->request('POST', $url . '/languages/de/state', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['to' => 'published', 'revision' => 0, 'checkRevision' => $check['checkRevisions']['de']]]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        $items = $client->request('GET', '/api/navigation')->toArray()['items'];
        self::assertContains('Neuer Titel', array_column(array_column($items, 'labels'), 'de'));
    }

    public function testAddedLanguagesKeepCustomLabelsAndRespectPageVersion(): void
    {
        $client = $this->editor();
        $db = self::getContainer()->get(Connection::class);
        $page = $this->save($client, null, $this->body('example'))->toArray();
        $db->update('navigation_entry', ['labels' => '{"en":"Example","de":"Eigener Name"}'], ['id' => $page['entryId']]);
        $current = $this->save($client, $page['id'], $this->change($page))->toArray();
        $change = $this->change($page);
        $change['translations'][] = ['locale' => 'de', 'title' => 'Beispiel'];
        $change['translations'][] = ['locale' => 'fr', 'title' => 'Exemple'];
        $before = $this->workingRows($db);
        self::assertSame(409, $this->save($client, $page['id'], $change)->getStatusCode());
        self::assertSame($before, $this->workingRows($db));
        $change['version'] = $current['version'];
        $this->save($client, $page['id'], $change)->toArray();
        self::assertSame(['en' => 'Example', 'de' => 'Eigener Name'], $this->entryLabels($page['entryId']));
    }

    public function testNoopFixtureSaveKeepsItsExplicitGermanAddressAndAutomaticSegmentsUseTheirOwnTitles(): void
    {
        $client = $this->editor();
        $db = self::getContainer()->get(Connection::class);
        $referenceId = (string) $db->fetchOne('SELECT page_id FROM page_path WHERE locale = ? AND path = ?', ['de', 'referenzen']);
        $page = $client->request('GET', '/api/admin/pages/' . $referenceId)->toArray();
        $translations = array_column($page['translations'], null, 'locale');
        self::assertFalse($translations['de']['slugAutomatic']);
        self::assertSame('referenzen', $translations['de']['slug']);
        $before = $db->fetchAllAssociative('SELECT * FROM page_path ORDER BY locale, path_key');
        $saved = $this->save($client, $referenceId, $this->change($page));
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        self::assertSame($before, $db->fetchAllAssociative('SELECT * FROM page_path ORDER BY locale, path_key'));
        $snapshots = $db->fetchAllAssociative(
            'SELECT fields FROM page_snapshot WHERE page_id = ?',
            [$referenceId],
            [ParameterType::STRING],
        );

        foreach ($snapshots as $snapshot) {
            $fields = json_decode((string) $snapshot['fields'], true, flags: \JSON_THROW_ON_ERROR);
            self::assertArrayNotHasKey('eyebrow', $fields);
        }
        $auto = $this->body('automatic');
        $auto['translations'] = [['locale' => 'en', 'title' => 'English title', 'slugAutomatic' => true], ['locale' => 'de', 'title' => 'Deutscher Titel', 'slugAutomatic' => true]];
        $created = $this->save($client, null, $auto)->toArray();
        $translations = array_column($created['translations'], null, 'locale');
        self::assertSame('english-title', $translations['en']['slug']);
        self::assertSame('deutscher-titel', $translations['de']['slug']);
        $change = $this->change($created);

        foreach ($change['translations'] as &$translation) {
            if ('de' === $translation['locale']) {
                $translation['title'] = 'Neuer deutscher Titel';
            }
        }
        unset($translation);
        $changed = $this->save($client, $created['id'], $change)->toArray();
        $translations = array_column($changed['translations'], null, 'locale');
        self::assertSame('english-title', $translations['en']['slug']);
        self::assertSame('neuer-deutscher-titel', $translations['de']['slug']);
    }

    public function testRelatedPageTitlesUseTheInterfaceLanguageThenSiteDefaultOnReadsPickerAndSave(): void
    {
        $client = $this->editor();
        $container = self::getContainer();
        $db = $container->get(Connection::class);
        $site = self::createStub(SiteBrandReader::class);
        $site->method('__invoke')->willReturn(new SiteBrand('Synthetic locale site', 'de', ['en', 'de'], null, null, null));
        $container->set(EditorReads::class, new EditorReads($db, $container->get(BlockStore::class), $container->get(ContentModel::class), new SiteLanguages(['en', 'de']), $site, $container->get(RequestStack::class), 'en', $container->get(\App\Core\Content\Application\PagePublication::class)));
        $homeId = (string) $db->fetchOne('SELECT page_id FROM page_path WHERE locale = ? AND path = ?', ['en', '']);
        $referenceId = (string) $db->fetchOne('SELECT page_id FROM page_path WHERE locale = ? AND path = ?', ['en', 'references']);
        $db->update('page_translation', ['title' => 'Services'], ['page_id' => $referenceId, 'locale' => 'en']);
        $db->update('page_translation', ['title' => 'Leistungen'], ['page_id' => $referenceId, 'locale' => 'de']);
        $db->delete('page_translation', ['page_id' => $referenceId, 'locale' => 'fr']);
        $sharedId = (string) $db->fetchOne('SELECT content_id FROM page_content WHERE page_id = ? AND position = 1', [$homeId]);

        foreach (User::LOCALES as $locale) {
            $response = $client->request('GET', '/api/admin/contents/' . $sharedId . '?locale=' . $locale);
            self::assertSame(200, $response->getStatusCode());
            $use = array_find($response->toArray()['usedOn'], static fn (array $row): bool => $row['pageId'] === $referenceId);
            self::assertNotNull($use);
            self::assertSame('en' === $locale ? 'Services' : 'Leistungen', $use['title']);
            self::assertSame('en' === $locale ? '/en/references' : '/de/referenzen', $use['path']);
        }

        foreach (['/api/admin/contents/' . $sharedId, '/api/admin/contents?search=Shared%20section&locale=pl'] as $path) {
            $body = $client->request('GET', $path)->toArray();
            $row = $body['items'][0] ?? $body;
            $use = array_find($row['usedOn'], static fn (array $row): bool => $row['pageId'] === $referenceId);
            self::assertNotNull($use);
            self::assertSame('Leistungen', $use['title']);
        }
        $home = $client->request('GET', '/api/admin/pages/' . $homeId . '?locale=de')->toArray();
        $use = array_find($home['contents'][1]['usedOn'], static fn (array $row): bool => $row['pageId'] === $referenceId);
        self::assertNotNull($use);
        self::assertSame('Leistungen', $use['title']);
        $saved = $client->request('PUT', '/api/admin/pages/' . $homeId . '?locale=de', ['headers' => ['Origin' => 'http://localhost'], 'json' => $this->change($home)]);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        $use = array_find($saved->toArray()['contents'][1]['usedOn'], static fn (array $row): bool => $row['pageId'] === $referenceId);
        self::assertNotNull($use);
        self::assertSame('Leistungen', $use['title']);

        foreach (['locale=xx', 'locale%5B%5D=de'] as $query) {
            $refused = $client->request('GET', '/api/admin/contents?search=not-found&' . $query);
            self::assertSame(422, $refused->getStatusCode());
            self::assertSame('locale', $refused->toArray(false)['violations'][0]['field']);
        }
    }

    /** @param array<array-key, mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    /** @param array<string,mixed> $input */
    private function duplicate(Client $client, string $id, array $input): ResponseInterface
    {
        return $client->request('POST', '/api/admin/pages/' . $id . '/copy', ['headers' => ['Origin' => 'http://localhost'], 'json' => $input]);
    }

    /** @return array<string, string> */
    private function entryLabels(string $entryId): array
    {
        $labels = self::getContainer()->get(Connection::class)->fetchOne('SELECT labels FROM navigation_entry WHERE id = ?', [$entryId], [ParameterType::STRING]);

        return json_decode((string) $labels, true, flags: \JSON_THROW_ON_ERROR);
    }

    /** @param list<string> $canaries */
    private function assertPrivateRefusal(ResponseInterface $response, array $canaries): void
    {
        self::assertSame(403, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);

        foreach ($canaries as $canary) {
            self::assertStringNotContainsString($canary, $response->getContent(false));
        }

        foreach (['contents', 'blocks', 'translations', 'usedOn'] as $field) {
            self::assertArrayNotHasKey($field, $response->toArray(false));
        }
    }

    /** @return list<list<array<string, mixed>>> */
    private function workingRows(Connection $db): array
    {
        $tables = ['page' => 'id', 'content' => 'id', 'content_block' => 'block_id', 'content_block_text' => 'block_id, locale', 'page_content' => 'page_id, content_id', 'page_translation' => 'page_id, locale', 'tree_node' => 'id', 'navigation_entry' => 'id', 'managed_page_catalog' => 'id'];

        return array_map(static fn (string $table, string $order): array => $db->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY ' . $order), array_keys($tables), array_values($tables));
    }

    private function editor(Profile $profile = Profile::Editorial, ?PermissionCatalog $catalog = null): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        self::getContainer()->get(DevelopmentPages::class)->load();

        if ($catalog instanceof PermissionCatalog) {
            self::getContainer()->set(PermissionCatalog::class, $catalog);
        }
        self::signInAs($client, self::staff(uniqid('n2-', true) . '@example.invalid', profiles: [$profile]));

        return $client;
    }

    /** @return array<string, mixed> */
    private function body(string $slug): array
    {
        return ['type' => 'page', 'entry' => ['root' => 'nav:main', 'parentId' => null, 'beforeId' => null], 'translations' => [['locale' => 'en', 'title' => ucfirst($slug), 'slug' => $slug, 'slugAutomatic' => false]], 'contents' => [['new' => ['name' => 'First section', 'type' => 'section', 'blocks' => $this->blocks('Synthetic body')]]]];
    }

    /** @return list<array<string, mixed>> */
    private function blocks(string $body): array
    {
        return [['id' => Uuid::v7()->toRfc4122(), 'type' => 'text', 'version' => 1, 'shared' => [], 'translations' => ['en' => ['body' => $body]], 'omittedIn' => []]];
    }

    /** @param array<string, mixed> $page
     * @return array<string, mixed> */
    private function change(array $page): array
    {
        $translations = array_map(static function (array $row): array {
            unset($row['path'], $row['parentPath'], $row['formerPaths']);

            return $row;
        }, $page['translations']);

        $body = ['version' => $page['version'], 'translations' => $translations, 'teaserMediaId' => $page['teaserMediaId'], 'publishedAt' => $page['publishedAt'], 'visibleFrom' => $page['visibleFrom'], 'visibleUntil' => $page['visibleUntil'], 'contents' => array_map(static fn (array $row): array => ['contentId' => $row['contentId']], $page['contents'])];

        return 'post' === $page['type'] ? [...$body, 'categoryIds' => $page['categoryIds'], 'tagIds' => $page['tagIds']] : $body;
    }

    /** @param array<string, mixed> $body */
    private function save(Client $client, ?string $id, array $body): ResponseInterface
    {
        return $client->request(null === $id ? 'POST' : 'PUT', '/api/admin/pages' . (null === $id ? '' : '/' . $id), ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
    }
}
