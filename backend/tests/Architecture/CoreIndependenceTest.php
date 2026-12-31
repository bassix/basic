<?php

declare(strict_types=1);

namespace App\Tests\Architecture;

use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/**
 * Core must not know Project (R-11-06). Deptrac enforces the full layer rules via `composer deptrac`; this test is
 * the fast guard that fails inside the PHPUnit run as soon as a Core file names an App\Project class.
 */
#[Group('critical')]
final class CoreIndependenceTest extends TestCase
{
    public function testCoreSourcesNeverReferenceProject(): void
    {
        $coreDir = \dirname(__DIR__, 2) . '/src/Core';
        $scanned = 0;
        $offenders = [];

        foreach (new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($coreDir, \FilesystemIterator::SKIP_DOTS)) as $file) {
            \assert($file instanceof \SplFileInfo);

            if ('php' !== $file->getExtension()) {
                continue;
            }

            ++$scanned;
            $source = file_get_contents($file->getPathname());

            if (false !== $source && 1 === preg_match('/\bApp\\\\+Project\b/', $source)) {
                $offenders[] = substr($file->getPathname(), \strlen($coreDir) + 1);
            }
        }

        self::assertGreaterThan(0, $scanned, 'The scan must find Core sources, otherwise this guard checks nothing.');
        self::assertSame([], $offenders, 'Core files referencing App\Project: ' . implode(', ', $offenders));
    }
}
