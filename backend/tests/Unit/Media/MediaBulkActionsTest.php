<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use App\Core\Media\Application\MediaAdmin;
use App\Core\Media\Application\MediaBulkActions;
use App\Core\Media\Application\MediaRelease;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class MediaBulkActionsTest extends TestCase
{
    private const string ID = '0198a0b0-0000-7000-8000-000000000001';

    public function testAFileThatIsStillInUseFailsWithoutStoppingTheNextOne(): void
    {
        $other = '0198a0b0-0000-7000-8000-000000000002';
        $admin = self::createStub(MediaAdmin::class);
        $admin->method('read')->willReturn(['folderId' => null]);
        $admin->method('change')->willReturnCallback(static fn (string $id): mixed => self::ID === $id ? throw new Rejected(Rejection::InUse) : null);
        $result = new MediaBulkActions($admin, self::createStub(MediaRelease::class))->run('delete', ['items' => [$this->item(self::ID), $this->item($other)]], 'actor', static fn (): bool => true);
        self::assertSame(['ok' => 1, 'unchanged' => 0, 'failed' => 1], $result['summary']);
        self::assertSame('in_use', $result['results'][0]['code'] ?? null);
        self::assertSame('ok', $result['results'][1]['status']);
    }

    public function testAFileTheAccountMayNotChangeIsRefusedBeforeItIsRead(): void
    {
        $admin = $this->createMock(MediaAdmin::class);
        $admin->expects(self::never())->method('read');
        $release = $this->createMock(MediaRelease::class);
        $release->expects(self::never())->method('change');
        $result = new MediaBulkActions($admin, $release)->run('release', ['items' => [$this->item(self::ID)]], 'actor', static fn (): bool => false);
        self::assertSame('forbidden', $result['results'][0]['code'] ?? null);
    }

    public function testAFileThatIsNotReadyIsNotReleased(): void
    {
        $admin = self::createStub(MediaAdmin::class);
        $admin->method('read')->willReturn(['status' => 'processing', 'releaseState' => 'protected', 'releaseCurrent' => false, 'alt' => ['en' => 'Text']]);
        $release = $this->createMock(MediaRelease::class);
        $release->expects(self::never())->method('change');
        $result = new MediaBulkActions($admin, $release)->run('release', ['items' => [$this->item(self::ID)]], 'actor', static fn (): bool => true);
        self::assertSame('not_ready', $result['results'][0]['code'] ?? null);
    }

    public function testATemporaryStoreFailureIsReportedPerFile(): void
    {
        $admin = self::createStub(MediaAdmin::class);
        $admin->method('read')->willReturn(['folderId' => '0198a0b0-0000-7000-8000-0000000000ff']);
        $admin->method('change')->willThrowException(new Rejected(Rejection::StoreUnavailable, 1));
        $result = new MediaBulkActions($admin, self::createStub(MediaRelease::class))->run('move', ['folderId' => null, 'items' => [$this->item(self::ID)]], 'actor', static fn (): bool => true);
        self::assertSame('store_unavailable', $result['results'][0]['code'] ?? null);
    }

    public function testABusyStoreStopsTheBatchAndReportsTheRestAsNotAttempted(): void
    {
        $other = '0198a0b0-0000-7000-8000-000000000002';
        $admin = self::createStub(MediaAdmin::class);
        $admin->method('read')->willReturn(['folderId' => null]);
        $calls = 0;
        $admin->method('change')->willReturnCallback(static function () use (&$calls): never {
            ++$calls;

            throw new Rejected(Rejection::StoreUnavailable, 1);
        });
        $result = new MediaBulkActions($admin, self::createStub(MediaRelease::class))->run('delete', ['items' => [$this->item(self::ID), $this->item($other)]], 'actor', static fn (): bool => true);
        self::assertSame(1, $calls);
        self::assertSame(['store_unavailable', 'store_unavailable'], array_column($result['results'], 'code'));
        self::assertSame(['ok' => 0, 'unchanged' => 0, 'failed' => 2], $result['summary']);
    }

    public function testTrashAndRestoreUseTheSingleOperationAndReportMixedRows(): void
    {
        $other = '0198a0b0-0000-7000-8000-000000000002';
        $third = '0198a0b0-0000-7000-8000-000000000003';
        $admin = self::createStub(MediaAdmin::class);
        $admin->method('read')->willReturn(['trashed' => false]);
        $admin->method('change')->willReturnCallback(static function (string $id, ?array $patch, ?int $version, bool $confirm, ?string $revision, ?string $action): never {
            self::assertNull($patch);
            self::assertFalse($confirm);
            self::assertNull($revision);
            self::assertSame('trash', $action);

            throw new Rejected(self::ID === $id ? Rejection::InUse : Rejection::VersionConflict);
        });
        $result = new MediaBulkActions($admin, self::createStub(MediaRelease::class))->run('trash', ['items' => [$this->item(self::ID), $this->item($other), $this->item($third)]], 'actor', static fn (string $id): bool => $id !== $third);
        self::assertSame(['in_use', 'version_conflict', 'forbidden'], array_column($result['results'], 'code'));
        self::assertSame(['ok' => 0, 'unchanged' => 0, 'failed' => 3], $result['summary']);
    }

    public function testBusyReadStopsTheBatchWithoutAttemptingWrites(): void
    {
        $admin = $this->createMock(MediaAdmin::class);
        $admin->expects(self::once())->method('read')->willThrowException(new Rejected(Rejection::StoreUnavailable));
        $admin->expects(self::never())->method('change');
        $result = new MediaBulkActions($admin, self::createStub(MediaRelease::class))->run('restore', ['items' => [$this->item(self::ID), $this->item('0198a0b0-0000-7000-8000-000000000002')]], 'actor', static fn (): bool => true);
        self::assertSame(['store_unavailable', 'store_unavailable'], array_column($result['results'], 'code'));
    }

    private function item(string $id): \stdClass
    {
        return (object) ['id' => $id, 'version' => 1];
    }
}
