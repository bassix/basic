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
use App\Core\Media\Infrastructure\DoctrineMediaAdmin;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\StorageRecords;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\NullLogger;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/** Per-file bulk release, move and delete (#970): authorization, mixed batches, idempotency and the batch-size limit. */
final class MediaBulkItemsTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @var array<string, string> id => public preview path */
    private array $assets = [];

    protected function tearDown(): void
    {
        $storage = self::getContainer()->getParameter('app.media_dir');

        foreach (array_keys($this->assets) as $id) {
            new Filesystem()->remove([$storage . '/private/' . $id, $storage . '/public/' . $id, $storage . '/private/tombstones/' . $id . '.json']);
        }
        parent::tearDown();
    }

    public function testEveryActionRefusesAnAccountWithoutItsPermissionAndChangesNothing(): void
    {
        $withAlt = $this->asset(['en' => 'A mountain']);

        foreach ([Profile::Contact, null] as $profile) {
            $denied = $this->client($profile);

            foreach (['release', 'move', 'delete', 'trash', 'restore', 'name'] as $action) {
                $body = ['items' => [['id' => $withAlt['id'], 'version' => 1] + ('name' === $action ? ['name' => 'a-mountain'] : [])]] + ('move' === $action ? ['folderId' => null] : []);
                self::assertSame($profile instanceof Profile ? 403 : 401, $this->send($denied, $action, $body)->getStatusCode());
            }
        }
        $after = $this->client()->request('GET', '/api/admin/media/' . $withAlt['id'])->toArray();
        self::assertSame(1, $after['version']);
        self::assertSame('protected', $after['releaseState']);
        self::assertNull($after['publicName']);
        self::assertSame(404, $this->client(null)->request('GET', $this->assets[$withAlt['id']])->getStatusCode());
    }

    public function testEveryActionNeedsTheExactOriginAndAnswersNoStore(): void
    {
        $client = $this->client();
        $asset = $this->asset(['en' => 'A mountain']);

        foreach (['release', 'move', 'delete', 'trash', 'restore', 'name'] as $action) {
            $body = ['items' => [['id' => $asset['id'], 'version' => 1] + ('name' === $action ? ['name' => 'a-mountain'] : [])]] + ('move' === $action ? ['folderId' => null] : []);

            foreach (['', 'https://evil.invalid'] as $origin) {
                $refused = $client->request('POST', '/api/admin/media/bulk-' . $action, ['headers' => ['Origin' => $origin], 'body' => json_encode($body, JSON_THROW_ON_ERROR)]);
                self::assertSame(403, $refused->getStatusCode(), $action . ' with origin "' . $origin . '"');
            }
            self::assertStringContainsString('no-store', $this->send($client, $action, ['items' => []])->getHeaders(false)['cache-control'][0]);
        }
        $after = $client->request('GET', '/api/admin/media/' . $asset['id'])->toArray();
        self::assertSame([1, 'protected', null, null], [$after['version'], $after['releaseState'], $after['folderId'], $after['publicName']]);
    }

    public function testMixedReleaseBatchReportsEachFileAndRepeatingItChangesNothingMore(): void
    {
        $client = $this->client();
        $good = $this->asset(['en' => 'A mountain']);
        $second = $this->asset(['de' => 'Ein Berg']);
        $noAlt = $this->asset([]);
        $blankAlt = $this->asset(['en' => '   '], false);
        $stale = $this->asset(['en' => 'Stale']);
        $contact = $this->asset(['en' => 'A flyer']);
        $missing = Uuid::v7()->toRfc4122();
        // The dialog showed "a-mountain" for the first file and sends it. The second and the third come without a name,
        // as from a client that never saw one. The name of the flyer is what the website masks.
        $body = ['items' => [
            ['id' => $good['id'], 'version' => 1, 'name' => 'a-mountain'], ['id' => $second['id'], 'version' => 1], ['id' => $noAlt['id'], 'version' => 1],
            ['id' => $blankAlt['id'], 'version' => 1], ['id'                     => $stale['id'], 'version' => 9], ['id' => $missing, 'version' => 1],
            ['id' => $contact['id'], 'version' => 1, 'name' => 'call-0211-7654321'],
        ]];
        $first = $this->send($client, 'release', $body);
        self::assertSame(200, $first->getStatusCode(), $first->getContent(false));
        self::assertStringContainsString('no-store', $first->getHeaders()['cache-control'][0]);
        $result = $first->toArray();
        self::assertSame(['ok' => 2, 'unchanged' => 0, 'failed' => 5], $result['summary']);
        $byId = array_column($result['results'], null, 'id');
        self::assertSame('ok', $byId[$good['id']]['status']);
        self::assertSame('public', $byId[$good['id']]['item']['releaseState']);
        self::assertSame('ok', $byId[$second['id']]['status']);
        // A file name gives no alt text (#2598): the image without one fails like the one whose alt text is blank.
        self::assertSame('alt_missing', $byId[$noAlt['id']]['code']);
        self::assertSame('[]', self::getContainer()->get(EntityManagerInterface::class)->getConnection()->fetchOne('SELECT alt FROM media_asset WHERE id = ?', [$noAlt['id']]));
        self::assertSame('alt_missing', $byId[$blankAlt['id']]['code']);
        self::assertSame('version_conflict', $byId[$stale['id']]['code']);
        self::assertSame('not_found', $byId[$missing]['code']);
        self::assertSame('name_contact_data', $byId[$contact['id']]['code']);

        // The released files serve their preview; refused files stay protected.
        $guest = $this->client(null);
        // A bulk release names like a single one (#2596): only with the name the request carries for the file.
        $named = str_replace('/8.webp', '/a-mountain-8.webp', $this->assets[$good['id']]);
        self::assertSame(['a-mountain', $named], [$byId[$good['id']]['item']['publicName'], $byId[$good['id']]['item']['publicUrl']]);
        self::assertSame(200, $guest->request('GET', $named)->getStatusCode());
        $moved = $guest->request('GET', $this->assets[$good['id']]);
        self::assertSame([301, [$named]], [$moved->getStatusCode(), $moved->getHeaders(false)['location']]);

        // No name was sent: nothing is derived, not from the alt text and not from the file name. The second file is
        // public under the plain address.
        foreach ([[$second, 'ein-berg']] as [$unseen, $proposal]) {
            $plain = $this->assets[$unseen['id']];
            self::assertSame([null, $plain], [$byId[$unseen['id']]['item']['publicName'], $byId[$unseen['id']]['item']['publicUrl']]);
            self::assertStringNotContainsString('bulk', $plain);
            $answer = $guest->request('GET', $plain);
            self::assertSame(200, $answer->getStatusCode());
            self::assertArrayNotHasKey('location', $answer->getHeaders(false));
            // The proposal is shown to the next person and is no address: as a name it moves to the plain one.
            self::assertSame($proposal, $client->request('GET', '/api/admin/media/' . $unseen['id'])->toArray()['publicNameSuggestion']);
            self::assertSame([$plain], $guest->request('GET', str_replace('/8.webp', '/' . $proposal . '-8.webp', $plain))->getHeaders(false)['location']);
        }

        foreach ([$noAlt, $blankAlt, $stale, $contact] as $refused) {
            self::assertSame(404, $guest->request('GET', $this->assets[$refused['id']])->getStatusCode());
            self::assertSame(1, $client->request('GET', '/api/admin/media/' . $refused['id'])->toArray()['version']);
        }

        // Idempotent: a retry with the now stale versions reports the released files as unchanged and bumps no version.
        $again = $this->send($client, 'release', $body)->toArray();
        self::assertSame(['ok' => 0, 'unchanged' => 2, 'failed' => 5], $again['summary']);
        self::assertSame(2, $client->request('GET', '/api/admin/media/' . $good['id'])->toArray()['version']);
    }

    /**
     * The files that were public before names existed get their names in one go (#2596): each file is given the name
     * the editor was shown, a file that has a name keeps it, and a refused name fails that file alone.
     */
    public function testAssignNamesGivesEveryUnnamedFileTheNameShownAlsoAReleasedOne(): void
    {
        $client = $this->client();
        $guest = $this->client(null);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $legacy = $this->asset(['en' => 'Our team in the garden']);
        $draft = $this->asset(['en' => 'A draft']);
        $chosen = $this->asset(['en' => 'Chosen before']);
        $contact = $this->asset(['en' => 'A flyer']);
        $invalid = $this->asset(['en' => 'Upper case']);
        $stale = $this->asset(['en' => 'Stale']);
        $trashed = $this->asset(['en' => 'In the trash']);
        // As after the upgrade, and as after a release that carried no name: public, and without a name.
        $released = $this->send($client, 'release', ['items' => [['id' => $legacy['id'], 'version' => 1]]])->toArray()['results'][0]['item'];
        $em->clear();
        $plain = $this->assets[$legacy['id']];
        self::assertSame(200, $guest->request('GET', $plain)->getStatusCode());
        $shown = $client->request('GET', '/api/admin/media/' . $legacy['id'])->toArray();
        self::assertSame([null, 'our-team-in-the-garden', $plain], [$shown['publicName'], $shown['publicNameSuggestion'], $shown['publicUrl']]);
        self::assertSame(['chosen-before', 2], array_map(fn (string $key): mixed => $this->send($client, 'release', ['items' => [['id' => $chosen['id'], 'version' => 1, 'name' => 'chosen-before']]])->toArray()['results'][0]['item'][$key], ['publicName', 'version']));
        $client->request('POST', '/api/admin/media/' . $trashed['id'] . '/trash', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 1]]);

        $body = ['items' => [
            ['id' => $legacy['id'], 'version' => $released['version'], 'name' => 'our-team-in-the-garden'],
            ['id' => $draft['id'], 'version' => 1, 'name' => 'a-draft'],
            ['id' => $chosen['id'], 'version' => 2, 'name' => 'another-name'],
            ['id' => $contact['id'], 'version' => 1, 'name' => 'call-0211-7654321'],
            ['id' => $invalid['id'], 'version' => 1, 'name' => 'Upper Case'],
            ['id' => $stale['id'], 'version' => 9, 'name' => 'stale'],
            ['id' => $trashed['id'], 'version' => 2, 'name' => 'in-the-trash'],
        ]];
        $first = $this->send($client, 'name', $body);
        self::assertSame(200, $first->getStatusCode(), $first->getContent(false));
        $result = $first->toArray();
        self::assertSame(['ok' => 2, 'unchanged' => 1, 'failed' => 4], $result['summary']);
        $byId = array_column($result['results'], null, 'id');
        self::assertSame(['ok', 'ok', 'unchanged'], [$byId[$legacy['id']]['status'], $byId[$draft['id']]['status'], $byId[$chosen['id']]['status']]);
        self::assertSame(['name_contact_data', 'name_invalid', 'version_conflict', 'state_conflict'], [$byId[$contact['id']]['code'], $byId[$invalid['id']]['code'], $byId[$stale['id']]['code'], $byId[$trashed['id']]['code']]);

        // The released file answers under its name now, and the address it had redirects there.
        $named = str_replace('/8.webp', '/our-team-in-the-garden-8.webp', $plain);
        self::assertSame(['our-team-in-the-garden', $named], [$byId[$legacy['id']]['item']['publicName'], $byId[$legacy['id']]['item']['publicUrl']]);
        self::assertSame(200, $guest->request('GET', $named)->getStatusCode());
        self::assertSame([$named], $guest->request('GET', $plain)->getHeaders(false)['location']);
        // The draft is named and still private; a name somebody chose is not overwritten.
        self::assertSame(['a-draft', 'protected', null], [$byId[$draft['id']]['item']['publicName'], $byId[$draft['id']]['item']['releaseState'], $byId[$draft['id']]['item']['publicUrl']]);
        self::assertSame('chosen-before', $client->request('GET', '/api/admin/media/' . $chosen['id'])->toArray()['publicName']);

        foreach ([$contact, $invalid, $stale] as $refused) {
            $row = $client->request('GET', '/api/admin/media/' . $refused['id'])->toArray();
            self::assertSame([1, null], [$row['version'], $row['publicName']]);
        }

        // Repeating the request names nothing twice.
        $again = $this->send($client, 'name', $body)->toArray();
        self::assertSame(['ok' => 0, 'unchanged' => 3, 'failed' => 4], $again['summary']);
        self::assertSame($released['version'] + 1, $client->request('GET', '/api/admin/media/' . $legacy['id'])->toArray()['version']);

        // The envelope: every item carries its name. A release may carry one, and no other action takes one.
        foreach ([['items' => [['id' => $draft['id'], 'version' => 2]]], ['items' => [['id' => $draft['id'], 'version' => 2, 'name' => null]]], ['items' => [['id' => $draft['id'], 'version' => 2, 'name' => 7]]]] as $malformed) {
            self::assertSame(422, $this->send($client, 'name', $malformed)->getStatusCode(), json_encode($malformed, JSON_THROW_ON_ERROR));
        }
        self::assertSame(422, $this->send($client, 'release', ['items' => [['id' => $draft['id'], 'version' => 2, 'name' => 7]]])->getStatusCode());

        foreach (['move', 'trash', 'restore', 'delete'] as $other) {
            self::assertSame(422, $this->send($client, $other, ['items' => [['id' => $draft['id'], 'version' => 2, 'name' => 'a-draft']]] + ('move' === $other ? ['folderId' => null] : []))->getStatusCode(), $other);
        }
    }

    public function testARefusedFileFirstDoesNotStopTheGoodFilesAfterIt(): void
    {
        $client = $this->client();
        $stale = $this->asset(['en' => 'Stale']);
        $good = $this->asset(['en' => 'Good']);
        $other = $this->asset(['en' => 'Other']);
        $response = $this->send($client, 'release', ['items' => [['id' => $stale['id'], 'version' => 9], ['id' => Uuid::v7()->toRfc4122(), 'version' => 1], ['id' => $good['id'], 'version' => 1], ['id' => $other['id'], 'version' => 1]]]);
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        $result = $response->toArray();
        self::assertSame(['ok' => 2, 'unchanged' => 0, 'failed' => 2], $result['summary']);
        self::assertSame(['version_conflict', 'not_found', null, null], array_map(static fn (array $row): ?string => $row['code'] ?? null, $result['results']));
        self::assertSame('public', $client->request('GET', '/api/admin/media/' . $good['id'])->toArray()['releaseState']);
        self::assertSame('public', $client->request('GET', '/api/admin/media/' . $other['id'])->toArray()['releaseState']);
        self::assertSame('protected', $client->request('GET', '/api/admin/media/' . $stale['id'])->toArray()['releaseState']);
    }

    public function testBulkTrashKeepsAFileThatIsInUseAndRestoreIsProtectedAndRetryable(): void
    {
        $client = $this->client();
        $used = $this->asset(['en' => 'Used']);
        $free = $this->asset(['en' => 'Free']);
        $provider = new readonly class($used['id']) implements MediaUsageProvider {
            public function __construct(private string $id)
            {
            }

            public function usages(string $assetId, bool $permittedOnly = true): array
            {
                return $assetId === $this->id ? [['type' => 'blog_post', 'id' => 'post', 'label' => 'Using post', 'href' => '/admin/blog/post']] : [];
            }
        };
        $storage = self::getContainer()->getParameter('app.media_dir');
        self::getContainer()->set(MediaAdmin::class, new DoctrineMediaAdmin(self::getContainer()->get(EntityManagerInterface::class), new MediaWriteLock($storage), [$provider], $storage, new NullLogger(), StorageRecords::at(self::getContainer()->get(EntityManagerInterface::class), $storage), \App\Tests\Support\MediaNames::plain()));
        $result = $this->send($client, 'trash', ['items' => [['id' => $used['id'], 'version' => 1], ['id' => $free['id'], 'version' => 1]]])->toArray();
        self::assertSame(['ok' => 1, 'unchanged' => 0, 'failed' => 1], $result['summary']);
        self::assertSame('in_use', $result['results'][0]['code']);
        self::assertSame('ok', $result['results'][1]['status']);
        self::assertSame(200, $client->request('GET', '/api/admin/media/' . $used['id'])->getStatusCode());
        self::assertTrue($client->request('GET', '/api/admin/media/' . $free['id'])->toArray()['trashed']);
        self::assertSame('unchanged', $this->send($client, 'trash', ['items' => [['id' => $free['id'], 'version' => 1]]])->toArray()['results'][0]['status']);
        $stale = $this->send($client, 'restore', ['items' => [['id' => $free['id'], 'version' => 1]]])->toArray();
        self::assertSame('version_conflict', $stale['results'][0]['code']);
        $restored = $this->send($client, 'restore', ['items' => [['id' => $free['id'], 'version' => 2]]])->toArray();
        self::assertSame(['ok' => 1, 'unchanged' => 0, 'failed' => 0], $restored['summary']);
        self::assertFalse($restored['results'][0]['item']['trashed']);
        self::assertSame('protected', $restored['results'][0]['item']['releaseState']);
        self::assertSame('unchanged', $this->send($client, 'restore', ['items' => [['id' => $free['id'], 'version' => 2]]])->toArray()['results'][0]['status']);

    }

    public function testBatchSizeLimitAndEnvelopeErrorsRefuseTheWholeRequest(): void
    {
        $client = $this->client();
        $asset = $this->asset(['en' => 'A mountain']);
        $many = static fn (int $count): array => ['items' => array_map(static fn (): array => ['id' => Uuid::v7()->toRfc4122(), 'version' => 1], range(1, $count))];

        $limit = $this->send($client, 'release', $many(200));
        self::assertSame(200, $limit->getStatusCode(), $limit->getContent(false));
        self::assertSame(200, $limit->toArray()['summary']['failed']);
        self::assertSame(422, $this->send($client, 'release', $many(201))->getStatusCode());

        $duplicate = ['id' => $asset['id'], 'version' => 1];
        $malformed = [
            ['items' => []], ['items'                                       => [$duplicate, $duplicate]], ['items' => [['id' => 'not-a-uuid', 'version' => 1]]],
            ['items' => [['id' => $asset['id'], 'version' => 0]]], ['items' => [$duplicate], 'folderId' => null], ['ids' => [$asset['id']]],
            ['items' => [['id' => $asset['id'], 'version' => 1, 'released' => true]]],
        ];

        foreach ($malformed as $body) {
            self::assertSame(422, $this->send($client, 'release', $body)->getStatusCode(), json_encode($body, JSON_THROW_ON_ERROR));
        }
        // A move needs an explicit destination, and a valid UUID or null.
        self::assertSame(422, $this->send($client, 'move', ['items' => [$duplicate]])->getStatusCode());
        self::assertSame(422, $this->send($client, 'move', ['items' => [$duplicate], 'folderId' => 'root'])->getStatusCode());

        foreach (['trash', 'restore'] as $action) {
            self::assertSame(422, $this->send($client, $action, ['items' => [$duplicate], 'confirm' => true])->getStatusCode());
        }
        self::assertSame('protected', $client->request('GET', '/api/admin/media/' . $asset['id'])->toArray()['releaseState']);
        self::assertFalse($client->request('GET', '/api/admin/media/' . $asset['id'])->toArray()['trashed']);
    }

    public function testMoveAndDeleteAnswerPerFileAndAreIdempotent(): void
    {
        $client = $this->client();
        $folder = $client->request('POST', '/api/admin/media-folders', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['name' => 'Bulk ' . uniqid(), 'parentId' => null]])->toArray();
        $one = $this->asset(['en' => 'One']);
        $two = $this->asset(['en' => 'Two']);
        $moveBody = ['folderId' => $folder['id'], 'items' => [['id' => $one['id'], 'version' => 1], ['id' => $two['id'], 'version' => 7], ['id' => Uuid::v7()->toRfc4122(), 'version' => 1]]];
        $moved = $this->send($client, 'move', $moveBody)->toArray();
        self::assertSame(['ok' => 1, 'unchanged' => 0, 'failed' => 2], $moved['summary']);
        self::assertSame($folder['id'], $moved['results'][0]['item']['folderId']);
        self::assertNull($moved['results'][0]['previousFolderId']);
        self::assertSame(['version_conflict', 'not_found'], [$moved['results'][1]['code'], $moved['results'][2]['code']]);
        self::assertSame('unchanged', $this->send($client, 'move', $moveBody)->toArray()['results'][0]['status']);

        $unknown = $this->send($client, 'move', ['folderId' => Uuid::v7()->toRfc4122(), 'items' => [['id' => $two['id'], 'version' => 1]]])->toArray();
        self::assertSame('folder_not_found', $unknown['results'][0]['code']);

        $trashed = $this->send($client, 'trash', ['items' => [['id' => $one['id'], 'version' => 2]]])->toArray();
        self::assertSame('ok', $trashed['results'][0]['status']);
        $deleteBody = ['items' => [['id' => $one['id'], 'version' => 3], ['id' => $two['id'], 'version' => 5]]];
        $deleted = $this->send($client, 'delete', $deleteBody)->toArray();
        self::assertSame(['ok' => 1, 'unchanged' => 0, 'failed' => 1], $deleted['summary']);
        self::assertSame('version_conflict', $deleted['results'][1]['code']);
        self::assertSame(404, $client->request('GET', '/api/admin/media/' . $one['id'])->getStatusCode());
        self::assertSame(200, $client->request('GET', '/api/admin/media/' . $two['id'])->getStatusCode());
        $again = $this->send($client, 'delete', $deleteBody)->toArray();
        self::assertSame(['ok' => 0, 'unchanged' => 1, 'failed' => 1], $again['summary']);
        self::assertSame('gone', $again['results'][0]['code']);
    }

    public function testTheReleasedFilterListsOnlyFilesThatAreNotReleasedAcrossFolders(): void
    {
        $client = $this->client();
        $released = $this->asset(['en' => 'Released']);
        $open = $this->asset(['en' => 'Open']);
        $this->send($client, 'release', ['items' => [['id' => $released['id'], 'version' => 1]]]);
        $ids = static fn (array $page): array => array_column($page['items'], 'id');
        $list = static fn (string $query): array => $client->request('GET', '/api/admin/media?scope=all&limit=96' . $query)->toArray();

        self::assertContains($open['id'], $ids($list('&released=false')));
        self::assertNotContains($released['id'], $ids($list('&released=false')));
        self::assertContains($released['id'], $ids($list('&released=true')));
        self::assertNotContains($open['id'], $ids($list('&released=true')));
        self::assertContains($open['id'], $ids($list('')));
        self::assertSame(400, $client->request('GET', '/api/admin/media?released=maybe')->getStatusCode());
    }

    /**
     * @param array<string, string> $alt
     *
     * @return array<string, mixed>
     */
    private function asset(array $alt, bool $filename = true): array
    {
        $id = Uuid::v7()->toRfc4122();
        $storage = self::getContainer()->getParameter('app.media_dir');
        $original = $storage . '/private/' . $id . '/original';
        new Filesystem()->mkdir(dirname($original));
        $image = imagecreatetruecolor(8, 8);
        self::assertNotFalse($image);
        imagepng($image, $original);
        $hash = hash_file('sha256', $original);
        self::assertIsString($hash);
        new Filesystem()->mkdir($storage . '/public/' . $id . '/v1-' . $hash);
        imagewebp($image, $storage . '/public/' . $id . '/v1-' . $hash . '/8.webp');
        $asset = new MediaAsset($id, $hash);
        $asset->filename = $filename ? 'bulk-' . $id . '.png' : null;
        $asset->alt = $alt;
        $asset->addVariant(8, 8, (int) filesize($storage . '/public/' . $id . '/v1-' . $hash . '/8.webp'));
        $asset->markReady();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($asset);
        $em->flush();
        $this->assets[$id] = '/media/' . $id . '/v1-' . $hash . '/8.webp';

        return $asset->toItem();
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, string $action, array $body): ResponseInterface
    {
        return $client->request('POST', '/api/admin/media/bulk-' . $action, ['headers' => ['Origin' => 'http://localhost'], 'body' => json_encode($body, JSON_THROW_ON_ERROR)]);
    }

    private function client(?Profile $profile = Profile::Editorial): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Content-Type' => 'application/json']]);
        $client->disableReboot();

        if ($profile instanceof Profile) {
            self::signInAs($client, self::staff(uniqid('bulk-', true) . '@example.org', profiles: [$profile]));
        }

        return $client;
    }
}
