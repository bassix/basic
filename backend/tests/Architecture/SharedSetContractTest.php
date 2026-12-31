<?php

declare(strict_types=1);

namespace App\Tests\Architecture;

use App\Core\Shared\Module\ModuleRegistry;
use PHPUnit\Framework\TestCase;

final class SharedSetContractTest extends TestCase
{
    public function testSharedSetContractsDoNotNameModules(): void
    {
        $source = __DIR__ . '/../../src';
        $contracts = glob($source . '/Core/Shared/Application/*Set[A-Z]*.php');
        self::assertIsArray($contracts);
        self::assertContains($source . '/Core/Shared/Application/ContentSetSection.php', $contracts);
        $fixtures = glob($source . '/Core/Fixtures/*.php');
        $root = glob($source . '/*.php');
        self::assertIsArray($fixtures);
        self::assertIsArray($root);
        self::assertContains($source . '/Core/Fixtures/ContentSetSections.php', $fixtures);

        foreach ([...$contracts, ...$fixtures, ...$root] as $file) {
            $code = (string) file_get_contents($file);
            $dispatcher = str_starts_with(basename($file), 'ContentSet') || 'SetHistory.php' === basename($file);
            $neutral = $dispatcher || \in_array($file, $contracts, true) || (\in_array($file, $root, true) && 'Kernel.php' !== basename($file));

            foreach (ModuleRegistry::all() as $id => $module) {
                if (\in_array($file, $contracts, true)) {
                    self::assertStringNotContainsStringIgnoringCase($id, basename($file), $file);
                }

                // Legacy loaders still write their own records. No loader may reach a module's section.
                $namespace = 'App\\Core\\' . $module->context . '\\';
                self::assertStringNotContainsStringIgnoringCase($namespace . 'Infrastructure\\ContentSet\\', $code, $file);

                if ($neutral || null !== $module->contentSetSection) {
                    self::assertStringNotContainsStringIgnoringCase($namespace, $code, $file);
                }
            }
        }
    }
}
