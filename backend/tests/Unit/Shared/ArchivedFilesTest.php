<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Infrastructure\Backup\ArchivedFiles;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** "This list is not in the archive" is an answer only when the archive was read to its end (#2626). */
#[Group('critical')]
final class ArchivedFilesTest extends TestCase
{
    private const string LIST = 'mail/deletions.jsonl';
    private const string OTHER = 'mail/account-erasures.jsonl';

    /** @return iterable<string, array{string, array<string, string>}> */
    public static function archives(): iterable
    {
        $before = self::entry('manifest.json', '{}') . self::entry('db/', '', '5') . self::entry('db/dump.sql', str_repeat("\0", 70000));

        yield 'without a list' => [$before, []];

        yield 'one list between other files' => [$before . self::entry(self::LIST, "a\nb\n") . self::entry('media/private/x', 'y'), [self::LIST => "a\nb\n"]];

        yield 'two lists, one of them empty' => [self::entry(self::LIST, '') . self::entry(self::OTHER, str_repeat('z', 512)), [self::LIST => '', self::OTHER => str_repeat('z', 512)]];

        yield 'names that begin with ./' => [self::entry('./' . self::LIST, 'a'), [self::LIST => 'a']];

        yield 'the folders as tar writes them' => [self::entry('./', '', '5') . self::entry('.', '', '5') . self::entry('./mail/', '', '5') . self::entry('media/a..b/', '', '5') . self::entry('./' . self::LIST, 'a'), [self::LIST => 'a']];

        yield 'a name in two parts' => [self::entry('deletions.jsonl', 'a', '0', 'mail'), [self::LIST => 'a']];

        yield 'a file with a longer name of its own does not count' => [self::entry(self::LIST . '.old', 'a') . self::entry('media/' . self::LIST, 'b'), []];

        yield 'a name with a blank at its end is another one' => [self::entry(self::LIST . ' ', 'b'), []];

        yield 'a long name of GNU tar in front' => [self::entry('././@LongLink', str_repeat('n', 300) . "\0", 'L') . self::entry(str_repeat('n', 100), 'x') . self::entry(self::LIST, 'a'), [self::LIST => 'a']];

        yield 'name and size in the description of pax' => [self::entry('PaxHeader/x', self::pax('path', self::LIST) . self::pax('size', '3'), 'x') . self::entry('x', 'abc', '0', '', 0), [self::LIST => 'abc']];

        yield 'a description that says something else' => [self::entry('PaxHeader/x', self::pax('LIBARCHIVE.xattr', "a\nb=c"), 'x') . self::entry(self::LIST, 'a'), [self::LIST => 'a']];

        yield 'a size in bytes, as for a file of more than 8 GiB' => [self::entry('db/dump.sql', 'abc', '0', '', 3, true) . self::entry(self::LIST, 'a'), [self::LIST => 'a']];
    }

    /** @param array<string, string> $expected */
    #[DataProvider('archives')]
    public function testTheListsComeOutAsTheyAreHoweverTheArchiveIsCut(string $tar, array $expected): void
    {
        $archive = (string) gzencode($tar . str_repeat("\0", 10240));

        foreach ([1, 700, 1000000] as $length) {
            self::assertSame($expected, $this->files(str_split($archive, $length)), "in parts of {$length} bytes");
        }
    }

    /** @return iterable<string, array{string}> */
    public static function unusable(): iterable
    {
        $end = str_repeat("\0", 1024);
        $list = self::entry(self::LIST, "a\n");
        $whole = (string) gzencode($list . self::entry('media/x', random_bytes(3000)) . $end);

        yield 'nothing' => [''];

        yield 'no gzip' => ['canary'];

        yield 'a gzip that is cut off' => [substr($whole, 0, -1)];

        yield 'a gzip with something behind it' => [$whole . 'x'];

        yield 'two archives in a row' => [$whole . $whole];

        yield 'a gzip with a changed byte' => [substr_replace($whole, \chr(\ord($whole[1500]) ^ 1), 1500, 1)];

        yield 'an empty tar' => [(string) gzencode('')];

        yield 'a tar that is cut off between two files' => [(string) gzencode($list)];

        yield 'a tar that is cut off in a file' => [(string) gzencode(self::entry('media/x', str_repeat('x', 600)) . substr($list, 0, 700))];

        yield 'files behind the end of the tar' => [(string) gzencode($end . $list . $end)];

        yield 'a damaged header' => [(string) gzencode(substr_replace($list, 'M', 0, 1) . $end)];

        yield 'the same list twice' => [(string) gzencode($list . $list . $end)];

        yield 'a folder with the name of a list' => [(string) gzencode(self::entry(self::LIST, '', '5') . $end)];

        yield 'a folder with the name of a list and a slash' => [(string) gzencode(self::entry(self::LIST . '/', '', '5') . $end)];

        foreach (['/' . self::LIST, 'mail//deletions.jsonl', 'mail/./deletions.jsonl', 'db/../mail/deletions.jsonl', '../' . self::LIST, './/../x', 'media/x/', ''] as $name) {
            yield "a name that is not plain: '{$name}'" => [(string) gzencode(self::entry($name, 'a') . $end)];
        }

        yield 'a NUL in a name' => [(string) gzencode(self::entry('././@LongLink', self::LIST . "\0x\0", 'L') . self::entry('x', 'a') . $end)];

        yield 'a NUL in a description' => [(string) gzencode(self::entry('PaxHeader/x', self::pax('path', self::LIST . "\0x"), 'x') . self::entry('x', 'a') . $end)];

        yield 'a folder that hides the entries behind it' => [(string) gzencode(self::entry('mail/', '', '5', '', \strlen($list)) . $list . $end)];

        yield 'a description for all files' => [(string) gzencode(self::entry('GlobalHead', self::pax('path', self::LIST), 'g') . self::entry('x', 'a') . $end)];

        yield 'a folder above the archive' => [(string) gzencode(self::entry('../', '', '5') . $end)];

        yield 'a name that is not plain in a description' => [(string) gzencode(self::entry('PaxHeader/x', self::pax('path', 'mail//deletions.jsonl'), 'x') . self::entry('x', 'a') . $end)];

        yield 'a link' => [(string) gzencode(self::entry(self::LIST, '', '2') . $end)];

        yield 'a kind that nobody knows' => [(string) gzencode(self::entry('media/x', '', 'S') . $end)];

        yield 'a description without its file' => [(string) gzencode(self::entry('PaxHeader/x', self::pax('path', self::LIST), 'x') . $end)];

        yield 'a damaged description' => [(string) gzencode(self::entry('PaxHeader/x', '99 path=' . self::LIST . "\n", 'x') . self::entry('x', 'a') . $end)];
    }

    #[DataProvider('unusable')]
    public function testWhatCannotBeReadToItsEndIsNoArchiveWithoutLists(string $archive): void
    {
        try {
            $this->files('' === $archive ? [] : [$archive]);
            $said = 'nothing';
        } catch (\RuntimeException $error) {
            $said = $error->getMessage();
        }
        self::assertStringContainsString('nobody knows the lists of erasures in it', $said);
    }

    /**
     * @param list<string> $parts
     *
     * @return array<string, string>
     */
    private function files(array $parts): array
    {
        $files = new ArchivedFiles([self::LIST, self::OTHER]);

        foreach ($parts as $part) {
            $files->add($part);
        }

        return array_map(static fn ($file): string => (string) stream_get_contents($file), $files->finish());
    }

    private static function pax(string $key, string $value): string
    {
        $rest = " {$key}={$value}\n";
        $length = \strlen($rest) + 2;

        return ($length > 99 ? $length + 1 : $length) . $rest;
    }

    private static function entry(string $name, string $content, string $kind = '0', string $prefix = '', ?int $size = null, bool $binary = false): string
    {
        $size ??= \strlen($content);
        $field = $binary ? "\x80" . str_pad(pack('J', $size), 11, "\0", \STR_PAD_LEFT) : \sprintf("%011o\0", $size);
        $header = str_pad($name, 100, "\0") . str_replace('|', "\0", '0000600|0000000|0000000|' . $field . '00000000000|        ' . $kind . str_repeat('|', 100) . 'ustar|00' . str_repeat('|', 80))
            . str_pad($prefix, 167, "\0");
        $header = substr_replace($header, \sprintf("%06o\0 ", array_sum((array) unpack('C*', $header))), 148, 8);

        return $header . $content . str_repeat("\0", (512 - \strlen($content) % 512) % 512);
    }
}
