<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Finder\Finder;

/** Non-debug test containers need explicit freshness checks between runs in the same working copy. */
final class TestKernelCache
{
    public static function refresh(string $projectDir, string $cacheDir): void
    {
        clearstatcache();
        $files = new Finder()->files()->ignoreDotFiles(false)->ignoreVCS(false)->in([
            $projectDir . '/src',
            $projectDir . '/config',
            $projectDir . '/tests/Support',
        ]);
        $files->append(array_filter([
            $projectDir . '/composer.lock',
            $projectDir . '/.env',
            $projectDir . '/.env.test',
        ], is_file(...)));

        $metadata = [];

        foreach ($files as $file) {
            $metadata[$file->getPathname()] = [$file->getMTime(), $file->getSize()];
        }

        ksort($metadata);
        $fingerprint = hash('sha256', serialize($metadata));
        $marker = $cacheDir . '/.container-fingerprint';
        $filesystem = new Filesystem();

        if (is_file($marker) && $fingerprint === $filesystem->readFile($marker)) {
            return;
        }

        $filesystem->remove($cacheDir);
        $filesystem->dumpFile($marker, $fingerprint);
    }
}
