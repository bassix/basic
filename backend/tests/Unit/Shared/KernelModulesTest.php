<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Kernel;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/**
 * Only the test environment pins the starter modules (#2111). The kernel builds its manifest through Kernel::modules():
 * a project that switched a starter module off must find it off in dev, prod and any other environment, and the starter's
 * tests must find it on. A change of that condition turns this test, which runs in every pull request, red.
 */
#[Group('critical')]
final class KernelModulesTest extends TestCase
{
    /** @return iterable<string, array{string, bool}> the environment and whether the starter modules are pinned */
    public static function environments(): iterable
    {
        yield 'prod' => ['prod', false];

        yield 'dev' => ['dev', false];

        yield 'test' => ['test', true];

        yield 'another name' => ['staging', false];

        yield 'another case' => ['Test', false];
    }

    #[DataProvider('environments')]
    public function testOnlyTheTestEnvironmentPinsTheStarterModules(string $environment, bool $pinned): void
    {
        $directory = sys_get_temp_dir() . '/kernel-modules-' . bin2hex(random_bytes(4));
        mkdir($directory . '/project', 0o700, true);
        copy(\dirname(__DIR__, 3) . '/config/modules.yaml', $directory . '/modules.yaml');
        file_put_contents($directory . '/project/modules.yaml', "modules:\n    newsletter: { available: false }\n    statistics: { default: false }\n");

        try {
            $modules = Kernel::modules($directory, $environment);
            self::assertSame($pinned, $modules['newsletter']['available']);
            self::assertSame($pinned, $modules['statistics']['default']);
            self::assertTrue($modules['contact']['available'], 'A module the project did not touch is unchanged.');
        } finally {
            unlink($directory . '/project/modules.yaml');
            unlink($directory . '/modules.yaml');
            rmdir($directory . '/project');
            rmdir($directory);
        }
    }
}
