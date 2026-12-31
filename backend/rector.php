<?php

declare(strict_types=1);

use Rector\Config\RectorConfig;
use Rector\Php83\Rector\ClassConst\AddTypeToConstRector;

// Rector configuration for backend quality checks and fixes.
//
// Every path is anchored with __DIR__ deliberately: tools may invoke Rector from the
// REPOSITORY ROOT with an explicit --config, and Rector resolves relative paths against the
// working directory — the same CWD trap that once left the phpunit gate reading no
// configuration at all. Anchoring here makes the working directory irrelevant.
//
// The set selection is deliberately conservative — refactoring must preserve behavior:
//   - withPhpSets(): modernizes to the PHP level composer.json declares (8.5).
//   - deadCode / codeQuality / typeDeclarations: the safe, mechanical trio.
//   - NO naming sets (they change public API), NO earlyReturn (pure churn in review),
//     NO annotation-to-attribute migrations (this codebase is attribute-native already).
//
// The analyser container goes below this worktree: Rector's default is one shared directory in the system temp folder,
// and the container holds absolute paths, so removing a worktree would break the checks of every other one (issue 384).
$containerCache = __DIR__ . '/var/cache/rector-container';

if (!is_dir($containerCache)) {
    mkdir($containerCache, 0o775, true);
}

return RectorConfig::configure()
    ->withPaths([
        __DIR__ . '/src',
        __DIR__ . '/tests',
    ])
    ->withSkip([
        // Keep the Symfony kernel and its configuration-loading hooks unchanged.
        __DIR__ . '/src/Kernel.php',
        // Opens a copy of a backup with the PHP of whatever machine is left (#2626), so it stays readable for PHP 8.0. The class beside it is only for the host
        // and for the tooling, which may have PHP 8.2.
        AddTypeToConstRector::class => [__DIR__ . '/src/Core/Shared/Infrastructure/Backup'],
    ])
    ->withCache(cacheDirectory: __DIR__ . '/var/cache/rector', containerCacheDirectory: $containerCache)
    ->withPhpSets()
    ->withPreparedSets(deadCode: true, codeQuality: true, typeDeclarations: true);
