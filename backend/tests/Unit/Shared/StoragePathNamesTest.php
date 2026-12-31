<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\StoragePath;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;

/** Every name a file system allows, for everything that can have it, at every place of a listing (#2284). bin/tests/storage-names.test.sh has the same table for backup and restore. */
#[Group('critical')]
final class StoragePathNamesTest extends TestCase
{
    private string $folder;

    protected function setUp(): void
    {
        $this->folder = realpath(sys_get_temp_dir()) . '/names-' . bin2hex(random_bytes(4));
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->folder);
    }

    #[DataProvider('names')]
    public function testAForeignEntryIsFoundWhateverItsName(string $name, bool $ordinary): void
    {
        // Some Mac volumes reject invalid UTF-8. Check the same directory with a valid name as a control.
        if ('Darwin' === \PHP_OS_FAMILY && !mb_check_encoding($name, 'UTF-8')) {
            mkdir($this->folder, 0o700);

            if (!@touch($this->folder . '/' . $name)) {
                self::assertTrue(touch($this->folder . '/a'));
                self::assertSame([], StoragePath::foreignEntries($this->folder));

                return;
            }
        }

        foreach (['link', 'fifo', 'socket', 'file', 'folder'] as $kind) {
            // The neighbours make it the first, a middle and the last entry of the listing, at the top and further below.
            foreach ([[], ['!', "\u{10FFFD}"], ['!', '#'], ["\u{10FFFC}", "\u{10FFFD}"]] as $neighbours) {
                foreach (['', '/a/b'] as $below) {
                    new Filesystem()->remove($this->folder);
                    mkdir($this->folder . $below, 0o700, true);

                    foreach ($neighbours as $neighbour) {
                        touch($this->folder . $below . '/' . $neighbour);
                    }

                    self::assertTrue($this->create($kind, $this->folder . $below, $name), 'Could not create ' . $kind);
                    $found = StoragePath::foreignEntries($this->folder);
                    $wanted = $ordinary && \in_array($kind, ['file', 'folder'], true) ? 0 : 1;
                    self::assertCount($wanted, $found, $kind . ', ' . \count($neighbours) . ' neighbours, below "' . $below . '"');

                    foreach ($found as $entry) {
                        self::assertMatchesRegularExpression('/^[^\x00-\x1f\x7f]+$/Du', $entry, 'The name can be printed.');
                    }
                }
            }
        }
    }

    /** @return iterable<string, array{string, bool}> name, and whether a file or a folder may have it */
    public static function names(): iterable
    {
        yield 'ordinary' => ['original.png', true];

        yield 'leading dash' => ['-rf', true];

        yield 'only spaces' => ['   ', true];

        yield 'umlaut' => ['Ärger.jpg', true];

        yield '255 bytes' => [str_repeat('n', 255), true];

        yield 'hidden' => ['...', true];

        yield 'line break first' => ["\na", false];

        yield 'line break in the middle' => ["a\nb", false];

        yield 'line break last' => ["a\n", false];

        yield 'only a line break' => ["\n", false];

        yield 'only a tab' => ["\t", false];

        yield 'only control characters' => ["\x01\x1b\x7f", false];

        yield 'carriage return' => ["a\rb", false];

        yield 'invalid UTF-8' => ["a\xFF", false];
    }

    public function testOneFolderIsLeftOutAndALinkInItsPlaceAsWell(): void
    {
        mkdir($this->folder . '/work/work', 0o700, true);
        symlink('/', $this->folder . '/work/link');
        self::assertSame([], StoragePath::foreignEntries($this->folder, 'work'));
        symlink('/', $this->folder . '/work2');
        self::assertSame(['work2'], StoragePath::foreignEntries($this->folder, 'work'));
    }

    public function testTheWorkingDirectoryIsWhatItWas(): void
    {
        mkdir($this->folder . '/a', 0o700, true);
        $before = getcwd();
        StoragePath::foreignEntries($this->folder);
        self::assertSame($before, getcwd());
    }

    public function testAMissingFolderHoldsNothingAndALinkIsRefused(): void
    {
        self::assertSame([], StoragePath::foreignEntries($this->folder));
        symlink(sys_get_temp_dir(), $this->folder);
        $this->expectException(\RuntimeException::class);
        StoragePath::foreignEntries($this->folder);
    }

    private function create(string $kind, string $folder, string $name): bool
    {
        if ('socket' === $kind) {
            // The address of a socket has about 100 bytes, so it gets a short name first.
            $here = (string) getcwd();
            chdir($folder);
            $socket = @stream_socket_server('unix://.s');
            $done = false !== $socket && @rename('.s', $name);
            chdir($here);

            return $done;
        }

        return match ($kind) {
            'link'   => @symlink($folder . '/missing', $folder . '/' . $name),
            'fifo'   => @posix_mkfifo($folder . '/' . $name, 0o600),
            'folder' => @mkdir($folder . '/' . $name),
            default  => @touch($folder . '/' . $name),
        };
    }
}
