<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use App\Core\Media\Application\ReleaseInventory;
use App\Core\Media\Presentation\Console\ReleaseInventoryCommand;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Tests\Support\FixedClock;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Process\ExecutableFinder;
use Symfony\Component\Process\Process;

#[Group('critical')]
final class ReleaseInventoryCommandTest extends TestCase
{
    private string $folder;

    protected function setUp(): void
    {
        $this->folder = __DIR__ . '/../../../inventory-' . bin2hex(random_bytes(6));
        mkdir($this->folder . '/media', 0700, true);
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->folder);
    }

    public function testBadPathsStopBeforeTheScan(): void
    {
        $inventory = $this->createMock(ReleaseInventory::class);
        $inventory->expects(self::never())->method('report');
        $command = $this->command($inventory);
        file_put_contents($this->folder . '/existing', 'keep');
        symlink('existing', $this->folder . '/link');

        mkdir($this->folder . '/shared/operator', 0700, true);
        chmod($this->folder . '/shared', 0777);

        foreach (['shared/operator/report' => 'unsafe folder', 'missing/<info>file' => 'no such folder', 'existing' => 'already exists', 'missing/' => 'expected a filename', 'link' => 'symbolic link', 'media/file' => 'media storage', str_repeat('x', 300) => 'not writable'] as $name => $reason) {
            $path = $this->folder . '/' . $name;
            self::assertSame(Command::INVALID, $command->execute(['--dry-run' => true, '--report' => $path]));
            self::assertStringContainsString($path, $command->getDisplay());
            self::assertStringContainsString($reason, $command->getDisplay());
        }
        self::assertSame('keep', file_get_contents($this->folder . '/existing'));
    }

    public function testApplyRefusesSharedReportBeforeReadingIt(): void
    {
        $inventory = $this->createMock(ReleaseInventory::class);
        $inventory->expects(self::never())->method('apply');
        $command = $this->command($inventory);
        $path = $this->folder . '/report';
        file_put_contents($path, 'private evidence');
        chmod($path, 0640);
        self::assertSame(Command::INVALID, $command->execute(['--apply' => true, '--report' => $path, '--ingress-gated' => true, '--writers-drained' => true]));
        self::assertStringContainsString($path, $command->getDisplay());
        self::assertStringContainsString('permissions must be private', $command->getDisplay());
        self::assertStringNotContainsString('private evidence', $command->getDisplay());
    }

    public function testFailedScanLeavesNoReservation(): void
    {
        $path = $this->folder . '/report';
        $inventory = $this->createMock(ReleaseInventory::class);
        $inventory->expects(self::once())->method('report')->willThrowException(new Rejected(Rejection::Validation));
        $command = $this->command($inventory);
        self::assertSame(Command::FAILURE, $command->execute(['--dry-run' => true, '--report' => $path]));
        self::assertStringNotContainsString('conflicts with current evidence', $command->getDisplay());
        self::assertFileDoesNotExist($path);
    }

    public function testReplacementBeforeCreationCannotRedirectReportIntoMedia(): void
    {
        $shared = $this->folder . '/shared';
        mkdir($shared . '/operator', 0700, true);
        chmod($shared, 0777);
        $path = $shared . '/operator/report';
        $inventory = self::createStub(ReleaseInventory::class);
        $inventory->method('report')->willReturn(['digest' => 'private', 'candidates' => [], 'unknown' => [], 'invalid' => [], 'scheduled' => []]);
        $command = new ReleaseInventoryCommand($inventory, new FixedClock(), $this->folder . '/media');
        $input = new class($shared, $path) extends ArrayInput {
            public function __construct(private readonly string $shared, string $path)
            {
                parent::__construct(['--dry-run' => true, '--report' => $path]);
            }

            public function getOption(string $name): mixed
            {
                // External uses are read after the path check and before exclusive creation.
                if ('external-use' === $name) {
                    rename($this->shared . '/operator', $this->shared . '/moved');
                    symlink('../media', $this->shared . '/operator');
                }

                return parent::getOption($name);
            }
        };
        $output = new BufferedOutput();
        $status = $command->run($input, $output);
        self::assertTrue(is_link($shared . '/operator'));
        self::assertFileDoesNotExist($this->folder . '/media/report');
        self::assertSame(Command::INVALID, $status);
        $message = $output->fetch();
        self::assertStringContainsString($path, $message);
        self::assertStringContainsString('unsafe folder', $message);
    }

    public function testWritableAncestorReplacementCannotTriggerDeletion(): void
    {
        $shared = $this->folder . '/shared';
        mkdir($shared . '/operator', 0700, true);
        $inventory = $this->createMock(ReleaseInventory::class);
        $inventory->expects(self::once())->method('report')->willReturnCallback(static function () use ($shared): never {
            chmod($shared, 0777);
            rename($shared . '/operator', $shared . '/moved');
            symlink('moved', $shared . '/operator');

            throw new Rejected(Rejection::Validation);
        });
        self::assertSame(Command::FAILURE, $this->command($inventory)->execute(['--dry-run' => true, '--report' => $shared . '/operator/report']));
        self::assertSame('', file_get_contents($shared . '/moved/report'));
    }

    public function testSharedPermissionsPreventWritingToTheOpenFile(): void
    {
        $path = $this->folder . '/report';
        $inventory = $this->createMock(ReleaseInventory::class);
        $inventory->expects(self::once())->method('report')->willReturnCallback(static function () use ($path): array {
            chmod($path, 0640);
            rename($path, $path . '.shared');
            file_put_contents($path, 'replacement');
            chmod($path, 0600);

            return ['digest' => 'private', 'candidates' => [], 'unknown' => [], 'invalid' => [], 'scheduled' => []];
        });
        $command = $this->command($inventory);
        self::assertSame(Command::FAILURE, $command->execute(['--dry-run' => true, '--report' => $path]));
        self::assertStringContainsString('0600', $command->getDisplay());
        self::assertSame('', file_get_contents($path . '.shared'));
        self::assertSame('replacement', file_get_contents($path));

        // Also exercise inheritance at creation on hosts with POSIX ACL tools.
        $acl = new ExecutableFinder()->find('setfacl');

        if (null !== $acl) {
            new Process([$acl, '-m', 'd:g::r-x', $this->folder])->mustRun();
            $inventory = $this->createMock(ReleaseInventory::class);
            $inventory->expects(self::never())->method('report');
            $command = $this->command($inventory);
            self::assertSame(Command::INVALID, $command->execute(['--dry-run' => true, '--report' => $path . '.acl']));
            self::assertStringContainsString($path . '.acl', $command->getDisplay());
            self::assertStringContainsString('0600', $command->getDisplay());
        }
    }

    public function testPrivateReportIsReservedBeforeScanAndChangedEvidenceKeepsWarning(): void
    {
        $path = $this->folder . '/report';
        $inventory = $this->createMock(ReleaseInventory::class);
        $report = ['digest' => str_repeat('a', 64), 'candidates' => [], 'unknown' => [], 'invalid' => [], 'scheduled' => []];
        $inventory->expects(self::once())->method('report')->willReturnCallback(static function () use ($path, $report): array {
            self::assertFileExists($path);
            self::assertSame(0600, fileperms($path) & 0777);

            return $report;
        });
        $inventory->expects(self::once())->method('apply')->with($report)->willThrowException(new Rejected(Rejection::VersionConflict));
        $command = $this->command($inventory);
        self::assertSame(Command::SUCCESS, $command->execute(['--dry-run' => true, '--report' => $path]));
        self::assertSame(Command::FAILURE, $command->execute([
            '--apply'          => true, '--report' => $path, '--ingress-gated' => true, '--writers-drained' => true,
            '--approve-report' => $report['digest'], '--approve-assets' => 'asset', '--actor' => 'operator', '--approval' => 'review',
        ]));
        self::assertStringContainsString('Inventory failed or conflicts with current evidence. Keep ingress gated; refresh and review the exact report.', $command->getDisplay());
    }

    private function command(ReleaseInventory $inventory): CommandTester
    {
        return new CommandTester(new ReleaseInventoryCommand($inventory, new FixedClock(), $this->folder . '/media'));
    }
}
