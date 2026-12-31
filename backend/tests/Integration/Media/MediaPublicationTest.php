<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Media\Application\MediaPublication;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Tests\Support\PublicationMedia;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

#[Group('critical')]
final class MediaPublicationTest extends KernelTestCase
{
    use PublicationMedia;

    protected function tearDown(): void
    {
        $this->cleanPublicationMedia();
        parent::tearDown();
    }

    public function testPublishingNeverWritesAnAltTextFromATitleOrAFileName(): void
    {
        self::bootKernel();
        $image = $this->readyImage([]);
        $image->title = ['en' => 'Media title'];
        $image->filename = 'IMG_2231.jpg';
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->flush();
        $version = $image->version;
        $media = self::getContainer()->get(MediaPublication::class);
        // A title and a file name are no description of the picture (#2598): the dialog names the image, and neither
        // the check nor the publication releases it or writes a word into its alt text.
        self::assertSame('alt_missing', $media->inspect($image->id)['state']);
        $refusal = [['field' => 'releaseMedia.' . $image->id, 'code' => 'alt_missing']];
        self::getContainer()->get(MediaWriteLock::class)->run(fn () => self::getContainer()->get(Transaction::class)->runWriting(function () use ($media, $image, $version, $refusal): void {
            self::assertSame($refusal, $media->release([$image->id => $version], 'fallback-test', true));
            self::assertSame($refusal, $media->release([$image->id => $version], 'fallback-test'));
        }));
        $row = $em->getConnection()->fetchNumeric('SELECT alt, public_name, released_profile, version FROM media_asset WHERE id = ?', [$image->id]);
        self::assertIsArray($row);
        self::assertSame(['[]', null, null, $version], [$row[0], $row[1], $row[2], (int) $row[3]]);
    }

    /**
     * The publish dialog and the schedule write a release without the entity (#2596). They store the name the caller
     * hands over, which is the one a person was shown, and derive none: a medium without such a name, with a name that
     * is none, or with words the website masks goes public under its plain address. A name the medium has stays.
     */
    public function testDirectAndScheduledPublicationStoreOnlyTheNameTheyAreHandedAndKeepAnExistingName(): void
    {
        self::bootKernel();
        $direct = $this->readyImage(['en' => 'A mountain at dawn']);
        // An alt text that is the file name, as an upload wrote it before #2598: it stays, and the image stays releasable.
        $scheduled = $this->readyImage(['en' => 'IMG 2231']);
        $scheduled->filename = 'IMG_2231.jpg';
        $scheduled->title = ['en' => 'IMG 2231'];
        $named = $this->readyImage(['en' => 'Another description']);
        $named->name('chosen-by-an-editor');
        $unseen = $this->readyImage(['en' => 'A harbour at dusk']);
        $unseen->title = ['en' => 'Written title canary'];
        $stale = $this->readyImage(['en' => 'A pier']);
        $contact = $this->readyImage(['en' => 'A flyer']);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->flush();
        $media = self::getContainer()->get(MediaPublication::class);
        self::getContainer()->get(MediaWriteLock::class)->run(fn () => self::getContainer()->get(Transaction::class)->runWriting(function () use ($media, $direct, $scheduled, $named, $unseen, $stale, $contact, $em): void {
            // A validation releases and names nothing, also with a name in the request.
            self::assertSame([], $media->release([$direct->id => $direct->version], 'name-test', true, names: [$direct->id => 'a-mountain-at-dawn']));
            self::assertSame([null, null], $em->getConnection()->fetchNumeric('SELECT public_name, released_profile FROM media_asset WHERE id = ?', [$direct->id]));
            self::assertSame([], $media->release([$direct->id => $direct->version, $named->id => $named->version, $unseen->id => $unseen->version], 'name-test', names: [$direct->id => 'a-mountain-at-dawn', $named->id => 'another-name']));
            // A schedule runs with the names its plan holds. A plan from before names existed holds none; a stored
            // text that is no name, or one the website masks, is dropped and never repaired.
            self::assertSame([], $media->release([$scheduled->id => null, $stale->id => null, $contact->id => null], 'name-test', scheduled: true, names: [$scheduled->id => 'our-office', $stale->id => 'A Pier', $contact->id => 'call-0211-7654321']));
            $names = $em->getConnection()->fetchAllKeyValue('SELECT id, public_name FROM media_asset WHERE released_profile IS NOT NULL');
            self::assertEquals([$direct->id => 'a-mountain-at-dawn', $scheduled->id => 'our-office', $named->id => 'chosen-by-an-editor', $unseen->id => null, $stale->id => null, $contact->id => null], $names);
            // The address stored with the previews keeps its form without a name.
            self::assertStringEndsWith('/8.webp', json_decode((string) $em->getConnection()->fetchOne('SELECT variants FROM media_asset WHERE id = ?', [$direct->id]), true, flags: JSON_THROW_ON_ERROR)[0]['url']);
            $public = self::getContainer()->get(\App\Core\Media\Application\MediaReferences::class)->publicImages([$direct->id, $scheduled->id, $named->id, $unseen->id, $stale->id, $contact->id], 'en');
            self::assertStringEndsWith('/a-mountain-at-dawn-8.webp', $public[$direct->id]['variants'][0]['url']);
            self::assertStringEndsWith('/our-office-8.webp', $public[$scheduled->id]['variants'][0]['url']);
            self::assertStringEndsWith('/chosen-by-an-editor-8.webp', $public[$named->id]['variants'][0]['url']);

            // Nothing of a title, an alt text or a file name is in the address of a medium nobody was shown a name for.
            foreach ([$unseen, $stale, $contact] as $plain) {
                self::assertMatchesRegularExpression('#^/media/' . $plain->id . '/v1-[a-f0-9]{64}/8\.webp$#', $public[$plain->id]['variants'][0]['url']);
            }
            self::assertFileDoesNotExist($this->record($direct->id), 'The record waits for the commit of the caller.');
        }));

        // After the commit, still under the lock: the volume says what the release named and which alt text is public.
        foreach ([[$direct->id, 'a-mountain-at-dawn', ['en' => 'A mountain at dawn']], [$scheduled->id, 'our-office', ['en' => 'IMG 2231']], [$named->id, 'chosen-by-an-editor', ['en' => 'Another description']], [$unseen->id, null, ['en' => 'A harbour at dusk']]] as [$id, $name, $alt]) {
            $record = json_decode((string) file_get_contents($this->record($id)), true, flags: JSON_THROW_ON_ERROR);
            self::assertSame([3, $name, $alt], [$record['schema'], $record['publicName'], $record['alt']]);
            self::assertArrayNotHasKey('releasedProfile', $record, 'The release itself is never recorded.');
        }
    }

    public function testRetryIsANoopBeforeVersionComparisonAndExplicitEvidenceMatchesTheLibrary(): void
    {
        self::bootKernel();
        $image = $this->readyImage();
        $media = self::getContainer()->get(MediaPublication::class);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $db = $em->getConnection();
        $clock = self::getContainer()->get(\App\Core\Shared\Application\Clock::class);
        $verified = self::getContainer()->get(\App\Core\Media\Infrastructure\VerifiedMediaFiles::class)->variants($image->id, $image->hash, $image->variants);
        $expected = \App\Core\Media\Infrastructure\MediaReleaseEvidence::forAsset($image, $verified, 'retry-test', $clock);
        self::getContainer()->get(MediaWriteLock::class)->run(fn () => self::getContainer()->get(Transaction::class)->runWriting(function () use ($media, $image, $db, $expected): void {
            self::assertSame([['field' => 'releaseMedia.' . $image->id, 'code' => 'version_conflict']], $media->release([$image->id => 9], 'retry-test'));
            self::assertNull($db->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$image->id]));
            self::assertSame([], $media->release([$image->id => 1], 'retry-test'));
            $before = $db->fetchAssociative('SELECT version, release_revision, release_evidence FROM media_asset WHERE id = ?', [$image->id]);
            self::assertIsArray($before);
            $evidence = json_decode($before['release_evidence'], true, flags: JSON_THROW_ON_ERROR);
            self::assertSame($expected, $evidence['decision']);
            self::assertSame($expected, $evidence['grant']);

            foreach ([2, 1] as $version) {
                self::assertSame([], $media->release([$image->id => $version], 'retry-test'));
                self::assertSame($before, $db->fetchAssociative('SELECT version, release_revision, release_evidence FROM media_asset WHERE id = ?', [$image->id]));
            }
        }));
    }

    public function testInventoryAndPublicationDescriptionUseOneScalarQueryForTheWholeBatch(): void
    {
        self::bootKernel();
        $one = $this->readyImage(origin: 'project_gallery');
        $two = $this->readyImage([]);
        $container = self::getContainer();
        $em = $container->get(EntityManagerInterface::class);
        $one->formerFolderName = 'Previous folder';
        $em->flush();
        $logger = new class() extends \Psr\Log\AbstractLogger {
            public int $queries = 0;

            public function log($level, string|\Stringable $message, array $context = []): void
            {
                if (isset($context['sql'])) {
                    ++$this->queries;
                }
            }
        };
        $base = $em->getConnection();
        $db = new \Doctrine\DBAL\Connection($base->getParams(), new \Doctrine\DBAL\Logging\Middleware($logger)->wrap($base->getDriver()));
        $counted = new \Doctrine\ORM\EntityManager($db, $em->getConfiguration());
        $authorization = self::createStub(\Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface::class);
        $authorization->method('isGranted')->willReturn(true);
        $media = new \App\Core\Media\Infrastructure\DoctrineMediaPublication($counted, $container->get(\App\Core\Media\Infrastructure\VerifiedMediaFiles::class), $container->get(\App\Core\Shared\Application\Clock::class), $authorization, $container->get(\App\Core\Media\Infrastructure\ReleaseName::class), $container->get(MediaWriteLock::class), $container->get(\App\Core\Media\Infrastructure\MediaRecords::class));
        $images = new \App\Core\Blog\Application\PublicationImages($container->get(\App\Core\Blog\Application\BlogBody::class), $container->get(\App\Core\Content\Application\Blocks\PublicBlocks::class), $container->get(\App\Core\Content\Application\Blocks\BlockStore::class), $media);
        $uses = [$one->id => [['place' => 'teaser']], $two->id => [['place' => 'text', 'locale' => 'en']]];
        $description = $images->describe($uses);
        self::assertSame(1, $logger->queries);
        self::assertSame(['releasable', 'alt_missing'], array_column($description['references'], 'state'));
        $expected = $one->toItem();
        $expected['filename'] = null;
        // The row of the publish dialog says what the release would call the image (#2596), from the same one query.
        $expected['publicNameSuggestion'] = 'mountain';
        self::assertSame('image', $description['references'][1]['asset']['publicNameSuggestion'] ?? null, 'Without a text the name is the plain one.');

        foreach (['alt', 'title', 'caption'] as $field) {
            $expected[$field] = (object) $expected[$field];
        }
        self::assertEquals($expected, $description['references'][0]['asset']);
        self::assertSame([], $counted->getUnitOfWork()->getIdentityMap(), 'Inventory must not hydrate managed assets.');
        $db->beginTransaction();

        try {
            $logger->queries = 0;
            self::assertSame([['field' => 'releaseMedia.' . $two->id, 'code' => 'alt_missing']], $media->release([$one->id => 1, $two->id => 1], 'count-test', true));
            self::assertSame(1, $logger->queries);
        } finally {
            $db->rollBack();
        }
    }

    public function testTrashCannotBeReleasedByDirectOrScheduledContentPublication(): void
    {
        self::bootKernel();
        $image = $this->readyImage();
        $image->trash(['kind' => 'trash']);
        self::getContainer()->get(EntityManagerInterface::class)->flush();
        $media = self::getContainer()->get(MediaPublication::class);
        self::assertFalse($media->readyImage($image->id));
        self::assertSame(['version' => null, 'state' => 'missing', 'asset' => null], $media->inspect($image->id));
        self::getContainer()->get(MediaWriteLock::class)->run(fn () => self::getContainer()->get(Transaction::class)->runWriting(function () use ($media, $image): void {
            foreach ([false, true] as $scheduled) {
                self::assertSame([['field' => 'releaseMedia.' . $image->id, 'code' => 'not_found']], $media->release([$image->id => $image->version], '1816-canary', scheduled: $scheduled));
            }
        }));
        self::assertNull($image->releasedProfile);
        self::assertTrue($image->trashed);
    }

    public function testRefusalIsAValueInsideHeldLockAndOuterRollbackDiscardsEveryRelease(): void
    {
        self::bootKernel();
        $one = $this->readyImage();
        $two = $this->readyImage([]);
        $media = self::getContainer()->get(MediaPublication::class);
        $transaction = self::getContainer()->get(Transaction::class);
        $em = self::getContainer()->get(EntityManagerInterface::class);

        try {
            self::getContainer()->get(MediaWriteLock::class)->run(fn () => $transaction->runWriting(function () use ($media, $one, $two, $em): never {
                $refusals = $media->release([$one->id => 1, $two->id => 1], 'scheduler-test');
                self::assertSame([['field' => 'releaseMedia.' . $two->id, 'code' => 'alt_missing']], $refusals);
                self::assertTrue($em->isOpen());
                self::assertNull($em->getConnection()->fetchOne('SELECT released_profile FROM media_asset WHERE id = ?', [$one->id]));
                // A successful operation earlier in the same outer unit must also roll back at its final refusal.
                self::assertSame([], $media->release([$one->id => 1], 'scheduler-test'));

                throw new Rejected(Rejection::Validation, violations: $refusals);
            }));
        } catch (Rejected) {
            self::assertFalse($em->isOpen(), 'The original ORM rollback closes the manager.');
            self::assertSame(['released_profile' => null, 'version' => 1], $em->getConnection()->fetchAssociative('SELECT released_profile, version FROM media_asset WHERE id = ?', [$one->id]));
            self::assertFileDoesNotExist($this->record($one->id), 'A publication that is rolled back records no name.');
        }
    }

    private function record(string $id): string
    {
        return self::getContainer()->getParameter('app.media_dir') . '/private/' . $id . '/record.json';
    }
}
