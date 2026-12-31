<?php

declare(strict_types=1);

namespace App\Tests\Support;

final class ObjectTree
{
    /** @return array<string, string> path => kind, mode and content; links are not followed */
    public static function of(string ...$directories): array
    {
        $entries = [];

        foreach ($directories as $directory) {
            clearstatcache();

            if (!is_dir($directory) || is_link($directory) || !is_readable($directory)) {
                continue;
            }

            foreach (new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($directory, \FilesystemIterator::SKIP_DOTS), \RecursiveIteratorIterator::SELF_FIRST, \RecursiveIteratorIterator::CATCH_GET_CHILD) as $path => $entry) {
                $state = $entry instanceof \SplFileInfo ? @lstat((string) $path) : false;

                if (false !== $state) {
                    $entries[(string) $path] = decoct($state['mode']) . ' ' . (is_link((string) $path) ? readlink((string) $path) : (is_file((string) $path) ? md5((string) @file_get_contents((string) $path)) : ''));
                }
            }
        }
        ksort($entries);

        return $entries;
    }
}
