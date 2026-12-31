<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Infrastructure\OriginalMetadataBackfill;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;

/** These regressions also run in composer test:compat on MariaDB and PostgreSQL. */
final class MediaFollowupsTest extends KernelTestCase
{
    public function testLongMultibyteTitlesAndDefaultLanguageReindexUseBoundedBatches(): void
    {
        self::bootKernel();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $title = str_repeat("\u{0130}", 500); // Lowercasing expands each code point into i + combining dot.

        for ($i = 0; $i < 205; ++$i) {
            $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('a', 64));
            $asset->title = ['en' => 'Before', 'de' => $title];
            $em->persist($asset);
        }
        $em->flush();
        $em->clear();
        $settings = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);
        $settings->changeIdentity('Reindex', 'de', ['en', 'de'], null, null, null, null, true);
        $em->flush();
        self::assertArrayNotHasKey(MediaAsset::class, $em->getUnitOfWork()->getIdentityMap(), 'Reindex must not hydrate the library.');
        $names = $em->getConnection()->fetchFirstColumn('SELECT name_sort FROM media_asset');
        self::assertCount(205, $names);
        self::assertSame([mb_substr(mb_strtolower($title), 0, 500)], array_values(array_unique($names)));
        $asset = $em->getRepository(MediaAsset::class)->findOneBy([]);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $asset->title = ['de' => $title];
        $em->flush();
        self::assertSame(500, mb_strlen($asset->nameSort));
        self::assertSame(mb_strtolower($title) . ' ', $asset->searchText);
    }

    public function testOriginalMetadataBackfillPreservesUnknownAndKnownValuesAndIsIdempotent(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $storage = self::getContainer()->getParameter('kernel.project_dir') . '/var/backfill-test-' . bin2hex(random_bytes(8));
        $files = new Filesystem();
        $files->mkdir($storage . '/private');
        $ids = [];

        try {
            for ($i = 0; $i < 103; ++$i) {
                $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('b', 64));

                if (102 === $i) {
                    $asset->mime = 'known/type';
                }
                $em->persist($asset);
                $ids[] = $asset->id;

                if (101 !== $i) {
                    $files->mkdir($storage . '/private/' . $asset->id);
                    $files->copy(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png', $storage . '/private/' . $asset->id . '/original');
                }
            }
            $em->flush();
            $before = $em->find(MediaAsset::class, $ids[0]);
            self::assertInstanceOf(MediaAsset::class, $before);
            $before->addVariant(8, 8, 20);
            $em->flush();
            $variants = $before->variants;
            $backfill = new OriginalMetadataBackfill($em, new MediaWriteLock($storage), $storage);
            self::assertSame(102, $backfill->run());
            self::assertSame(0, $backfill->run());
            $restored = $em->find(MediaAsset::class, $ids[0]);
            self::assertInstanceOf(MediaAsset::class, $restored);
            self::assertSame('image/png', $restored->mime);
            self::assertSame(filesize(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png'), $restored->originalBytes);
            self::assertSame($variants, $restored->variants);
            self::assertNull($restored->filename);
            self::assertNull($restored->uploadedAt);
            $missing = $em->find(MediaAsset::class, $ids[101]);
            self::assertInstanceOf(MediaAsset::class, $missing);
            self::assertNull($missing->mime);
            self::assertNull($missing->originalBytes);
            self::assertSame(1, $missing->version);
            self::assertSame('known/type', $em->find(MediaAsset::class, $ids[102])?->mime);
            self::assertNotNull(self::$kernel);
            $application = new Application(self::$kernel);
            self::assertTrue($application->has('app:media:backfill-metadata'));
        } finally {
            $files->remove($storage);
        }
    }
}
