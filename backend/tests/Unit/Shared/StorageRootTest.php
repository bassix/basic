<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Contact\Infrastructure\Storage\LocalContactAttachmentFiles;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Infrastructure\VerifiedMediaFiles;
use App\Core\Shared\Infrastructure\Config\StorageRoot;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** A release layout works through one link; a link inside the storage, or one put in place later, is refused as before (#2284). */
#[Group('critical')]
final class StorageRootTest extends TestCase
{
    private const string ID = '01890000-0000-7000-8000-000000000001';

    private string $directory = '';
    private string $hash = '';

    protected function setUp(): void
    {
        $this->directory = realpath(sys_get_temp_dir()) . '/storage-root-' . bin2hex(random_bytes(4));
        $this->hash = hash('sha256', 'original');
        mkdir($this->directory . '/shared/media/private/' . self::ID, 0o700, true);
        mkdir($this->directory . '/releases/1/var', 0o700, true);
        file_put_contents($this->directory . '/shared/media/private/' . self::ID . '/original', 'original');
        symlink($this->directory . '/releases/1', $this->directory . '/current');
        symlink($this->directory . '/shared/media', $this->directory . '/releases/1/var/media');
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->directory);
    }

    public function testARootBehindLinksResolvesToItsRealPathAndServesFiles(): void
    {
        $configured = $this->directory . '/current/var/media';
        $root = StorageRoot::resolve($configured);

        self::assertSame($this->directory . '/shared/media', $root);
        self::assertSame($root . '/private/' . self::ID . '/original', new VerifiedMediaFiles($root)->path(self::ID, $this->hash));
        // The class itself did not become lenient: only the kernel may resolve the root, and only once.
        $this->assertRefused($configured);
    }

    public function testALinkBelowTheRootIsRefused(): void
    {
        $root = StorageRoot::resolve($this->directory . '/current/var/media');
        $asset = $root . '/private/' . self::ID;
        file_put_contents($this->directory . '/outside', 'original');
        unlink($asset . '/original');
        symlink($this->directory . '/outside', $asset . '/original');
        $this->assertRefused($root);

        mkdir($this->directory . '/elsewhere');
        file_put_contents($this->directory . '/elsewhere/original', 'original');
        new Filesystem()->remove($asset);
        symlink($this->directory . '/elsewhere', $asset);
        $this->assertRefused($root);
    }

    public function testAttachmentsAreNeitherWrittenNorReadNorRemovedThroughALink(): void
    {
        $root = StorageRoot::resolve($this->directory . '/current/var/media');
        $source = $this->directory . '/upload';
        file_put_contents($source, 'attachment');
        $files = new LocalContactAttachmentFiles($root . '/contact-attachments', 0);
        self::assertSame(10, $files->put(self::ID, $source, 100));
        self::assertNotNull($files->path(self::ID));

        $outside = $this->directory . '/outside';
        rename($root . '/contact-attachments', $outside);
        symlink($outside, $root . '/contact-attachments');
        self::assertNull($files->path(self::ID));
        $other = '01890000-0000-7000-8000-000000000002';

        foreach ([
            static fn (): int => $files->put($other, $source, 100),
            static fn () => $files->remove(self::ID),
            static fn (): array => $files->idsBefore(new \DateTimeImmutable('+1 day')),
            static fn (): bool => $files->hasRoom(1),
        ] as $call) {
            $this->assertFailsWith('The storage folder or file "contact-attachments" is a link.', $call);
        }
        self::assertFileExists($outside . '/' . self::ID);
        self::assertFileDoesNotExist($outside . '/' . $other);
    }

    /** The attachment folder itself is real in both cases; the link is the storage root or the folder above it. */
    public function testAttachmentsAreNotFollowedThroughALinkAtTheRootOrAboveIt(): void
    {
        foreach (['shared/media', 'shared'] as $level) {
            $root = StorageRoot::resolve($this->directory . '/current/var/media');
            $source = $this->directory . '/upload';
            file_put_contents($source, 'attachment');
            $files = new LocalContactAttachmentFiles($root . '/contact-attachments', 0);
            $files->put(self::ID, $source, 100);
            self::assertNotNull($files->path(self::ID));

            $outside = $this->directory . '/outside';
            rename($this->directory . '/' . $level, $outside);
            symlink($outside, $this->directory . '/' . $level);
            self::assertDirectoryExists($root . '/contact-attachments');
            self::assertNull($files->path(self::ID), 'Not read: ' . $level);
            $other = '01890000-0000-7000-8000-000000000002';

            foreach ([
                static fn (): int => $files->put($other, $source, 100),
                static fn () => $files->remove(self::ID),
                static fn (): array => $files->idsBefore(new \DateTimeImmutable('+1 day')),
                static fn (): bool => $files->hasRoom(1),
            ] as $call) {
                $this->assertFailsWith('The storage folder or file "' . basename($level) . '" is a link.', $call);
            }
            $attachments = $outside . ('shared' === $level ? '/media' : '') . '/contact-attachments';
            self::assertSame(['.', '..', self::ID], scandir($attachments), 'Nothing was removed or written: ' . $level);
            unlink($this->directory . '/' . $level);
            rename($outside, $this->directory . '/' . $level);
            $files->remove(self::ID);
        }
    }

    public function testNoMediaIsWrittenWhileAFolderOfTheStorageIsALink(): void
    {
        $root = StorageRoot::resolve($this->directory . '/current/var/media');
        mkdir($this->directory . '/elsewhere');

        foreach (['public', 'protected', 'private/work'] as $folder) {
            symlink($this->directory . '/elsewhere', $root . '/' . $folder);
            $this->assertFailsWith('The storage folder or file "' . basename($folder) . '" is a link.', static fn (): mixed => new MediaWriteLock($root)->run(static fn (): never => self::fail('The writer ran.')));
            unlink($root . '/' . $folder);
        }
        self::assertSame('written', new MediaWriteLock($root)->run(static fn (): string => 'written'));
    }

    public function testALinkChangedAfterTheStartIsNotFollowed(): void
    {
        $root = StorageRoot::resolve($this->directory . '/current/var/media');
        $planted = $this->directory . '/planted';
        new Filesystem()->mirror($root, $planted);
        file_put_contents($planted . '/private/' . self::ID . '/original', 'planted!');

        // The outer link points elsewhere: the running application keeps the storage it started with.
        unlink($this->directory . '/releases/1/var/media');
        symlink($planted, $this->directory . '/releases/1/var/media');
        self::assertStringEqualsFile(new VerifiedMediaFiles($root)->path(self::ID, $this->hash), 'original');

        // The real directory itself is replaced by a link: refused, as it was before.
        rename($root, $root . '.moved');
        symlink($planted, $root);
        $this->assertRefused($root);
    }

    public function testALinkInPlaceOfAFolderAboveTheResolvedRootIsRefused(): void
    {
        $root = StorageRoot::resolve($this->directory . '/current/var/media');
        self::assertFileExists(new VerifiedMediaFiles($root)->path(self::ID, $this->hash));

        rename($this->directory . '/shared', $this->directory . '/planted');
        symlink($this->directory . '/planted', $this->directory . '/shared');
        self::assertFileExists($root . '/private/' . self::ID . '/original');
        $this->assertRefused($root);
    }

    public function testAMissingDirectoryKeepsItsNameAndADanglingLinkStaysUnresolved(): void
    {
        self::assertSame($this->directory . '/releases/1/var/mail/new', StorageRoot::resolve($this->directory . '/current/var/mail/new'));

        symlink($this->directory . '/gone', $this->directory . '/releases/1/var/dangling');
        $dangling = $this->directory . '/releases/1/var/dangling';
        self::assertSame($dangling, StorageRoot::resolve($dangling));
        self::assertSame($dangling . '/media', StorageRoot::resolve($dangling . '/media'));
        $this->assertRefused($dangling);
    }

    private function assertFailsWith(string $message, callable $call): void
    {
        try {
            $call();
        } catch (\RuntimeException $error) {
            self::assertSame($message, $error->getMessage());

            return;
        }
        self::fail('Expected: ' . $message);
    }

    private function assertRefused(string $root): void
    {
        try {
            new VerifiedMediaFiles($root)->path(self::ID, $this->hash);
        } catch (NotFoundHttpException) {
            $this->addToAssertionCount(1);

            return;
        }
        self::fail('The path was followed through a link: ' . $root);
    }
}
