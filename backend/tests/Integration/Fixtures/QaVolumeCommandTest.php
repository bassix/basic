<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Blog\Application\TaxonomyRoots;
use App\Core\Fixtures\DemoBackup;
use App\Core\Fixtures\FixtureSafety;
use App\Core\Fixtures\FixtureStatistics;
use App\Core\Fixtures\QaVolumeActivity;
use App\Core\Fixtures\QaVolumeAdmission;
use App\Core\Fixtures\QaVolumeCampaigns;
use App\Core\Fixtures\QaVolumeCommand;
use App\Core\Fixtures\QaVolumeLoader;
use App\Core\Fixtures\QaVolumeMedia;
use App\Core\Fixtures\QaVolumePages;
use App\Core\Fixtures\QaVolumePlan;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailEvent;
use App\Core\Mail\Domain\MailSuppression;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Shared\Domain\TreeRoot;
use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Domain\NavigationEntry;
use App\Tests\Support\CustomerNumberRegister;
use App\Tests\Support\FixedClock;
use App\Tests\Support\RecordingDemoBackup;
use App\Tests\Support\TableSnapshot;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Output\BufferedOutput;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;
use Symfony\Component\Uid\Uuid;

final class QaVolumeCommandTest extends KernelTestCase
{
    #[DataProvider('targets')]
    public function testTargetRuntimeAndForceAreIndependent(string $declaration, string $target, string $runtime, bool $force): void
    {
        $entities = self::createStub(EntityManagerInterface::class);
        $backup = new RecordingDemoBackup();
        $admission = new QaVolumeAdmission(new FixtureSafety($entities, $runtime), $entities, $backup, $declaration, __DIR__);
        $output = new BufferedOutput();
        self::assertSame(1, $this->command($admission, $entities)($output, target: $target, force: $force));
        $reason = !\in_array($declaration, ['local', 'dev'], true) ? 'instance must declare QA_FIXTURES_TARGET=local or dev.'
            : (!\in_array($target, ['local', 'dev'], true) ? 'select --target=local or dev.'
                : ($target !== $declaration ? 'selected target does not match the instance declaration.' : null));
        self::assertSame(null === $reason ? ($force ? "QA volume refused: initialize site settings and the default newsletter list with app:seed first.\n" : "QA volume refused: confirmation and all profile adopters required.\n") : 'QA volume refused: ' . $reason . "\n", $output->fetch());

        if (null !== $reason) {
            self::assertSame(1, $this->command($admission, $entities)($output, dryRun: true, target: $target, force: $force));
            self::assertSame('QA volume refused: ' . $reason . "\n", $output->fetch());

            try {
                $admission->write($target, $force, static function (): never {
                    self::fail('Invalid target reached writer.');
                });
                self::fail('Invalid target must refuse.');
            } catch (\DomainException $error) {
                self::assertSame('QA volume refused: ' . $reason, $error->getMessage());
            }
        }
        self::assertSame(0, $backup->calls);
    }

    /** @return iterable<array{string, string, string, bool}> */
    public static function targets(): iterable
    {
        foreach (['', 'local', 'dev', 'Stage', 'production', 'unknown', 'DEV', 'dev '] as $declaration) {
            foreach (['', 'local', 'dev', 'Stage', 'production', 'unknown', "dev\n"] as $target) {
                foreach (['test', 'prod'] as $runtime) {
                    foreach ([false, true] as $force) {
                        yield [$declaration, $target, $runtime, $force];
                    }
                }
            }
        }
    }

    public function testRegisteredCommandDefaultsToRefusalAndDoesNotOptIn(): void
    {
        $kernel = self::bootKernel();
        $tester = new CommandTester(new Application($kernel)->find('app:fixtures:qa-volume'));
        self::assertSame(1, $tester->execute(['--dry-run' => true], ['interactive' => false]));
        self::assertStringStartsWith('QA volume refused:', $tester->getDisplay());
    }

    // The snapshot covers shared storage: parallel workers can create and remove media during the assertion.
    #[Group('serial')]
    public function testPreviewReportsEveryVolumeAndLeavesDatabaseFilesystemAndQueueUnchanged(): void
    {
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        // Serial tests leave mail events and retired customer numbers. Arrange an empty target inside this rollback.
        CustomerNumberRegister::forgetRetired($entities->getConnection());
        $entities->createQuery('DELETE FROM ' . MailEvent::class)->execute();
        $backup = new RecordingDemoBackup();
        $admission = $this->admission($backup);
        self::assertFalse($admission->preview('dev')['backupRequired']);
        $db = $entities->getConnection();
        $labels = self::getContainer()->get(NavigationRoots::class)->require('nav:main')->labels;
        $db->update('tree_root', ['labels' => array_reverse($labels, true)], ['tree_key' => 'nav:main'], ['labels' => 'json', 'tree_key' => 'string']);
        self::assertFalse($admission->preview('dev')['backupRequired'], 'Label key order alone must not require a backup.');
        $snapshot = TableSnapshot::database($db);
        $files = $this->files();
        $output = new BufferedOutput();
        $command = $this->command($admission);
        self::assertSame(0, $command($output, dryRun: true, target: 'dev'));
        $display = $output->fetch();

        foreach (new QaVolumePlan(new FixedClock()->now())->inventories() as $kind => $rows) {
            self::assertStringContainsString($kind . ': ' . \count($rows) . "\n", $display);
        }
        self::assertStringContainsString('no backup required', $display);
        self::assertStringContainsString('status lifted: 5', $display);
        self::assertStringContainsString('status confirmed: 240', $display);
        self::assertStringContainsString('occasion contact-confirmation: 120', $display);
        self::assertStringContainsString("folder broad: 110\n  folder nested: 40\n  folder empty: 0", $display);
        self::assertStringContainsString('campaign A accepted without report/failed/bounced/delayed: 180/30/20/10', $display);
        self::assertStringContainsString('campaign B accepted without report/failed/bounced/delayed: 169/55/1/15', $display);
        self::assertStringContainsString('campaign C accepted without report/failed/bounced/delayed: 19/210/1/10', $display);
        self::assertSame(1, $command($output, target: 'dev', force: true));
        self::assertStringContainsString('initialize site settings', $output->fetch());
        $written = false;
        $admission->write('dev', true, static function () use (&$written): void {
            $written = true;
        });
        self::assertTrue($written);

        self::assertSame($snapshot, TableSnapshot::database($db));
        self::assertSame($files, $this->files());
        self::assertSame(0, $backup->calls);
    }

    #[DataProvider('businessAreas')]
    public function testStandaloneBusinessDataRequiresBackupAndFailureNeverReachesWriter(string $area): void
    {
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $entities->persist(new FixtureLoad('test-only-unrelated'));
        $entities->persist(new TreeRoot('nav:unrelated-test', 'site.navigation', 'navigation', ['en' => 'Unrelated test root']));
        $entities->persist(new NavigationEntry(Uuid::v7()->toRfc4122(), ['en' => 'Unrelated test entry'], 'group', ''));
        $entities->flush();
        $safety = self::getContainer()->get(FixtureSafety::class);
        $before = $this->admission(new RecordingDemoBackup())->preview('dev');
        $beforeSafety = $safety->inspect();
        $this->businessData($area);
        $backup = new RecordingDemoBackup();
        $backup->fail = true;
        $admission = $this->admission($backup);
        $state = $admission->preview('dev');
        self::assertTrue($state['backupRequired']);

        $expected = $before['counts'];
        $table = match ($area) {
            'mail'         => 'mail_suppression',
            'mail event'   => 'mail_event',
            'mail account' => 'mail_account',
            'newsletter'   => 'newsletter_list',
            'folder'       => 'media_folder',
            'navigation'   => 'navigation_entry',
            default        => 'tree_root',
        };
        ++$expected[$table];

        if (\in_array($area, ['mail', 'mail event', 'mail account', 'newsletter'], true)) {
            ++$beforeSafety['counts'][$table];
        }
        self::assertSame($beforeSafety, $safety->inspect());
        self::assertSame($expected, $state['counts']);
        $output = new BufferedOutput();
        self::assertSame(0, $this->command($admission)($output, dryRun: true, target: 'dev', force: true));
        self::assertStringContainsString('verified private paired database/media backup required', $output->fetch());
        self::assertSame(0, $backup->calls);

        try {
            $admission->write('dev', true, static function (): never {
                self::fail('Writer must not run after backup failure.');
            });
            self::fail('Backup failure must refuse the write.');
        } catch (\DomainException $error) {
            self::assertSame('QA volume refused: verified private database/media backup required; backup failed.', $error->getMessage());
        }
        self::assertSame(1, $backup->calls);
        $backup->fail = false;

        try {
            $admission->write('dev', true, static function (): never {
                self::fail('Missing private archive reached writer.');
            });
            self::fail('Invalid backup result must refuse.');
        } catch (\DomainException $error) {
            self::assertStringNotContainsString('test-only', $error->getMessage());
        }
    }

    /** @return iterable<array{string}> */
    public static function businessAreas(): iterable
    {
        foreach (['mail', 'mail event', 'mail account', 'newsletter', 'folder', 'navigation', 'root', 'renamed nav:main', 'renamed nav:footer', 'renamed blog:categories'] as $area) {
            yield [$area];
        }
    }

    public function testRefusalReportsResumeOnlyAfterAnchorExists(): void
    {
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $command = $this->command($this->admission(new RecordingDemoBackup()));
        $output = new BufferedOutput();
        self::assertSame(1, $command($output, target: 'dev', force: true));
        $refusal = $output->fetch();
        self::assertStringStartsWith('QA volume refused:', $refusal);
        self::assertStringNotContainsString('Rerun the same target', $refusal);
        $entities->persist(new FixtureLoad(QaVolumePlan::OWNER . ':a:' . new FixedClock()->now()->format('Ymd\THis.u\Z')));
        $entities->flush();
        self::assertSame(1, $command($output, target: 'dev', force: true));
        self::assertSame($refusal . "Partial owned work may remain. Rerun the same target to resume.\n", $output->fetch());
    }

    public function testGuardRequiresConfirmationAndPrivateBackupBeforeWriter(): void
    {
        $this->businessData('mail');
        $project = \dirname(__DIR__, 3) . '/var/qa-admission-' . bin2hex(random_bytes(8));
        $directory = $project . '/var/data/backups';
        mkdir($directory, 0o700, true);
        $path = $directory . '/test-only-private-path-canary.tar.gz';
        file_put_contents($path, 'test-only-verified-backup-double');
        chmod($path, 0o600);
        $events = [];
        $backup = self::createStub(DemoBackup::class);
        $backup->method('create')->willReturnCallback(static function () use (&$events, $path): string {
            $events[] = 'backup';

            return $path;
        });
        $admission = $this->admission($backup, $project);
        $writer = static function () use (&$events): void {
            $events[] = 'write';
        };

        try {
            try {
                $admission->write('dev', false, $writer);
                self::fail('Unconfirmed writes must refuse.');
            } catch (\DomainException) {
                self::assertSame([], $events);
            }
            $admission->write('dev', true, $writer);
            self::assertSame(['backup', 'write'], $events);

            foreach (['public file', 'public directory', 'empty', 'missing'] as $invalid) {
                $events = [];
                chmod($path, 'public file' === $invalid ? 0o644 : 0o600);
                chmod($directory, 'public directory' === $invalid ? 0o755 : 0o700);

                if ('empty' === $invalid) {
                    file_put_contents($path, '');
                }

                if ('missing' === $invalid) {
                    unlink($path);
                }

                try {
                    $admission->write('dev', true, $writer);
                    self::fail('Invalid private backup must refuse.');
                } catch (\DomainException $error) {
                    self::assertStringNotContainsString('canary', $error->getMessage());
                    self::assertSame(['backup'], $events);
                }
            }
        } finally {
            if (is_file($path)) {
                unlink($path);
            }

            foreach ([$directory, $project . '/var/data', $project . '/var', $project] as $dir) {
                rmdir($dir);
            }
        }
    }

    private function command(QaVolumeAdmission $admission, ?EntityManagerInterface $entities = null): QaVolumeCommand
    {
        $c = self::getContainer();
        $entities ??= $c->get(EntityManagerInterface::class);
        $loader = new QaVolumeLoader($admission, $entities, $c->get(Transaction::class), new FixedClock(), new LockFactory(new InMemoryStore()));

        return new QaVolumeCommand($admission, new FixedClock(), $loader, new QaVolumeActivity($entities), $c->get(QaVolumeCampaigns::class), $c->get(QaVolumeMedia::class), $c->get(QaVolumePages::class), $c->get(EntityManagerInterface::class), $c->get(FixtureStatistics::class));
    }

    private function admission(DemoBackup $backup, ?string $project = null): QaVolumeAdmission
    {
        $entities = self::getContainer()->get(EntityManagerInterface::class);

        return new QaVolumeAdmission(new FixtureSafety($entities, 'prod'), $entities, $backup, 'dev', $project ?? \dirname(__DIR__, 3));
    }

    private function businessData(string $area): void
    {
        $entities = self::getContainer()->get(EntityManagerInterface::class);

        if (str_starts_with($area, 'renamed ')) {
            $key = substr($area, 8);
            $catalog = 'blog:categories' === $key
                ? self::getContainer()->get(TaxonomyRoots::class)
                : self::getContainer()->get(NavigationRoots::class);
            $labels = $catalog->require($key)->labels;
            $labels['en'] = 'Test only renamed root';
            $catalog->save($key, ['revision' => $catalog->catalog()['revision'], 'labels' => $labels]);

            return;
        }
        $id = Uuid::v7()->toRfc4122();
        $now = new FixedClock()->now();
        $config = ['host' => 'mail.example.invalid', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'password' => null];
        $entity = match ($area) {
            'mail'         => new MailSuppression($id, 'test-only-private-address@example.invalid', 'manual', '5.1.1', $now),
            'mail event'   => new MailEvent($id, Uuid::v7()->toRfc4122(), 'sending', 'queued', $now),
            'mail account' => MailAccount::create('Test only', 'Test only', $config, $config, $now, 'test'),
            'newsletter'   => new NewsletterList($id, 'test-only', ['en' => 'Test only'], false, $now),
            'folder'       => new MediaFolder($id, null, 'Test only', $now),
            'root'         => new TreeRoot('nav:test-only', 'site.navigation', 'navigation', ['en' => 'Test only']),
            default        => new NavigationEntry($id, ['en' => 'Test only'], 'group', ''),
        };
        $entities->persist($entity);
        $entities->flush();
    }

    /** @return array<string, string> */
    private function files(): array
    {
        $files = [];

        foreach (['data/backups', 'media', 'mail', 'lock'] as $area) {
            $root = \dirname(__DIR__, 3) . '/var/' . $area;
            $files[$root] = is_dir($root) ? 'directory' : 'absent';

            if (!is_dir($root)) {
                continue;
            }

            foreach (new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($root, \FilesystemIterator::SKIP_DOTS), \RecursiveIteratorIterator::SELF_FIRST) as $file) {
                $files[$file->getPathname()] = $file->isDir() ? 'directory' : (string) hash_file('sha256', $file->getPathname());
            }
        }
        ksort($files);

        return $files;
    }
}
