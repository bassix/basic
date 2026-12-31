<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Shared\Infrastructure\Config\ModuleManifest;

/**
 * The module manifest the starter tests see: the Kernel pins the starter modules in the test environment (#2111), so a
 * test that builds its own ModuleGate from the files must read the same view. ModuleOffContractTest reads the
 * project's manifest without the pin, but only for module ids, routes and actions; it switches each module off itself.
 *
 * @phpstan-import-type ModuleDefinition from ModuleManifest
 */
final class StarterModules
{
    /**
     * The project's configured manifest, without the pin: what dev and prod run on. A test of a build-out that needs a
     * starter module in the state its module file configures builds its gate from this view:
     * `$container->set(ModuleGate::class, new ModuleGate(StarterModules::configured(), $states, new NullLogger()))`.
     *
     * @return array<string, ModuleDefinition>
     */
    public static function configured(?string $installationOverride = null): array
    {
        $config = \dirname(__DIR__, 2) . '/config';

        return ModuleManifest::load($config . '/modules.yaml', $config . '/project/modules.yaml', $installationOverride);
    }

    /** @return array<string, ModuleDefinition> */
    public static function effective(?string $installationOverride = null): array
    {
        $config = \dirname(__DIR__, 2) . '/config';

        return ModuleManifest::load($config . '/modules.yaml', $config . '/project/modules.yaml', $installationOverride, true);
    }
}
