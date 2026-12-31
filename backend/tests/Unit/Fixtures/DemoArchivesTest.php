<?php

declare(strict_types=1);

namespace App\Tests\Unit\Fixtures;

use App\Core\Fixtures\DemoArchives;
use App\Core\Fixtures\DemoSet;
use App\Core\Media\Application\DocumentCheck;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class DemoArchivesTest extends TestCase
{
    public function testRepositoryExamplesBuildDeterministicDownloadOnlyArchives(): void
    {
        $set = DemoSet::read(__DIR__ . '/../../../../fixtures/demo', 'web-agency');
        self::assertCount(3, $set->archives);
        $file = tempnam(sys_get_temp_dir(), 'demo-archive-test-');
        self::assertIsString($file);

        try {
            foreach ($set->archives as $id => $archive) {
                $bytes = DemoArchives::bytes($archive['files']);
                self::assertSame($bytes, DemoArchives::bytes($archive['files']));
                self::assertLessThan(16384, \strlen($bytes));
                file_put_contents($file, $bytes);
                self::assertSame('application/gzip', DocumentCheck::inspect($file, 'gz'));
                $tar = gzdecode($bytes);
                self::assertIsString($tar);
                self::assertSame('ustar', substr($tar, 257, 5));
                self::assertStringContainsString((string) reset($archive['files']), $tar);

                $links = 0;

                foreach ($set->texts as $texts) {
                    foreach ($texts as $text) {
                        if (str_contains($text['body'], '{{document:' . $id . '}}')) {
                            ++$links;
                            self::assertStringContainsString('.tar.gz', $text['body']);
                        }
                    }
                }
                self::assertSame(7, $links, 'Each archive is linked in every language.');
            }
        } finally {
            unlink($file);
        }
    }

    public function testAnArchiveMayGiveTheNameOfItsDownloadAndOnlyAWellFormedOneIsRead(): void
    {
        $root = sys_get_temp_dir() . '/demo-archive-name-' . bin2hex(random_bytes(6));
        mkdir($root . '/examples/example', 0700, true);
        file_put_contents($root . '/examples/example/example.md', "# Example\n");
        $row = ['id' => 'example', 'titles' => array_fill_keys(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], 'Example')];

        try {
            self::assertNull(DemoArchives::read($root, [$row])['example']['fileName'], 'Without a name the release takes the title.');
            self::assertSame('module-example', DemoArchives::read($root, [$row + ['fileName' => 'module-example']])['example']['fileName']);

            // The last one has the form of a name and holds what the website masks: the library would refuse it in the middle of a load.
            foreach (['Module Example', 'module--example', '-module', 'module.tar.gz', '../module', '', 7, ['module'], str_repeat('a', 81), 'ausgabe-05-2026-06'] as $invalid) {
                try {
                    DemoArchives::read($root, [$row + ['fileName' => $invalid]]);
                    self::fail('Accepted the file name ' . json_encode($invalid, \JSON_THROW_ON_ERROR));
                } catch (\InvalidArgumentException $error) {
                    self::assertStringContainsString('file name', $error->getMessage());
                }
            }
            self::assertSame(str_repeat('a', 80), DemoSet::fileName(str_repeat('a', 80)));
            self::assertNull(DemoSet::fileName(null));
        } finally {
            unlink($root . '/examples/example/example.md');
            rmdir($root . '/examples/example');
            rmdir($root . '/examples');
            rmdir($root);
        }
    }

    public function testSymlinkedSourcesAreRefusedBeforeArchiveCreation(): void
    {
        $root = sys_get_temp_dir() . '/demo-archive-source-' . bin2hex(random_bytes(6));
        mkdir($root . '/examples', 0700, true);
        symlink(__DIR__, $root . '/examples/example');

        try {
            $this->expectException(\InvalidArgumentException::class);
            DemoArchives::read($root, [['id' => 'example', 'titles' => array_fill_keys(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], 'Example')]]);
        } finally {
            unlink($root . '/examples/example');
            rmdir($root . '/examples');
            rmdir($root);
        }
    }
}
