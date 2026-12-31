<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Fixtures\DemoBackup;
use App\Core\Fixtures\FixtureSafety;
use App\Core\Fixtures\QaVolumeAdmission;
use App\Core\Fixtures\QaVolumeLoader;
use App\Core\Fixtures\QaVolumePlan;
use App\Core\Fixtures\QaVolumeProgress;
use App\Core\Fixtures\QaVolumeReadProgress;
use App\Core\Mail\Domain\MailSuppression;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Newsletter\Infrastructure\Persistence\DefaultNewsletterListSeeder;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\FixedClock;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\Key;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;

final class QaVolumeProgressTest extends KernelTestCase
{
    private ?LockFactory $locks = null;
    private string $project = '';
    private int $backups = 0;
    private bool $backupFails = false;
    private bool $mediaFails = true;
    private int $receiptsBefore = 0;

    protected function setUp(): void
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(DefaultNewsletterListSeeder::class)->seed();
        $this->receiptsBefore = $this->entities()->getRepository(FixtureLoad::class)->count([]);
        $this->project = \dirname(__DIR__, 3) . '/var/qa-progress-' . bin2hex(random_bytes(8));
        mkdir($this->project . '/var/data/backups', 0o700, true);
        file_put_contents($this->project . '/var/data/backups/verified', 'test-only-verified-paired-backup');
        chmod($this->project . '/var/data/backups/verified', 0o600);
    }

    protected function tearDown(): void
    {
        if ('' === $this->project) {
            parent::tearDown();

            return;
        }

        foreach (['temporary', 'original', 'var/data/backups/verified'] as $file) {
            if (is_file($this->project . '/' . $file)) {
                unlink($this->project . '/' . $file);
            }
        }

        foreach (['/var/data/backups', '/var/data', '/var', ''] as $directory) {
            rmdir($this->project . $directory);
        }
        parent::tearDown();
    }

    #[DataProvider('collisions')]
    public function testForeignIdOrNaturalKeyRefusesBeforeBackupOrMutation(bool $sameId): void
    {
        $plan = new QaVolumePlan(new FixedClock()->now());
        $id = $plan->uuid('suppression', $sameId ? '1' : 'foreign');
        $foreign = new MailSuppression($id, 'qa-volume-v1-suppression-1@example.invalid', 'manual', '5.1.1', $plan->anchor);
        $this->entities()->persist($foreign);
        $this->entities()->flush();
        $steps = $this->steps();
        $steps[QaVolumeLoader::STEPS[0]] = ['write' => $steps[QaVolumeLoader::STEPS[0]]['write'], 'check' => function (QaVolumePlan $plan, QaVolumeReadProgress $progress): void {
            self::assertSame('planned', $progress->state('suppression:1'));
            $repository = $this->entities()->getRepository(MailSuppression::class);

            if (null !== $repository->find($plan->uuid('suppression', '1')) || null !== $repository->findOneBy(['address' => 'qa-volume-v1-suppression-1@example.invalid'])) {
                throw new \DomainException('Foreign identity or address.');
            }
        }];
        $this->refuses(fn (): bool => $this->loader()->load('dev', true, $steps));
        self::assertSame(0, $this->backups);
        self::assertSame($this->receiptsBefore, $this->entities()->getRepository(FixtureLoad::class)->count([]));
        self::assertTrue($foreign->isActive());
    }

    /** @return iterable<array{bool}> */
    public static function collisions(): iterable
    {
        yield [true];

        yield [false];
    }

    public function testRecoveryRetainsAnchorOwnedWorkAndOperatorChangesWithoutRefilling(): void
    {
        $steps = $this->steps();
        $calls = 0;
        $anchors = [];
        $plan = new QaVolumePlan(new FixedClock()->now());
        $folder = new MediaFolder($plan->uuid('folder', '1'), null, 'QA folder', $plan->anchor);
        $deleted = new MediaFolder($plan->uuid('folder', '2'), null, 'QA deleted', $plan->anchor);
        $suppression = new MailSuppression($plan->uuid('suppression', '1'), 'qa-owned@example.invalid', 'manual', '5.1.1', $plan->anchor);
        $steps[QaVolumeLoader::STEPS[0]] = ['check' => $steps[QaVolumeLoader::STEPS[0]]['check'], 'write' => function (QaVolumePlan $plan, QaVolumeProgress $progress) use (&$calls, $folder, $deleted, $suppression): void {
            ++$calls;
            $progress->database('batch:A', function () use ($folder, $deleted, $suppression): void {
                foreach ([$folder, $deleted, $suppression] as $entity) {
                    $this->entities()->persist($entity);
                }
            });
        }];
        $steps[QaVolumeLoader::STEPS[2]] = ['check' => $steps[QaVolumeLoader::STEPS[2]]['check'], 'write' => function (QaVolumePlan $plan, QaVolumeProgress $progress) use (&$anchors): void {
            $anchors[] = $plan->anchor;
            $progress->filesystem('asset:B', function (): void {
                // The reservation must already be visible through the database, before filesystem mutation.
                self::assertSame('in-progress', $this->progress()->state('asset:B'));
                file_put_contents($this->project . '/temporary', 'partial');
                file_put_contents($this->project . '/original', 'recoverable original');

                if ($this->mediaFails) {
                    throw new \DomainException('Injected media failure.');
                }
            }, function (): void { unlink($this->project . '/temporary'); });
        }];
        $this->refuses(fn (): bool => $this->loader()->load('dev', true, $steps));
        self::assertFalse($this->progress()->completed());
        self::assertSame('complete', $this->progress()->state('batch:A'));
        self::assertSame('in-progress', $this->progress()->state('asset:B'));
        self::assertFileDoesNotExist($this->project . '/temporary');
        self::assertSame('recoverable original', file_get_contents($this->project . '/original'));
        $folder->rename('Operator edit');
        $suppression->lift($plan->anchor, 'operator');
        $this->entities()->remove($deleted);
        $this->entities()->flush();
        $this->backupFails = true;
        $this->refuses(fn (): bool => $this->loader('2032-06-01')->load('dev', true, $steps));
        self::assertSame(1, $calls);
        self::assertCount(1, $anchors);
        self::assertGreaterThan(0, $this->backups);
        $this->backupFails = false;
        $this->mediaFails = false;
        // A recovery collision must not adopt foreign work or advance any remaining step.
        $steps[QaVolumeLoader::STEPS[2]] = ['write' => $steps[QaVolumeLoader::STEPS[2]]['write'], 'check' => static function (): never { throw new \DomainException('Foreign recovery row.'); }];
        $before = $this->backups;
        $this->refuses(fn (): bool => $this->loader()->load('dev', true, $steps));
        self::assertSame($before, $this->backups);
        self::assertFalse($this->progress()->completed());
        $steps[QaVolumeLoader::STEPS[2]] = ['write' => $steps[QaVolumeLoader::STEPS[2]]['write'], 'check' => static function (): void {}];
        self::assertTrue($this->loader('2032-06-01')->load('dev', true, $steps));
        self::assertEquals([$plan->anchor, $plan->anchor], $anchors);
        self::assertSame(1, $calls);
        self::assertSame('complete', $this->progress()->state('asset:B'));
        self::assertTrue($this->progress()->completed());
        $before = $this->backups;
        self::assertFalse($this->loader('2033-01-01')->load('dev', true, $steps));
        self::assertSame($before, $this->backups);
        $this->entities()->clear();
        self::assertNull($this->entities()->find(MediaFolder::class, $deleted->id));
        self::assertSame('Operator edit', $this->entities()->find(MediaFolder::class, $folder->id)?->name);
        self::assertFalse($this->entities()->find(MailSuppression::class, $suppression->id)?->isActive());
    }

    public function testFailedDatabaseBatchRollsBackRecordsAndCompletionAndReleasesLock(): void
    {
        $steps = $this->steps();
        $steps[QaVolumeLoader::STEPS[0]] = ['check' => $steps[QaVolumeLoader::STEPS[0]]['check'], 'write' => function (QaVolumePlan $plan, QaVolumeProgress $progress): void {
            $progress->database('batch:A', function () use ($plan): never {
                $this->entities()->persist(new MediaFolder($plan->uuid('folder', '1'), null, 'Rolled back', $plan->anchor));
                $this->entities()->flush();

                throw new \DomainException('Injected database failure.');
            });
        }];
        $this->refuses(fn (): bool => $this->loader()->load('dev', true, $steps));
        self::assertNull($this->entities()->find(MediaFolder::class, new QaVolumePlan(new FixedClock('2031-03-04 10:00:00')->now())->uuid('folder', '1')));
        self::assertSame('planned', $this->progress()->state('batch:A'));
        self::assertFalse($this->progress()->completed());
        $handle = $this->locks()->createLock(QaVolumeLoader::LOCK);
        self::assertTrue($handle->acquire());
        $handle->release();
    }

    public function testCompetingHandleAndMissingAdoptersRefuseBeforeInspection(): void
    {
        $steps = $this->steps();
        $steps[QaVolumeLoader::STEPS[0]] = ['write' => $steps[QaVolumeLoader::STEPS[0]]['write'], 'check' => static function (): never { self::fail('Contender reached preflight.'); }];
        $handle = $this->locks()->createLock(QaVolumeLoader::LOCK);
        self::assertTrue($handle->acquire());

        try {
            foreach ([$steps, [], array_slice($steps, 0, 1)] as $adopters) {
                $this->refuses(fn (): bool => $this->loader()->load('dev', true, $adopters));
            }
            self::assertSame(0, $this->backups);
            self::assertSame($this->receiptsBefore, $this->entities()->getRepository(FixtureLoad::class)->count([]));
        } finally {
            $handle->release();
        }
    }

    #[DataProvider('enclosingTransactions')]
    public function testEnclosingTransactionRefusesBeforeAdmission(bool $managed): void
    {
        $steps = $this->steps();
        $steps[QaVolumeLoader::STEPS[0]] = ['check' => static function (): never { self::fail('Nested import reached preflight.'); }, 'write' => static function (): never { self::fail('Nested import reached writes.'); }];
        $work = function () use ($steps): void {
            $this->refuses(fn (): bool => $this->loader()->load('dev', true, $steps));
            self::assertSame(0, $this->backups);
            self::assertSame($this->receiptsBefore, $this->entities()->getRepository(FixtureLoad::class)->count([]));
            self::assertFalse($this->progress()->completed());
        };

        if ($managed) {
            self::getContainer()->get(Transaction::class)->runWriting($work);
        } else {
            $connection = $this->entities()->getConnection();
            $connection->beginTransaction();

            try {
                $work();
            } finally {
                $connection->rollBack();
            }
        }
    }

    /** @return iterable<array{bool}> */
    public static function enclosingTransactions(): iterable
    {
        yield [true];

        yield [false];
    }

    public function testFilesystemInsideDatabaseRefusesBeforeReservationOrCallbacks(): void
    {
        $steps = $this->steps();
        $steps[QaVolumeLoader::STEPS[0]] = ['check' => $steps[QaVolumeLoader::STEPS[0]]['check'], 'write' => static function (QaVolumePlan $plan, QaVolumeProgress $progress): void {
            $progress->database('outer', static function () use ($progress): void {
                $progress->filesystem('nested', static function (): never { self::fail('Nested filesystem write ran.'); }, static function (): never { self::fail('Nested filesystem cleanup ran.'); });
            });
        }];
        $this->refuses(fn (): bool => $this->loader()->load('dev', true, $steps));
        self::assertSame('planned', $this->progress()->state('nested'));
        self::assertSame('planned', $this->progress()->state('outer'));
        self::assertFalse($this->progress()->completed());
    }

    public function testExpiringSharedLeaseRefusesBeforeBlockingCallbacks(): void
    {
        // Real Symfony handles with a virtual shared-store clock: expiry and takeover need no sleeps.
        $store = new class() extends InMemoryStore {
            public float $now = 0;
            private float $until = 0;
            private ?Key $owner = null;

            public function save(Key $key): void
            {
                $this->expire();
                parent::save($key);
                $this->owner = $key;
                $this->putOffExpiration($key, 900);
            }

            public function putOffExpiration(Key $key, float $ttl): void
            {
                $key->reduceLifetime($ttl);
                $this->until = $this->now + $ttl;
            }

            public function exists(Key $key): bool
            {
                $this->expire();

                return parent::exists($key);
            }

            private function expire(): void
            {
                if ($this->owner instanceof Key && $this->now >= $this->until) {
                    parent::delete($this->owner);
                    $this->owner = null;
                }
            }
        };
        $this->locks = new LockFactory($store);
        $first = $this->locks()->createLock(QaVolumeLoader::LOCK, 900);
        $second = $this->locks()->createLock(QaVolumeLoader::LOCK, 900);
        self::assertTrue($first->acquire());
        self::assertFalse($second->acquire());
        $store->now = 901;
        self::assertTrue($second->acquire());
        self::assertFalse($first->isAcquired());
        $first->release();
        self::assertTrue($second->isAcquired());
        $second->release();

        $steps = array_fill_keys(QaVolumeLoader::STEPS, ['check' => static function (): never { self::fail('Expiring lease reached preflight.'); }, 'write' => static function (): never { self::fail('Expiring lease reached writes.'); }]);
        $this->refuses(fn (): bool => $this->loader()->load('dev', true, $steps));
        self::assertSame(0, $this->backups);
        self::assertSame($this->receiptsBefore, $this->entities()->getRepository(FixtureLoad::class)->count([]));
        self::assertFalse($this->progress()->completed());
        self::assertTrue($second->acquire());
        $second->release();
    }

    /** @param list<string> $ids */
    #[DataProvider('corruptReceipts')]
    public function testMalformedOrDuplicateAnchorsRefuse(array $ids): void
    {
        foreach ($ids as $id) {
            self::assertLessThanOrEqual(64, \strlen($id));
            $this->entities()->persist(new FixtureLoad($id));
        }
        $this->entities()->flush();
        $this->refuses(fn (): bool => $this->loader()->load('dev', true, $this->steps()));
        self::assertSame(0, $this->backups);
        self::assertFalse($this->progress()->completed());
    }

    /** @return iterable<array{list<string>}> */
    public static function corruptReceipts(): iterable
    {
        yield [['qa-volume-v1:a:20310230T100000.000000Z']];

        yield [['qa-volume-v1:a:20310304T100000.000000Z', 'qa-volume-v1:a:20310305T100000.000000Z']];

        yield [['qa-volume-v1:d:' . str_repeat('a', 43)]];

        yield [['qa-volume-v1:a:20310304T100000.000000Z', 'qa-volume-v1:unknown']];
    }

    #[DataProvider('existingReceipts')]
    public function testAdmissionAndReadOnlyPreflightPrecedeAnyWrite(bool $existingReceipt): void
    {
        if ($existingReceipt) {
            $this->entities()->persist(new FixtureLoad('previous-demo'));
            $this->entities()->flush();
        }
        $receiptsBefore = $this->entities()->getRepository(FixtureLoad::class)->count([]);
        $steps = array_fill_keys(QaVolumeLoader::STEPS, ['check' => static function (): never { self::fail('Unadmitted target reached preflight.'); }, 'write' => static function (): never { self::fail('Unadmitted target reached writes.'); }]);

        foreach ([['', 'dev'], ['stage', 'dev'], ['dev', 'local']] as [$declared, $target]) {
            $this->refuses(fn (): bool => $this->loader(declared: $declared)->load($target, true, $steps));
            self::assertSame($receiptsBefore, $this->entities()->getRepository(FixtureLoad::class)->count([]));
            self::assertSame(0, $this->backups);
        }
        $steps = $this->steps();
        $steps[QaVolumeLoader::STEPS[0]] = [
            'check' => static function (QaVolumePlan $plan, QaVolumeReadProgress $progress): void {
                self::assertNotInstanceOf(QaVolumeProgress::class, $progress);
                self::assertFalse(method_exists($progress, 'start'));
            },
            'write' => $steps[QaVolumeLoader::STEPS[0]]['write'],
        ];
        self::assertTrue($this->loader()->load('dev', true, $steps));
        self::assertSame(1, $this->backups);
    }

    /** @return iterable<string, array{bool}> */
    public static function existingReceipts(): iterable
    {
        yield 'empty target' => [false];

        yield 'previous fixture receipt' => [true];
    }

    public function testItemApisRejectStepReceiptNamespaceBeforeWriting(): void
    {
        $progress = $this->progress();

        $write = static function (): never { self::fail('Reserved identity reached writes.'); };
        $cleanup = static function (): never { self::fail('Reserved identity reached cleanup.'); };

        foreach ([
            static fn () => $progress->database('step:contacts-newsletter', $write),
            static fn () => $progress->filesystem('step:contacts-newsletter', $write, $cleanup),
        ] as $attempt) {
            try {
                $attempt();
                self::fail('Reserved identity accepted.');
            } catch (\InvalidArgumentException) {
                self::assertSame('planned', $progress->state('step:contacts-newsletter'));
            }
        }
        self::assertSame($this->receiptsBefore, $this->entities()->getRepository(FixtureLoad::class)->count([]));
    }

    private function entities(): EntityManagerInterface
    {
        return self::getContainer()->get(EntityManagerInterface::class);
    }

    private function locks(): LockFactory
    {
        return $this->locks ??= new LockFactory(new InMemoryStore());
    }

    private function backup(): DemoBackup
    {
        $backup = self::createStub(DemoBackup::class);
        $backup->method('create')->willReturnCallback(function (): string {
            ++$this->backups;

            if ($this->backupFails) {
                throw new \RuntimeException('Test backup failure.');
            }

            return $this->project . '/var/data/backups/verified';
        });

        return $backup;
    }

    private function loader(string $date = '2031-03-04 10:00:00', string $declared = 'dev'): QaVolumeLoader
    {
        $admission = new QaVolumeAdmission(new FixtureSafety($this->entities(), 'prod'), $this->entities(), $this->backup(), $declared, $this->project);

        return new QaVolumeLoader($admission, $this->entities(), self::getContainer()->get(Transaction::class), new FixedClock($date), $this->locks());
    }

    private function progress(): QaVolumeProgress
    {
        return new QaVolumeProgress($this->entities(), self::getContainer()->get(Transaction::class), static function (): void {});
    }

    /** @return array<string, array{check: callable(QaVolumePlan, QaVolumeReadProgress): void, write: callable(QaVolumePlan, QaVolumeProgress): void}> */
    private function steps(): array
    {
        return array_fill_keys(QaVolumeLoader::STEPS, ['check' => static function (): void {}, 'write' => static function (): void {}]);
    }

    private function refuses(callable $work): void
    {
        try {
            $work();
            self::fail('Unsafe import must refuse.');
        } catch (\DomainException $error) {
            self::assertNotSame('', $error->getMessage());
        }
    }
}
