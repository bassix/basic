<?php

declare(strict_types=1);

namespace App\Tests\Functional\Content;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Media\Application\MediaWriteLock;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('content-v4')]
#[Group('critical')]
final class ContentAdministrationApiTest extends ApiTestCase
{
    use StaffAccounts;
    #[\Override] protected static ?bool $alwaysBootKernel = true;

    /** #2095: every save shares the lock that a backup holds. The editor learns it after moments, and the same save succeeds afterwards. */
    public function testSavingDuringABackupIsRefusedSoonAndTheSameSaveSucceedsAfterwards(): void
    {
        $client = $this->editor(impatient: true);
        $storage = self::getContainer()->getParameter('app.media_dir');
        self::assertIsString($storage);
        $content = $this->create($client, 'Before the backup', 'Text');
        $url = '/api/admin/contents/' . $content['id'];
        $save = static fn (): ResponseInterface => $client->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $content['version'], 'name' => 'During the backup', 'blocks' => $content['blocks']]]);
        $project = dirname(__DIR__, 3);
        $backup = proc_open([\PHP_BINARY, $project . '/bin/media-lock.php', $project, $storage], [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes);
        self::assertIsResource($backup);
        self::assertSame("locked\n", fgets($pipes[1]));
        $refused = $save();
        self::assertSame(503, $refused->getStatusCode());
        self::assertSame('storage_busy', $refused->toArray(false)['code']);
        self::assertSame(['60'], $refused->getHeaders(false)['retry-after']);
        self::assertSame('Before the backup', $client->request('GET', $url)->toArray()['name']);
        fwrite($pipes[0], "release\n");
        array_map(fclose(...), $pipes);
        proc_close($backup);
        self::assertSame(200, $save()->getStatusCode());
        self::assertSame('During the backup', $client->request('GET', $url)->toArray()['name']);
    }

    public function testStandaloneSaveCopySearchAndValidationUseTheEditorStorage(): void
    {
        $client = $this->editor();
        $content = $this->create($client, 'ÜbEr reusable', 'ÄpFeL canary');
        self::assertSame(0, $content['usedOnCount']);
        self::assertSame('draft', array_column($content['languages'], 'state', 'locale')['en']);
        $copy = $client->request('POST', '/api/admin/contents/' . $content['id'] . '/copy', ['headers' => ['Origin' => 'http://localhost'], 'json' => []]);
        // A JSON object is required, even for the default copy name.
        self::assertSame(400, $copy->getStatusCode());
        $copied = $client->request('POST', '/api/admin/contents/' . $content['id'] . '/copy', ['body' => '{}', 'headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json']]);
        self::assertSame(201, $copied->getStatusCode(), $copied->getContent(false));
        $copy = $client->request('GET', '/api/admin/contents/' . $copied->toArray()['id'])->toArray();
        self::assertSame('ÜbEr reusable (copy)', $copy['name']);
        self::assertSame(0, $copy['usedOnCount']);
        self::assertNotSame($content['blocks'][0]['id'], $copy['blocks'][0]['id']);
        self::assertSame(0, (int) self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM content_language_state WHERE content_id = ?', [$copy['id']]));

        foreach (['über', 'ÜBER', 'äPfEl', 'ÄPFEL'] as $needle) {
            $read = $client->request('GET', '/api/admin/contents?search=' . rawurlencode($needle) . '&usage=unused&state=draft&language=en');
            self::assertSame(2, $read->toArray()['total']);
            self::assertStringContainsString('no-store', $read->getHeaders()['cache-control'][0]);
        }

        foreach (['body', 'translations', substr($content['blocks'][0]['id'], -12)] as $needle) {
            self::assertSame(0, $client->request('GET', '/api/admin/contents?search=' . $needle)->toArray()['total']);
        }
        self::assertSame(0, $client->request('GET', '/api/admin/contents?search=reusable&state=draft&language=de')->toArray()['total']);
        $url = '/api/admin/contents/' . $content['id'];
        $body = ['version' => $content['version'], 'name' => 'Changed content', 'blocks' => $content['blocks']];
        self::assertSame(200, $client->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body])->getStatusCode());
        $stale = $client->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
        self::assertSame(409, $stale->getStatusCode());
        self::assertSame('content', $stale->toArray(false)['conflicts'][0]['scope']);
        $body['version'] = 2;
        $body['blocks'][0]['translations']['en']['unknown'] = 'no';
        $invalid = $client->request('PUT', $url, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
        self::assertSame(422, $invalid->getStatusCode());
        self::assertStringStartsWith('blocks.', $invalid->toArray(false)['violations'][0]['field']);
        self::assertSame(2, $client->request('GET', $url)->toArray()['version']);
        self::assertSame($invalid->toArray(false)['violations'][0]['field'], $invalid->toArray(false)['violations'][0]['propertyPath']);
        self::assertSame(422, $client->request('POST', '/api/admin/contents', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['name' => 'Empty', 'type' => 'section', 'blocks' => []]])->getStatusCode());

        foreach (['pageSize=101', 'page=0', 'state[]=draft', 'language=xx', 'status=trash&usage=used', 'status=trash&language=en'] as $query) {
            self::assertSame(422, $client->request('GET', '/api/admin/contents?' . $query)->getStatusCode());
        }

        foreach (['name', 'changed', 'usage'] as $sort) {
            self::assertSame(200, $client->request('GET', '/api/admin/contents?sort=' . $sort . '&direction=asc')->getStatusCode());
        }
        $lower = $this->create($client, 'sortcase äaaa');
        $upper = $this->create($client, 'sortcase Äzzz');
        self::assertSame([$lower['id'], $upper['id']], array_column($client->request('GET', '/api/admin/contents?search=sortcase&sort=name&direction=asc')->toArray()['items'], 'id'));
        // Unicode lower-casing may expand a valid 120-character name beyond 120 characters.
        $expanded = $this->create($client, str_repeat('İ', 120), 'Capacity canary');
        self::assertSame(mb_strtolower($expanded['name'], 'UTF-8'), self::getContainer()->get(Connection::class)->fetchOne('SELECT search_name FROM content WHERE id = ?', [$expanded['id']]));
    }

    public function testSharedTrashRestoreAndDeleteKeepOtherContentsAndRequirePageRepublication(): void
    {
        $client = $this->editor();
        $content = $this->create($client, 'PRIVATE reusable', 'PUBLIC shared canary');
        $other = $this->create($client, 'PRIVATE other', 'PUBLIC retained canary');
        $pages = [];

        for ($i = 0; $i < 4; ++$i) {
            $pages[] = $this->page($client, 'content-place-' . $i, [$content['id'], $other['id']]);
        }

        foreach (array_slice($pages, 0, 2) as $page) {
            $this->publish($client, $page['id']);
        }
        $list = $client->request('GET', '/api/admin/contents?search=reusable&usage=used&state=published&language=en')->toArray();
        self::assertSame(1, $list['total']);
        self::assertSame(4, $list['items'][0]['usedOnCount']);
        self::assertCount(3, $list['items'][0]['usedOn']);
        self::assertSame(1, $list['items'][0]['usedOnMore']);
        $check = $client->request('GET', '/api/admin/contents/' . $content['id'] . '/trash-check')->toArray();
        self::assertCount(4, $check['usedOn']);
        self::assertSame(2, count(array_filter($check['usedOn'], static fn (array $usage): bool => [] !== $usage['publishedLanguages'])));
        $content = $client->request('GET', '/api/admin/contents/' . $content['id'])->toArray();
        $content['blocks'][0]['translations']['en']['body'] = 'DRAFT changed canary';
        self::assertSame(200, $client->request('PUT', '/api/admin/contents/' . $content['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $content['version'], 'name' => $content['name'], 'blocks' => $content['blocks']]])->getStatusCode());
        self::assertSame(1, $client->request('GET', '/api/admin/contents?search=reusable&state=changes&language=en')->toArray()['total']);
        self::assertStringContainsString('PUBLIC shared canary', $client->request('GET', '/api/pages/en/content-place-0')->getContent());
        $db = self::getContainer()->get(Connection::class);
        $db->insert('content_language_state', ['content_id' => $content['id'], 'locale' => 'fr', 'state' => 'not_planned', 'version' => 1]);
        $version = $content['version'] + 1;
        self::assertSame(200, $this->action($client, $content['id'], 'trash', $version)->getStatusCode());
        self::assertSame(0, $client->request('GET', '/api/admin/contents?search=changed%20canary')->toArray()['total']);
        self::assertSame(1, $client->request('GET', '/api/admin/contents?status=trash&search=changed%20canary')->toArray()['total']);
        $numbers = static fn (string $query): array => array_intersect_key($client->request('GET', '/api/admin/contents?' . $query)->toArray(), ['activeTotal' => 0, 'trashTotal' => 0]);
        self::assertSame(['activeTotal' => 0, 'trashTotal' => 1], $numbers('search=changed%20canary&usage=used'), 'The numbers of both views follow the search.');
        self::assertSame(['activeTotal' => 0, 'trashTotal' => 0], $numbers('search=no-such-word'));
        self::assertSame(['activeTotal' => 0, 'trashTotal' => 1], $numbers('search=changed%20canary&status=trash'));
        $read = $client->request('GET', '/api/admin/pages/' . $pages[0]['id'])->toArray();
        self::assertTrue($read['contents'][0]['trashed']);
        $body = $this->pageBody($read);
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $read['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $body])->getStatusCode());
        $unattached = $this->page($client, 'content-new-place', [$other['id']]);
        $body = $this->pageBody($unattached);
        $body['contents'][] = ['contentId' => $content['id']];
        $refused = $client->request('PUT', '/api/admin/pages/' . $unattached['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
        self::assertSame(422, $refused->getStatusCode());
        self::assertSame('contents.1.contentId', $refused->toArray(false)['violations'][0]['field']);
        self::assertSame(200, $this->action($client, $content['id'], 'restore', ++$version)->getStatusCode());
        $restored = $client->request('GET', '/api/admin/contents/' . $content['id'])->toArray();
        self::assertSame('draft', array_column($restored['languages'], 'state', 'locale')['en']);
        self::assertSame('not_planned', array_column($restored['languages'], 'state', 'locale')['fr']);
        self::assertSame('absent', array_column($restored['languages'], 'state', 'locale')['de']);

        foreach ([0, 1] as $i) {
            $public = $client->request('GET', '/api/pages/en/content-place-' . $i)->toArray();
            self::assertSame([$other['id']], array_column($public['contents'], 'id'));
        }
        $this->publish($client, $pages[0]['id']);
        self::assertSame([$content['id'], $other['id']], array_column($client->request('GET', '/api/pages/en/content-place-0')->toArray()['contents'], 'id'));
        self::assertSame([$other['id']], array_column($client->request('GET', '/api/pages/en/content-place-1')->toArray()['contents'], 'id'));
        self::assertSame(200, $this->action($client, $content['id'], 'trash', ++$version)->getStatusCode());
        self::assertSame(200, $this->action($client, $content['id'], 'delete', ++$version)->getStatusCode());
        $db = self::getContainer()->get(Connection::class);

        foreach (['content', 'content_block', 'content_language_state', 'content_snapshot', 'page_content', 'page_public_content'] as $table) {
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $table . ' WHERE ' . ('content' === $table ? 'id' : 'content_id') . ' = ?', [$content['id']]));
        }
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM content_block_text WHERE block_id = ?', [$content['blocks'][0]['id']]));

        foreach ($db->fetchFirstColumn('SELECT contents FROM page_snapshot') as $snapshot) {
            self::assertStringNotContainsString($content['id'], (string) $snapshot);
        }
        self::assertSame([$other['id']], array_column($client->request('GET', '/api/admin/pages/' . $pages[0]['id'])->toArray()['contents'], 'contentId'));
        self::assertSame([$other['id']], array_column($client->request('GET', '/api/pages/en/content-place-0')->toArray()['contents'], 'id'));
    }

    public function testLifecycleRefreshesOnlyHoldingPageDraftsAndBothReadsAgreeBeforeSaving(): void
    {
        $client = $this->editor();
        $content = $this->create($client, 'Status content');
        $content['blocks'][0]['translations']['de'] = ['body' => 'German status body'];
        self::assertSame(200, $client->request('PUT', '/api/admin/contents/' . $content['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 1, 'name' => $content['name'], 'blocks' => $content['blocks']]])->getStatusCode());
        $holding = $this->page($client, 'status-holding', [$content['id']]);
        $other = $this->create($client, 'Unrelated content');
        $unrelated = $this->page($client, 'status-unrelated', [$other['id']]);
        $body = $this->pageBody($holding);
        $body['translations'][] = [...$body['translations'][0], 'locale' => 'de'];
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $holding['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $body])->getStatusCode());
        $this->publish($client, $holding['id']);
        $this->publish($client, $holding['id'], 'de');
        $this->publish($client, $unrelated['id']);
        $db = self::getContainer()->get(Connection::class);
        // Placement changes must suffice even without a stored content draft for this language.
        $db->update('content_language_state', ['draft_snapshot_id' => null], ['content_id' => $content['id'], 'locale' => 'de']);
        $untouched = $db->fetchAllAssociative('SELECT * FROM page_snapshot WHERE page_id = ? ORDER BY id', [$unrelated['id']]);

        foreach (['trash', 'restore'] as $index => $action) {
            self::assertSame(200, $this->action($client, $content['id'], $action, $index + 2)->getStatusCode());
            $list = $client->request('GET', '/api/admin/pages?search=status-holding')->toArray()['items'][0]['languages'];
            $editor = $client->request('GET', '/api/admin/pages/' . $holding['id'] . '/languages')->toArray()['languages'];

            foreach (['en', 'de'] as $locale) {
                self::assertTrue(array_column($editor, 'unpublishedChanges', 'locale')[$locale]);
                self::assertSame(array_column($editor, 'unpublishedChanges', 'locale')[$locale], array_column($list, 'unpublishedChanges', 'locale')[$locale]);
            }
            self::assertSame($untouched, $db->fetchAllAssociative('SELECT * FROM page_snapshot WHERE page_id = ? ORDER BY id', [$unrelated['id']]));
            // A repeated action is a successful no-op and changes neither version nor drafts.
            $drafts = $db->fetchAllAssociative('SELECT * FROM page_snapshot WHERE page_id = ? ORDER BY id', [$holding['id']]);
            $again = $this->action($client, $content['id'], $action, $index + 3);
            self::assertSame(200, $again->getStatusCode());
            self::assertFalse($again->toArray()['changed']);
            self::assertSame('trash' === $action ? 'already_trashed' : 'not_trashed', $again->toArray()['reason']);
            self::assertSame($drafts, $db->fetchAllAssociative('SELECT * FROM page_snapshot WHERE page_id = ? ORDER BY id', [$holding['id']]));
        }
    }

    public function testPurgingTheMiddleContentKeepsBothPageStatusReadsPublishedWithoutSaving(): void
    {
        $client = $this->editor();
        $first = $this->create($client, 'First retained content');
        $middle = $this->create($client, 'Middle deleted content');
        $last = $this->create($client, 'Last retained content');
        $page = $this->page($client, 'purge-middle-status', [$first['id'], $middle['id'], $last['id']]);
        $this->publish($client, $page['id']);
        self::assertSame(200, $this->action($client, $middle['id'], 'trash', 1)->getStatusCode());
        self::assertSame(200, $this->action($client, $middle['id'], 'delete', 2)->getStatusCode());
        $read = $client->request('GET', '/api/admin/pages/' . $page['id'])->toArray();
        self::assertSame([$first['id'], $last['id']], array_column($read['contents'], 'contentId'));
        self::assertSame([0, 1], array_column($read['contents'], 'position'));

        foreach ([
            $client->request('GET', '/api/admin/pages?search=purge-middle-status')->toArray()['items'][0]['languages'],
            $client->request('GET', '/api/admin/pages/' . $page['id'] . '/languages')->toArray()['languages'],
        ] as $languages) {
            self::assertSame('published', array_column($languages, 'state', 'locale')['en']);
            self::assertFalse(array_column($languages, 'unpublishedChanges', 'locale')['en']);
        }
    }

    public function testTrashAndRestoreCoverListingIntrosAndPostBodiesToo(): void
    {
        $client = $this->editor();
        $content = $this->create($client, 'Shared intro and post', 'Shared publication canary');
        $listing = $this->page($client, 'intro-listing', [$content['id']], 'listing');
        $post = $this->page($client, 'intro-post', [$content['id']], 'post', $listing['entryId']);
        $this->publish($client, $listing['id']);
        $this->publish($client, $post['id']);
        $paths = ['/api/pages/en/intro-listing', '/api/pages/en/intro-listing/intro-post'];
        $before = $client->request('GET', $paths[0]);
        self::assertStringContainsString('Shared publication canary', $before->getContent());
        $etag = $before->getHeaders()['etag'][0];
        self::assertSame(200, $this->action($client, $content['id'], 'trash', 1)->getStatusCode());

        foreach ($paths as $path) {
            self::assertSame([], $client->request('GET', $path)->toArray()['contents']);
        }
        self::assertSame(200, $client->request('GET', $paths[0], ['headers' => ['If-None-Match' => $etag]])->getStatusCode());
        // Publishing while the section is trashed keeps its working placement and publishes no content state.
        $this->publish($client, $listing['id']);
        $unchanged = $client->request('GET', '/api/admin/pages/' . $listing['id'])->toArray();
        self::assertSame(200, $client->request('PUT', '/api/admin/pages/' . $listing['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $this->pageBody($unchanged)])->getStatusCode());

        foreach ([
            $client->request('GET', '/api/admin/pages/' . $listing['id'] . '/languages')->toArray()['languages'],
            $client->request('GET', '/api/admin/pages?search=intro-listing')->toArray()['items'][0]['languages'],
        ] as $languages) {
            self::assertFalse(array_column($languages, 'unpublishedChanges', 'locale')['en']);
        }
        self::assertSame(200, $this->action($client, $content['id'], 'restore', 2)->getStatusCode());

        foreach ($paths as $path) {
            self::assertSame([], $client->request('GET', $path)->toArray()['contents']);
        }
        $this->publish($client, $post['id']);
        self::assertStringContainsString('Shared publication canary', $client->request('GET', $paths[1])->getContent());
        self::assertSame([], $client->request('GET', $paths[0])->toArray()['contents']);
        $this->publish($client, $listing['id']);
        self::assertCount(1, $client->request('GET', $paths[0])->toArray()['contents']);
    }

    public function testPurgedPostBodyCanBeReplacedAndMissingBodyIsAFieldError(): void
    {
        $client = $this->editor();
        $body = $this->create($client, 'Post body', 'Original post text');
        $listing = $this->page($client, 'post-repair-listing', [], 'listing');
        $post = $this->page($client, 'post-repair', [$body['id']], 'post', $listing['entryId']);
        self::assertSame(200, $this->action($client, $body['id'], 'trash', 1)->getStatusCode());
        self::assertSame(200, $this->action($client, $body['id'], 'delete', 2)->getStatusCode());
        $post = $client->request('GET', '/api/admin/pages/' . $post['id'])->toArray();
        self::assertSame([], $post['contents']);
        $change = $this->pageBody($post);
        $change['translations'][0]['title'] = 'Repaired post title';
        $change['publishedAt'] = $post['publishedAt'];
        $missing = $client->request('PUT', '/api/admin/pages/' . $post['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $change]);
        self::assertSame(422, $missing->getStatusCode());
        self::assertSame('contents', $missing->toArray(false)['violations'][0]['field']);
        self::assertSame('invalid', $missing->toArray(false)['violations'][0]['code']);
        $change['contents'] = [['new' => ['name' => 'Replacement body', 'type' => 'section', 'blocks' => $body['blocks']]]];
        unset($change['contents'][0]['new']['blocks'][0]['id']);
        $saved = $client->request('PUT', '/api/admin/pages/' . $post['id'], ['headers' => ['Origin' => 'http://localhost'], 'json' => $change]);
        self::assertSame(200, $saved->getStatusCode(), $saved->getContent(false));
        self::assertSame('Repaired post title', $saved->toArray()['translations'][0]['title']);
        self::assertCount(1, $saved->toArray()['contents']);
        self::assertNotSame($body['id'], $saved->toArray()['contents'][0]['contentId']);
    }

    public function testWrongLifecycleStateIsANoopAndDoesNotPoisonTheNextBulkItem(): void
    {
        $client = $this->editor();
        $one = $this->create($client, 'Active');
        $two = $this->create($client, 'Trash');
        self::assertSame(200, $this->action($client, $two['id'], 'trash', 1)->getStatusCode());

        foreach ([[$one, 'restore', 1], [$two, 'trash', 2]] as [$content, $action, $version]) {
            $response = $this->action($client, $content['id'], $action, $version);
            self::assertSame(200, $response->getStatusCode());
            self::assertFalse($response->toArray()['changed']);
            self::assertSame('trash' === $action ? 'already_trashed' : 'not_trashed', $response->toArray()['reason']);
        }
        $results = $client->request('POST', '/api/admin/contents/bulk', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'restore', 'items' => [['id' => $one['id'], 'version' => 1], ['id' => $two['id'], 'version' => 2]]]])->toArray()['items'];
        self::assertSame([false, true], array_column($results, 'changed'));
        self::assertSame('not_trashed', $results[0]['reason']);
        self::assertSame(3, $client->request('GET', '/api/admin/contents/' . $two['id'])->toArray()['version']);
        self::assertSame(200, $this->action($client, $one['id'], 'trash', 1)->getStatusCode());
        $results = $client->request('POST', '/api/admin/contents/bulk', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'trash', 'items' => [['id' => $one['id'], 'version' => 2], ['id' => $two['id'], 'version' => 3]]]])->toArray()['items'];
        self::assertSame([false, true], array_column($results, 'changed'));
        self::assertSame('already_trashed', $results[0]['reason']);
        self::assertTrue($client->request('GET', '/api/admin/contents/' . $two['id'])->toArray()['trashed']);
    }

    public function testPermissionsOriginsPasswordAndATransactionRefusalLeaveTheNextBulkItemValid(): void
    {
        $actions = ['admin.access', 'content.read', 'content.write', 'content.delete', 'page.read', 'page.write'];
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        $client = $this->editor($catalog);
        $one = $this->create($client, 'permission-one', 'PRIVATE block canary');
        $two = $this->create($client, 'permission-two');
        $this->page($client, 'private-page-canary', [$one['id']]);
        $actions = array_values(array_diff($actions, ['page.read']));

        foreach (['/api/admin/contents?search=permission-one', '/api/admin/contents/' . $one['id'], '/api/admin/contents/' . $one['id'] . '/trash-check'] as $url) {
            $read = $client->request('GET', $url)->toArray();
            $row = $read['items'][0] ?? $read;
            self::assertSame(1, $row['usedOnCount']);
            self::assertSame([], $row['usedOn']);
            self::assertStringNotContainsString('private-page-canary', json_encode($read, JSON_THROW_ON_ERROR));
        }
        self::assertSame(403, $client->request('POST', '/api/admin/contents/' . $one['id'] . '/trash', ['headers' => ['Origin' => 'https://foreign.invalid'], 'json' => ['version' => 1]])->getStatusCode());
        self::assertFalse($client->request('GET', '/api/admin/contents/' . $one['id'])->toArray()['trashed']);
        $bulk = '/api/admin/contents/bulk';
        // The first item fails inside its transaction: permanent deletion of active content.
        self::assertSame(200, $this->action($client, $two['id'], 'trash', 1)->getStatusCode());
        $results = $client->request('POST', $bulk, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'delete', 'items' => [['id' => $one['id'], 'version' => 1], ['id' => $two['id'], 'version' => 2]]]])->toArray()['items'];
        self::assertSame([false, true], array_column($results, 'changed'));
        self::assertSame('state_conflict', $results[0]['reason']);
        self::assertSame(404, $client->request('GET', '/api/admin/contents/' . $two['id'])->getStatusCode());
        $actions = array_values(array_diff($actions, ['content.delete']));
        self::assertSame(403, $this->action($client, $one['id'], 'trash', 1)->getStatusCode());
        self::assertSame(403, $client->request('GET', '/api/admin/contents?status=trash')->getStatusCode());
        self::assertSame(0, $client->request('GET', '/api/admin/contents')->toArray()['trashTotal']);
        $actions = ['admin.access', 'content.delete', 'content.write'];
        self::assertSame(403, $client->request('GET', '/api/admin/contents?search=PRIVATE')->getStatusCode());
        self::assertSame(403, $client->request('GET', '/api/admin/contents/' . $one['id'])->getStatusCode());
        $actions = ['admin.access', 'content.read', 'content.delete'];
        self::staff('n5b-remembered@example.invalid');
        self::assertSame(200, $client->request('POST', '/api/login', ['headers' => ['Origin' => 'http://localhost'], 'json' => self::credentials('n5b-remembered@example.invalid', override: ['remember' => true])])->getStatusCode());
        $client->getKernelBrowser()->getCookieJar()->expire('__Host-bx_session', '/', 'localhost');
        $gated = $client->request('POST', $bulk, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => 'delete', 'items' => [['id' => $one['id'], 'version' => 1]]]]);
        self::assertSame(403, $gated->getStatusCode());
        self::assertSame('password_confirmation_required', $gated->toArray(false)['code']);
        self::assertSame(403, $this->action($client, $one['id'], 'delete', 1)->getStatusCode());
        self::assertSame(200, $this->action($client, $one['id'], 'trash', 1)->getStatusCode());
    }

    /** @param array<array-key,mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }
    private function editor(?PermissionCatalog $catalog = null, bool $impatient = false): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        if ($impatient) {
            // PHPUnit is no web request; the lock then waits as in one, but not for five seconds.
            $storage = self::getContainer()->getParameter('app.media_dir');
            self::assertIsString($storage);
            self::getContainer()->set(MediaWriteLock::class, new MediaWriteLock($storage, request: true, backupWait: 0.1));
        }
        self::getContainer()->get(DevelopmentPages::class)->load();

        if ($catalog instanceof PermissionCatalog) {
            self::getContainer()->set(PermissionCatalog::class, $catalog);
        }
        self::signInAs($client, self::staff(uniqid('n5b-', true) . '@example.invalid'));

        return $client;
    }

    /** @return array<string,mixed> */
    private function create(Client $client, string $name, string $text = 'Public body'): array
    {
        $response = $client->request('POST', '/api/admin/contents', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['name' => $name, 'type' => 'section', 'blocks' => [['type' => 'text', 'version' => 1, 'shared' => [], 'translations' => ['en' => ['body' => $text]], 'omittedIn' => []]]]]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));

        return $client->request('GET', '/api/admin/contents/' . $response->toArray()['id'])->toArray();
    }

    /** @param list<string> $ids
     * @return array<string,mixed> */
    private function page(Client $client, string $slug, array $ids, string $type = 'page', ?string $parent = null): array
    {
        $response = $client->request('POST', '/api/admin/pages', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['type' => $type, 'entry' => ['root' => 'nav:main', 'parentId' => $parent], ...('listing' === $type ? ['listingType' => 'blog'] : []), ...('post' === $type ? ['publishedAt' => '2026-01-01T00:00:00Z'] : []), 'translations' => [['locale' => 'en', 'title' => $slug, 'slug' => $slug, 'slugAutomatic' => false]], 'contents' => array_map(static fn (string $id): array => ['contentId' => $id], $ids)]]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }
    private function publish(Client $client, string $id, string $locale = 'en'): void
    {
        $check = $client->request('GET', '/api/admin/pages/' . $id . '/publication-check?locale=' . $locale)->toArray();
        $states = $client->request('GET', '/api/admin/pages/' . $id . '/languages')->toArray()['languages'];
        $state = array_find($states, static fn (array $row): bool => $locale === $row['locale']);
        $response = $client->request('POST', '/api/admin/pages/' . $id . '/languages/' . $locale . '/state', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['to' => 'published', 'revision' => $state['version'], 'checkRevision' => $check['checkRevisions'][$locale]]]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
    }

    /** @param array<string,mixed> $page
     * @return array<string,mixed> */
    private function pageBody(array $page): array
    {
        return ['version' => $page['version'], 'translations' => array_map(static function (array $row): array {
            unset($row['path'], $row['parentPath'], $row['formerPaths']);

            return $row;
        }, $page['translations']), 'contents' => array_map(static fn (array $row): array => ['contentId' => $row['contentId']], $page['contents'])];
    }
    private function action(Client $client, string $id, string $action, int $version): ResponseInterface
    {
        return $client->request('delete' === $action ? 'DELETE' : 'POST', '/api/admin/contents/' . $id . ('delete' === $action ? '' : '/' . $action), ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $version]]);
    }
}
