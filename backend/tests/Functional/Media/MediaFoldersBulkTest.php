<?php

declare(strict_types=1);

namespace App\Tests\Functional\Media;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Media\Application\MediaAdmin;
use App\Core\Media\Application\MediaUsageProvider;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Media\Infrastructure\DoctrineMediaAdmin;
use App\Core\Shared\Application\Trees;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StorageRecords;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\NullLogger;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

final class MediaFoldersBulkTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @var list<string> */
    private array $ids = [];

    protected function tearDown(): void
    {
        foreach ($this->ids as $id) {
            $storage = self::getContainer()->getParameter('app.media_dir') . '/private/';
            new Filesystem()->remove([$storage . $id, $storage . 'tombstones/' . $id . '.json']);
        }
        parent::tearDown();
    }

    public function testSiblingUniquenessNamesSearchBreadcrumbsAndOptimisticRename(): void
    {
        $client = $this->client();
        $root = $this->folder($client, ' Photos ');
        self::assertSame('Photos', $root['name']);

        foreach (['Photos', 'PHOTOS', ' photos '] as $duplicate) {
            self::assertSame(409, $this->send($client, 'POST', '/admin/media-folders', ['name' => $duplicate])->getStatusCode());
        }
        $child = $this->folder($client, 'Grüße', $root['id']);
        self::assertSame(201, $this->send($client, 'POST', '/admin/media-folders', ['name' => 'GRÜSSE', 'parentId' => $root['id']])->getStatusCode()); // Lowercase equality keeps ß and ss distinct.
        $other = $this->folder($client, 'Other', $root['id']);
        self::assertSame(409, $this->send($client, 'PATCH', '/admin/media-folders/' . $other['id'], ['version' => 1, 'name' => 'GRÜẞE'])->getStatusCode());
        $renamed = $this->send($client, 'PATCH', '/admin/media-folders/' . $child['id'], ['version' => 1, 'name' => 'Renamed'])->toArray();
        self::assertSame(2, $renamed['version']);
        self::assertSame(409, $this->send($client, 'PATCH', '/admin/media-folders/' . $child['id'], ['version' => 1, 'name' => 'Stale'])->getStatusCode());
        $detail = $client->request('GET', '/api/admin/media-folders/' . $child['id'])->toArray();
        self::assertSame(['Photos', 'Renamed'], array_column($detail['breadcrumbs'], 'name'));
        $page = $client->request('GET', '/api/admin/media-folders?q=RENAMED&scope=all&limit=1')->toArray();
        self::assertSame($child['id'], $page['items'][0]['id']);
        self::assertSame($root['id'], $page['items'][0]['parentId']);
        self::assertSame(0, $client->request('GET', '/api/admin/media-folders?q=Renamed')->toArray()['total']);
        self::assertSame(1, $client->request('GET', '/api/admin/media-folders?parent=' . $root['id'] . '&q=Renamed')->toArray()['total']);
        $literal = $this->folder($client, '100%_!');

        foreach (['%', '_', '!'] as $query) {
            self::assertSame($literal['id'], $client->request('GET', '/api/admin/media-folders?q=' . rawurlencode($query))->toArray()['items'][0]['id']);
        }
        self::assertSame(0, $client->request('GET', '/api/admin/media-folders?q=' . rawurlencode("%' OR 1=1 --"))->toArray()['total']);
        $hostile = $this->folder($client, '<img src=x onerror=alert(1)>');
        self::assertSame('<img src=x onerror=alert(1)>', $client->request('GET', '/api/admin/media-folders/' . $hostile['id'])->toArray()['name']);

        foreach (['', ' ', str_repeat('ä', 101), "bad\nname", "bad\u{202e}"] as $invalid) {
            self::assertSame(422, $this->send($client, 'POST', '/admin/media-folders', ['name' => $invalid])->getStatusCode());
        }

        foreach (['scope=bad', 'limit=101', 'q=' . str_repeat('a', 201)] as $invalid) {
            self::assertSame(422, $client->request('GET', '/api/admin/media-folders?' . $invalid)->getStatusCode());
        }
        self::assertSame(404, $client->request('GET', '/api/admin/media-folders/' . Uuid::v7())->getStatusCode());
    }

    public function testWholeSubtreeMovesReorderPathsScopesAndStableAssets(): void
    {
        $client = $this->client();
        $a = $this->folder($client, 'A');
        $b = $this->folder($client, 'B');
        $child = $this->folder($client, 'Child', $a['id']);
        $grandchild = $this->folder($client, 'Grandchild', $child['id']);
        $asset = $this->asset($client, $grandchild['id']);
        $before = $this->snapshot();
        $revision = $client->request('GET', '/api/admin/media-folders')->toArray()['revision'];
        $moved = $this->send($client, 'POST', '/admin/media-folders/' . $child['id'] . '/move', ['revision' => $revision, 'targetId' => $b['id'], 'position' => 'inside'])->toArray();
        self::assertSame($revision + 1, $moved['revision']);
        self::assertSame([$b['id'], $child['id']], array_column($moved['breadcrumbs'], 'id'));
        self::assertSame([$b['id'], $child['id'], $grandchild['id']], array_column($client->request('GET', '/api/admin/media-folders/' . $grandchild['id'])->toArray()['breadcrumbs'], 'id'));
        self::assertSame($before['assets'], $this->snapshot()['assets']);
        self::assertSame($before['files'], $this->snapshot()['files']);
        self::assertSame(0, $client->request('GET', '/api/admin/media?folder=' . $b['id'])->toArray()['total']);
        $descendants = $client->request('GET', '/api/admin/media?scope=subtree&folder=' . $b['id'])->toArray();
        self::assertSame([$asset['id']], array_column($descendants['items'], 'id'));
        self::assertSame(['B', 'Child', 'Grandchild'], array_column($descendants['items'][0]['folderPath'], 'name'));
        self::assertSame(1, $client->request('GET', '/api/admin/media?scope=subtree')->toArray()['total']);
        $before = $this->snapshot();
        self::assertSame(409, $this->send($client, 'POST', '/admin/media-folders/' . $child['id'] . '/move', ['revision' => $revision, 'targetId' => null, 'position' => 'inside'])->getStatusCode());
        self::assertSame($before, $this->snapshot());

        foreach ([['before', [$b['id'], $a['id']]], ['after', [$a['id'], $b['id']]]] as [$position, $expected]) {
            $revision = $client->request('GET', '/api/admin/media-folders')->toArray()['revision'];
            self::assertSame(200, $this->send($client, 'POST', '/admin/media-folders/' . $b['id'] . '/move', ['revision' => $revision, 'targetId' => $a['id'], 'position' => $position])->getStatusCode());
            self::assertSame($expected, array_column($client->request('GET', '/api/admin/media-folders')->toArray()['items'], 'id'));
        }
        self::assertSame([], self::getContainer()->get(Trees::class)->check(MediaFolder::TREE));
    }

    public function testMoveRejectsInvalidInputCyclesNamesAndCorruptTreeWithoutPartialWrites(): void
    {
        $client = $this->client();
        $a = $this->folder($client, 'A');
        $b = $this->folder($client, 'B');
        $child = $this->folder($client, 'A', $a['id']);
        $this->folder($client, 'A', $b['id']);
        $revision = $client->request('GET', '/api/admin/media-folders')->toArray()['revision'];
        $body = ['revision' => $revision, 'targetId' => $b['id'], 'position' => 'inside'];
        $before = $this->snapshot();

        foreach ([
            ['revision' => null], ['revision' => (float) $revision], ['revision' => (object) []], ['revision' => (string) $revision], ['revision' => -1],
            ['targetId' => ''], ['targetId'   => []], ['targetId' => (object) []], ['targetId' => $a['id']], ['targetId' => $child['id']],
            ['position' => null], ['position' => ''], ['position' => 'sideways'], ['position' => 'before', 'targetId' => null], ['unknown' => true],
        ] as $invalid) {
            $response = $client->request('POST', '/api/admin/media-folders/' . $a['id'] . '/move', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => json_encode((object) array_replace($body, $invalid), JSON_THROW_ON_ERROR|JSON_PRESERVE_ZERO_FRACTION)]);
            self::assertSame(422, $response->getStatusCode(), $response->getContent(false));
            self::assertSame($before, $this->snapshot());
        }

        foreach (array_keys($body) as $missing) {
            $invalid = $body;
            unset($invalid[$missing]);
            self::assertSame(422, $this->send($client, 'POST', '/admin/media-folders/' . $a['id'] . '/move', $invalid)->getStatusCode());
            self::assertSame($before, $this->snapshot());
        }
        self::assertSame(409, $this->send($client, 'POST', '/admin/media-folders/' . $a['id'] . '/move', $body)->getStatusCode());
        self::assertSame($before, $this->snapshot());
        self::assertSame(404, $this->send($client, 'POST', '/admin/media-folders/' . $a['id'] . '/move', array_replace($body, ['targetId' => Uuid::v7()->toRfc4122()]))->getStatusCode());
        self::assertSame(404, $this->send($client, 'POST', '/admin/media-folders/' . Uuid::v7() . '/move', $body)->getStatusCode());
        self::assertSame($before, $this->snapshot());
        self::db()->update('tree_node', ['rgt' => 100], ['id' => $a['id']]);
        $before = $this->snapshot();
        $response = $this->send($client, 'POST', '/admin/media-folders/' . $child['id'] . '/move', $body);
        self::assertSame(409, $response->getStatusCode());
        self::assertSame('tree_repair_required', $response->toArray(false)['code']);
        self::assertStringNotContainsString($a['id'], $response->getContent(false));
        self::assertSame($before, $this->snapshot());
    }

    public function testDepthBoundaryRejectsCreationAndWholeSubtreeMoveWithoutTruncatingTheTree(): void
    {
        $client = $this->client();
        $parent = null;
        $path = [];

        for ($depth = 0; $depth <= MediaFolder::MAX_DEPTH; ++$depth) {
            $node = $this->folder($client, 'Level ' . $depth, $parent);
            self::assertSame($depth, $node['depth']);
            $parent = $node['id'];
            $path[] = $parent;
        }
        self::assertSame($path, array_column($client->request('GET', '/api/admin/media-folders/' . $parent)->toArray()['breadcrumbs'], 'id'));
        $source = $this->folder($client, 'Movable branch');
        $child = $this->folder($client, 'Movable leaf', $source['id']);
        $revision = $client->request('GET', '/api/admin/media-folders')->toArray()['revision'];
        $before = $this->snapshot();
        self::assertSame(422, $this->send($client, 'POST', '/admin/media-folders', ['name' => 'Too deep', 'parentId' => $parent])->getStatusCode());
        self::assertSame(422, $this->send($client, 'POST', '/admin/media-folders/' . $source['id'] . '/move', ['revision' => $revision, 'targetId' => $path[30], 'position' => 'inside'])->getStatusCode());
        self::assertSame($before, $this->snapshot());
        self::assertSame(200, $this->send($client, 'POST', '/admin/media-folders/' . $source['id'] . '/move', ['revision' => $revision, 'targetId' => $path[29], 'position' => 'inside'])->getStatusCode());
        self::assertSame(31, $client->request('GET', '/api/admin/media-folders/' . $child['id'])->toArray()['depth']);
        self::assertSame([], self::getContainer()->get(Trees::class)->check(MediaFolder::TREE));
    }

    public function testMissingOrDivergentFolderProjectionBlocksEveryMutationWithoutRepairingSilently(): void
    {
        $client = $this->client();
        $a = $this->folder($client, 'A');
        $b = $this->folder($client, 'B');
        $node = self::db()->fetchAssociative('SELECT * FROM tree_node WHERE id = ?', [$b['id']]);
        self::assertIsArray($node);
        self::db()->delete('tree_node', ['id' => $b['id']]);
        $before = $this->snapshot();
        $response = $this->send($client, 'POST', '/admin/media-folders', ['name' => 'New']);
        self::assertSame(409, $response->getStatusCode());
        self::assertSame('tree_repair_required', $response->toArray(false)['code']);
        self::assertSame($before, $this->snapshot());
        self::db()->insert('tree_node', $node);
        self::db()->update('media_folder', ['parent_id' => $a['id'], 'parent_scope' => $a['id']], ['id' => $b['id']]);
        $before = $this->snapshot();
        $response = $this->send($client, 'PATCH', '/admin/media-folders/' . $a['id'], ['name' => 'Renamed', 'version' => 1]);
        self::assertSame(409, $response->getStatusCode());
        self::assertSame('tree_repair_required', $response->toArray(false)['code']);
        self::assertSame($before, $this->snapshot());
    }

    public function testRecursiveDeletionCountsUsedAndRetainedFilesPreservesBytesAndRestoresIntoRoot(): void
    {
        $client = $this->client();
        $provider = $this->folderUsages('');
        $parent = $this->folder($client, 'Parent');
        $folder = $this->folder($client, 'Delete', $parent['id']);
        $child = $this->folder($client, 'Pictures', $folder['id']);
        $nested = $this->folder($client, 'Nested', $child['id']);
        $one = $this->asset($client, $folder['id']);
        $two = $this->asset($client, $nested['id']);
        $retained = $this->asset($client, $child['id']);
        self::assertSame(200, $this->send($client, 'POST', '/admin/media/' . $retained['id'] . '/trash', ['version' => $retained['version']])->getStatusCode());
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $released = $em->find(MediaAsset::class, $two['id']);
        self::assertInstanceOf(MediaAsset::class, $released);
        $released->alt = ['en' => 'A picture'];
        $released->decideRelease([['name' => 'w8', 'mime' => 'image/webp', 'width' => 8, 'height' => 8, 'bytes' => 10, 'checksum' => str_repeat('a', 64)]], ['actor' => 'test']);
        $em->flush();
        $provider->id = $two['id'];
        $provider->items = [['type' => 'blog_post', 'id' => Uuid::v7()->toRfc4122(), 'label' => 'Used in content', 'href' => '/admin/blog/test']];
        $path = '/admin/media-folders/' . $folder['id'] . '?version=1';
        $before = $this->snapshot();
        self::staff('folder-preview-remembered@example.org');
        self::assertSame(200, $this->send($client, 'POST', '/login', self::credentials('folder-preview-remembered@example.org', override: ['remember' => true]))->getStatusCode());
        $client->getKernelBrowser()->getCookieJar()->expire('__Host-bx_session', '/', 'localhost');
        $response = $client->request('GET', '/api' . str_replace('?version=', '/deletion-preview?version=', $path));
        self::assertSame(200, $response->getStatusCode(), 'Remembered sessions read counts without password confirmation.');
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $preview = $response->toArray();
        self::assertSame($before, $this->snapshot(), 'The preview must not advance the tree revision.');
        self::assertSame([3, 2, 1, 1], [$preview['folderCount'], $preview['assetCount'], $preview['usedCount'], $preview['trashedCount']]);
        self::assertSame($provider->items, $preview['assets'][0]['items']);
        $provider->permitted = false;
        $hidden = $client->request('GET', '/api' . str_replace('?version=', '/deletion-preview?version=', $path))->toArray();
        self::assertSame(1, $hidden['usedCount']);
        self::assertSame([], $hidden['assets']);
        self::assertSame($preview['contentRevision'], $hidden['contentRevision']);
        $provider->permitted = true;
        $gated = $this->send($client, 'DELETE', $path . '&recursive=true&confirm=true&contentRevision=' . $preview['contentRevision']);
        self::assertSame(403, $gated->getStatusCode());
        self::assertSame('password_confirmation_required', $gated->toArray(false)['code']);
        self::assertSame($before, $this->snapshot());
        self::assertSame(204, $this->send($client, 'POST', '/login/confirm', ['password' => self::PASSWORD])->getStatusCode());
        self::assertSame(400, $this->send($client, 'DELETE', $path . '&preview=true')->getStatusCode(), 'DELETE no longer accepts preview.');
        self::assertSame(400, $this->send($client, 'DELETE', $path . '&preview=false')->getStatusCode());
        $refused = $this->send($client, 'DELETE', $path . '&confirm=true&contentRevision=' . $preview['contentRevision']);
        self::assertSame(409, $refused->getStatusCode(), 'Recursive consent is explicit.');
        self::assertSame($before, $this->snapshot());
        $result = $this->send($client, 'DELETE', $path . '&recursive=true&confirm=true&contentRevision=' . $preview['contentRevision'])->toArray();
        self::assertSame([3, 2, 1, 1], array_values($result));
        self::assertSame($before['files'], $this->snapshot()['files']);
        self::assertSame([$parent['id']], self::db()->fetchFirstColumn('SELECT id FROM media_folder'));
        self::assertSame([], self::getContainer()->get(Trees::class)->check(MediaFolder::TREE));
        $trash = $client->request('GET', '/api/admin/media?trashed=true&scope=all')->toArray();
        self::assertSame(3, $trash['total']);

        foreach ([[$one, 'Delete'], [$two, 'Nested'], [$retained, 'Pictures']] as [$original, $name]) {
            $item = $client->request('GET', '/api/admin/media/' . $original['id'])->toArray();
            self::assertSame([true, null, $name, 'protected'], [$item['trashed'], $item['folderId'], $item['formerFolderName'], $item['releaseState']]);
            $record = json_decode((string) file_get_contents(dirname($this->original($original['id'])) . '/record.json'), true, 512, JSON_THROW_ON_ERROR);
            self::assertTrue($record['trashed']);
            self::assertNull($record['folderId']);
            $restored = $this->send($client, 'POST', '/admin/media/' . $item['id'] . '/restore', ['version' => $item['version']])->toArray();
            self::assertSame([false, null, 'protected'], [$restored['trashed'], $restored['folderId'], $restored['releaseState']]);
        }
    }

    public function testFolderWithOnlyTrashedFilesCanBeDeletedAndEmptyFolderKeepsItsContract(): void
    {
        $client = $this->client();
        $folder = $this->folder($client, 'Retained trash');
        $asset = $this->asset($client, $folder['id']);
        $this->send($client, 'POST', '/admin/media/' . $asset['id'] . '/trash', ['version' => $asset['version']])->toArray();
        $path = '/admin/media-folders/' . $folder['id'] . '?version=1';
        $preview = $client->request('GET', '/api' . str_replace('?version=', '/deletion-preview?version=', $path))->toArray();
        self::assertSame([0, 1], [$preview['assetCount'], $preview['trashedCount']]);
        self::assertSame(200, $this->send($client, 'DELETE', $path . '&recursive=true&confirm=true&contentRevision=' . $preview['contentRevision'])->getStatusCode());
        self::assertSame(1, $client->request('GET', '/api/admin/media?trashed=true')->toArray()['total']);
        self::assertFileExists($this->original($asset['id']));
        $empty = $this->folder($client, 'Empty');
        self::assertSame(409, $this->send($client, 'DELETE', '/admin/media-folders/' . $empty['id'] . '?version=2')->getStatusCode());
        self::assertSame(204, $this->send($client, 'DELETE', '/admin/media-folders/' . $empty['id'] . '?version=1')->getStatusCode());
        self::assertSame(422, $this->send($client, 'DELETE', '/admin/media-folders/root?version=1&recursive=true&confirm=true')->getStatusCode());
    }

    public function testSingleAndBulkMovesVersionsScopesUndoAndUnchangedFiles(): void
    {
        $client = $this->client();
        $folder = $this->folder($client, 'Destination');
        $first = $this->asset($client);
        $second = $this->asset($client);
        $before = $this->snapshot()['files'];
        $body = ['action' => 'move', 'ids' => [$first['id'], $second['id']], 'versions' => (object) [$first['id'] => 1, $second['id'] => 1], 'folderId' => $folder['id']];
        $result = $this->send($client, 'POST', '/admin/media/bulk', $body)->toArray();
        self::assertSame([null, null], array_column($result['previousFolders'], 'folderId'));
        self::assertSame([2, 2], array_column($result['items'], 'version'));
        self::assertSame($first['variants'], $result['items'][0]['variants']);
        self::assertSame(0, $client->request('GET', '/api/admin/media')->toArray()['total']);
        self::assertSame(2, $client->request('GET', '/api/admin/media?folder=' . $folder['id'])->toArray()['total']);
        self::assertSame(2, $client->request('GET', '/api/admin/media?scope=all&q=Media')->toArray()['total']);
        $snapshot = $this->snapshot();
        self::assertSame(409, $this->send($client, 'POST', '/admin/media/bulk', $body)->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());
        $body['versions'] = (object) [$first['id'] => 2, $second['id'] => 2];
        $body['folderId'] = null;
        $this->send($client, 'POST', '/admin/media/bulk', $body)->toArray();
        $single = $this->send($client, 'PATCH', '/admin/media/' . $first['id'], ['version' => 3, 'folderId' => $folder['id']])->toArray();
        self::assertSame([$folder['id'], 4, $first['variants']], [$single['folderId'], $single['version'], $single['variants']]);
        self::assertSame($before, $this->snapshot()['files']);
        $snapshot = $this->snapshot();
        self::assertSame(409, $this->send($client, 'PATCH', '/admin/media/' . $first['id'], ['version' => 3, 'folderId' => null])->getStatusCode());
        self::assertSame(404, $this->send($client, 'PATCH', '/admin/media/' . $first['id'], ['version' => 4, 'folderId' => Uuid::v7()->toRfc4122()])->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());
    }

    public function testStaleTreeFileAndUsageRevisionsRefuseAllChanges(): void
    {
        $client = $this->client();
        $provider = $this->folderUsages('');
        $folder = $this->folder($client, 'Delete');
        $child = $this->folder($client, 'Same', $folder['id']);
        $asset = $this->asset($client, $child['id']);
        $provider->id = $asset['id'];
        $path = '/admin/media-folders/' . $folder['id'] . '?version=1';

        foreach (['tree', 'file', 'usage'] as $change) {
            $preview = $client->request('GET', '/api' . str_replace('?version=', '/deletion-preview?version=', $path))->toArray();

            if ('tree' === $change) {
                $this->folder($client, 'New nested', $child['id']);
            } elseif ('file' === $change) {
                $this->send($client, 'PATCH', '/admin/media/' . $asset['id'], ['version' => $asset['version'], 'title' => ['en' => 'Changed']])->toArray();
            } else {
                $provider->items = [['type' => 'blog_post', 'id' => 'post', 'label' => 'New usage', 'href' => '/admin/blog/post']];
            }
            $before = $this->snapshot();
            $stale = $this->send($client, 'DELETE', $path . '&recursive=true&confirm=true&contentRevision=' . $preview['contentRevision']);
            self::assertSame(409, $stale->getStatusCode());
            self::assertSame('version_conflict', $stale->toArray(false)['code']);
            self::assertSame($before, $this->snapshot());
        }
        $preview = $client->request('GET', '/api' . str_replace('?version=', '/deletion-preview?version=', $path))->toArray();
        self::assertSame(200, $this->send($client, 'DELETE', $path . '&recursive=true&confirm=true&contentRevision=' . $preview['contentRevision'])->getStatusCode());
        self::assertSame([], self::db()->fetchFirstColumn('SELECT id FROM media_folder'));
    }

    public function testFailureRemovingFoldersRollsBackAllTrashChangesAndWritesNoRecords(): void
    {
        $client = $this->client();
        $folder = $this->folder($client, 'Atomic');
        $child = $this->folder($client, 'Child', $folder['id']);
        $asset = $this->asset($client, $child['id']);
        $recordPath = dirname($this->original($asset['id'])) . '/record.json';
        $recordBefore = file_get_contents($recordPath);
        $path = '/admin/media-folders/' . $folder['id'] . '?version=1';
        $preview = $client->request('GET', '/api' . str_replace('?version=', '/deletion-preview?version=', $path))->toArray();
        $before = $this->snapshot();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $listener = new class() {
            public function onFlush(\Doctrine\ORM\Event\OnFlushEventArgs $event): void
            {
                foreach ($event->getObjectManager()->getUnitOfWork()->getScheduledEntityDeletions() as $entity) {
                    if ($entity instanceof MediaFolder) {
                        throw new \App\Core\Shared\Application\Rejected(\App\Core\Shared\Application\Rejection::StoreUnavailable);
                    }
                }
            }
        };
        $em->getEventManager()->addEventListener(['onFlush'], $listener);

        try {
            $result = $this->send($client, 'DELETE', $path . '&recursive=true&confirm=true&contentRevision=' . $preview['contentRevision']);
            self::assertSame(503, $result->getStatusCode());
            self::assertSame($before, $this->snapshot());
            self::assertSame($recordBefore, file_get_contents($recordPath));
            self::assertSame([], self::getContainer()->get(Trees::class)->check(MediaFolder::TREE));
        } finally {
            $em->getEventManager()->removeEventListener(['onFlush'], $listener);
        }
    }

    public function testDeletionPreviewRejectsUnknownFolderAndStaleVersionWithoutMutation(): void
    {
        $client = $this->client();
        $folder = $this->folder($client, 'Preview validation');
        $before = $this->snapshot();
        $unknown = $client->request('GET', '/api/admin/media-folders/' . Uuid::v7() . '/deletion-preview?version=1');
        self::assertSame(404, $unknown->getStatusCode());
        self::assertSame('about:blank', $unknown->toArray(false)['type']);
        self::assertStringContainsString('no-store', $unknown->getHeaders(false)['cache-control'][0]);
        self::assertSame($before, $this->snapshot());
        $stale = $client->request('GET', '/api/admin/media-folders/' . $folder['id'] . '/deletion-preview?version=2');
        self::assertSame(409, $stale->getStatusCode());
        self::assertSame('version_conflict', $stale->toArray(false)['code']);
        self::assertSame(1, $stale->toArray(false)['currentVersion']);
        self::assertStringContainsString('no-store', $stale->getHeaders(false)['cache-control'][0]);
        self::assertSame($before, $this->snapshot());
    }

    public function testPreviewCountsOnlyMetadataFor150FilesAcrossFourSubfolders(): void
    {
        $client = $this->client();
        $folder = $this->folder($client, 'Metadata-only preview');
        $ids = [$folder['id']];

        for ($index = 0; $index < 4; ++$index) {
            $ids[] = $this->folder($client, 'Subfolder ' . $index, $folder['id'])['id'];
        }
        $em = self::getContainer()->get(EntityManagerInterface::class);

        for ($index = 0; $index < 150; ++$index) {
            $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('a', 64));
            $asset->folder = $em->find(MediaFolder::class, $ids[$index % count($ids)]);
            $asset->markReady();
            $em->persist($asset);
            $this->ids[] = $asset->id;
            self::assertDirectoryDoesNotExist(dirname($this->original($asset->id)));
        }
        $em->flush();
        $before = $this->snapshot();
        $response = $client->request('GET', '/api/admin/media-folders/' . $folder['id'] . '/deletion-preview?version=1');
        self::assertSame(200, $response->getStatusCode());
        $preview = $response->toArray();
        self::assertSame([5, 150, 0, 0], [$preview['folderCount'], $preview['assetCount'], $preview['usedCount'], $preview['trashedCount']]);
        self::assertSame([], $preview['assets']);
        self::assertSame($before, $this->snapshot(), 'Counting metadata must not read or create original files or change records.');

        foreach ($this->ids as $id) {
            self::assertDirectoryDoesNotExist(dirname($this->original($id)));
        }
    }

    public function testRecursiveDeletionProcessesMoreThanTheBulkLimitInOneRequest(): void
    {
        $client = $this->client();
        $folder = $this->folder($client, 'Large folder');
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $parent = $em->find(MediaFolder::class, $folder['id']);

        for ($index = 0; $index < 201; ++$index) {
            $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('a', 64));
            $asset->folder = $parent;
            $em->persist($asset);
            $this->ids[] = $asset->id;
        }
        $em->flush();
        $path = '/admin/media-folders/' . $folder['id'] . '?version=1';
        $preview = $client->request('GET', '/api' . str_replace('?version=', '/deletion-preview?version=', $path))->toArray();
        self::assertSame(201, $preview['assetCount']);
        self::assertSame(201, $this->send($client, 'DELETE', $path . '&recursive=true&confirm=true&contentRevision=' . $preview['contentRevision'])->toArray()['assetCount']);
        self::assertSame(201, $client->request('GET', '/api/admin/media?trashed=true')->toArray()['total']);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM media_asset WHERE folder_id IS NOT NULL'));
    }

    public function testInvalidAndMixedBatchesChangeNoRowsOrFileHashes(): void
    {
        $client = $this->client();
        $one = $this->asset($client);
        $two = $this->asset($client);
        $missing = Uuid::v7()->toRfc4122();
        $base = ['action' => 'move', 'ids' => [$one['id'], $two['id']], 'versions' => (object) [$one['id'] => 1, $two['id'] => 1], 'folderId' => null];
        $before = $this->snapshot();

        foreach ([['ids' => []], ['ids' => [$one['id'], $one['id']]], ['ids' => [strtoupper($one['id']), $one['id']]], ['ids' => array_fill(0, 101, $one['id'])], ['action' => 'replace'], ['versions' => []], ['versions' => (object) [$one['id'] => 1]], ['versions' => (object) [$one['id'] => 1, $two['id'] => '1']], ['confirm' => true], ['folderId' => false]] as $invalid) {
            self::assertSame(422, $this->send($client, 'POST', '/admin/media/bulk', array_replace($base, $invalid))->getStatusCode());
            self::assertSame($before, $this->snapshot());
        }

        foreach ([[$missing, 1, 404], [$two['id'], 2, 409]] as [$id, $version, $status]) {
            $body = array_replace($base, ['ids' => [$one['id'], $id], 'versions' => (object) [$one['id'] => 1, $id => $version]]);
            self::assertSame($status, $this->send($client, 'POST', '/admin/media/bulk', $body)->getStatusCode());
            self::assertSame($before, $this->snapshot());
        }
        self::assertSame(404, $this->send($client, 'POST', '/admin/media/bulk', array_replace($base, ['folderId' => $missing]))->getStatusCode());
        self::assertSame($before, $this->snapshot());
        unset($base['folderId']);
        $base['action'] = 'delete';

        foreach ([['confirm' => null], ['usageRevision' => null], ['usageRevision' => 123], ['versions' => (object) ['123' => 1]]] as $invalid) {
            self::assertSame(422, $this->send($client, 'POST', '/admin/media/bulk', array_replace($base, $invalid))->getStatusCode());
            self::assertSame($before, $this->snapshot());
        }
        $base['versions'] = (object) [$one['id'] => 1, $two['id'] => 2];
        self::assertSame(409, $this->send($client, 'POST', '/admin/media/bulk', $base)->getStatusCode());
        self::assertSame($before, $this->snapshot());
    }

    public function testBulkDeletePreviewsStaleUsageRevisionAndDeletesOnlySelectedAssets(): void
    {
        $client = $this->client();
        $one = $this->asset($client);
        $two = $this->asset($client);
        $keep = $this->asset($client);
        $provider = new class($one['id']) implements MediaUsageProvider {
            /** @var list<array{type: string, id: string, label: string, href: string}> */
            public array $items = [];
            public function __construct(private readonly string $id)
            {
            }
            public function usages(string $assetId, bool $permittedOnly = true): array
            {
                return $assetId === $this->id ? $this->items : [];
            }
        };
        $storage = self::getContainer()->getParameter('app.media_dir');
        self::getContainer()->set(MediaAdmin::class, new DoctrineMediaAdmin(self::getContainer()->get(EntityManagerInterface::class), new MediaWriteLock($storage), [$provider], $storage, new NullLogger(), StorageRecords::at(self::getContainer()->get(EntityManagerInterface::class), $storage), \App\Tests\Support\MediaNames::plain()));
        $body = ['action' => 'delete', 'ids' => [$one['id'], $two['id']], 'versions' => (object) [$one['id'] => 1, $two['id'] => 1]];
        $active = $this->send($client, 'POST', '/admin/media/bulk', $body + ['confirm' => true, 'usageRevision' => str_repeat('0', 64)]);
        self::assertSame(409, $active->getStatusCode());
        self::assertSame('state_conflict', $active->toArray(false)['code']);

        foreach ([$one, $two] as $item) {
            self::assertSame(200, $this->send($client, 'POST', '/admin/media/' . $item['id'] . '/trash', ['version' => 1])->getStatusCode());
        }
        $body['versions'] = (object) [$one['id'] => 2, $two['id'] => 2];

        $before = $this->snapshot();
        $response = $this->send($client, 'POST', '/admin/media/bulk', $body);
        self::assertSame(409, $response->getStatusCode());
        $preview = $response->toArray(false);
        self::assertSame('in_use', $preview['code']);
        self::assertCount(2, $preview['assets']);
        self::assertSame($before, $this->snapshot());
        $provider->items = [['type' => 'test', 'id' => 'post', 'label' => 'New usage', 'href' => '/admin/blog/post']];
        $changed = $this->send($client, 'POST', '/admin/media/bulk', $body + ['confirm' => true, 'usageRevision' => $preview['usageRevision']]);
        self::assertSame(409, $changed->getStatusCode());
        self::assertSame($before, $this->snapshot());
        $preview = $changed->toArray(false);
        self::assertSame($provider->items, $preview['assets'][0]['items']);
        $body += ['confirm' => true, 'usageRevision' => str_repeat('0', 64)];
        self::assertSame(409, $this->send($client, 'POST', '/admin/media/bulk', $body)->getStatusCode());
        self::assertSame($before, $this->snapshot());
        $body['usageRevision'] = $preview['usageRevision'];
        self::assertSame([], $this->send($client, 'POST', '/admin/media/bulk', $body)->toArray()['items']);
        self::assertSame([$keep['id']], self::db()->fetchFirstColumn('SELECT id FROM media_asset'));
        self::assertFileDoesNotExist($this->original($one['id']));
        self::assertFileDoesNotExist($this->original($two['id']));
        self::assertFileExists($this->original($keep['id']));
    }

    public function testEveryNewOperationChecksAuthorizationOriginAndNoStore(): void
    {
        $client = $this->client();
        $folder = $this->folder($client, 'Private folder');
        $asset = $this->asset($client);
        $mutations = [
            ['POST', '/admin/media-folders', ['name' => 'Denied']],
            ['POST', '/admin/media-folders/' . $folder['id'] . '/move', ['revision' => $folder['revision'], 'targetId' => null, 'position' => 'inside']],
            ['PATCH', '/admin/media-folders/' . $folder['id'], ['version' => 1, 'name' => 'Denied']],
            ['DELETE', '/admin/media-folders/' . $folder['id'] . '?version=1', []],
            ['DELETE', '/admin/media-folders/' . $folder['id'] . '?version=1&recursive=true&confirm=true&contentRevision=' . str_repeat('0', 64), []],
            ['POST', '/admin/media/bulk', ['action' => 'move', 'ids' => [$asset['id']], 'versions' => (object) [$asset['id'] => 1], 'folderId' => null]],
            ['POST', '/admin/media/bulk', ['action' => 'delete', 'ids' => [$asset['id']], 'versions' => (object) [$asset['id'] => 1]]],
        ];
        $before = $this->snapshot();

        foreach (['', 'https://evil.invalid'] as $origin) {
            foreach ($mutations as [$method, $path, $body]) {
                self::assertSame(403, $this->send($client, $method, $path, $body, $origin)->getStatusCode());
                self::assertSame($before, $this->snapshot());
            }
        }

        foreach ([Profile::Contact, null] as $profile) {
            $denied = $this->client($profile);

            foreach ($mutations as [$method, $path, $body]) {
                self::assertSame($profile instanceof Profile ? 403 : 401, $this->send($denied, $method, $path, $body)->getStatusCode());
                self::assertSame($before, $this->snapshot());
            }

            foreach (['/admin/media-folders', '/admin/media-folders/' . $folder['id'], '/admin/media-folders/' . $folder['id'] . '/deletion-preview?version=1'] as $path) {
                $response = $denied->request('GET', '/api' . $path);
                self::assertSame($profile instanceof Profile ? 403 : 401, $response->getStatusCode());
                self::assertStringNotContainsString('Private folder', $response->getContent(false));
                self::assertStringNotContainsString('folderCount', $response->getContent(false));
                self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
                self::assertSame($before, $this->snapshot());
            }
        }
        $allowed = $this->client();
        $response = $allowed->request('GET', '/api/admin/media-folders');
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        self::assertSame(1, $response->toArray()['total']);
    }

    private function folderUsages(string $id): FolderDeletionUsages
    {
        $provider = new FolderDeletionUsages($id);
        $container = self::getContainer();
        $em = $container->get(EntityManagerInterface::class);
        $storage = $container->getParameter('app.media_dir');
        $container->set(\App\Core\Media\Application\MediaFolders::class, new \App\Core\Media\Infrastructure\DoctrineMediaFolders(
            $em,
            new MediaWriteLock($storage),
            new \App\Core\Media\Infrastructure\FolderLookup($em),
            $container->get(\App\Core\Shared\Application\Clock::class),
            $container->get(Trees::class),
            StorageRecords::at($em, $storage),
            [$provider],
        ));

        return $provider;
    }

    private function client(?Profile $profile = Profile::Editorial): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();

        if ($profile instanceof Profile) {
            self::signInAs($client, self::staff(uniqid('folders-', true) . '@example.org', profiles: [$profile]));
        }

        return $client;
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, string $method, string $path, array $body = [], string $origin = 'http://localhost'): ResponseInterface
    {
        return $client->request($method, '/api' . $path, ['headers' => ['Origin' => $origin, 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'], 'body' => json_encode((object) $body, JSON_THROW_ON_ERROR)]);
    }

    /** @return array<string, mixed> */
    private function folder(Client $client, string $name, ?string $parentId = null): array
    {
        $response = $this->send($client, 'POST', '/admin/media-folders', ['name' => $name, 'parentId' => $parentId]);
        self::assertSame(201, $response->getStatusCode(), $response->getContent(false));

        return $response->toArray();
    }

    /** @return array<string, mixed> */
    private function asset(Client $client, ?string $folderId = null): array
    {
        // A rejected atomic write closes its request's EntityManager; establish the next request before fixture persistence.
        $client->request('GET', '/api/admin/media-folders');
        $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('a', 64));
        $asset->title = ['en' => 'Media test'];
        $asset->addVariant(8, 8, 10);
        $asset->markReady();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($asset);
        $em->flush();
        $this->ids[] = $asset->id;
        new Filesystem()->mkdir(dirname($this->original($asset->id)));
        file_put_contents($this->original($asset->id), 'unchanged synthetic bytes');

        return null === $folderId ? $asset->toItem() : $this->send($client, 'PATCH', '/admin/media/' . $asset->id, ['version' => 1, 'folderId' => $folderId])->toArray();
    }

    private function original(string $id): string
    {
        return self::getContainer()->getParameter('app.media_dir') . '/private/' . $id . '/original';
    }

    /** @return array<string, mixed> */
    private function snapshot(): array
    {
        $files = [];

        foreach ($this->ids as $id) {
            $files[$id] = is_file($this->original($id)) ? hash_file('sha256', $this->original($id)) : null;
        }

        return ['folders' => self::db()->fetchAllAssociative('SELECT * FROM media_folder ORDER BY id'), 'tree' => self::db()->fetchAllAssociative('SELECT * FROM tree_node ORDER BY id'), 'revisions' => self::db()->fetchAllAssociative('SELECT * FROM tree_key ORDER BY tree_key'), 'assets' => self::db()->fetchAllAssociative('SELECT * FROM media_asset ORDER BY id'), 'files' => $files];
    }
}

final class FolderDeletionUsages implements MediaUsageProvider
{
    /** @var list<array{type: string, id: string, label: string, href: string}> */
    public array $items = [];
    public bool $permitted = true;

    public function __construct(public string $id)
    {
    }

    public function usages(string $assetId, bool $permittedOnly = true): array
    {
        return $assetId === $this->id && (!$permittedOnly || $this->permitted) ? $this->items : [];
    }
}
