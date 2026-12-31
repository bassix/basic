<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Contact\Application\ReplayContactDeletions;
use App\Core\Contact\Infrastructure\Persistence\CarriedEnquiries;
use App\Core\Contact\Infrastructure\Retention\FilesystemContactDeletionLedger;
use App\Core\Fixtures\DemoMedia;
use App\Core\Fixtures\DemoMediaPreflight;
use App\Core\Fixtures\QaVolumeMedia;
use App\Core\Fixtures\QaVolumePlan;
use App\Core\Fixtures\QaVolumeProgress;
use App\Core\Fixtures\QaVolumeReadProgress;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Identity\Application\ResetMailRecords;
use App\Core\Identity\Infrastructure\Persistence\CarriedStaff;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Infrastructure\Persistence\CarriedMail;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Application\ProcessMedia;
use App\Core\Media\Application\RegenerateImage;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Media\Infrastructure\FolderLookup;
use App\Core\Media\Infrastructure\GdConversion;
use App\Core\Media\Infrastructure\MediaRecords;
use App\Core\Media\Infrastructure\OriginalMetadataBackfill;
use App\Core\Media\Infrastructure\VerifiedMediaFiles;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Infrastructure\Retention\FilesystemNewsletterErasureLedger;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Infrastructure\Records\PrivateFiles;
use App\Core\Shared\Infrastructure\Records\SnapshotLease;
use App\Core\Shared\Infrastructure\Retention\FilesystemErasureLedger;
use App\Tests\Support\FixedClock;
use App\Tests\Support\PlantedObject;
use App\Tests\Support\QaVolumeSession;
use App\Tests\Support\ReleasedPreviewFixture;
use App\Tests\Support\StorageObjectsCase;
use App\Tests\Support\StorageUsers;
use Symfony\Component\Filesystem\Filesystem;

/**
 * Every operation on the storage, times every folder and file it touches, times everything that can lie there instead (#2284,
 * R-95-44). The frame and the words of a row are in StorageObjectsCase.
 *
 * @phpstan-import-type Operation from StorageObjectsCase
 */
final class StorageObjectsTest extends StorageObjectsCase
{
    /** A new class that gets a storage root, or a new method that uses it, needs a row here. */
    public function testEveryMethodThatTouchesAStorageHasARow(): void
    {
        $covered = array_merge(...array_column(self::operations(), 'covers'));
        sort($covered);

        self::assertSame(StorageUsers::methods(), array_values(array_unique($covered)));
        self::assertSame(['bin/mail-lock.php', 'bin/media-lock.php'], $this->scripts(), 'The scripts beside the console have a row too.');
    }

    /** @return array<string, Operation> */
    protected static function operations(): array
    {
        $links = [PlantedObject::LinkToFile, PlantedObject::LinkToFolder, PlantedObject::DanglingLink];
        $image = 'private/' . self::ID . '/';
        $superseded = $image . 'original-' . self::next() . '.png';
        $document = 'private/' . self::DOCUMENT . '/';
        $replacement = str_replace('%PDF-1.4', '%PDF-1.5', self::PDF);
        $original = $document . 'original-' . hash('sha256', $replacement) . '.pdf';
        $public = 'public/' . self::ID . '/';
        $work = 'private/work/' . self::ID . '/';
        $during = static fn (string ...$places): array => array_merge(...array_map(static fn (string $place): array => ['converted:' . $place, 'waited:' . $place], array_values($places)));

        return [
            'write lock' => [
                'covers' => ['MediaWriteLock::check', 'MediaWriteLock::lock'],
                'places' => ['private/', 'private/work/', 'public/', 'protected/', 'sf.media-write'],
                'unread' => ['private/', 'private/work/', 'public/', 'protected/'],
                'run'    => static fn (StorageObjectsCase $t): bool => 'written' === $t->lock()->run(static fn (): string => 'written'),
            ],
            'image upload' => [
                'covers' => ['MediaPipeline::importLocked', 'MediaPipeline::reserve'],
                'places' => ['private/', 'private/tombstones/', 'private/work/', 'public/'],
                'run'    => static fn (StorageObjectsCase $t): bool => '' !== $t->pipeline()->import(self::fixture()['image']),
                'unread' => ['private/tombstones/', 'private/work/', 'public/'],
                // An upload never looks at the tombstone of another asset.
                'quiet' => ['private/tombstones/' => [PlantedObject::OtherKind, PlantedObject::Fifo]],
            ],
            'image import with a planned identity' => [
                'covers' => ['MediaPipeline::importLocked'],
                'places' => ['private/work/' . self::NEW . '/', 'private/work/' . self::NEW . '/input.png', 'private/' . self::NEW . '/', 'public/' . self::NEW . '/', 'private/tombstones/' . self::NEW . '.json'],
                'given'  => static function (StorageObjectsCase $t): void {
                    new Filesystem()->copy(self::fixture()['image'], $t->media('private/work/' . self::NEW . '/input.png'));
                },
                'run' => static fn (StorageObjectsCase $t): bool => self::NEW === $t->pipeline()->importAndProcess($t->media('private/work/' . self::NEW . '/input.png'), 'png', 'planned.png', null, self::NEW, static function (): void {}) && 'ready' === $t->asset(self::NEW)->status,
            ],
            'image worker' => [
                'covers' => ['MediaPipeline::process', 'MediaPipeline::reserve', 'MediaPipeline::checksums', 'MediaPipeline::removeWork', 'MediaWriteLock::imageLockPath'],
                'places' => ['private/', $image, $image . 'original.png', $image . 'lock', 'private/work/', $work, 'public/', $public, $public . 'v2-' . self::hash() . '/', 'converted:sf.media-write', ...$during('private/', 'private/work/', $work, $work . '480.webp', 'public/', $public, $public . 'v2-' . self::hash() . '/')],
                'given'  => static function (StorageObjectsCase $t): void {
                    new Filesystem()->remove($t->media('public/' . self::ID));
                    new Filesystem()->dumpFile($t->media('private/work/' . self::ID . '/stale.webp'), 'interrupted work');
                    $t->asset(self::ID, processing: true);
                },
                'run' => static function (StorageObjectsCase $t): bool {
                    ($t->pipeline())(new ProcessMedia(self::ID));
                    // Never left behind as "processing": the operator sees a failure and can repeat it.
                    self::assertContains($t->asset(self::ID)->status, ['ready', 'failed']);

                    return 'ready' === $t->asset(self::ID)->status;
                },
            ],
            'image worker after an interrupted publication' => [
                'covers' => ['MediaPipeline::process', 'MediaPipeline::removeInterrupted'],
                // A file that cannot be read is no obstacle: the new conversion takes the place of the interrupted one.
                'unread' => [$public . 'v2-' . self::hash() . '/480.webp', ...$during($public . 'v2-' . self::hash() . '/480.webp')],
                'places' => [$public . 'v2-' . self::hash() . '/', $public . 'v2-' . self::hash() . '/480.webp', ...$during($public . 'v2-' . self::hash() . '/480.webp')],
                'given'  => static function (StorageObjectsCase $t): void {
                    $t->asset(self::ID, processing: true);
                },
                'run' => static function (StorageObjectsCase $t): bool {
                    ($t->pipeline())(new ProcessMedia(self::ID));
                    // Never left behind as "processing": the operator sees a failure and can repeat it.
                    self::assertContains($t->asset(self::ID)->status, ['ready', 'failed']);

                    return 'ready' === $t->asset(self::ID)->status;
                },
            ],
            'previews made again' => [
                'covers' => ['MediaRegenerator::process', 'MediaRegenerator::folder'],
                'places' => ['private/', $image, $image . 'original.png', 'private/work/', $work, $work . 'regeneration-' . self::GENERATION . '/', 'public/', $public, $public . 'v2-' . self::hash() . '/', $public . 'v2-' . self::hash() . '/480.webp', 'sf.media-write', 'sf.media-regenerate', ...$during($image . 'original.png', 'private/work/', $work, $work . 'regeneration-' . self::GENERATION . '/', $work . 'regeneration-' . self::GENERATION . '/480.webp', $public . 'v2-' . self::hash() . '/480.webp')],
                'given'  => static function (StorageObjectsCase $t): void {
                    new Filesystem()->mkdir($t->media('private/work/' . self::ID . '/regeneration-' . self::GENERATION));
                    $asset = $t->asset(self::ID);
                    $asset->queueRegeneration(self::GENERATION, 0);
                    $t->entities()->flush();
                },
                'run' => static function (StorageObjectsCase $t): bool {
                    $t->regenerator()->processSynchronously(new RegenerateImage(self::ID, self::GENERATION));

                    return 'succeeded' === ($t->asset(self::ID)->regeneration['status'] ?? null);
                },
            ],
            'previews of a replacement' => [
                'covers' => ['MediaRegenerator::process', 'MediaRegenerator::folder'],
                'places' => [$image . 'original-' . self::next() . '.png', $image . 'original-' . self::hash() . '.png', $public . 'v2-' . self::next() . '/', ...$during('private/', $image, $image . 'original-' . self::next() . '.png', $work . 'regeneration-' . self::GENERATION . '/', $work . 'regeneration-' . self::GENERATION . '/480.webp', 'public/', $public, $public . 'v2-' . self::next() . '/')],
                'given'  => static function (StorageObjectsCase $t): void {
                    rename($t->media('private/' . self::ID . '/original.png'), $t->media('private/' . self::ID . '/original-' . self::hash() . '.png'));
                    copy(self::fixture()['replacement'], $t->media('private/' . self::ID . '/original-' . self::next() . '.png'));
                    $asset = $t->asset(self::ID);
                    $asset->queueReplacement(self::GENERATION, 0, self::next(), 'image/png', (int) filesize(self::fixture()['replacement']));
                    $t->entities()->flush();
                },
                'run' => static function (StorageObjectsCase $t): bool {
                    $t->regenerator()->processSynchronously(new RegenerateImage(self::ID, self::GENERATION));

                    return 'succeeded' === ($t->asset(self::ID)->regeneration['status'] ?? null) && self::next() === $t->asset(self::ID)->hash;
                },
                // The superseded source is not read any more. An entry that is none stays, and the inventory reports it.
                'quiet'  => [$image . 'original-' . self::hash() . '.png' => [...$links, PlantedObject::OtherKind, PlantedObject::Fifo]],
                'unread' => [$image . 'original-' . self::hash() . '.png'],
            ],
            'prune after staged activation' => [
                'covers' => ['MediaRecords::pruneLocked'],
                'places' => ['sf.media-write', 'private/', $image, $image . 'original.png', $image . 'original-' . self::next() . '.png'],
                'unread' => ['private/', $image . 'original.png', $image . 'original-' . self::next() . '.png'],
                'given'  => static function (StorageObjectsCase $t) use ($image): void {
                    touch($t->media($image . 'original.png'), 1);
                    copy(self::fixture()['replacement'], $t->media($image . 'original-' . self::next() . '.png'));
                    $asset = $t->asset(self::ID);
                    $asset->queueReplacement(self::GENERATION, 0, self::next(), 'image/png', (int) filesize(self::fixture()['replacement']));
                    // Releasing the old preview while conversion runs leaves the replacement staged.
                    ReleasedPreviewFixture::grant($asset);
                    $asset->activateRegeneration(self::GENERATION, 500, 20, self::fixture()['variants']);
                    $t->entities()->flush();
                },
                'run' => static function (StorageObjectsCase $t) use ($image): bool {
                    $old = $t->media($image . 'original.png');
                    $lock = $t->lock();
                    $retained = $lock->run(static function () use ($t, $lock, $old): bool {
                        $asset = $t->asset(self::ID);
                        $t->records()->after($lock, $asset->id);
                        $asset->activateStagedReplacement();
                        $t->entities()->flush();

                        return is_file($old);
                    });

                    if (!$retained || !is_file($old)) {
                        return false;
                    }
                    $later = new MediaRecords($t->entities(), $t->media(), $t->logger(), new FixedClock('2031-04-04'), $lock);
                    $removed = $lock->run(static fn (): array => $later->prune(30));

                    return 1 === $removed['count'] && !file_exists($old) && is_file($t->media($image . 'original-' . self::next() . '.png'));
                },
            ],
            'replacement of an image' => [
                'covers' => ['MediaRegenerator::replace', 'MediaRegenerator::folder'],
                'places' => ['private/', $image, $image . 'original-' . self::next() . '.png', $image . 'original-' . self::next() . '.png.tmp'],
                'run'    => static fn (StorageObjectsCase $t): bool => [] !== $t->regenerator()->replace(self::ID, $t->asset(self::ID)->version, self::fixture()['replacement'], 'png', 'operation'),
            ],
            'replacement of a document' => [
                'covers' => ['MediaRegenerator::replaceDocument'],
                'places' => ['private/', $document, $original, $original . '.tmp'],
                'given'  => static function () use ($replacement): void {
                    file_put_contents(self::fixture()['base'] . '/replacement.pdf', $replacement);
                },
                'run' => static function (StorageObjectsCase $t) use ($original, $replacement): bool {
                    $t->regenerator()->replace(self::DOCUMENT, $t->asset(self::DOCUMENT)->version, self::fixture()['base'] . '/replacement.pdf', 'pdf', 'operation');

                    return $replacement === file_get_contents($t->media($original));
                },
            ],
            'record of an asset' => [
                'covers' => ['MediaRecords::put', 'MediaRecords::original'],
                'places' => ['private/', $image, $image . 'original.png', $image . 'record.json', $image . 'record.json.tmp'],
                'unread' => [$image . 'original.png', $image . 'record.json'],
                'run'    => static function (StorageObjectsCase $t): bool {
                    $t->records()->write($t->asset(self::ID));

                    return MediaRecords::valid($t->media('private/' . self::ID . '/record.json'), self::ID);
                },
            ],
            'intent of a deletion' => [
                'covers' => ['MediaRecords::writeTombstone', 'MediaRecords::tombstonePath'],
                'places' => ['private/', 'private/tombstones/', 'private/tombstones/' . self::ID . '.json', 'private/tombstones/' . self::ID . '.json.tmp'],
                'run'    => static function (StorageObjectsCase $t): bool {
                    $t->records()->tombstone(self::ID);

                    return true;
                },
            ],
            'intent of a failed deletion' => [
                'covers' => ['MediaRecords::removeTombstone'],
                'places' => ['private/', 'private/tombstones/', 'private/tombstones/' . self::ID . '.json'],
                'unread' => ['private/tombstones/' . self::ID . '.json'],
                'given'  => static function (StorageObjectsCase $t): void {
                    file_put_contents($t->media('private/tombstones/' . self::ID . '.json'), '{}');
                },
                'run' => static function (StorageObjectsCase $t): bool {
                    $t->records()->untombstoneIfLive(self::ID);

                    return !file_exists($t->media('private/tombstones/' . self::ID . '.json'));
                },
            ],
            'prune a superseded image original' => [
                'covers' => ['MediaRecords::pruneLocked', 'MediaRecords::retention', 'MediaRecords::superseded'],
                'places' => ['private/', $image, $image . 'original.png', $image . 'record.json', $image . 'record.json.tmp', $image . 'retention.json', $image . 'retention.json.tmp', $superseded],
                // Pruning checks the age and size of the old file without reading its contents.
                'unread' => [$superseded],
                'given'  => static function (StorageObjectsCase $t) use ($superseded): void {
                    copy(self::fixture()['replacement'], $t->media($superseded));
                    touch($t->media($superseded), 1);
                },
                'run' => static function (StorageObjectsCase $t) use ($superseded): bool {
                    if (0 !== $t->records()->prune(30)['count']) {
                        return false;
                    }
                    $later = new MediaRecords($t->entities(), $t->media(), $t->logger(), new FixedClock('2031-04-04'), $t->lock());
                    $removed = $later->prune(30);

                    return ['count' => 1, 'bytes' => filesize(self::fixture()['replacement'])] === $removed && !file_exists($t->media($superseded));
                },
            ],
            'storage check' => [
                'covers' => ['MediaRecords::check', 'MediaRecords::checkAsset', 'MediaRecords::entries', 'MediaRecords::directories', 'MediaRecords::valid'],
                'places' => ['private/', $image, $image . 'original.png', $image . 'record.json', $image . 'record.json.tmp', 'private/tombstones/'],
                'given'  => static function (StorageObjectsCase $t): void {
                    new Filesystem()->remove([$t->media('private/' . self::GONE), $t->media('public/' . self::GONE)]);
                },
                'run' => static fn (StorageObjectsCase $t): bool => [] === $t->records()->check(false, true),
            ],
            'storage check with repair' => [
                'covers' => ['MediaRecords::check', 'MediaRecords::checkAsset', 'MediaRecords::entries', 'MediaRecords::directories', 'MediaRecords::areas', 'MediaRecords::check', 'MediaRecords::removeFiles'],
                'places' => ['private/', $image, $image . 'original.png', $image . 'record.json', $image . 'record.json.tmp', 'private/tombstones/', 'private/' . self::GONE . '/', 'public/', 'public/' . self::GONE . '/', 'protected/' . self::GONE . '/', 'private/work/' . self::GONE . '/'],
                'run'    => static fn (StorageObjectsCase $t): bool => [['code' => 'erasure_pending', 'id' => self::GONE, 'repaired' => true]] === $t->records()->check(true, true),
            ],
            'document upload' => [
                'covers' => ['DocumentImport::importLocked'],
                'places' => ['private/'],
                'run'    => static fn (StorageObjectsCase $t): bool => '' !== $t->documents()->import(self::fixture()['base'] . '/upload.pdf', 'pdf', 'upload.pdf'),
            ],
            'deletion of an asset' => [
                'covers' => ['DoctrineMediaAdmin::cleanup', 'MediaRecords::removeFiles'],
                'places' => ['private/', $image, 'public/', $public, 'protected/', 'protected/' . self::ID . '/', 'private/work/', $work],
                'given'  => static function (StorageObjectsCase $t): void {
                    $t->asset(self::ID)->trash([]);
                    $t->entities()->flush();
                },
                'run' => static function (StorageObjectsCase $t): bool {
                    $t->admin()->change(self::ID, null, $t->asset(self::ID)->version, true, hash('sha256', '[]'));

                    return !file_exists($t->media('private/' . self::ID));
                },
            ],
            'release inventory' => [
                'covers' => ['DoctrineReleaseInventory::snapshot', 'ReleaseInventoryCommand::pathProblem'],
                'places' => ['private/', $image, $image . 'original.png', $image . 'record.json', 'public/', $public, $public . 'v2-' . self::hash() . '/', $public . 'v2-' . self::hash() . '/480.webp', 'protected/'],
                'unread' => [$image . 'original.png', $image . 'record.json'],
                'given'  => static function (StorageObjectsCase $t): void {
                    new Filesystem()->remove([$t->media('private/' . self::GONE), $t->media('public/' . self::GONE)]);
                },
                'run' => static function (StorageObjectsCase $t): bool {
                    $report = $t->inventory()->report(new \DateTimeImmutable('2026-12-24T00:00:00+00:00'));

                    return 1 === \count($report['candidates']) && [] === $report['invalid'] && [] === $report['orphanEntries'];
                },
            ],
            'backfill of facts' => [
                'covers' => ['OriginalMetadataBackfill::run'],
                'places' => ['private/', $image, $image . 'original.png'],
                'given'  => static function (StorageObjectsCase $t): void {
                    $t->asset(self::ID)->mime = null;
                    $t->entities()->flush();
                },
                'run' => static fn (StorageObjectsCase $t): bool => 1 === new OriginalMetadataBackfill($t->entities(), $t->lock(), $t->media())->run(),
            ],
            'delivery' => [
                'covers' => ['VerifiedMediaFiles::path'],
                'places' => ['private/', $image, $image . 'original.png', 'private/' . self::DOCUMENT . '/original.pdf', 'public/', $public, $public . 'v2-' . self::hash() . '/', $public . 'v2-' . self::hash() . '/480.webp'],
                'run'    => static function (StorageObjectsCase $t): bool {
                    $files = new VerifiedMediaFiles($t->media());
                    $files->variants(self::ID, self::hash(), $t->asset(self::ID)->variants);
                    $files->document(self::DOCUMENT, hash('sha256', self::PDF));
                    $files->documentFile(self::DOCUMENT, hash('sha256', self::PDF), \strlen(self::PDF));

                    return self::hash() === hash_file('sha256', $files->path(self::ID, self::hash()));
                },
            ],
            'attachment received' => [
                'covers' => ['LocalContactAttachmentFiles::put', 'LocalContactAttachmentFiles::hasRoom'],
                'places' => ['contact-attachments/', 'contact-attachments/' . self::NEW],
                'run'    => static fn (StorageObjectsCase $t): bool => $t->attachments()->hasRoom(1) && 0 < $t->attachments()->put(self::NEW, self::fixture()['base'] . '/upload.pdf', 1000),
            ],
            'attachment read' => [
                'covers' => ['LocalContactAttachmentFiles::path'],
                'places' => ['contact-attachments/', 'contact-attachments/' . self::ATTACHMENT],
                'run'    => static fn (StorageObjectsCase $t): bool => null !== $t->attachments()->path(self::ATTACHMENT),
            ],
            'attachment removed' => [
                'covers' => ['LocalContactAttachmentFiles::remove'],
                'unread' => ['contact-attachments/' . self::ATTACHMENT],
                'places' => ['contact-attachments/', 'contact-attachments/' . self::ATTACHMENT],
                'run'    => static function (StorageObjectsCase $t): bool {
                    $t->attachments()->remove(self::ATTACHMENT);

                    return !file_exists($t->media('contact-attachments/' . self::ATTACHMENT));
                },
            ],
            'unclaimed attachments' => [
                'covers' => ['LocalContactAttachmentFiles::idsBefore'],
                'unread' => ['contact-attachments/' . self::ATTACHMENT],
                'places' => ['contact-attachments/', 'contact-attachments/' . self::ATTACHMENT],
                // Names only. The removal that follows reports the link.
                'quiet' => ['contact-attachments/' . self::ATTACHMENT => $links],
                'run'   => static fn (StorageObjectsCase $t): bool => [self::ATTACHMENT] === $t->attachments()->idsBefore(new \DateTimeImmutable('+1 day')),
            ],
            'archive of a content set' => [
                'covers' => ['DemoMedia::importArchive'],
                'places' => ['private/', 'private/work/'],
                'run'    => static function (StorageObjectsCase $t): bool {
                    $class = new \ReflectionClass(DemoMedia::class);
                    $demo = $class->newInstanceWithoutConstructor();
                    $class->getProperty('temporary')->setValue($demo, $t->media('private/work'));
                    $class->getProperty('documents')->setValue($demo, $t->documents());

                    return '' !== $class->getMethod('importArchive')->invoke($demo, self::set(), 'example', null);
                },
            ],
            'check of a content set' => [
                'covers' => ['DemoMediaPreflight::check'],
                'places' => ['private/', 'private/work/'],
                'run'    => static function (StorageObjectsCase $t): bool {
                    new DemoMediaPreflight(new GdConversion(), $t->media('private/work'), $t->entities(), new FolderLookup($t->entities()), $t->media(), 0)->check(self::set());

                    return true;
                },
            ],
            'check of the QA volume' => [
                'covers' => ['QaVolumeMedia::check'],
                'places' => ['private/', 'private/' . self::qa()['id'] . '/', 'private/work/', 'private/work/' . self::qa()['id'] . '/', 'public/', 'public/' . self::qa()['id'] . '/', 'private/tombstones/', 'private/tombstones/' . self::qa()['id'] . '.json'],
                // It looks for names only; the load that follows cannot write there and says so.
                'unread' => ['../', 'media/', 'private/', 'private/work/', 'public/', 'private/tombstones/'],
                'run'    => static fn (StorageObjectsCase $t): bool => false === new \ReflectionMethod(QaVolumeMedia::class, 'check')->invoke($t->qaVolume(), self::qa(), new QaVolumeReadProgress($t->entities())),
            ],
            'load of the QA volume' => [
                'covers' => ['QaVolumeMedia::load'],
                'places' => ['private/work/', 'private/work/' . self::qa()['id'] . '/', 'private/' . self::qa()['id'] . '/', 'public/' . self::qa()['id'] . '/'],
                'run'    => static function (StorageObjectsCase $t): bool {
                    $plan = new QaVolumePlan(new FixedClock()->now());
                    $progress = new QaVolumeProgress($t->entities(), self::getContainer()->get(Transaction::class), static function (): void {});
                    QaVolumeSession::start($progress, $plan, $t->entities());
                    $key = new \ReflectionMethod(QaVolumeReadProgress::class, 'key');

                    $t->entities()->persist(new MediaFolder(self::qa()['links']['folder'], null, 'QA', new \DateTimeImmutable('2026-12-24T00:00:00+00:00')));
                    $t->entities()->flush();

                    foreach ([...$plan->inventories()['folder'], ...\array_slice($plan->inventories()['asset'], 1)] as $row) {
                        $t->entities()->getConnection()->insert('fixture_load', ['id' => $key->invoke($progress, 'd', $row['key'])]);
                    }
                    $t->qaVolume()->load($plan, $progress);

                    return 'ready' === $t->asset(self::qa()['id'])->status;
                },
            ],
            'new mail content' => [
                'mail'   => true,
                'covers' => ['FilesystemMailSnapshotStore::stage', 'LockedMailSnapshotStore::locked'],
                'places' => ['.snapshot.lock', '2026/', '2026/12/', '2026/12/' . self::INTENT . '.eml', '2026/12/' . self::INTENT . '.eml.json'],
                'given'  => static function (StorageObjectsCase $t): void {
                    unlink($t->mail('2026/12/' . self::INTENT . '.eml'));
                    unlink($t->mail('2026/12/' . self::INTENT . '.eml.json'));
                },
                'run' => static fn (StorageObjectsCase $t): bool => self::MAIL === $t->mailStore()->stage($t->intent(), self::MAIL, self::PREVIEW)['bytes'],
            ],
            'mail content after an interruption' => [
                'mail'   => true,
                'covers' => ['FilesystemMailSnapshotStore::stage'],
                'places' => ['.snapshot.lock', '2026/', '2026/12/', '2026/12/' . self::INTENT . '.eml', '2026/12/' . self::INTENT . '.eml.json'],
                'run'    => static fn (StorageObjectsCase $t): bool => self::MAIL === $t->mailStore()->stage($t->intent(), self::MAIL, self::PREVIEW)['bytes'],
            ],
            'mail content read' => [
                'mail'   => true,
                'covers' => ['FilesystemMailSnapshotStore::read', 'FilesystemMailSnapshotStore::preview'],
                'places' => ['2026/', '2026/12/', '2026/12/' . self::INTENT . '.eml', '2026/12/' . self::INTENT . '.eml.json'],
                'run'    => static fn (StorageObjectsCase $t): bool => self::MAIL === $t->mailStore()->read($t->intent()) && 'Original' === $t->mailStore()->preview($t->intent())['text'],
            ],
            'mail content delivered' => [
                'mail'   => true,
                'covers' => ['LockedMailSnapshotStore::locked', 'FilesystemMailSnapshotStore::read'],
                'places' => ['.snapshot.lock', '2026/', '2026/12/', '2026/12/' . self::INTENT . '.eml'],
                'run'    => static fn (StorageObjectsCase $t): bool => self::MAIL === $t->mailStore()->useForDelivery($t->intent(), static fn (string $bytes): string => $bytes),
            ],
            'mail content erased' => [
                'mail'   => true,
                'covers' => ['FilesystemMailSnapshotStore::deletePath', 'LockedMailSnapshotStore::locked'],
                'unread' => ['2026/12/' . self::INTENT . '.eml', '2026/12/' . self::INTENT . '.eml.json'],
                'places' => ['.snapshot.lock', '2026/', '2026/12/', '2026/12/' . self::INTENT . '.eml', '2026/12/' . self::INTENT . '.eml.json'],
                'run'    => static function (StorageObjectsCase $t): bool {
                    $t->mailStore()->delete($t->intent());

                    return !file_exists($t->mail('2026/12/' . self::INTENT . '.eml'));
                },
            ],
            'record lease' => [
                'mail'   => true,
                'covers' => ['SnapshotLease::path'],
                'places' => ['.snapshot.lock'],
                'run'    => static fn (StorageObjectsCase $t): bool => new SnapshotLease($t->mail(), 0)->within(static fn (): bool => true),
            ],
            'record mail' => [
                'mail'   => true,
                'covers' => ['CarriedMail::root'],
                'places' => ['2026/', '2026/12/', '2026/12/' . self::INTENT . '.eml'],
                'run'    => static function (StorageObjectsCase $t): bool {
                    $store = new CarriedMail($t->entities()->getConnection(), self::getContainer()->get(ForgetMailRecords::class), $t->mail());

                    return self::MAIL === PrivateFiles::read($store->root() . '/2026/12/' . self::INTENT . '.eml');
                },
            ],
            'record attachments' => [
                'covers' => ['CarriedEnquiries::root'],
                'places' => ['contact-attachments/', 'contact-attachments/' . self::ATTACHMENT],
                'run'    => static function (StorageObjectsCase $t): bool {
                    $store = new CarriedEnquiries($t->entities()->getConnection(), new FilesystemContactDeletionLedger($t->mail()), self::getContainer()->get(ReplayContactDeletions::class), $t->media('contact-attachments'));

                    return 'attachment' === PrivateFiles::read($store->root() . '/' . self::ATTACHMENT);
                },
            ],
            'record deletion log' => [
                'mail'   => true,
                'covers' => ['CarriedEnquiries::obstacles'],
                'places' => ['deletions.jsonl'],
                'run'    => static function (StorageObjectsCase $t): bool {
                    $store = new CarriedEnquiries($t->entities()->getConnection(), new FilesystemContactDeletionLedger($t->mail()), self::getContainer()->get(ReplayContactDeletions::class), $t->media('contact-attachments'));
                    PrivateFiles::inspectFile($store->logPath(), written: true, closed: true);

                    return [] === $store->obstacles() && '' === PrivateFiles::read($store->logPath());
                },
            ],
            'record erasure log' => [
                'mail'   => true,
                'covers' => ['CarriedStaff::logPath'],
                'places' => ['account-erasures.jsonl'],
                'run'    => static function (StorageObjectsCase $t): bool {
                    $container = self::getContainer();
                    $staff = new CarriedStaff($t->entities()->getConnection(), $container->get(ReplayAccountErasures::class), new FilesystemAccountErasureLedger($t->mail()), $container->get(ResetMailRecords::class), $t->mail());
                    PrivateFiles::inspectFile($staff->logPath(), written: true, closed: true);

                    return '' === PrivateFiles::read($staff->logPath());
                },
            ],
            'journal of contact deletions' => [
                'mail'   => true,
                'covers' => ['FilesystemContactDeletionLedger::append', 'FilesystemContactDeletionLedger::livePath', 'FilesystemContactDeletionLedger::syncDirectories'],
                'places' => ['.snapshot.lock', 'deletions.jsonl'],
                'run'    => static function (StorageObjectsCase $t): bool {
                    $ledger = new FilesystemContactDeletionLedger($t->mail(), static fn (): bool => true);
                    $ledger->markCommitted($ledger->beginDeletion(self::NEW, new \DateTimeImmutable()));

                    return \in_array(self::NEW, $ledger->entriesFrom($ledger->livePath()), true);
                },
            ],
            'journal of erasures' => [
                'mail'   => true,
                'covers' => ['FilesystemErasureLedger::append', 'FilesystemErasureLedger::livePath', 'FilesystemErasureLedger::syncDirectories'],
                'places' => ['.snapshot.lock', 'account-erasures.jsonl'],
                'run'    => static function (StorageObjectsCase $t): bool {
                    $ledger = new FilesystemErasureLedger($t->mail(), 'account-erasures.jsonl', 1);
                    $ledger->record(self::NEW, new \DateTimeImmutable());

                    return \in_array(self::NEW, $ledger->idsFrom($ledger->livePath()), true);
                },
            ],
            'read newsletter erasures and withdrawals' => [
                'mail'   => true,
                'covers' => ['FilesystemNewsletterErasureLedger::events'],
                'places' => ['newsletter-erasures.jsonl', FilesystemNewsletterErasureLedger::WITHDRAWALS],
                'given'  => static function (StorageObjectsCase $t): void {
                    $ledger = new FilesystemNewsletterErasureLedger($t->mail(), 1);
                    $ledger->seed();
                    $ledger->record(self::NEW, new \DateTimeImmutable());
                },
                'run' => static function (StorageObjectsCase $t): bool {
                    $ledger = new FilesystemNewsletterErasureLedger($t->mail(), 1);

                    return [self::NEW] === $ledger->idsFrom($ledger->livePath());
                },
            ],
            'record a newsletter withdrawal' => [
                'mail'   => true,
                'covers' => ['FilesystemNewsletterErasureLedger::withdraw'],
                'places' => ['.withdrawals.lock', 'newsletter-erasures.jsonl', FilesystemNewsletterErasureLedger::WITHDRAWALS],
                'given'  => static function (StorageObjectsCase $t): void {
                    new FilesystemNewsletterErasureLedger($t->mail(), 1)->seed();
                },
                'run' => static function (StorageObjectsCase $t): bool {
                    $ledger = new FilesystemNewsletterErasureLedger($t->mail(), 1);
                    $ledger->withdraw(new ConsentRecord(self::NEW, self::ID, ConsentRecord::PURPOSE_NEWSLETTER, ConsentRecord::WITHDRAWN, 'v1', 'en', ConsentRecord::SOURCE_FORM, new \DateTimeImmutable()));

                    return 1 === iterator_count($ledger->withdrawalsFrom($ledger->livePath()));
                },
            ],
            // A request looks also at the lock of a backup, to know how long it waits.
            'write lock of a request' => [
                'covers' => ['MediaWriteLock::check', 'MediaWriteLock::lock'],
                'places' => ['private/', 'private/work/', 'public/', 'protected/', 'sf.media-write', 'sf.media-backup'],
                'unread' => ['private/', 'private/work/', 'public/', 'protected/', 'sf.media-backup'],
                'run'    => static fn (StorageObjectsCase $t): bool => 'written' === new MediaWriteLock($t->media(), request: true)->run(static fn (): string => 'written'),
            ],
            'backup lock of the media storage' => [
                'covers' => [],
                'places' => ['sf.media-write', 'sf.media-backup'],
                'run'    => static fn (StorageObjectsCase $t): bool => 'locked' === $t->script('media-lock.php', \dirname(__DIR__, 3), $t->media()),
                // The script resolves the root itself, as the application does: a release layout reaches it through a link.
                'quiet' => ['../' => [PlantedObject::LinkToFolder], 'media/' => [PlantedObject::LinkToFolder]],
            ],
            'backup lock of the mail storage' => [
                'mail'   => true,
                'covers' => [],
                'places' => ['.snapshot.lock'],
                'run'    => static fn (StorageObjectsCase $t): bool => 'locked' === $t->script('mail-lock.php', $t->mail()),
                'quiet'  => ['../' => [PlantedObject::LinkToFolder], 'mail/' => [PlantedObject::LinkToFolder]],
            ],
            'export of the deletion journal' => [
                'mail'   => true,
                'covers' => [],
                'places' => ['.snapshot.lock', 'deletions.jsonl'],
                'run'    => static fn (StorageObjectsCase $t): bool => hash('sha256', '') === $t->script('mail-lock.php', $t->mail(), '--export-deletions', self::fixture()['base'] . '/live/export'),
            ],
        ];
    }

    /** @return list<string> */
    private function scripts(): array
    {
        $scripts = [];
        $files = glob(\dirname(__DIR__, 3) . '/bin/*.php');
        self::assertIsArray($files);

        foreach ($files as $file) {
            if (1 === preg_match('/MediaWriteLock|snapshot\.lock/', (string) file_get_contents($file))) {
                $scripts[] = 'bin/' . basename($file);
            }
        }

        return $scripts;
    }
}
